// @vitest-environment jsdom

import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import { PRESET_THEMES } from '../data/presetThemes';
import type { DocumentHistoryEntry, SangDocument } from '../types';
import { useDocumentPersistence, type DocumentSaveOptions, type DocumentSaveResult } from './useDocumentPersistence';

const { saveSangDocument, saveDraft, deleteDraft, prompt, confirm } = vi.hoisted(() => ({
  saveSangDocument: vi.fn(),
  saveDraft: vi.fn(async () => undefined),
  deleteDraft: vi.fn(async () => undefined),
  prompt: vi.fn(async () => '完成 第三章' as string | null),
  confirm: vi.fn(async () => false),
}));

vi.mock('../utils/documentFileOperations', () => ({
  saveSangDocument: (...args: unknown[]) => saveSangDocument(...args),
  writeBrowserDocument: vi.fn(),
  ensureFilePermission: vi.fn(),
  pickBrowserSaveFile: vi.fn(),
  downloadSangDocument: vi.fn(),
  getDocumentSaveErrorMessage: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
// 版本摘要用固定值，避免 jsdom 里没有 WebCrypto subtle。
vi.mock('../utils/documentPackage', () => ({ sha256Hex: async () => 'fixed-content-hash' }));
vi.mock('../utils/modalDialog', () => ({
  modal: {
    prompt: (options?: unknown) => { void options; return prompt(); },
    confirm: (options?: unknown) => { void options; return confirm(); },
    alert: vi.fn(async () => undefined),
  },
}));
vi.mock('../utils/tauriHelper', () => ({ isTauriEnvironment: () => true }));
vi.mock('../utils/imageRepository', () => ({ listChatSessions: async () => [] }));
vi.mock('../utils/draftStore', () => ({
  saveDraft: () => saveDraft(),
  deleteDraft: () => deleteDraft(),
  markDraftSaved: vi.fn(async () => undefined),
  CURRENT_DRAFT_FORMAT_VERSION: 2,
}));
vi.mock('../utils/recentDocumentsStore', () => ({
  addRecentDocument: vi.fn(() => []),
  getRecentDocuments: vi.fn(() => []),
}));
vi.mock('../utils/browserDocumentStore', () => ({ rememberBrowserFile: vi.fn() }));

interface Handlers {
  save: (saveAs?: boolean, options?: DocumentSaveOptions) => Promise<DocumentSaveResult>;
  createVersion: () => Promise<DocumentSaveResult>;
}

let handlers: Handlers;
let stateText = () => '';

function Harness() {
  const [history, setHistory] = useState<DocumentHistoryEntry[]>([]);
  const [dirty, setDirty] = useState(true);
  const [path, setPath] = useState<string | undefined>('document.sdc');
  const persistence = useDocumentPersistence({
    hasActiveDocument: true,
    documentId: 'doc',
    documentCreatedAt: '2026-11-28T00:00:00.000Z',
    documentPath: path,
    browserFile: undefined,
    isDocumentDirty: dirty,
    history,
    markdown: '# 正文',
    meta: { ...DEFAULT_DOCUMENT_META, title: '测试文档' },
    theme: PRESET_THEMES[0],
    assets: [],
    setDocumentPath: setPath,
    setBrowserFile: () => undefined,
    setHistory,
    setIsDocumentDirty: setDirty,
    setRecentDocuments: () => undefined,
    refreshUnsavedDrafts: async () => undefined,
    aiRevision: 0,
    aiBusy: false,
    getAiDocumentData: async () => ({ snapshot: null, images: [] }),
  });
  handlers = { save: persistence.handleSaveDocument, createVersion: persistence.handleCreateVersion };
  stateText = () => JSON.stringify({
    count: history.length,
    status: persistence.saveStatus,
    error: persistence.saveError,
    path,
  });
  return <output data-testid="state">{stateText()}</output>;
}

describe('document persistence saving', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    vi.useFakeTimers();
    saveSangDocument.mockReset().mockResolvedValue('document.sdc');
    prompt.mockReset().mockResolvedValue('完成 第三章');
    confirm.mockReset().mockResolvedValue(false);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => { root.render(<Harness />); });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  const state = () => JSON.parse(container.querySelector('[data-testid="state"]')!.textContent || '{}') as {
    count: number; status: string; error: string | null; path?: string;
  };

  it('saves the file without prompting or creating a version', async () => {
    let result!: DocumentSaveResult;
    await act(async () => { result = await handlers.save(); });

    expect(prompt).not.toHaveBeenCalled();
    expect(saveSangDocument).toHaveBeenCalledTimes(1);
    const saved = saveSangDocument.mock.calls[0][0] as SangDocument;
    expect(saved.history).toHaveLength(0);
    expect(result).toMatchObject({ saved: true, versionCreated: false });
    expect(state()).toMatchObject({ count: 0, status: 'saved' });
  });

  it('keeps the version out of history when the file write fails', async () => {
    saveSangDocument.mockRejectedValueOnce(new Error('disk full'));
    let result!: DocumentSaveResult;
    await act(async () => { result = await handlers.createVersion(); });

    expect(prompt).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ saved: false, error: 'disk full' });
    expect(state()).toMatchObject({ count: 0, status: 'unsaved' });
    expect(state().error).toBe('disk full');
  });

  it('commits the version only after the file write succeeds', async () => {
    let result!: DocumentSaveResult;
    await act(async () => { result = await handlers.createVersion(); });

    expect(result).toMatchObject({ saved: true, versionCreated: true });
    const saved = saveSangDocument.mock.calls[0][0] as SangDocument;
    expect(saved.history).toHaveLength(1);
    expect(saved.history[0]).toMatchObject({ versionId: 1, note: '完成 第三章', creationType: 'manual' });
    expect(state()).toMatchObject({ count: 1, status: 'saved' });
  });

  it('carries the pending version into the save-as retry after a failed write', async () => {
    saveSangDocument.mockRejectedValueOnce(new Error('disk full')).mockResolvedValue('saved-as.sdc');
    confirm.mockResolvedValue(true);
    let result!: DocumentSaveResult;
    await act(async () => {
      result = await handlers.save(false, { createVersion: true, versionNote: '工具备份', creationType: 'tool' });
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(saveSangDocument).toHaveBeenCalledTimes(2);
    // 第二次是另存为：路径参数为 undefined，但版本条目必须还在。
    expect(saveSangDocument.mock.calls[1][1]).toBeUndefined();
    const savedAs = saveSangDocument.mock.calls[1][0] as SangDocument;
    expect(savedAs.history).toHaveLength(1);
    expect(savedAs.history[0]).toMatchObject({ versionId: 1, note: '工具备份', creationType: 'tool' });
    expect(result).toMatchObject({ saved: true, versionCreated: true, path: 'saved-as.sdc' });
    expect(state()).toMatchObject({ count: 1, status: 'saved', path: 'saved-as.sdc' });
  });

  it('does not claim a version when the note prompt is cancelled', async () => {
    prompt.mockResolvedValueOnce(null);
    let result!: DocumentSaveResult;
    await act(async () => { result = await handlers.createVersion(); });

    expect(result).toEqual({ saved: false });
    expect(saveSangDocument).not.toHaveBeenCalled();
    expect(state()).toMatchObject({ count: 0, status: expect.any(String) });
  });
});
