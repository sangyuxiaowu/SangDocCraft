import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_DOCUMENT_META } from '../data/defaultDocumentMeta';
import { getRegisteredThemes } from '../themes/themeRegistry';
import type { DocumentHistoryEntry, DocumentMeta, DocumentTheme } from '../types';
import { buildAiTools, DEFAULT_SYSTEM_PROMPT } from './aiAssistantService';
import { deleteAsset, putDocumentAsset, putLibraryAsset } from './imageRepository';
import { saveConversationImage } from './assetStorage';
import { createAiDocumentStorage } from './aiDocumentStorage';
import { createHistoryEntry } from './documentHistory';
import { createAiImageImporter } from '../components/ai/DocumentAssistant';
import { adaptAiTools } from './aiKitTools';

const defaultMeta: DocumentMeta = {
  ...DEFAULT_DOCUMENT_META,
  title: '测试文档',
  department: '测试部门',
};
const staticMetaContext = {
  getMeta: () => defaultMeta,
  onUpdateMeta: () => undefined,
};

describe('AI assistant setting tools', () => {
  it('creates one system snapshot only for first document edit in a new AI session', async () => {
    let snapshotCreated = false;
    let isNewSession = true;
    let history: DocumentHistoryEntry[] = [];
    const theme = structuredClone(getRegisteredThemes()[0]);
    let markdown = '# 标题\n正文';
    const tools = buildAiTools({
      markdown,
      getMeta: () => structuredClone(defaultMeta),
      getTheme: () => theme,
      onUpdateMeta: () => undefined,
      onUpdateTheme: () => undefined,
      onSetHistory: update => { history = typeof update === 'function' ? update(history) : update; },
      getAiSessionSnapshotState: () => ({ isNewSession, snapshotCreated }),
      markAiSessionSnapshotCreated: () => { snapshotCreated = true; },
      onStartDiffReview: session => { markdown = session.modifiedText; return Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }); },
      onCancelDiffReview: () => undefined,
    });
    const editTool = tools.find(tool => tool.definition.function.name === 'edit_markdown_content')!;

    await editTool.handler({ operations: [{ op: 'replace', content: '新正文', range: { startLine: 2, endLine: 2 } }] });
    await editTool.handler({ operations: [{ op: 'replace', content: '再次修改', range: { startLine: 2, endLine: 2 } }] });
    expect(history).toHaveLength(1);
    expect(history[0].creationType).toBe('system');

    isNewSession = false;
    snapshotCreated = false;
    await editTool.handler({ operations: [{ op: 'replace', content: '旧会话修改', range: { startLine: 2, endLine: 2 } }] });
    expect(history).toHaveLength(1);
  });

  it('does not mark a snapshot as created when the identical snapshot is already the last version', async () => {
    let snapshotCreated = false;
    const theme = structuredClone(getRegisteredThemes()[0]);
    let markdown = '# 标题\n正文';
    let history: DocumentHistoryEntry[] = [await createHistoryEntry(markdown, structuredClone(defaultMeta), theme, 'system', 1, 'AI 编辑前自动保存')];
    const tools = buildAiTools({
      markdown,
      getMeta: () => structuredClone(defaultMeta),
      getTheme: () => theme,
      onUpdateMeta: () => undefined,
      onUpdateTheme: () => undefined,
      onSetHistory: update => { history = typeof update === 'function' ? update(history) : update; },
      getHistory: () => history,
      getAiSessionSnapshotState: () => ({ isNewSession: true, snapshotCreated }),
      markAiSessionSnapshotCreated: () => { snapshotCreated = true; },
      onStartDiffReview: session => { markdown = session.modifiedText; return Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }); },
      onCancelDiffReview: () => undefined,
    });
    const editTool = tools.find(tool => tool.definition.function.name === 'edit_markdown_content')!;

    const result = await editTool.handler({ operations: [{ op: 'replace', content: '新正文', range: { startLine: 2, endLine: 2 } }] });

    expect(history).toHaveLength(1);
    expect(snapshotCreated).toBe(false);
    expect(result).not.toContain('AI 自动版本快照');
  });

  it('saves without a version by default and creates a tool version when versionNote is provided', async () => {
    const onSaveDocument = vi.fn(async (options?: { createVersion?: boolean }) => ({
      saved: true,
      versionCreated: options?.createVersion === true,
    }));
    const theme = structuredClone(getRegisteredThemes()[0]);
    const history: DocumentHistoryEntry[] = [{
      id: 'v1',
      versionId: 1,
      creationType: 'tool',
      reason: 'tool',
      note: '完成初稿',
      createdAt: '2026-11-28T10:00:00.000Z',
      contentHash: 'hash-v1',
      markdown: '# 初稿',
      meta: structuredClone(defaultMeta),
      theme,
    }];
    const tools = buildAiTools({
      markdown: '# 初稿',
      getMeta: () => structuredClone(defaultMeta),
      getTheme: () => theme,
      onUpdateMeta: () => undefined,
      onUpdateTheme: () => undefined,
      onSetHistory: () => undefined,
      getHistory: () => history,
      onSaveDocument,
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 0, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });

    const saveTool = tools.find(tool => tool.definition.function.name === 'save_document')!;
    await expect(saveTool.handler({})).resolves.toContain('"versionCreated": false');
    await expect(saveTool.handler({})).resolves.toContain('"saved": true');
    await expect(saveTool.handler({ versionNote: '完成第三章' })).resolves.toContain('"versionCreated": true');
    expect(onSaveDocument).toHaveBeenNthCalledWith(1, { createVersion: false, versionNote: undefined, creationType: 'tool' });
    expect(onSaveDocument).toHaveBeenNthCalledWith(2, { createVersion: false, versionNote: undefined, creationType: 'tool' });
    expect(onSaveDocument).toHaveBeenNthCalledWith(3, { createVersion: true, versionNote: '完成第三章', creationType: 'tool' });

    const versionsTool = tools.find(tool => tool.definition.function.name === 'get_document_versions')!;
    const result = JSON.parse(await versionsTool.handler({ limit: 20 })) as { total: number; versions: Array<{ creationType: string; note: string }> };
    expect(result.total).toBe(1);
    expect(result.versions[0].creationType).toBe('tool');
    expect(result.versions[0].note).toBe('完成初稿');
  });

  it('reports the real save outcome instead of claiming success', async () => {
    const theme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      markdown: '# 初稿',
      getMeta: () => structuredClone(defaultMeta),
      getTheme: () => theme,
      onUpdateMeta: () => undefined,
      onUpdateTheme: () => undefined,
      onSetHistory: () => undefined,
      onSaveDocument: async () => ({ saved: false, error: '拒绝访问。 (os error 5)' }),
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 0, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });
    const saveTool = tools.find(tool => tool.definition.function.name === 'save_document')!;
    const result = JSON.parse(await saveTool.handler({ versionNote: '完成第三章' })) as {
      success: boolean; saved: boolean; versionCreated: boolean; error: string;
    };
    expect(result.saved).toBe(false);
    expect(result.success).toBe(false);
    expect(result.versionCreated).toBe(false);
    expect(result.error).toContain('os error 5');
  });
  const createTools = (markdown: string, sessions: string[] = [], documentId?: string, onImportAiImage?: import('./aiAssistantService').AiToolContext['onImportAiImage']) => {
    let theme = structuredClone(getRegisteredThemes()[0]);
    let meta = structuredClone(defaultMeta);
    return buildAiTools({
      markdown,
      documentId,
      onImportAiImage,
      getMeta: () => meta,
      getTheme: () => theme,
      onUpdateTheme: update => { theme = typeof update === 'function' ? update(theme) : update; },
      onUpdateMeta: update => { meta = typeof update === 'function' ? update(meta) : update; },
      onSetHistory: () => undefined,
      onStartDiffReview: session => {
        sessions.push(session.modifiedText);
        return Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false });
      },
      onCancelDiffReview: () => undefined,
    });
  };

  it('exposes and updates all auxiliary document colors through AI tools', async () => {
    const tools = createTools('# Test');
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;
    const colors = {
      textSecondaryColor: '#123456',
      textMutedColor: '#234567',
      borderColor: '#345678',
      borderLightColor: '#456789',
    };
    const before = JSON.parse(await configTool.handler({ types: ['color', 'style'] }));
    const properties = styleTool.definition.function.parameters.properties as Record<string, unknown>;
    for (const field of Object.keys(colors)) {
      expect(properties[field]).toMatchObject({ type: 'string' });
    }

    await styleTool.handler(colors);
    const after = JSON.parse(await configTool.handler({ types: ['color', 'style'] }));
    expect(after.color).toEqual({ ...before.color, ...colors });
    expect(after.style).toEqual(before.style);
    for (const field of Object.keys(colors)) {
      expect(after.style).not.toHaveProperty(field);
    }

    await styleTool.handler({ textMutedColor: '#abcdef' });
    const partial = JSON.parse(await configTool.handler({ types: ['color'] }));
    expect(partial.color).toEqual({ ...after.color, textMutedColor: '#abcdef' });
  });

  it('returns effective defaults for cleared auxiliary colors', async () => {
    const tools = createTools('# Test');
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;
    await styleTool.handler({ textSecondaryColor: '', textMutedColor: '', borderColor: '', borderLightColor: '' });
    expect(JSON.parse(await configTool.handler({ types: ['color'] })).color).toMatchObject({
      textSecondaryColor: '#64748b',
      textMutedColor: '#94a3b8',
      borderColor: '#cbd5e1',
      borderLightColor: '#e2e8f0',
    });
  });

  it('returns document summary with meta but without Markdown content', async () => {
    const markdown = '# 项目概述\n正文\n\n## 背景说明\n细节';
    const tools = createTools(markdown);
    const summaryTool = tools.find(item => item.definition.function.name === 'get_document_summary');

    const summary = JSON.parse(await summaryTool!.handler({})) as Record<string, unknown>;

    expect(summary).toMatchObject({
      markdownLength: markdown.length,
      totalLines: 5,
      outline: [
        { level: 1, text: '项目概述', line: 1 },
        { level: 2, text: '背景说明', line: 4 },
      ],
      meta: { title: expect.any(String), department: expect.any(String) },
    });
    expect(summary).not.toHaveProperty('markdownPreview');
    expect(JSON.stringify(summary)).not.toContain('正文');
  });

  it('returns lightweight Markdown summary fields and meta', async () => {
    const tools = createTools('# 标题\n正文');
    const summaryTool = tools.find(item => item.definition.function.name === 'get_document_summary');

    expect(JSON.parse(await summaryTool!.handler({}))).toMatchObject({
      markdownLength: 7,
      totalLines: 2,
      outline: [{ level: 1, text: '标题', line: 1 }],
      meta: expect.any(Object),
    });
  });

  it('lists current document and library images without exposing binary data', async () => {
    const documentAsset = { id: 'doc-image', fileName: 'diagram.png', description: '架构图', mediaType: 'image/png', byteLength: 3, sha256: 'doc-hash', scope: 'document' as const, data: new Uint8Array([1, 2, 3]) };
    const libraryAsset = { ...documentAsset, id: 'library-image', fileName: 'logo.png', scope: 'library' as const };
    const otherAsset = { ...documentAsset, id: 'other-image' };
    await putDocumentAsset('ai-test-doc', documentAsset);
    await putDocumentAsset('ai-other-doc', otherAsset);
    await putLibraryAsset(libraryAsset);
    try {
      const tool = createTools('').find(item => item.definition.function.name === 'get_image_library')!;
      const scopedTool = createTools('', [], 'ai-test-doc').find(item => item.definition.function.name === 'get_image_library')!;
      const all = JSON.parse(await scopedTool.handler({}));

      expect(all).toEqual({ total: 2, assets: [
        { id: 'doc-image', fileName: 'diagram.png', description: '架构图', mediaType: 'image/png', byteLength: 3, scope: 'document', reference: '@images/doc-image' },
        { id: 'library-image', fileName: 'logo.png', description: '架构图', mediaType: 'image/png', byteLength: 3, scope: 'library', reference: '@library/library-image' },
      ] });
      expect(JSON.stringify(all)).not.toContain('data');
      expect(JSON.parse(await scopedTool.handler({ scope: 'library' })).assets).toHaveLength(1);
      expect(JSON.parse(await scopedTool.handler({ scope: 'document' })).assets).toHaveLength(1);
      expect(JSON.parse(await tool.handler({ scope: 'library' })).assets).toHaveLength(1);
      await expect(scopedTool.handler({ scope: 'invalid' })).rejects.toMatchObject({ kind: 'invalid_arguments' });
      await expect(tool.handler({ scope: 'document' })).rejects.toMatchObject({ kind: 'invalid_arguments' });
    } finally {
      await deleteAsset('ai-test-doc', documentAsset);
      await deleteAsset('ai-other-doc', otherAsset);
      await deleteAsset('ai-test-doc', libraryAsset);
    }
  });

  it('imports a conversation image with its description and returns a document reference', async () => {
    const onImportAiImage = vi.fn().mockResolvedValue({ id: 'img-123', fileName: 'generated.png', description: '架构图', reference: '@images/img-123' });
    const tool = createTools('', [], 'doc', onImportAiImage).find(item => item.definition.function.name === 'save_image')!;
    expect(JSON.parse(await tool.handler({ imageId: ' image-id ', description: ' 架构图 ' }))).toEqual({ id: 'img-123', fileName: 'generated.png', description: '架构图', reference: '@images/img-123' });
    expect(onImportAiImage).toHaveBeenCalledWith('image-id', '架构图');
    await expect(tool.handler({ imageId: '', description: '架构图' })).rejects.toMatchObject({ kind: 'invalid_arguments' });
    await expect(tool.handler({ imageId: 'image-id', description: ' ' })).rejects.toMatchObject({ kind: 'invalid_arguments' });
    await expect(createTools('').find(item => item.definition.function.name === 'save_image')!.handler({ imageId: 'image-id', description: '架构图' })).rejects.toMatchObject({ kind: 'system_failure' });
  });

  it('stores conversation images in the document and updates descriptions without changing references', async () => {
    const image = new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' });
    const signal = new AbortController().signal;
    const asset = await saveConversationImage('ai-image-import', image, '生成的架构图', signal);
    try {
      expect(asset).toMatchObject({ description: '生成的架构图', mediaType: 'image/png', scope: 'document' });
      expect([...asset.data]).toEqual([1, 2, 3]);
      const updated = await saveConversationImage('ai-image-import', image, '更新后的说明', signal);
      expect(updated.id).toBe(asset.id);
      const tool = createTools('', [], 'ai-image-import').find(item => item.definition.function.name === 'get_image_library')!;
      expect(JSON.parse(await tool.handler({ scope: 'document' })).assets).toContainEqual(expect.objectContaining({ id: asset.id, description: '更新后的说明', reference: `@images/${asset.id}` }));
      await expect(saveConversationImage('ai-image-import', new Blob([], { type: 'image/png' }), '空图片', signal)).rejects.toThrow('对话图片为空');
      const controller = new AbortController();
      controller.abort();
      await expect(saveConversationImage('ai-image-import', image, '说明', controller.signal)).rejects.toThrow();
    } finally {
      await deleteAsset('ai-image-import', asset);
    }
  });

  it('imports generated and background-removed images through the AI tool into document assets', async () => {
    const memory = createAiDocumentStorage(undefined, vi.fn());
    await memory.images.saveImage('session', 'generated', new Blob(['generated'], { type: 'image/png' }));
    await memory.images.saveImage('session', 'removed', new Blob(['removed'], { type: 'image/png' }));
    await memory.images.saveImage('other-session', 'private', new Blob(['private'], { type: 'image/png' }));
    const controller = new AbortController();
    const importer = createAiImageImporter(
      id => memory.images.loadImage('session', id),
      async (image, description, signal) => {
        const asset = await saveConversationImage('ai-pipeline-doc', image, description, signal);
        return { id: asset.id, fileName: asset.fileName, description: asset.description, reference: `@images/${asset.id}` };
      },
      controller.signal,
    );
    const runtime = createTools('', [], 'ai-pipeline-doc', importer).find(item => item.definition.function.name === 'save_image')!;
    const [tool] = adaptAiTools([runtime]);
    try {
      for (const [imageId, description] of [['generated', '生成图片'], ['removed', '抠图结果']]) {
        const result = await tool.execute({ imageId, description }, controller.signal) as { id: string; reference: string; description: string };
        expect(result).toMatchObject({ description, reference: `@images/${result.id}` });
      }
      const readTool = createTools('', [], 'ai-pipeline-doc').find(item => item.definition.function.name === 'get_image_library')!;
      expect(JSON.parse(await readTool.handler({ scope: 'document' })).assets.map((item: { description: string }) => item.description).sort()).toEqual(['抠图结果', '生成图片'].sort());
      await expect(tool.execute({ imageId: 'private', description: '不可访问' }, controller.signal)).rejects.toThrow('找不到该图片');
    } finally {
      const stored = JSON.parse(await createTools('', [], 'ai-pipeline-doc').find(item => item.definition.function.name === 'get_image_library')!.handler({ scope: 'document' })).assets;
      for (const item of stored) await deleteAsset('ai-pipeline-doc', item);
    }
  });

  it('reads Markdown by line range or complete heading section', async () => {
    const markdown = '# 项目概述\n概述正文\n## 背景说明\n背景正文\n### 子项\n子项正文\n## 指标\n指标正文';
    const tools = createTools(markdown);
    const contentTool = tools.find(item => item.definition.function.name === 'get_markdown_content');

    expect(JSON.parse(await contentTool!.handler({ offset: 2, limit: 2 }))).toMatchObject({
      startLine: 2,
      endLine: 3,
      totalLines: 8,
      content: '概述正文\n## 背景说明',
    });
    expect(JSON.parse(await contentTool!.handler({ heading: '背景说明', includeLineNumbers: true }))).toMatchObject({
      startLine: 3,
      endLine: 6,
      content: '3: ## 背景说明\n4: 背景正文\n5: ### 子项\n6: 子项正文',
    });
  });

  it('applies multiple Markdown operations in one review against the same baseline', async () => {
    const markdown = '# 标题\n第一行\n第二行';
    const sessions: string[] = [];
    const theme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown,
      getTheme: () => theme,
      onUpdateTheme: () => undefined,
      onSetHistory: () => undefined,
      onStartDiffReview: session => {
        sessions.push(session.modifiedText);
        return Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false });
      },
      onCancelDiffReview: () => undefined,
    });
    const editTool = tools.find(item => item.definition.function.name === 'edit_markdown_content')!;

    await editTool.handler({
      operations: [
        { op: 'replace', content: '替换一\n替换二', range: { startLine: 2, endLine: 2 } },
        { op: 'replace', content: '替换三', range: { startLine: 3, endLine: 3 } },
        { op: 'append', content: '追加行' },
      ],
    });

    expect(sessions).toEqual(['# 标题\n替换一\n替换二\n替换三\n追加行']);
    await expect(editTool.handler({ operations: [{ op: 'replace', content: '无范围' }] }))
      .rejects.toMatchObject({ kind: 'invalid_arguments' });
    await expect(editTool.handler({ operations: [
      { op: 'replace', content: 'A', range: { startLine: 2, endLine: 3 } },
      { op: 'replace', content: 'B', range: { startLine: 3, endLine: 3 } },
    ] })).rejects.toThrow('replace 区间不可重叠');
    await expect(editTool.handler({ operations: [
      { op: 'full', content: '# 新文档' },
      { op: 'append', content: '追加行' },
    ] })).rejects.toThrow('full 操作只能单独使用');
  });

  it('keeps a Markdown tool pending until its review finishes', async () => {
    let finishReview: (() => void) | undefined;
    const theme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown: '# 标题',
      getTheme: () => theme,
      onUpdateTheme: () => undefined,
      onSetHistory: () => undefined,
      onStartDiffReview: session => new Promise(resolve => {
        finishReview = () => resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false });
      }),
      onCancelDiffReview: () => undefined,
    });
    const editTool = tools.find(item => item.definition.function.name === 'edit_markdown_content')!;
    const result = editTool.handler({ operations: [{ op: 'append', content: '第一项' }] });
    const settled = vi.fn();
    void result.then(settled);

    await vi.waitFor(() => expect(finishReview).toBeDefined());
    expect(settled).not.toHaveBeenCalled();

    finishReview!();
    await expect(result).resolves.toContain('正文审查已完成');
  });

  it('requires unique exact replacement unless global replacement is explicit', async () => {
    const markdown = '# 标题\n重复文本\n中间\n重复文本';
    const sessions: string[] = [];
    const theme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown,
      getTheme: () => theme,
      onUpdateTheme: () => undefined,
      onSetHistory: () => undefined,
      onStartDiffReview: session => {
        sessions.push(session.modifiedText);
        return Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false });
      },
      onCancelDiffReview: () => undefined,
    });
    const replaceTool = tools.find(item => item.definition.function.name === 'replace_markdown_section')!;

    await expect(replaceTool.handler({ oldText: '重复文本', newText: '新文本' }))
      .rejects.toThrow('候选位置：第 2 行第 1 列；第 4 行第 1 列');
    await replaceTool.handler({ oldText: '重复文本', newText: '新文本', replaceAll: true });

    expect(sessions).toEqual(['# 标题\n新文本\n中间\n新文本']);
  });

  it('preserves all changes when multiple setting tools run in sequence', async () => {
    let theme: DocumentTheme = structuredClone(getRegisteredThemes()[0]);
    let meta = structuredClone(defaultMeta);
    let history: unknown[] = [];
    const tools = buildAiTools({
      markdown: '# Test',
      getMeta: () => meta,
      getTheme: () => theme,
      onUpdateTheme: update => {
        theme = typeof update === 'function' ? update(theme) : update;
      },
      onUpdateMeta: update => {
        meta = typeof update === 'function' ? update(meta) : update;
      },
      onSetHistory: update => {
        history = typeof update === 'function' ? update(history) : update;
      },
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });
    const run = async (name: string, args: Record<string, unknown>) => {
      const tool = tools.find(item => item.definition.function.name === name);
      expect(tool).toBeDefined();
      await tool!.handler(args);
    };

    await run('update_document_meta', {
      title: '企业级云原生中台系统架构设计说明书',
      organization: 'Sang科技有限公司',
      version: 'v1.2.0',
      logoUrl: '@images/img-logo-test',
      logoHeight: 56,
      coverListColumns: 2,
    });
    await run('update_document_style', {
      primaryColor: '#0b2545',
      lineHeight: 1.8,
      h1PageBreak: true,
      latinFontFamily: 'Arial',
      paginationMode: 'manual',
      bulletStyle: 'arrow',
      headingFonts: { h1: { fontSize: 30, marginBefore: 44 } },
      imageConfig: { borderStyle: 'card', captionAlign: 'left' },
      tableCaptionConfig: { captionPosition: 'bottom', numberPrefix: '表格 ' },
    });
    await run('update_header_footer_config', {
      headerLeftText: 'Sang科技有限公司 · 技术交付文档',
      headerLineStyle: 'double',
      headerHideOnCover: false,
      headerLogoOpacity: 0.6,
      footerLeftText: 'DOC-ARCH-2026-018 · v1.2.0',
      footerCenterText: '内部评审',
      footerHideOnCover: false,
    });
    await run('update_toc_config', {
      maxDepth: 3,
      headingNumbering: 'decimal',
      titleCenter: true,
      titleStyle: 'minimal',
      showPageNumbers: false,
      titleOnEveryPage: true,
      titleFont: { fontSize: 26, bold: false, marginAfter: 18, unknownField: 'ignored' },
      levelStyles: [{ fontSize: 15 }, undefined, { bold: true, paddingLeft: 48 }],
    });

    expect(meta.title).toBe('企业级云原生中台系统架构设计说明书');
    expect(meta.organization).toBe('Sang科技有限公司');
    expect(theme).not.toHaveProperty('meta');
    expect(theme.cover).toMatchObject({ logoUrl: '@images/img-logo-test', logoHeight: 56, coverListColumns: 2 });
    expect(theme.style).toMatchObject({
      primaryColor: '#0b2545',
      lineHeight: 1.8,
      h1PageBreak: true,
      latinFontFamily: 'Arial',
      paginationMode: 'manual',
      bulletStyle: 'arrow',
      headingFonts: { h1: { fontSize: 30, marginBefore: 44 } },
      imageConfig: { borderStyle: 'card', captionAlign: 'left' },
      tableCaptionConfig: { captionPosition: 'bottom', numberPrefix: '表格 ' },
    });
    expect(theme.header).toMatchObject({
      leftText: 'Sang科技有限公司 · 技术交付文档',
      lineStyle: 'double',
      hideOnCover: false,
      logoOpacity: 0.6,
    });
    expect(theme.footer).toMatchObject({
      leftText: 'DOC-ARCH-2026-018 · v1.2.0',
      centerText: '内部评审',
      hideOnCover: false,
    });
    expect(theme.toc).toMatchObject({
      maxDepth: 3,
      headingNumbering: 'decimal',
      titleCenter: true,
      titleStyle: 'minimal',
      showPageNumbers: false,
      titleOnEveryPage: true,
      titleFont: { fontFamily: 'inherit', fontSize: 26, bold: false, marginBefore: 0, marginAfter: 18 },
      levelStyles: [
        { fontSize: 15, bold: true, paddingLeft: 0 },
        { fontSize: 13, paddingLeft: 20 },
        { fontSize: 12, bold: true, paddingLeft: 48 },
        { fontSize: 12, paddingLeft: 54 },
      ],
    });

    const configTool = tools.find(item => item.definition.function.name === 'get_document_config');
    const config = JSON.parse(await configTool!.handler({ types: ['meta', 'cover', 'color', 'style'] })) as Record<string, unknown>;
    expect(config).toMatchObject({
      meta: { title: '企业级云原生中台系统架构设计说明书', organization: 'Sang科技有限公司' },
      cover: { logoUrl: '@images/img-logo-test', logoHeight: 56, coverListColumns: 2 },
      color: { primaryColor: '#0b2545' },
      style: { lineHeight: 1.8, latinFontFamily: 'Arial', paginationMode: 'manual' },
    });

    const tocTool = tools.find(item => item.definition.function.name === 'update_toc_config');
    const tocProperties = tocTool!.definition.function.parameters.properties as Record<string, unknown>;
    expect(tocProperties).toHaveProperty('titleCenter');
    expect(tocProperties).toHaveProperty('titleStyle');
    expect(tocProperties).toHaveProperty('showPageNumbers');
    expect(tocProperties).toHaveProperty('titleFont');
    expect(tocProperties).toHaveProperty('levelStyles');
  });

  it('returns success after the requested watermark fields match', async () => {
    const tools = createTools('# Test');
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;

    const result = await styleTool.handler({
      watermark: {
        show: true,
        type: 'text',
        text: '机密资料',
        fontSize: 40,
        color: '#dc2626',
        opacity: 0.11,
        rotate: 45,
        layout: 'repeat',
        repeatGap: 155,
        hideOnCover: false,
      },
    });

    expect(result).toBe('更新成功');
  });

  it('returns success after requested header fields match', async () => {
    const tools = createTools('# Test');
    const headerFooterTool = tools.find(item => item.definition.function.name === 'update_header_footer_config')!;

    await expect(headerFooterTool.handler({ headerLeftText: '内部资料' }))
      .resolves.toBe('更新成功');
  });

  it('updates and reads partial page margins and validates their range', async () => {
    const tools = createTools('# Test');
    const pageLayoutTool = tools.find(item => item.definition.function.name === 'update_page_layout_config')!;
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;

    await expect(pageLayoutTool.handler({
      margins: { top: 10, left: 18 },
      showSafeMarginGuides: true,
      ignored: true,
    })).resolves.toBe('更新成功');
    expect(JSON.parse(await configTool.handler({ types: ['pageLayout'] }))).toEqual({
      pageLayout: {
        margins: { top: 10, right: 15, bottom: 20, left: 18 },
        showSafeMarginGuides: true,
      },
    });
    await expect(pageLayoutTool.handler({ margins: { right: 51 } })).rejects.toThrow('right 不能大于 50');

    const properties = pageLayoutTool.definition.function.parameters.properties as Record<string, any>;
    expect(properties.margins.properties.top).toMatchObject({ type: 'number', minimum: 0, maximum: 50 });
    expect(properties.showSafeMarginGuides.type).toBe('boolean');
  });

  it('reports success for partial TOC updates and ignores fields that were not requested', async () => {
    const tools = createTools('# Test');
    const tocTool = tools.find(item => item.definition.function.name === 'update_toc_config')!;

    await expect(tocTool.handler({
      levelStyles: [{ fontSize: 15 }, undefined, { bold: true, paddingLeft: 48 }],
      titleFont: { fontSize: 26, unknownFontField: 'ignored' },
      unknownTopLevelField: 'ignored',
    })).resolves.toBe('更新成功');
  });

  it('snapshots the latest theme and skips history when Markdown is unchanged', async () => {
    let theme: DocumentTheme = structuredClone(getRegisteredThemes()[0]);
    let history: DocumentHistoryEntry[] = [];
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown: '# 标题\n正文',
      getTheme: () => theme,
      onUpdateTheme: update => { theme = typeof update === 'function' ? update(theme) : update; },
      onSetHistory: update => { history = typeof update === 'function' ? update(history) : update; },
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;
    const editTool = tools.find(item => item.definition.function.name === 'edit_markdown_content')!;

    await expect(editTool.handler({ operations: [{ op: 'replace', content: '正文', range: { startLine: 2, endLine: 2 } }] }))
      .resolves.toBe('正文内容与原文档完全一致，无需进行变更。');
    expect(history).toEqual([]);

    await styleTool.handler({ primaryColor: '#0b2545' });
    await editTool.handler({ operations: [{ op: 'replace', content: '改写后的正文', range: { startLine: 2, endLine: 2 } }] });

    expect(history).toHaveLength(1);
    expect(history[0].creationType).toBe('system');
    expect(history[0].reason).toBe('system');
    expect(history[0].note).toBe('AI 编辑前自动保存');
    expect(history[0].versionId).toBe(1);
    expect(history[0].theme.style.primaryColor).toBe('#0b2545');
    expect(history[0].markdown).toBe('# 标题\n正文');
  });

  it('returns selected document config sections and supports all', async () => {
    const tools = createTools('# 标题');
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;
    const config = JSON.parse(await configTool.handler({ types: ['all'] })) as Record<string, unknown>;
    const style = config.style as Record<string, unknown>;

    expect(config).toMatchObject({
      meta: { title: expect.any(String), department: expect.any(String) },
      cover: { showCover: expect.any(Boolean), coverStyle: expect.any(String) },
      header: { show: expect.any(Boolean), lineStyle: expect.any(String) },
      footer: { show: expect.any(Boolean), pageNumberFormat: expect.any(String) },
      pageLayout: { margins: { top: expect.any(Number), left: expect.any(Number) }, showSafeMarginGuides: expect.any(Boolean) },
      toc: { maxDepth: expect.any(Number), levelStyles: expect.any(Array) },
      color: {
        primaryColor: expect.any(String),
        accentColor: expect.any(String),
        textColor: expect.any(String),
      },
      watermark: null,
    });
    expect(style).toMatchObject({ fontFamily: expect.any(String), fontSize: expect.any(Number), h1Style: expect.any(String) });
    expect(style).not.toHaveProperty('primaryColor');
    expect(style).not.toHaveProperty('watermark');
    expect(config).not.toHaveProperty('title');
    expect(config).not.toHaveProperty('primaryColor');

    const selected = JSON.parse(await configTool.handler({ types: ['meta', 'watermark'] })) as Record<string, unknown>;
    expect(selected).toEqual({ meta: expect.any(Object), watermark: null });
  });

  it('reads and updates the document Mermaid theme and custom colors', async () => {
    const tools = createTools('# 标题');
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;

    expect(JSON.parse(await configTool.handler({ types: ['mermaid'] }))).toMatchObject({
      mermaid: { theme: 'neutral', customColors: { primaryColor: expect.any(String) } },
    });
    expect(await styleTool.handler({ mermaid: { theme: 'custom', customColors: { primaryColor: '#123456' } } }))
      .toBe('更新成功');
    expect(JSON.parse(await configTool.handler({ types: ['mermaid'] }))).toMatchObject({
      mermaid: { theme: 'custom', customColors: { primaryColor: '#123456', lineColor: expect.any(String) } },
    });
    const properties = styleTool.definition.function.parameters.properties as Record<string, Record<string, unknown>>;
    expect(properties.mermaid).toMatchObject({
      properties: { theme: { enum: ['neutral', 'default', 'dark', 'forest', 'base', 'custom'] } },
    });
  });

  it('validates Mermaid arguments and preserves colors during partial updates', async () => {
    const tools = createTools('# 标题');
    const configTool = tools.find(item => item.definition.function.name === 'get_document_config')!;
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;
    const before = JSON.parse(await configTool.handler({ types: ['mermaid'] })).mermaid;

    await expect(styleTool.handler({ mermaid: { theme: 'auto' } })).rejects.toThrow('可选值');
    await expect(styleTool.handler({ mermaid: { customColors: { primaryColor: 'not-a-color' } } }))
      .rejects.toThrow('primaryColor');
    expect(JSON.parse(await configTool.handler({ types: ['mermaid'] })).mermaid).toEqual(before);

    await expect(styleTool.handler({ mermaid: { theme: 'custom', ignored: true, customColors: { lineColor: '#123abc', ignored: 'bad' } } }))
      .resolves.toBe('更新成功');
    const updated = JSON.parse(await configTool.handler({ types: ['mermaid'] })).mermaid;
    expect(updated).toMatchObject({ theme: 'custom', customColors: { primaryColor: before.customColors.primaryColor, lineColor: '#123abc' } });
    expect(updated).not.toHaveProperty('ignored');
    expect(updated.customColors).not.toHaveProperty('ignored');
    await styleTool.handler({ fontSize: 15 });
    expect(JSON.parse(await configTool.handler({ types: ['mermaid'] })).mermaid).toEqual(updated);

    const properties = styleTool.definition.function.parameters.properties as Record<string, unknown>;
    expect(properties.mermaid).toMatchObject({
      properties: { customColors: { properties: { primaryColor: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } } } },
    });
  });

  it('reviews a batch once against the original text without cascading replacements', async () => {
    const sessions: string[] = [];
    const tool = createTools('甲乙\n中间\n甲丙', sessions)
      .find(item => item.definition.function.name === 'replace_markdown_section')!;
    await tool.handler({ replacements: [
      { oldText: '乙', newText: '$$' },
      { oldText: '甲', newText: '乙', replaceAll: true },
      { oldText: '丙', newText: '' },
    ] });
    expect(sessions).toEqual(['乙$$\n中间\n乙']);
  });

  it('rejects the entire replacement batch before review if any match fails or overlaps', async () => {
    const sessions: string[] = [];
    const tool = createTools('甲乙甲', sessions)
      .find(item => item.definition.function.name === 'replace_markdown_section')!;
    const first = { oldText: '甲乙', newText: '丙' };
    for (const oldText of ['丙', '甲', '乙甲']) {
      await expect(tool.handler({ replacements: [first, { oldText, newText: '丁' }] })).rejects.toThrow('replacements[1]');
    }
    await expect(tool.handler({ ...first, replacements: [first] })).rejects.toThrow('混用');
    await expect(tool.handler({ replacements: [] })).rejects.toThrow('非空数组');
    expect(sessions).toEqual([]);
  });

  it('supports regex replacement with capture groups when useRegex is set', async () => {
    const markdown = '# 标题\n版本 v1.0.0 于 2026-01-01 发布\n版本 v2.3.1 于 2026-05-20 发布';
    const sessions: string[] = [];
    const replaceTool = createTools(markdown, sessions)
      .find(item => item.definition.function.name === 'replace_markdown_section')!;

    await expect(replaceTool.handler({ oldText: 'v\\d+\\.\\d+\\.\\d+', newText: 'v9.9.9', useRegex: true }))
      .rejects.toThrow('匹配到 2 处');
    expect(sessions).toEqual([]);

    await replaceTool.handler({
      oldText: '版本 (v\\d+\\.\\d+\\.\\d+)',
      newText: '版本 $1（已归档）',
      useRegex: true,
      replaceAll: true,
    });
    expect(sessions).toEqual(['# 标题\n版本 v1.0.0（已归档） 于 2026-01-01 发布\n版本 v2.3.1（已归档） 于 2026-05-20 发布']);

    await expect(replaceTool.handler({ oldText: '([', newText: 'x', useRegex: true }))
      .rejects.toThrow('不是合法的正则表达式');
    await expect(replaceTool.handler({ oldText: 'x*', newText: 'y', useRegex: true }))
      .rejects.toThrow('不能匹配空字符串');
  });

  it('keeps dollar signs literal in plain text replacement', async () => {
    const sessions: string[] = [];
    const replaceTool = createTools('# 标题\nE = mc^2', sessions)
      .find(item => item.definition.function.name === 'replace_markdown_section')!;

    await replaceTool.handler({ oldText: 'E = mc^2', newText: '$$\nE = mc^2\n$$\n' });

    expect(sessions).toEqual(['# 标题\n$$\nE = mc^2\n$$\n']);
  });

  it('applies theme updates on top of the latest theme instead of a stale snapshot', async () => {
    let theme: DocumentTheme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown: '# Test',
      getTheme: () => theme,
      onUpdateTheme: update => { theme = typeof update === 'function' ? update(theme) : update; },
      onSetHistory: () => undefined,
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;

    // 模拟用户在 AI 本轮进行中手动改了水印：工具必须以实时主题为基线，不能把它覆盖回旧值。
    theme = {
      ...theme,
      style: {
        ...theme.style,
        watermark: {
          show: true, type: 'text', text: '用户手改', fontSize: 40, color: '#dc2626',
          opacity: 0.1, rotate: 45, layout: 'repeat', repeatGap: 120, hideOnCover: false,
        },
      },
    };

    await expect(styleTool.handler({ lineHeight: 1.9 })).resolves.toBe('更新成功');
    expect(theme.style.lineHeight).toBe(1.9);
    expect(theme.style.watermark?.text).toBe('用户手改');
  });

  it('validates enum values and numeric ranges declared in the field spec', async () => {
    const tools = createTools('# Test');
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;
    const headerFooterTool = tools.find(item => item.definition.function.name === 'update_header_footer_config')!;

    await expect(styleTool.handler({ h1Style: 'underlined' }))
      .rejects.toThrow('可选值：underline、accent-block、badge、minimal');
    await expect(styleTool.handler({ fontSize: -2 })).rejects.toThrow('fontSize 不能小于 1');
    await expect(styleTool.handler({ watermark: { opacity: 1.5 } })).rejects.toThrow('opacity 不能大于 1');
    await expect(headerFooterTool.handler({ headerLogoOpacity: 2 })).rejects.toThrow('headerLogoOpacity 不能大于 1');
    await expect(styleTool.handler({ lineHeight: 1.7 })).resolves.toBe('更新成功');

    // schema 与校验同源：枚举与范围会同时出现在下发给模型的 parameters 里
    const styleProperties = styleTool.definition.function.parameters.properties as Record<string, Record<string, unknown>>;
    expect(styleProperties.h1Style).toMatchObject({ type: 'string', enum: ['underline', 'accent-block', 'badge', 'minimal'] });
    expect(styleProperties.lineHeight).toMatchObject({ type: 'number', minimum: 0.5, maximum: 5 });
    expect(styleProperties.watermark).toMatchObject({
      type: 'object',
      properties: { opacity: { type: 'number', minimum: 0, maximum: 1 } },
    });
  });

  it('drops unknown keys of nested config objects instead of persisting them', async () => {
    let theme: DocumentTheme = structuredClone(getRegisteredThemes()[0]);
    const tools = buildAiTools({
      ...staticMetaContext,
      markdown: '# Test',
      getTheme: () => theme,
      onUpdateTheme: update => { theme = typeof update === 'function' ? update(theme) : update; },
      onSetHistory: () => undefined,
      onStartDiffReview: session => Promise.resolve({ markdown: session.modifiedText, acceptedCount: 1, rejectedCount: 0, cancelled: false }),
      onCancelDiffReview: () => undefined,
    });
    const styleTool = tools.find(item => item.definition.function.name === 'update_document_style')!;

    await expect(styleTool.handler({
      watermark: { show: true, text: '机密', opacity: 0.2, typoField: 'should-be-dropped' },
    })).resolves.toBe('更新成功');

    expect(theme.style.watermark).toMatchObject({ show: true, text: '机密', opacity: 0.2 });
    expect(theme.style.watermark).not.toHaveProperty('typoField');
  });

  it('reports invalid enum values instead of a misleading incomplete update', async () => {
    const tools = createTools('# Test');
    const tocTool = tools.find(item => item.definition.function.name === 'update_toc_config')!;

    // 旧实现把 '' 当成「未提供」而不写入，却仍参与校验，最终报出误导性的「更新未完成」
    await expect(tocTool.handler({ titleStyle: '' })).rejects.toThrow('titleStyle 取值非法');
    await expect(tocTool.handler({ title: '' })).resolves.toBe('更新成功');
  });
});