import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { DocumentAsset, DocumentHistoryEntry, DocumentMeta, DocumentSettings, DocumentTheme, SangDocument } from '../types';
import { modal } from '../utils/modalDialog';
import { listChatSessions } from '../utils/imageRepository';
import { collectImageReferences } from '../utils/imageReferences';
import { downloadSangDocument, ensureFilePermission, getDocumentSaveErrorMessage, pickBrowserSaveFile, saveSangDocument, writeBrowserDocument } from '../utils/documentFileOperations';
import { rememberBrowserFile, type BrowserDocumentFile } from '../utils/browserDocumentStore';
import { appendUniqueHistory, createHistoryEntry } from '../utils/documentHistory';
import { deleteDraft, saveDraft, markDraftSaved, CURRENT_DRAFT_FORMAT_VERSION } from '../utils/draftStore';
import { addRecentDocument, type RecentDocumentItem } from '../utils/recentDocumentsStore';
import { isTauriEnvironment } from '../utils/tauriHelper';
import { AiAssistantBusyError, type AiDocumentData } from '../utils/aiDocumentStorage';

interface DocumentPersistenceOptions {
  hasActiveDocument: boolean;
  documentId: string;
  documentCreatedAt: string;
  documentPath?: string;
  browserFile?: BrowserDocumentFile;
  documentSettings: DocumentSettings;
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
  hasActiveDocument, documentId, documentCreatedAt, documentPath, browserFile, documentSettings, isDocumentDirty,
  history, markdown, meta, theme, assets, setDocumentPath, setBrowserFile, setHistory,
  setIsDocumentDirty, setRecentDocuments, refreshUnsavedDrafts, aiRevision, aiBusy, getAiDocumentData,
}: DocumentPersistenceOptions) {
  const [saveStatus, setSaveStatus] = useState<'saved' | 'saving' | 'unsaved'>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [autoSaveRetry, setAutoSaveRetry] = useState(0);
  const saveDocumentHandlerRef = useRef<(saveAs?: boolean) => Promise<void>>(async () => {});
  const currentSaveSnapshotRef = useRef({ documentId, markdown, meta, theme, documentSettings, history, assets, aiRevision });
  currentSaveSnapshotRef.current = { documentId, markdown, meta, theme, documentSettings, history, assets, aiRevision };
  const getSaveSnapshot = (savedHistory = history) => ({ documentId, markdown, meta, theme, documentSettings, history: savedHistory, assets, aiRevision });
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
      && current.meta === snapshot.meta && current.theme === snapshot.theme
      && current.documentSettings === snapshot.documentSettings && current.history === snapshot.history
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
      settings: documentSettings,
      history: documentHistory,
      chatSessions: await listChatSessions(documentId),
      aiData: await getAiDocumentData(documentId),
      assets: packageAssets,
    };
  };

  const handleSaveDocument = async (saveAs = false) => {
    setSaveStatus('saving');
    let snapshot = getSaveSnapshot();
    activeSaveSnapshotRef.current = snapshot;
    try {
      const browserHandle = !isTauriEnvironment()
        ? saveAs ? await pickBrowserSaveFile(meta.title) : browserFile?.handle
        : undefined;
      if (!isTauriEnvironment() && saveAs && !browserHandle) {
        setSaveStatus(isDocumentDirty ? 'unsaved' : 'saved');
        return;
      }
      if (browserHandle) await ensureFilePermission(browserHandle, 'readwrite');
      let nextHistory = history;
      if (documentSettings.historyEnabled) {
        nextHistory = appendUniqueHistory(history, await createHistoryEntry(markdown, meta, theme, 'manual'));
        if (!isCurrentSave(snapshot)) {
          finishSave(snapshot);
          return;
        }
        setHistory(nextHistory);
        snapshot = getSaveSnapshot(nextHistory);
        activeSaveSnapshotRef.current = snapshot;
      }
      if (browserHandle) {
        await queueSaveWrite(async () => writeBrowserDocument(await buildCurrentDocument(nextHistory), browserHandle));
        const savedFile = await rememberBrowserFile(browserHandle);
        if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return;
        setBrowserFile(savedFile);
        finishSave(snapshot);
        if (isCurrentSave(snapshot)) await queueSaveWrite(() => deleteDraft(documentId));
        setRecentDocuments(addRecentDocument({
          title: meta.title || '未命名文档', fileHandleId: savedFile.id, fileName: browserHandle.name,
        }));
        await refreshUnsavedDrafts();
        return;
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
          settings: documentSettings,
          history: nextHistory,
          aiData: await getAiDocumentData(documentId),
          savedToSdc: false,
        }));
        finishSave(snapshot);
        if (isCurrentSave(snapshot)) await refreshUnsavedDrafts();
        return;
      }
      const savedPath = await queueSaveWrite(async () => saveSangDocument(await buildCurrentDocument(nextHistory), saveAs ? undefined : documentPath));
      if (!savedPath) {
        if (isCurrentSave(snapshot)) setSaveStatus(isDocumentDirty ? 'unsaved' : 'saved');
        return;
      }
      if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return;
      setDocumentPath(savedPath);
      finishSave(snapshot);
      if (isCurrentSave(snapshot)) await queueSaveWrite(() => deleteDraft(documentId));
      const updated = addRecentDocument({
        title: meta.title || '未命名文档',
        path: savedPath,
      });
      setRecentDocuments(updated);
    } catch (error) {
      if (currentSaveSnapshotRef.current.documentId !== snapshot.documentId) return;
      setSaveStatus('unsaved');
      const message = error instanceof AiAssistantBusyError ? 'AI 助手正在运行，请等待完成后再保存文档。' : getDocumentSaveErrorMessage(error);
      setSaveError(message);
      const shouldSaveAs = await modal.confirm({
        title: '保存文档失败',
        message: `${message}\n\n当前修改尚未保存，仍保留在应用中。${documentPath ? `\n文件：${documentPath}` : ''}`,
        confirmText: '另存为',
        cancelText: '稍后处理',
        variant: 'warning',
      });
      if (shouldSaveAs && currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
        await saveDocumentHandlerRef.current(true);
      }
    }
  };
  saveDocumentHandlerRef.current = handleSaveDocument;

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
          settings: documentSettings,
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
            if (error instanceof AiAssistantBusyError) setAutoSaveRetry(retry => retry + 1);
            else setSaveError(getDocumentSaveErrorMessage(error));
          }
          if (!(error instanceof AiAssistantBusyError)) console.error('Auto-save failed:', error);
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
          settings: documentSettings,
          history,
          aiData: await getAiDocumentData(documentId),
          savedToSdc: false,
        })).then(() => {
          finishSave(snapshot);
          if (isCurrentSave(snapshot)) void refreshUnsavedDrafts();
        }).catch((error) => {
          if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
            setSaveStatus('unsaved');
            if (error instanceof AiAssistantBusyError) setAutoSaveRetry(retry => retry + 1);
            else setSaveError(getDocumentSaveErrorMessage(error));
          }
          if (!(error instanceof AiAssistantBusyError)) console.error('Auto-save failed:', error);
        });
      }
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [hasActiveDocument, documentId, documentCreatedAt, documentPath, browserFile, documentSettings, markdown, meta, theme, history, assets, isDocumentDirty, aiRevision, aiBusy, autoSaveRetry]);

  useEffect(() => {
    if (!hasActiveDocument || !documentSettings.historyEnabled || aiBusy) return;
    const timer = window.setTimeout(() => {
      const snapshot = getSaveSnapshot();
      void createHistoryEntry(markdown, meta, theme, 'idle').then((entry) => {
        if (!isCurrentSave(snapshot)) return;
        const nextHistory = appendUniqueHistory(history, entry);
        setHistory(nextHistory);
        if (((isTauriEnvironment() && documentPath) || browserFile) && nextHistory !== history) {
          void queueSaveWrite(async () => {
            if (browserFile) {
              await ensureFilePermission(browserFile.handle, 'readwrite', false);
              await writeBrowserDocument(await buildCurrentDocument(nextHistory), browserFile.handle);
            } else {
              await saveSangDocument(await buildCurrentDocument(nextHistory), documentPath);
            }
          }).catch((error) => {
            if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
              setSaveStatus('unsaved');
              if (error instanceof AiAssistantBusyError) { setIsDocumentDirty(true); setAutoSaveRetry(retry => retry + 1); }
              else setSaveError(getDocumentSaveErrorMessage(error));
            }
            if (!(error instanceof AiAssistantBusyError)) console.error('History save failed:', error);
          });
        } else if (nextHistory !== history) {
          void queueSaveWrite(async () => saveDraft({
            formatVersion: CURRENT_DRAFT_FORMAT_VERSION,
            documentId,
            createdAt: documentCreatedAt,
            updatedAt: new Date().toISOString(),
            markdown,
            meta,
            theme,
            settings: documentSettings,
            history: nextHistory,
            aiData: await getAiDocumentData(documentId),
          })).catch((error) => {
            if (currentSaveSnapshotRef.current.documentId === snapshot.documentId) {
              setSaveStatus('unsaved');
              if (error instanceof AiAssistantBusyError) { setIsDocumentDirty(true); setAutoSaveRetry(retry => retry + 1); }
              else setSaveError(getDocumentSaveErrorMessage(error));
            }
            if (!(error instanceof AiAssistantBusyError)) console.error('History save failed:', error);
          });
        }
      });
    }, documentSettings.historyIdleMinutes * 60_000);
    return () => window.clearTimeout(timer);
  }, [hasActiveDocument, documentSettings.historyEnabled, documentSettings.historyIdleMinutes, markdown, meta, theme, browserFile, documentPath, aiRevision, aiBusy]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (hasActiveDocument && !closingDocumentRef.current && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void handleSaveDocument();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [hasActiveDocument, documentId, documentPath, browserFile, documentCreatedAt, documentSettings, markdown, meta, theme, history, assets, aiRevision]);

  return { saveStatus, saveError, lastSavedAt, handleSaveDocument, handleSaveAs: () => handleSaveDocument(true), handleExportSdc, prepareCloseDocument };
}