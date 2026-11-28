import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { DocumentAsset, DocumentHistoryCreationType, DocumentHistoryEntry, DocumentMeta, DocumentTheme, SangDocument } from '../types';
import { modal } from '../utils/modalDialog';
import { listChatSessions } from '../utils/imageRepository';
import { collectImageReferences } from '../utils/imageReferences';
import { downloadSangDocument, ensureFilePermission, getDocumentSaveErrorMessage, pickBrowserSaveFile, saveSangDocument, writeBrowserDocument } from '../utils/documentFileOperations';
import { rememberBrowserFile, type BrowserDocumentFile } from '../utils/browserDocumentStore';
import { appendUniqueHistory, createHistoryEntry, getNextVersionId } from '../utils/documentHistory';
import { deleteDraft, saveDraft, markDraftSaved, CURRENT_DRAFT_FORMAT_VERSION } from '../utils/draftStore';
import { addRecentDocument, type RecentDocumentItem } from '../utils/recentDocumentsStore';
import { isTauriEnvironment } from '../utils/tauriHelper';
import { type AiDocumentData } from '../utils/aiDocumentStorage';

export interface DocumentSaveOptions {
  createVersion?: boolean;
  versionNote?: string;
  creationType?: DocumentHistoryCreationType;
}

export interface DocumentSaveResult {
  /** 是否真的把内容写进了 .sdc / 浏览器文件 / 草稿 */
  saved: boolean;
  /** 实际写入的目标：桌面端是文件路径，浏览器端是文件句柄 id */
  path?: string;
  error?: string;
  versionCreated?: boolean;
}

interface DocumentPersistenceOptions {
  hasActiveDocument: boolean;
  documentId: string;
  documentCreatedAt: string;
  documentPath?: string;
  browserFile?: BrowserDocumentFile;
  isDocumentDirty: boolean;
  history: DocumentHistoryEntry[];
  markdown: string;
  meta: DocumentMeta;
  theme: DocumentTheme;
  assets: DocumentAsset[];
  setDocumentPath: Dispatch<SetStateAction<string | undefined>>;
  setBrowserFile: Dispatch<SetStateAction<BrowserDocumentFile | undefined>>;
  setHistory: Dispatch<SetStateAction<DocumentHistoryEntry[]>>;
  setIsDocumentDirty: Dispatch<SetStateAction<boolean>>;
  setRecentDocuments: Dispatch<SetStateAction<RecentDocumentItem[]>>;
  refreshUnsavedDrafts: () => Promise<void>;
  aiRevision: number;
  aiBusy: boolean;
  getAiDocumentData: (documentId: string) => Promise<AiDocumentData>;
}

export function useDocumentPersistence({
  hasActiveDocument, documentId, documentCreatedAt, documentPath, browserFile, isDocumentDirty,
  history, markdown, meta, theme, assets, setDocumentPath, setBrowserFile, setHistory,
  setIsDocumentDirty, setRecentDocuments, refreshUnsavedDrafts, aiRevision, aiBusy, getAiDocumentData,
}: DocumentPersistenceOptions) {
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const saveDocumentHandlerRef = useRef<(saveAs?: boolean, saveOptions?: DocumentSaveOptions) => Promise<DocumentSaveResult>>(async () => ({ saved: false }));
  const currentSaveSnapshotRef = useRef({ documentId, markdown, meta, theme, history, assets, aiRevision });
  currentSaveSnapshotRef.current = { documentId, markdown, meta, theme, history, assets, aiRevision };
  const getSaveSnapshot = (savedHistory = history) => ({ documentId, markdown, meta, theme, history: savedHistory, assets, aiRevision });
  const activeSaveSnapshotRef = useRef<ReturnType<typeof getSaveSnapshot> | null>(null);
  const pendingSaveWriteRef = useRef(Promise.resolve());
  const closingDocumentRef = useRef(false);
  const queueSaveWrite = <T,>(write: () => Promise<T>): Promise<T> => {
    const result = pendingSaveWriteRef.current.then(write, write);
    pendingSaveWriteRef.current = result.then(() => {}, () => {});
    return result;
  };
  const isCurrentSave = (snapshot: ReturnType<typeof getSaveSnapshot>) => {
    const current = currentSaveSnapshotRef.current;
    return !closingDocumentRef.current && current.documentId === snapshot.documentId && current.markdown === snapshot.markdown
      && current.meta === snapshot.meta && current.theme === snapshot.theme && current.history === snapshot.history
      && current.assets === snapshot.assets && current.aiRevision === snapshot.aiRevision;
  };
  /**
   * 保存过程中自己会追加版本并 setHistory，history 的引用必然变新；
   * 因此判断“文档本身是否已切换/内容是否过期”只看文档身份与内容，不比较 history。
   */
  const isSameDocumentState = (snapshot: ReturnType<typeof getSaveSnapshot>) => {
    const current = currentSaveSnapshotRef.current;
    return !closingDocumentRef.current && current.documentId === snapshot.documentId
      && current.markdown === snapshot.markdown && current.meta === snapshot.meta && current.theme === snapshot.theme
      && current.assets === snapshot.assets && current.aiRevision === snapshot.aiRevision;
  };
  const finishSave = (snapshot: ReturnType<typeof getSaveSnapshot>) => {
    if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) setSaveError(null);
    if (!isCurrentSave(snapshot)) {
      if (activeSaveSnapshotRef.current === snapshot && currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
        setSaveStatus('unsaved');
      }
      return;
    }
    setIsDocumentDirty(false);
    setSaveStatus('saved');
    setLastSavedAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
  };
  /**
   * 版本必须在写盘成功之后才提交到内存历史：写盘失败或用户取消另存为时，
   * 不能留下一条文件里并不存在的版本记录。
   * 同时镜像 history，避免 setHistory 尚未重渲染时 finishSave 把成功保存误判为过期。
   */
  const commitHistory = (nextHistory: DocumentHistoryEntry[]) => {
    setHistory(nextHistory);
    currentSaveSnapshotRef.current = { ...currentSaveSnapshotRef.current, history: nextHistory };
  };

  useEffect(() => {
    closingDocumentRef.current = false;
    setSaveStatus('saved');
    setSaveError(null);
    setLastSavedAt(null);
  }, [documentId]);

  const buildCurrentDocument = async (documentHistory = history): Promise<SangDocument> => {
    const references = collectImageReferences(markdown, theme);
    const packageAssets = assets.filter((asset) => asset.scope === 'document' || references.has(`@library/${asset.id}`));
    return {
      id: documentId,
      title: meta.title.trim() || '未命名文档',
      createdAt: documentCreatedAt,
      modifiedAt: new Date().toISOString(),
      markdown,
      meta,
      theme,
      history: documentHistory,
      chatSessions: await listChatSessions(documentId),
      aiData: await getAiDocumentData(documentId),
      assets: packageAssets,
    };
  };

  /**
   * 普通保存：只把当前内容写进文件/草稿，不弹备注框、不动版本历史。
   * 需要留版本时走 `handleCreateVersion` 或由调用方显式传入 `createVersion`。
   */
  const handleSaveDocument = async (saveAs = false, saveOptions?: DocumentSaveOptions): Promise<DocumentSaveResult> => {
    setSaveStatus('saving');
    let snapshot = getSaveSnapshot();
    activeSaveSnapshotRef.current = snapshot;
    try {
      const browserHandle = !isTauriEnvironment()
        ? saveAs ? await pickBrowserSaveFile(meta.title) : browserFile?.handle
        : undefined;
      if (!isTauriEnvironment() && saveAs && !browserHandle) {
        setSaveStatus(isDocumentDirty ? 'unsaved' : 'saved');
        return { saved: false };
      }
      if (browserHandle) await ensureFilePermission(browserHandle, 'readwrite');
      let nextHistory = history;
      let versionCreated = false;

      if (saveOptions?.createVersion === true) {
        // 只算出候选条目，先不写进 state：写盘失败时不能留下未保存的版本。
        const candidate = appendUniqueHistory(history, await createHistoryEntry(
          markdown, meta, theme,
          saveOptions.creationType ?? 'tool',
          getNextVersionId(history),
          saveOptions.versionNote?.trim() || undefined,
        ));
        if (candidate !== history) {
          nextHistory = candidate;
          versionCreated = true;
        }
      }
      if (!isSameDocumentState(snapshot)) {
        finishSave(snapshot);
        return { saved: false };
      }
      snapshot = getSaveSnapshot(nextHistory);
      activeSaveSnapshotRef.current = snapshot;
      if (browserHandle) {
        await queueSaveWrite(async () => writeBrowserDocument(await buildCurrentDocument(nextHistory), browserHandle));
        const savedFile = await rememberBrowserFile(browserHandle);
        if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return { saved: true, versionCreated };
        if (versionCreated) commitHistory(nextHistory);
        setBrowserFile(savedFile);
        finishSave(snapshot);
        if (isCurrentSave(snapshot)) await queueSaveWrite(() => deleteDraft(documentId));
        setRecentDocuments(addRecentDocument({
          title: meta.title || '未命名文档', fileHandleId: savedFile.id, fileName: browserHandle.name,
        }));
        await refreshUnsavedDrafts();
        return { saved: true, path: savedFile.id, versionCreated };
      }
      if (!isTauriEnvironment()) {
        // Web 模式：仅保存内容至本地数据库 (IndexedDB 草稿)，不触发文件下载（导出时才会下载）
        await queueSaveWrite(async () => saveDraft({
          formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
          documentId,
          createdAt: documentCreatedAt,
          updatedAt: new Date().toISOString(),
          path: undefined,
          markdown,
          meta,
          theme,
          history: nextHistory,
          aiData: await getAiDocumentData(documentId),
          savedToSdc: false,
        }));
        if (versionCreated) commitHistory(nextHistory);
        finishSave(snapshot);
        if (isCurrentSave(snapshot)) await refreshUnsavedDrafts();
        return { saved: true, versionCreated };
      }
      const savedPath = await queueSaveWrite(async () => saveSangDocument(await buildCurrentDocument(nextHistory), saveAs ? undefined : documentPath));
      if (!savedPath) {
        setSaveStatus(isDocumentDirty ? 'unsaved' : 'saved');
        return { saved: false };
      }
      if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return { saved: true, versionCreated };
      setDocumentPath(savedPath);
      if (versionCreated) commitHistory(nextHistory);
      finishSave(snapshot);
      if (isCurrentSave(snapshot)) await queueSaveWrite(() => deleteDraft(documentId));
      const updated = addRecentDocument({
        title: meta.title || '未命名文档',
        path: savedPath,
      });
      setRecentDocuments(updated);
      return { saved: true, path: savedPath, versionCreated };
    } catch (error) {
      if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return { saved: false };
      setSaveStatus('unsaved');
      const message = getDocumentSaveErrorMessage(error);
      setSaveError(message);
      const shouldSaveAs = await modal.confirm({
        title: '保存文档失败',
        message: `${message}\n\n当前修改尚未保存，仍保留在应用中。${documentPath ? `\n文件：${documentPath}` : ''}`,
        confirmText: '另存为',
        cancelText: '稍后处理',
        variant: 'warning',
      });
      if (shouldSaveAs && currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
        // 另存为是原保存的替代路径：要把原来的 saveOptions(尤其是 createVersion/versionNote)带过去，
        // 否则工具带备注保存失败后另存为，文件是存下来了，但版本没建。
        return await saveDocumentHandlerRef.current(true, saveOptions);
      }
      return { saved: false, error: message };
    }
  };
  saveDocumentHandlerRef.current = handleSaveDocument;

  /**
   * 仅在版本管理界面显式触发：先问备注，再保存，且写盘成功后才提交这条版本。
   * 普通保存（顶栏保存 / Ctrl+S / 另存为）不经过这里，也不会弹任何备注框。
   */
  const handleCreateVersion = async (): Promise<DocumentSaveResult> => {
    const note = await modal.prompt({
      title: `保存文档版本 ${getNextVersionId(history)}`,
      message: '可填写版本备注；备注可以留空。',
      confirmText: '保存版本',
      cancelText: '取消',
    });
    if (note === null) return { saved: false };
    return handleSaveDocument(false, {
      createVersion: true,
      versionNote: note.trim() || undefined,
      creationType: 'manual',
    });
  };

  const handleExportSdc = async () => {
    const snapshot = getSaveSnapshot();
    try {
      const doc = await buildCurrentDocument();
      downloadSangDocument(doc);
      if (!isTauriEnvironment() && !browserFile && isCurrentSave(snapshot)) {
        // Web 模式：已下载保存为 sdc，无需再保留为未保存草稿
        await queueSaveWrite(() => isCurrentSave(snapshot) ? markDraftSaved(documentId, true) : Promise.resolve());
        if (isCurrentSave(snapshot)) setIsDocumentDirty(false);
        await refreshUnsavedDrafts();
      }
    } catch (error) {
      await modal.alert({
        title: '导出 .sdc 失败',
        message: error instanceof Error ? error.message : '导出失败',
        type: 'error',
      });
    }
  };

  const prepareCloseDocument = async () => {
    closingDocumentRef.current = true;
    try {
      if (isDocumentDirty || saveError || (!documentPath && !browserFile)) {
        await queueSaveWrite(async () => saveDraft({
          formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
          documentId,
          createdAt: documentCreatedAt,
          updatedAt: new Date().toISOString(),
          path: documentPath,
          markdown,
          meta,
          theme,
          history,
          aiData: await getAiDocumentData(documentId),
          savedToSdc: false,
        }));
      } else {
        await pendingSaveWriteRef.current;
      }
    } catch (error) {
      closingDocumentRef.current = false;
      throw error;
    }
  };

  useEffect(() => {
    if (!hasActiveDocument || aiBusy) return;
    const timer = window.setTimeout(() => {
      if (closingDocumentRef.current || !isDocumentDirty) return;
      const snapshot = getSaveSnapshot();
      activeSaveSnapshotRef.current = snapshot;
      setSaveStatus('saving');
      if ((isTauriEnvironment() && documentPath) || browserFile) {
        void queueSaveWrite(async () => {
          if (browserFile) {
            await ensureFilePermission(browserFile.handle, 'readwrite', false);
            await writeBrowserDocument(await buildCurrentDocument(), browserFile.handle);
            return true;
          }
          return saveSangDocument(await buildCurrentDocument(), documentPath);
        }).then((saved) => {
          if (saved) {
            finishSave(snapshot);
            if (isCurrentSave(snapshot)) void queueSaveWrite(() => deleteDraft(documentId));
          }
        }).catch((error) => {
          if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
            setSaveStatus('unsaved');
            setSaveError(getDocumentSaveErrorMessage(error));
          }
          console.error('Auto-save failed:', error);
        });
      } else {
        void queueSaveWrite(async () => saveDraft({
          formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
          documentId,
          createdAt: documentCreatedAt,
          updatedAt: new Date().toISOString(),
          path: documentPath,
          markdown,
          meta,
          theme,
          history,
          aiData: await getAiDocumentData(documentId),
          savedToSdc: false,
        })).then(() => {
          finishSave(snapshot);
          if (isCurrentSave(snapshot)) void refreshUnsavedDrafts();
        }).catch((error) => {
          if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
            setSaveStatus('unsaved');
            setSaveError(getDocumentSaveErrorMessage(error));
          }
          console.error('Auto-save failed:', error);
        });
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [hasActiveDocument, documentId, documentCreatedAt, documentPath, browserFile, markdown, meta, theme, history, assets, isDocumentDirty, aiRevision, aiBusy]);



  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (hasActiveDocument && !closingDocumentRef.current && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSaveDocument();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasActiveDocument, documentId, documentPath, browserFile, documentCreatedAt, markdown, meta, theme, history, assets, aiRevision]);

  return { saveStatus, saveError, lastSavedAt, handleSaveDocument, handleSaveAs: () => handleSaveDocument(true), handleCreateVersion, handleExportSdc, prepareCloseDocument };
}