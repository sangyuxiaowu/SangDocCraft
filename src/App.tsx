import React, { useState, useEffect, useRef, useMemo, useCallback, startTransition } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { HeaderBar } from './components/HeaderBar';
import { Editor, type EditorHandle } from './components/Editor';
import { ImageManager } from './components/ImageManager';
import { DocumentHistoryModal } from './components/DocumentHistoryModal';
import { StyleConfigPanel } from './components/styleConfig/Panel';
import { A4Preview, type PreviewNavigationTarget } from './components/A4Preview';
import { JsonThemeModal } from './components/JsonThemeModal';
import { AboutModal } from './components/AboutModal';
import { PrintPdfModal } from './components/PrintPdfModal';
import { ModalDialogContainer } from './components/ModalDialogContainer';
import { PwaUpdatePrompt } from './components/PwaUpdatePrompt';
import { DocumentLoadingScreen } from './components/DocumentLoadingScreen';
import { modal } from './utils/modalDialog';
import { DocumentAsset, DocumentHistoryEntry, DocumentMeta, DocumentTheme, ThemeMode, ViewMode } from './types';
import { getRegisteredThemes } from './themes/themeRegistry';
import { loadCustomThemes, saveCustomThemes } from './themes/customThemeStore';
import { loadCurrentTheme, saveCurrentTheme } from './themes/currentThemeCache';
import { clearDocumentAssets, clearDocumentChatSessions, listDocumentAssets, listLibraryAssets } from './utils/imageRepository';
import { registerAssetUrls } from './utils/assetUrlRegistry';
import { clearDocumentAssetUrls } from './utils/assetUrlRegistry';
import { isTauriEnvironment, resolveImageSrc, updateTauriWindowTitle } from './utils/tauriHelper';
import { putChatSession, putDocumentAsset, putLibraryAsset } from './utils/imageRepository';
import { collectImageReferences } from './utils/imageReferences';
import { openSangDocument, openSangDocumentByPath, pickBrowserDocumentFile, readBrowserDocument, readSangDocumentFile, readStartupDocument, supportsBrowserFilePicker, supportsBrowserSavePicker, type OpenedDocument } from './utils/documentFileOperations';
import { getBrowserFile, takeDocumentTransfer, type BrowserDocumentFile, type DocumentFileHandle } from './utils/browserDocumentStore';
import { getDocumentWindowRequest, openDocumentWindow, sendDocumentToWindow, type DocumentWindowRequest } from './utils/documentWindows';
import { acquireDocumentSession, assertDocumentSessionAvailable } from './utils/documentSession';
import { 
  deleteDraftWithAssets, 
  getDraft,
  getUnsavedDraftSummaries,
  clearAllDraftsWithAssets,
  runStorageGC, 
  type DocumentDraftSummary,
} from './utils/draftStore';
import { getRecentDocuments, addRecentDocument, removeRecentDocument, clearRecentDocuments, type RecentDocumentItem } from './utils/recentDocumentsStore';
import { WelcomeDashboard } from './components/WelcomeDashboard';
import { DOCUMENT_TEMPLATES, resolveDocumentTemplate, type DocumentTemplateItem } from './data/documentTemplates';
import { DEFAULT_DOCUMENT_META } from './data/defaultDocumentMeta';
import { formatApplicationTitle, resolveDocumentTitle } from './utils/applicationTitle';
import { DocumentAssistant } from './components/ai/DocumentAssistant';
import { AiToolContext } from './utils/aiAssistantService';
import { useDocumentPersistence } from './hooks/useDocumentPersistence';
import { useAiDiffReview } from './hooks/useAiDiffReview';
import { type AiDocumentData } from './utils/aiDocumentStorage';
import { saveConversationImage } from './utils/assetStorage';
import { getAssetReference } from './utils/assetUrlRegistry';

function usePreviewSnapshot<T>(documentId: string, value: T): T {
  const [snapshot, setSnapshot] = useState({ documentId, value });
  useEffect(() => {
    if (snapshot.documentId !== documentId) {
      setSnapshot({ documentId, value });
      return;
    }
    const timer = window.setTimeout(() => {
      startTransition(() => setSnapshot({ documentId, value }));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [documentId, value]);
  return snapshot.documentId === documentId ? snapshot.value : value;
}

export default function App() {
  const builtinThemes = getRegisteredThemes();
  const [documentId, setDocumentId] = useState<string>(() => crypto.randomUUID());
  const [documentCreatedAt, setDocumentCreatedAt] = useState(() => new Date().toISOString());
  const [documentPath, setDocumentPath] = useState<string>();
  const [browserFile, setBrowserFile] = useState<BrowserDocumentFile>();
  const [isDocumentDirty, setIsDocumentDirty] = useState(false);
  const [history, setHistory] = useState<DocumentHistoryEntry[]>([]);
  const [customThemes, setCustomThemes] = useState<DocumentTheme[]>(loadCustomThemes);

  // AI Assistant State
  const [isAiFloatOpen, setIsAiFloatOpen] = useState(false);
  const [initialAiData, setInitialAiData] = useState<AiDocumentData>();
  const [aiRevision, setAiRevision] = useState(0);
  const [aiBusyState, setAiBusyState] = useState<{ documentId: string; busy: boolean }>();
  const aiStorageRef = useRef<{ documentId: string; getData: () => Promise<AiDocumentData> } | null>(null);
  const activeDocumentIdRef = useRef(documentId);
  activeDocumentIdRef.current = documentId;
  const handleAiChange = useCallback((changedDocumentId: string) => {
    if (activeDocumentIdRef.current !== changedDocumentId) return;
    setAiRevision(revision => revision + 1);
    setIsDocumentDirty(true);
  }, []);
  const handleAiStorageReady = useCallback((storageDocumentId: string, getData: (() => Promise<AiDocumentData>) | null) => {
    if (getData) aiStorageRef.current = { documentId: storageDocumentId, getData };
    else if (aiStorageRef.current?.documentId === storageDocumentId) aiStorageRef.current = null;
  }, []);
  const handleAiBusyChange = useCallback((storageDocumentId: string, busy: boolean) => {
    if (activeDocumentIdRef.current === storageDocumentId) setAiBusyState({ documentId: storageDocumentId, busy });
  }, []);
  const getAiDocumentData = useCallback(async (storageDocumentId: string) => {
    const storage = aiStorageRef.current;
    if (!storage || storage.documentId !== storageDocumentId) throw new Error('AI 对话尚未准备就绪，请稍后重试。');
    try { return await storage.getData(); }
    catch {
      throw new Error('AI 助手尚未就绪，请检查对话状态后再保存文档。');
    }
  }, []);

  // Welcome Dashboard State
  const [isWelcomeOpen, setIsWelcomeOpen] = useState(true);
  const [isInitializing, setIsInitializing] = useState(true);
  const [isLoadingDocument, setIsLoadingDocument] = useState(false);
  const [isClosingDocument, setIsClosingDocument] = useState(false);
  const [hasActiveDocument, setHasActiveDocument] = useState(false);
  const [unsavedDrafts, setUnsavedDrafts] = useState<DocumentDraftSummary[]>([]);
  const [recentDocuments, setRecentDocuments] = useState<RecentDocumentItem[]>([]);

  // 只从版本化缓存恢复主题 ID；完整文档主题必须来自模板、草稿或 .sdc 的迁移入口。
  const [theme, setTheme] = useState<DocumentTheme>(() => loadCurrentTheme([...builtinThemes, ...customThemes]));
  const [meta, setMeta] = useState<DocumentMeta>(() => structuredClone(DEFAULT_DOCUMENT_META));

  // AI 工具写入后需要立即读回真实值，不能等 React 状态提交（提交是异步的）。
  const themeRef = useRef(theme);
  const metaRef = useRef(meta);
  useEffect(() => {
    themeRef.current = theme;
  }, [theme]);
  useEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  const [markdown, setMarkdown] = useState('');
  const markdownRef = useRef(markdown);
  markdownRef.current = markdown;
  const {
    diffReviewSession, handleAcceptHunk, handleRejectHunk, handleAcceptAllHunks,
    handleRejectAllHunks, handleApplyResolution, handleCancelReview, startDiffReview,
  } = useAiDiffReview(markdownRef, setMarkdown, setIsDocumentDirty);

  // UI Theme Mode: 'system' | 'light' | 'dark' (Default is 'system')
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem('sangdoccraft_theme_mode');
      if (saved === 'system' || saved === 'light' || saved === 'dark') return saved;
      const legacy = localStorage.getItem('sangdoccraft_ui_mode') || localStorage.getItem('docucraft_ui_mode');
      if (legacy === 'light' || legacy === 'dark') return legacy;
    } catch (e) {
      // ignore
    }
    return 'system';
  });

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handler = (e: MediaQueryListEvent) => setSystemPrefersDark(e.matches);
    mediaQuery.addEventListener('change', handler);
    return () => mediaQuery.removeEventListener('change', handler);
  }, []);

  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [showJsonModal, setShowJsonModal] = useState<boolean>(false);
  const [showImageManager, setShowImageManager] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [showPrintPdfModal, setShowPrintPdfModal] = useState(false);
  const [assets, setAssets] = useState<DocumentAsset[]>([]);
  const [previewNavigationTarget, setPreviewNavigationTarget] = useState<PreviewNavigationTarget>();
  const [scrollSyncEnabled, setScrollSyncEnabled] = useState(false);
  const [overflowPageNumbers, setOverflowPageNumbers] = useState<number[]>([]);
  const previewNavigationRequestRef = useRef(0);

  // Split View ratio state (%)
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    try {
      const saved = localStorage.getItem('sangdoccraft_split_ratio') || localStorage.getItem('docucraft_split_ratio');
      if (saved) return parseFloat(saved);
    } catch (e) {}
    return 42;
  });

  // Collapsible Style Config Panel state
  const [isConfigPanelOpen, setIsConfigPanelOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('sangdoccraft_config_panel_open') || localStorage.getItem('docucraft_config_panel_open');
      if (saved !== null) return saved === 'true';
    } catch (e) {}
    return true;
  });

  const [isDragging, setIsDragging] = useState<boolean>(false);
  const mainWorkspaceRef = useRef<HTMLDivElement>(null);
  const splitterRef = useRef<HTMLDivElement>(null);
  const configPanelRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<EditorHandle>(null);
  const documentFileInputRef = useRef<HTMLInputElement>(null);
  const wordFileInputRef = useRef<HTMLInputElement>(null);
  const isOpeningDocumentRef = useRef(false);
  const hasPwaFileLaunchRef = useRef(false);
  const initializedRef = useRef(false);
  const hasActiveDocumentRef = useRef(false);
  const releaseDocumentSessionRef = useRef<(() => void) | undefined>(undefined);

  const protectDocumentSession = async (id: string) => {
    const release = await acquireDocumentSession(id);
    releaseDocumentSessionRef.current?.();
    releaseDocumentSessionRef.current = release;
  };

  useEffect(() => {
    const release = () => releaseDocumentSessionRef.current?.();
    const handlePageHide = (event: PageTransitionEvent) => { if (!event.persisted) release(); };
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      release();
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, []);

  const refreshAssets = async (targetDocumentId = documentId) => {
    const loadedAssets = [
      ...await listDocumentAssets(targetDocumentId),
      ...await listLibraryAssets(),
    ];
    registerAssetUrls(loadedAssets);
    setAssets(loadedAssets);
  };

  useEffect(() => {
    if (!hasActiveDocument) {
      setAssets([]);
      return;
    }
    void Promise.all([
      refreshAssets(),
      runStorageGC(documentId),
    ]);
  }, [documentId, hasActiveDocument]);

  useEffect(() => {
    let title: string;
    if (isWelcomeOpen) {
      title = formatApplicationTitle(undefined, true);
    } else {
      const docTitle = resolveDocumentTitle({
        themeTitle: meta.title,
        documentPath: documentPath || browserFile?.handle.name,
        markdown,
      });
      title = formatApplicationTitle(docTitle, false);
    }

    document.title = title;

    if (isTauriEnvironment()) {
      void updateTauriWindowTitle(title).catch((error) => {
        console.error('Update Tauri window title failed:', error);
      });
    }
  }, [isWelcomeOpen, meta.title, documentPath, browserFile, markdown]);

  const refreshUnsavedDrafts = async () => {
    try {
      const drafts = await getUnsavedDraftSummaries();
      setUnsavedDrafts(drafts);
    } catch (e) {
      console.error('Failed to load unsaved drafts:', e);
    }
  };

  const { saveStatus, saveError, lastSavedAt, handleSaveDocument, handleSaveAs, handleCreateVersion, handleExportSdc, prepareCloseDocument } = useDocumentPersistence({
    hasActiveDocument, documentId, documentCreatedAt, documentPath, browserFile, isDocumentDirty,
    history, markdown, meta, theme, assets, setDocumentPath, setBrowserFile, setHistory,
    setIsDocumentDirty, setRecentDocuments, refreshUnsavedDrafts, aiRevision, getAiDocumentData,
    aiBusy: aiBusyState?.documentId !== documentId || aiBusyState.busy,
  });

  // AI 交互结束时立即落盘：正常完成、轮次执行失败、用户终止都会把 busy 置回 false，
  // 此刻对话不再产生新数据，直接把对话与文档一起写入（不创建版本、不弹备注框）。
  const isDocumentDirtyRef = useRef(isDocumentDirty);
  isDocumentDirtyRef.current = isDocumentDirty;
  const historyRef = useRef(history);
  historyRef.current = history;
  const saveDocumentRef = useRef(handleSaveDocument);
  saveDocumentRef.current = handleSaveDocument;
  const documentPathRef = useRef(documentPath);
  documentPathRef.current = documentPath;
  const browserFileRef = useRef(browserFile);
  browserFileRef.current = browserFile;
  const wasAiBusyRef = useRef(false);
  useEffect(() => {
    // 只认当前文档自己的忙碌状态；切换文档时重置，避免把上一份文档的结束误判成这一份的。
    if (!aiBusyState || aiBusyState.documentId !== documentId) {
      wasAiBusyRef.current = false;
      return;
    }
    const wasBusy = wasAiBusyRef.current;
    wasAiBusyRef.current = aiBusyState.busy;
    if (!wasBusy || aiBusyState.busy || !isDocumentDirtyRef.current) return;
    // 还没有落盘目标（未保存的新文档）时不走文件保存：那会弹出原生“另存为”对话框。
    // 这种文档的对话由自动保存写进草稿，延迟 1.5s 落盘，符合“对话不要求实时”的约定。
    if (!documentPathRef.current && !browserFileRef.current) return;
    void saveDocumentRef.current(false, { createVersion: false });
  }, [aiBusyState, documentId]);

  const refreshRecentDocs = () => {
    try {
      setRecentDocuments(getRecentDocuments());
    } catch (e) {
      console.error('Failed to load recent docs:', e);
    }
  };

  const applyOpenedDocument = async (opened: OpenedDocument) => {
    await protectDocumentSession(opened.document.id);
    // 释放当前前端内存中的 Object URL 引用，绝不清空其它草稿文档在 IndexedDB 中的图片资产
    clearDocumentAssetUrls();
    for (const asset of opened.document.assets) {
      if (asset.scope === 'library') await putLibraryAsset(asset);
      else await putDocumentAsset(opened.document.id, asset);
    }
    await clearDocumentChatSessions(opened.document.id);
    await Promise.all(opened.document.chatSessions.map(putChatSession));
    setInitialAiData(opened.document.aiData);
    setDocumentId(opened.document.id);
    setDocumentCreatedAt(opened.document.createdAt);
    setDocumentPath(opened.path);
    setBrowserFile(opened.browserFile);
    setHistory(opened.document.history);
    setMarkdown(opened.document.markdown);
    setMeta(opened.document.meta);
    setTheme(opened.document.theme);
    setIsDocumentDirty(false);
    setHasActiveDocument(true);
    hasActiveDocumentRef.current = true;
    setIsWelcomeOpen(false);
    if (opened.path || opened.browserFile) {
      const updated = addRecentDocument({
        title: opened.document.title || opened.document.meta.title || '未命名文档',
        path: opened.path,
        fileHandleId: opened.browserFile?.id,
        fileName: opened.browserFile?.handle.name,
      });
      setRecentDocuments(updated);
    }
    await refreshAssets(opened.document.id);
  };

  useEffect(() => {
    if (initializedRef.current) return;
    initializedRef.current = true;
    void (async () => {
      try {
        const request = getDocumentWindowRequest();
        if (request) {
          if (request.kind === 'transfer') await applyOpenedDocument(await takeDocumentTransfer(request.id));
          else if (request.kind === 'template') {
            const template = DOCUMENT_TEMPLATES.find(item => item.id === request.id);
            if (!template) throw new Error('未找到指定模板。');
            await handleSelectTemplate(template);
          } else if (request.kind === 'draft') {
            await restoreDraft(request.id);
          } else {
            const item = getRecentDocuments().find(item => item.id === request.id);
            if (!item) throw new Error('最近文档记录已失效，请重新选择文件。');
            await loadRecentDocument(item);
          }
          window.history.replaceState(null, '', window.location.pathname);
          return;
        }
        const opened = await readStartupDocument();
        if (opened) {
          await applyOpenedDocument(opened);
          return;
        }
        // Load unsaved drafts and recent documents for the Welcome Dashboard
        await refreshUnsavedDrafts();
        refreshRecentDocs();
        // Welcome Dashboard is open by default on startup
        if (!hasPwaFileLaunchRef.current && !hasActiveDocumentRef.current) setIsWelcomeOpen(true);
      } catch (error) {
        console.error('Startup initialization failed:', error);
        window.history.replaceState(null, '', window.location.pathname);
        setIsWelcomeOpen(true);
        setIsInitializing(false);
        await refreshUnsavedDrafts();
        refreshRecentDocs();
        await modal.alert({ title: '打开文档失败', message: error instanceof Error ? error.message : '打开文档失败', type: 'error' });
      } finally {
        setIsInitializing(false);
      }
    })();
  }, []);

  useEffect(() => {
    const navWindow = window as Window & {
      launchQueue?: {
        setConsumer: (
          consumer: (launchParams: {
            files?: DocumentFileHandle[];
          }) => void | Promise<void>
        ) => void;
      };
    };

    if (!navWindow.launchQueue || typeof navWindow.launchQueue.setConsumer !== 'function') return;

    let pendingLaunch = Promise.resolve();
    navWindow.launchQueue.setConsumer(({ files }) => {
      if (!files?.length) return;
      hasPwaFileLaunchRef.current = true;
      pendingLaunch = pendingLaunch.then(async () => {
        for (const handle of files) {
          setIsLoadingDocument(true);
          try {
            const opened = await readBrowserDocument(handle);
            if (hasActiveDocumentRef.current) await sendDocumentToWindow(opened);
            else await applyOpenedDocument(opened);
          } catch (error) {
            setIsLoadingDocument(false);
            console.error('PWA launchQueue document load error:', error);
            await modal.alert({
              title: '打开文档失败',
              message: error instanceof Error ? error.message : '打开文档失败',
              type: 'error',
            });
          } finally {
            setIsLoadingDocument(false);
          }
        }
      });
      return pendingLaunch;
    });
  }, []);

  useEffect(() => {
    const refresh = () => {
      void refreshUnsavedDrafts();
      refreshRecentDocs();
    };
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  // 当前主题缓存只保存稳定 ID，不持久化会随版本演进的完整主题结构。
  useEffect(() => {
    try {
      saveCurrentTheme(theme.id);
    } catch (e) {}
  }, [theme]);

  useEffect(() => {
    saveCustomThemes(customThemes);
  }, [customThemes]);

  useEffect(() => {
    try {
      localStorage.setItem('sangdoccraft_theme_mode', themeMode);
    } catch (e) {}
  }, [themeMode]);

  useEffect(() => {
    try {
      localStorage.setItem('sangdoccraft_split_ratio', splitRatio.toString());
    } catch (e) {}
  }, [splitRatio]);

  useEffect(() => {
    try {
      localStorage.setItem('sangdoccraft_config_panel_open', isConfigPanelOpen.toString());
    } catch (e) {}
  }, [isConfigPanelOpen]);

  // Handle Dragging Splitter
  const handleMouseDownSplitter = (e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!mainWorkspaceRef.current) return;
      const rect = mainWorkspaceRef.current.getBoundingClientRect();
      if (rect.width <= 0) return;

      const currentX = e.clientX - rect.left;
      let newPercentage = (currentX / rect.width) * 100;

      if (newPercentage < 15) newPercentage = 15;

      const configPanelWidth = configPanelRef.current?.getBoundingClientRect().width ?? 0;
      const splitterWidth = splitterRef.current?.getBoundingClientRect().width ?? 0;
      const previewMinWidth = 240;
      const maxPercentage = ((rect.width - configPanelWidth - splitterWidth - previewMinWidth) / rect.width) * 100;
      if (newPercentage > maxPercentage) newPercentage = Math.max(15, maxPercentage);

      setSplitRatio(newPercentage);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isDragging, isConfigPanelOpen, viewMode]);

  const handlePresetThemeChange = (selectedTheme: DocumentTheme) => {
    setTheme(structuredClone(selectedTheme));
    setIsDocumentDirty(true);
  };

  const handleSaveCustomTheme = async (savedTheme: DocumentTheme, previousId?: string) => {
    let serializedTheme = JSON.stringify(savedTheme);
    for (const reference of collectImageReferences('', savedTheme)) {
      if (!reference.startsWith('@images/')) continue;
      const id = reference.slice('@images/'.length);
      const asset = assets.find((item) => item.scope === 'document' && item.id === id);
      if (!asset) continue;
      const libraryAsset = { ...asset, scope: 'library' as const };
      await putLibraryAsset(libraryAsset);
      registerAssetUrls([libraryAsset]);
      serializedTheme = serializedTheme.replaceAll(reference, `@library/${id}`);
    }
    const persistentTheme = JSON.parse(serializedTheme) as DocumentTheme;
    setCustomThemes((themes) => [
      ...themes.filter((item) => item.id !== (previousId || persistentTheme.id)),
      persistentTheme,
    ]);
    await refreshAssets();
  };

  const handleMarkdownChange = useCallback((value: string) => {
    setMarkdown(value);
    setIsDocumentDirty(true);
  }, []);
  const getLatestMarkdown = useCallback(() => markdownRef.current, []);
  const handlePreviewNavigate = useCallback((position: number) => editorRef.current?.navigateToPosition(position), []);
  const handlePreviewScroll = useCallback((position: number) => editorRef.current?.scrollToPosition(position), []);
  const handlePreviewOverflow = useCallback((pageNumbers: number[]) => setOverflowPageNumbers((current) => (
    current.length === pageNumbers.length && current.every((pageNumber, index) => pageNumber === pageNumbers[index])
      ? current
      : pageNumbers
  )), []);

  const handleNewDocument = () => {
    void refreshUnsavedDrafts();
    refreshRecentDocs();
    setIsAiFloatOpen(false);
    setIsWelcomeOpen(true);
  };

  const handleCloseDocument = async () => {
    if (isClosingDocument || saveStatus === 'saving') return;
    setIsClosingDocument(true);
    try {
      await prepareCloseDocument();
      handleCancelReview();
      releaseDocumentSessionRef.current?.();
      releaseDocumentSessionRef.current = undefined;
      clearDocumentAssetUrls();
      hasActiveDocumentRef.current = false;
      setHasActiveDocument(false);
      setInitialAiData(undefined);
      setDocumentId(crypto.randomUUID());
      setDocumentPath(undefined);
      setBrowserFile(undefined);
      setMarkdown('');
      setHistory([]);
      setIsDocumentDirty(false);
      await refreshUnsavedDrafts();
      refreshRecentDocs();
    } catch (error) {
      await modal.alert({ title: '关闭文档失败', message: error instanceof Error ? error.message : '无法保存恢复草稿，文档仍保持打开。', type: 'error' });
    } finally {
      setIsClosingDocument(false);
    }
  };

  const handleSelectTemplate = async (template: DocumentTemplateItem) => {
    if (hasActiveDocumentRef.current) {
      await openSeparateDocument({ kind: 'template', id: template.id });
      return;
    }

    // 释放当前内存中的 Object URL 引用，绝不清理其它草稿在 IndexedDB 中的图片资产
    clearDocumentAssetUrls();

    const allThemes = [...builtinThemes, ...customThemes];
    const matchedTheme = allThemes.find((t) => t.id === template.recommendedThemeId) || builtinThemes[0];

    // 模板只描述差异部分，其余排版与配色完全沿用推荐主题；未在模板中声明的字段保持主题默认值
    const resolved = resolveDocumentTemplate(template, matchedTheme);

    const nextId = crypto.randomUUID();
    try { await protectDocumentSession(nextId); }
    catch (error) {
      await modal.alert({ title: '新建文档失败', message: error instanceof Error ? error.message : '新建文档失败', type: 'error' });
      return;
    }
    const now = new Date().toISOString();
    setInitialAiData(undefined);
    setDocumentId(nextId);
    setDocumentCreatedAt(now);
    setDocumentPath(undefined);
    setBrowserFile(undefined);
    setHistory([]);
    setMarkdown(template.markdown);
    setMeta(resolved.meta);
    setTheme(resolved.theme);
    setIsDocumentDirty(false);
    setHasActiveDocument(true);
    hasActiveDocumentRef.current = true;
    setIsWelcomeOpen(false);

    const libraryAssets = await listLibraryAssets();
    setAssets(libraryAssets);
    registerAssetUrls(libraryAssets);
  };

  const handleRestoreDraft = async (summary: DocumentDraftSummary) => {
    if (hasActiveDocumentRef.current) {
      if (summary.documentId === documentId) setIsWelcomeOpen(false);
      else await openSeparateDocument({ kind: 'draft', id: summary.documentId });
      return;
    }
    try { await restoreDraft(summary.documentId); }
    catch (error) {
      await modal.alert({ title: '恢复草稿失败', message: error instanceof Error ? error.message : '恢复草稿失败', type: 'error' });
    }
  };

  const restoreDraft = async (id: string) => {
    const draft = await getDraft(id);
    if (!draft) {
      await refreshUnsavedDrafts();
      throw new Error('草稿已不存在，请刷新列表后重试。');
    }
    await protectDocumentSession(draft.documentId);

    // 释放旧文档内存引用，加载目标草稿在 IndexedDB 中的图片资产
    clearDocumentAssetUrls();

    setInitialAiData(draft.aiData);
    setDocumentId(draft.documentId);
    setDocumentCreatedAt(draft.createdAt);
    setDocumentPath(isTauriEnvironment() ? draft.path : undefined);
    setBrowserFile(undefined);
    setHistory(draft.history);
    setMarkdown(draft.markdown);
    setMeta(draft.meta);
    setTheme(draft.theme);
    setIsDocumentDirty(false);
    setHasActiveDocument(true);
    hasActiveDocumentRef.current = true;
    setIsWelcomeOpen(false);
    await refreshAssets(draft.documentId);
  };

  const handleDeleteDraft = async (targetDocId: string) => {
    const ok = await modal.confirm({
      title: '删除未保存草稿',
      message: '确定要删除此份未保存的草稿吗？删除后草稿内容及其关联的图片资产将一并彻底清理。',
      confirmText: '确认删除',
      cancelText: '取消',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await deleteDraftWithAssets(targetDocId);
      await refreshUnsavedDrafts();
      await runStorageGC(hasActiveDocument ? documentId : undefined);
    } catch (error) {
      await modal.alert({ title: '删除草稿失败', message: error instanceof Error ? error.message : '删除草稿失败', type: 'error' });
    }
  };

  const handleClearAllDrafts = async () => {
    const ok = await modal.confirm({
      title: '清空所有草稿',
      message: '确定清空未在任何窗口编辑的草稿吗？这些草稿及其关联图片资产将被彻底清理，此操作不可逆。正在编辑的草稿会保留。',
      confirmText: '全部清空',
      cancelText: '取消',
      variant: 'danger',
    });
    if (!ok) return;
    try {
      await clearAllDraftsWithAssets(hasActiveDocument ? documentId : undefined);
      await refreshUnsavedDrafts();
      await runStorageGC(hasActiveDocument ? documentId : undefined);
    } catch (error) {
      await modal.alert({ title: '清空草稿失败', message: error instanceof Error ? error.message : '清空草稿失败', type: 'error' });
    }
  };

  const openSeparateDocument = async (request: DocumentWindowRequest) => {
    if (isOpeningDocumentRef.current) return;
    isOpeningDocumentRef.current = true;
    setIsLoadingDocument(true);
    try {
      if (request.kind === 'draft') {
        await assertDocumentSessionAvailable(request.id);
        const draft = await getDraft(request.id);
        if (!draft) throw new Error('草稿已不存在，请刷新列表后重试。');
      }
      await openDocumentWindow(request);
    } catch (error) {
      setIsLoadingDocument(false);
      await modal.alert({ title: '打开文档失败', message: error instanceof Error ? error.message : '打开新窗口失败', type: 'error' });
    } finally {
      isOpeningDocumentRef.current = false;
      setIsLoadingDocument(false);
    }
  };

  const readRecentDocument = async (item: RecentDocumentItem) => {
    const opened = item.fileHandleId
      ? await readBrowserDocument((await getBrowserFile(item.fileHandleId)).handle)
      : item.path ? await openSangDocumentByPath(item.path) : undefined;
    if (!opened) throw new Error(`文件不存在或无法访问，请重新选择文件。\n${item.path || item.fileName || item.title}`);
    return opened;
  };

  const loadRecentDocument = async (item: RecentDocumentItem) => {
    await applyOpenedDocument(await readRecentDocument(item));
  };

  const handleOpenRecent = async (item: RecentDocumentItem) => {
    if (isOpeningDocumentRef.current) return;
    if (hasActiveDocumentRef.current && ((item.path && item.path === documentPath) || (item.fileHandleId && item.fileHandleId === browserFile?.id))) {
      setIsWelcomeOpen(false);
      return;
    }
    isOpeningDocumentRef.current = true;
    setIsLoadingDocument(true);
    try {
      const opened = await readRecentDocument(item);
      if (hasActiveDocumentRef.current) await sendDocumentToWindow(opened);
      else await applyOpenedDocument(opened);
    } catch (error) {
      setIsLoadingDocument(false);
      await modal.alert({ title: '打开文档失败', message: error instanceof Error ? error.message : '打开本地文档失败', type: 'error' });
    } finally {
      isOpeningDocumentRef.current = false;
      setIsLoadingDocument(false);
    }
  };

  const handleRemoveRecent = (id: string) => {
    const updated = removeRecentDocument(id);
    setRecentDocuments(updated);
  };

  const handleClearRecent = async () => {
    const ok = await modal.confirm({
      title: '清空最近记录',
      message: '确定清空所有最近打开的文件记录吗？（本地文件不会被删除）',
      confirmText: '清空记录',
      cancelText: '取消',
      variant: 'danger',
    });
    if (!ok) return;
    clearRecentDocuments();
    setRecentDocuments([]);
  };

  const handleOpenDocument = async () => {
    if (isOpeningDocumentRef.current) return;
    try {
      if (!isTauriEnvironment() && !supportsBrowserFilePicker()) {
        documentFileInputRef.current?.click();
        return;
      }
      isOpeningDocumentRef.current = true;
      let opened: OpenedDocument | undefined;
      if (isTauriEnvironment()) {
        opened = await openSangDocument();
      } else {
        const handle = await pickBrowserDocumentFile();
        if (!handle) return;
        setIsLoadingDocument(true);
        opened = await readBrowserDocument(handle);
      }
      if (opened) {
        setIsLoadingDocument(true);
        if (hasActiveDocumentRef.current) await sendDocumentToWindow(opened);
        else await applyOpenedDocument(opened);
      }
    } catch (error) {
      setIsLoadingDocument(false);
      await modal.alert({
        title: '打开文档失败',
        message: error instanceof Error ? error.message : '打开文档失败',
        type: 'error',
      });
    } finally {
      isOpeningDocumentRef.current = false;
      setIsLoadingDocument(false);
    }
  };

  const handleImportDocumentFile = async (file: File) => {
    if (isOpeningDocumentRef.current) return;
    isOpeningDocumentRef.current = true;
    setIsLoadingDocument(true);
    try {
      const opened = await readSangDocumentFile(file);
      if (hasActiveDocumentRef.current) await sendDocumentToWindow(opened);
      else await applyOpenedDocument(opened);
    } catch (error) {
      setIsLoadingDocument(false);
      await modal.alert({ title: '打开文档失败', message: error instanceof Error ? error.message : '打开文档失败', type: 'error' });
    } finally {
      isOpeningDocumentRef.current = false;
      setIsLoadingDocument(false);
    }
  };

  const handleOpenWordDocument = () => {
    wordFileInputRef.current?.click();
  };

  const handleImportWordFile = async (file: File) => {
    if (isOpeningDocumentRef.current) return;
    isOpeningDocumentRef.current = true;
    setIsLoadingDocument(true);
    try {
      const { importDocxFile } = await import('./utils/docxImporter');
      const imported = await importDocxFile(file);
      const importedId = crypto.randomUUID();
      await protectDocumentSession(importedId);
      clearDocumentAssetUrls();
      await Promise.all(imported.assets.map(asset => putDocumentAsset(importedId, asset)));

      const title = file.name.replace(/\.docx$/i, '').trim() || '未命名文档';
      const now = new Date().toISOString();
      const importedMeta = { ...structuredClone(DEFAULT_DOCUMENT_META), title };
      setDocumentId(importedId);
      setDocumentCreatedAt(now);
      setDocumentPath(undefined);
      setBrowserFile(undefined);
      setHistory([]);
      setInitialAiData(undefined);
      setMeta(importedMeta);
      setTheme(theme);
      setMarkdown(imported.markdown);
      setIsDocumentDirty(true);
      setHasActiveDocument(true);
      hasActiveDocumentRef.current = true;
      setIsWelcomeOpen(false);
      await refreshAssets(importedId);
      await refreshUnsavedDrafts();
    } catch (error) {
      setIsLoadingDocument(false);
      await modal.alert({
        title: '导入 Word 文档失败',
        message: error instanceof Error ? error.message : '无法读取该 Word 文档',
        type: 'error',
      });
    } finally {
      isOpeningDocumentRef.current = false;
      setIsLoadingDocument(false);
    }
  };

  const handleDeleteCustomTheme = (id: string) => {
    setCustomThemes((themes) => themes.filter((item) => item.id !== id));
    if (theme.id === id) handlePresetThemeChange(builtinThemes[0]);
  };

  // Export handlers
  const handleExportDocx = async () => {
    try {
      const { exportToDocx } = await import('./utils/docxExporter');
      await exportToDocx(markdown, meta, theme);
    } catch (err) {
      console.error('Docx export error:', err);
      await modal.alert({
        title: '导出 Word 遇到问题',
        message: '导出 Word 文件遇到问题，请检查文档内容与格式设置。',
        type: 'error',
      });
    }
  };

  const handleExportHtml = async () => {
    try {
      const { exportToHtmlFile } = await import('./utils/htmlExporter');
      await exportToHtmlFile(markdown, meta, theme);
    } catch (err) {
      console.error('HTML export error:', err);
      await modal.alert({
        title: '导出 HTML 遇到问题',
        message: '导出 HTML 文件遇到问题，请重试。',
        type: 'error',
      });
    }
  };

  const effectiveUiMode: 'dark' | 'light' = themeMode === 'system'
    ? (systemPrefersDark ? 'dark' : 'light')
    : themeMode;
  const uiMode = effectiveUiMode;
  const isDark = effectiveUiMode === 'dark';
  const previewTheme = useMemo(() => {
    const sourceTheme = hasActiveDocument ? theme : builtinThemes[0];
    return {
      ...sourceTheme,
      cover: sourceTheme.cover.logoUrl ? { ...sourceTheme.cover, logoUrl: resolveImageSrc(sourceTheme.cover.logoUrl) } : sourceTheme.cover,
      header: sourceTheme.header.logoUrl ? { ...sourceTheme.header, logoUrl: resolveImageSrc(sourceTheme.header.logoUrl) } : sourceTheme.header,
    };
  }, [assets, hasActiveDocument, theme]);
  const currentPreviewInputs = useMemo(() => ({ markdown, meta, theme: previewTheme }), [markdown, meta, previewTheme]);
  const previewInputs = usePreviewSnapshot(documentId, currentPreviewInputs);

  const aiToolContext: AiToolContext = {
    markdown,
    documentId,
    onSaveDocumentImage: async (image, description, signal) => {
      if (!hasActiveDocument || activeDocumentIdRef.current !== documentId) throw new Error('当前没有打开的文档。');
      const asset = await saveConversationImage(documentId, image, description, signal);
      if (activeDocumentIdRef.current === documentId) {
        setIsDocumentDirty(true);
        const loadedAssets = [...await listDocumentAssets(documentId), ...await listLibraryAssets()];
        if (activeDocumentIdRef.current === documentId) {
          registerAssetUrls(loadedAssets);
          setAssets(loadedAssets);
        }
      }
      return { id: asset.id, fileName: asset.fileName, description: asset.description, reference: getAssetReference(asset) };
    },
    getMeta: () => metaRef.current,
    getTheme: () => themeRef.current,
    onUpdateMeta: (update) => {
      const nextMeta = typeof update === 'function' ? update(metaRef.current) : update;
      metaRef.current = nextMeta;
      setMeta(nextMeta);
      setIsDocumentDirty(true);
    },
    onUpdateTheme: (update) => {
      // 同步写回 ref，工具才能立即读回真实主题（校验用它，而不是自己维护的镜像）。
      const nextTheme = typeof update === 'function' ? update(themeRef.current) : update;
      themeRef.current = nextTheme;
      setTheme(nextTheme);
      setIsDocumentDirty(true);
    },
    onSetHistory: setHistory,
    getHistory: () => historyRef.current,
    // 工具在整轮对话里持有的是发消息那一刻的快照，保存必须走最新一次渲染的处理器，
    // 否则同轮里 AI 刚应用的正文/主题改动会以旧内容落盘。
    onSaveDocument: (saveOptions) => saveDocumentRef.current(false, saveOptions),
    onStartDiffReview: (session, autoApprove) => {
      if (!hasActiveDocument || activeDocumentIdRef.current !== documentId) throw new Error('当前文档已切换，无法应用修改。');
      return startDiffReview(session, autoApprove);
    },
    onCancelDiffReview: handleCancelReview
  };

  if (isInitializing) {
    return <><DocumentLoadingScreen isDark={isDark} /><ModalDialogContainer isDark={isDark} /></>;
  }

  return (
    <div className={`flex flex-col h-screen w-screen overflow-hidden font-sans transition-colors duration-200 ${
      isDark ? 'dark-ui bg-[#121212] text-white' : 'light-ui bg-slate-100 text-slate-900'
    }`}>
      
      {/* Top Header Controls Bar */}
      <HeaderBar
        viewMode={viewMode}
        onViewModeChange={setViewMode}
        onExportDocx={handleExportDocx}
        onExportHtml={handleExportHtml}
        onExportSdc={handleExportSdc}
        overflowPageNumbers={overflowPageNumbers}
        onOpenPrintPdf={() => setShowPrintPdfModal(true)}
        onOpenJsonModal={() => setShowJsonModal(true)}
        onOpenImageManager={() => setShowImageManager(true)}
        themeMode={themeMode}
        onThemeModeChange={setThemeMode}
        effectiveUiMode={effectiveUiMode}
        isDocumentDirty={isDocumentDirty}
        saveStatus={saveStatus}
        saveError={saveError}
        lastSavedAt={lastSavedAt}
        saveTarget={documentPath || browserFile ? '本地文件' : '浏览器草稿'}
        onOpenWelcome={handleNewDocument}
        onNewDocument={handleNewDocument}
        onOpenDocument={() => void handleOpenDocument()}
        onOpenWordDocument={handleOpenWordDocument}
        onSaveDocument={() => void handleSaveDocument()}
        onSaveAs={isTauriEnvironment() || supportsBrowserSavePicker() ? () => void handleSaveAs() : undefined}
        onOpenHistory={() => setShowHistory(true)}
        onOpenAbout={() => setShowAboutModal(true)}
        onToggleAiAssistant={() => setIsAiFloatOpen(prev => !prev)}
        isAiAssistantOpen={isAiFloatOpen}
      />

      {/* Main Workspace Layout */}
      {hasActiveDocument && (
        <div
          ref={mainWorkspaceRef}
          className={`flex-1 flex overflow-hidden relative ${isDragging ? 'select-none cursor-col-resize' : ''}`}
        >
        
        {/* Left Column: Editor (Visible in 'split' and 'edit' mode) */}
        {(viewMode === 'split' || viewMode === 'edit') && (
          <div 
            style={{
              width: viewMode === 'split' ? `${splitRatio}%` : '100%',
              minWidth: viewMode === 'split' ? '15%' : undefined,
            }}
            className={`h-full flex flex-col border-r ${
              isDark ? 'border-[#2A2A2A] bg-[#181818]' : 'border-slate-200 bg-white'
            }`}
          >
            <Editor
              ref={editorRef}
              value={markdown}
              documentStyle={previewTheme.style}
              onChange={handleMarkdownChange}
              onNavigateToPreview={(position) => setPreviewNavigationTarget({
                position,
                requestId: ++previewNavigationRequestRef.current,
              })}
              scrollSyncEnabled={scrollSyncEnabled}
              onScrollSyncEnabledChange={(enabled) => {
                setScrollSyncEnabled(enabled);
                if (!enabled) setPreviewNavigationTarget(undefined);
              }}
              onScrollPositionChange={(position) => {
                if (!scrollSyncEnabled) return;
                setPreviewNavigationTarget({
                  position,
                  requestId: ++previewNavigationRequestRef.current,
                  behavior: 'auto',
                });
              }}
              assets={assets}
              uiMode={uiMode}
              documentId={documentId}
              onAssetsChanged={async () => { await refreshAssets(); setIsDocumentDirty(true); }}
              saveStatus={saveStatus === 'saving' ? 'saving' : isDocumentDirty || saveError ? 'unsaved' : 'saved'}
              lastSavedAt={lastSavedAt}
              reviewSession={diffReviewSession}
              onAcceptHunk={handleAcceptHunk}
              onRejectHunk={handleRejectHunk}
              onAcceptAllHunks={handleAcceptAllHunks}
              onRejectAllHunks={handleRejectAllHunks}
              onApplyResolution={handleApplyResolution}
              onCancelReview={handleCancelReview}
              onOpenAiAssistant={() => setIsAiFloatOpen(true)}
            />
          </div>
        )}

        {/* Resizable Middle Splitter Handle (Only in 'split' mode) */}
        {viewMode === 'split' && (
          <div
            ref={splitterRef}
            onMouseDown={handleMouseDownSplitter}
            className={`w-1.5 h-full cursor-col-resize select-none shrink-0 z-20 flex items-center justify-center transition-colors group ${
              isDragging
                ? 'bg-blue-600'
                : isDark
                ? 'bg-[#2A2A2A] hover:bg-blue-500/80'
                : 'bg-slate-200 hover:bg-blue-500/80'
            }`}
            title="按住拖拽调节左右栏宽度"
          >
            <div className={`w-0.5 h-8 rounded-full transition-colors ${
              isDragging ? 'bg-white' : 'bg-slate-400/50 group-hover:bg-white'
            }`} />
          </div>
        )}

        {/* Center / Right Column: A4 Live Preview (Visible in 'split' and 'preview' mode) */}
        {(viewMode === 'split' || viewMode === 'preview') && (
          <div className={`flex-1 min-w-[240px] h-full flex flex-col overflow-hidden ${
            isDark ? 'bg-[#1E1E1E]' : 'bg-slate-200/80'
          }`}>
            <A4Preview
              markdown={previewInputs.markdown}
              onMarkdownChange={handleMarkdownChange}
              getLatestMarkdown={getLatestMarkdown}
              isConfigPanelOpen={isConfigPanelOpen}
              meta={previewInputs.meta}
              theme={previewInputs.theme}
              assetRevision={assets}
              uiMode={uiMode}
              viewMode={viewMode}
              navigationTarget={previewNavigationTarget}
              onNavigateToEditor={handlePreviewNavigate}
              scrollSyncEnabled={scrollSyncEnabled}
              onScrollPositionChange={handlePreviewScroll}
              onOverflowPageNumbersChange={handlePreviewOverflow}
            />
          </div>
        )}

        {/* Far Right Sidebar: Style Configuration Panel */}
        {viewMode !== 'edit' && isConfigPanelOpen && (
          <div ref={configPanelRef} className={`w-[360px] xl:w-[400px] h-full hidden lg:block shrink-0 border-l ${
            isDark ? 'bg-[#181818] border-[#2A2A2A]' : 'bg-white border-slate-200'
          }`}>
            <StyleConfigPanel 
              theme={theme}
              themes={[...builtinThemes, ...customThemes]}
              customThemeIds={customThemes.map((item) => item.id)}
              onThemeChange={handlePresetThemeChange}
              meta={meta}
              assets={assets}
              onChange={(value) => { setTheme(value); setIsDocumentDirty(true); }}
              onMetaChange={(value) => { setMeta(value); setIsDocumentDirty(true); }}
              uiMode={uiMode}
            />
          </div>
        )}

        {/* Side Floating Edge Toggle Handle for Right Config Panel */}
        {viewMode !== 'edit' && (
          <button
            onClick={() => setIsConfigPanelOpen(prev => !prev)}
            className={`hidden lg:flex items-center justify-center absolute top-1/2 -translate-y-1/2 z-30 transition-all ${
              isConfigPanelOpen
                ? 'right-[360px] xl:right-[400px] w-4.5 h-14 rounded-l-lg border-y border-l shadow-md'
                : 'right-0 w-5 h-16 rounded-l-lg border-y border-l shadow-xl'
            } ${
              isDark
                ? 'bg-[#222222] hover:bg-[#2C2C2C] border-[#383838] text-zinc-300 hover:text-white'
                : 'bg-white hover:bg-slate-100 border-slate-300 text-slate-600 hover:text-slate-900'
            }`}
            title={isConfigPanelOpen ? "收起设置面板" : "展开设置面板"}
          >
            {isConfigPanelOpen ? (
              <ChevronRight className="w-3.5 h-3.5" />
            ) : (
              <ChevronLeft className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        </div>
      )}

      {/* JSON Theme Import / Export Modal */}
      <DocumentHistoryModal
        isOpen={showHistory}
        isDark={isDark}
        history={history}
        currentMarkdown={markdown}
        currentTheme={theme}
        onCreateVersion={() => void handleCreateVersion()}
        onClose={() => setShowHistory(false)}
        onRestore={(entry) => { setMarkdown(entry.markdown); setMeta(entry.meta); setTheme(entry.theme); setIsDocumentDirty(true); setShowHistory(false); }}
        onDelete={(entry) => { setHistory((prev) => prev.filter((item) => item.id !== entry.id)); setIsDocumentDirty(true); }}
        onClear={() => { setHistory([]); setIsDocumentDirty(true); }}
      />

      {/* Document File Input for Open */}
      <input
        ref={wordFileInputRef}
        type="file"
        accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleImportWordFile(file);
          event.target.value = '';
        }}
      />

      <input
        ref={documentFileInputRef}
        type="file"
        accept=".sdc,application/vnd.sangdoccraft.document+zip"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) void handleImportDocumentFile(file);
          event.target.value = '';
        }}
      />

      {/* JSON Theme Import / Export Modal */}
      <ImageManager
        isOpen={showImageManager}
        documentId={documentId}
        assets={assets}
        markdown={markdown}
        theme={theme}
        isDark={isDark}
        onClose={() => setShowImageManager(false)}
        onAssetsChanged={async () => { await refreshAssets(); setIsDocumentDirty(true); }}
        onInsert={(imageMarkdown) => editorRef.current?.insertAtSelection(`\n\n${imageMarkdown}\n\n`)}
        onDocumentContentChange={(nextMarkdown, nextTheme) => {
          setMarkdown(nextMarkdown);
          setTheme(nextTheme);
          setIsDocumentDirty(true);
        }}
      />

      {/* JSON Theme Import / Export Modal */}
      <JsonThemeModal
        isOpen={showJsonModal}
        onClose={() => setShowJsonModal(false)}
        currentTheme={theme}
        builtinThemes={builtinThemes}
        customThemes={customThemes}
        onApplyTheme={handlePresetThemeChange}
        onSaveTheme={handleSaveCustomTheme}
        onDeleteTheme={handleDeleteCustomTheme}
        isDark={isDark}
      />

      {/* About Modal */}
      <AboutModal
        isOpen={showAboutModal}
        onClose={() => setShowAboutModal(false)}
        isDark={isDark}
      />

      <PrintPdfModal
        isOpen={showPrintPdfModal}
        onClose={() => setShowPrintPdfModal(false)}
        markdown={markdown}
        meta={meta}
        theme={previewTheme}
        isDark={isDark}
      />

      {/* Word-style Welcome Dashboard / Template Center */}
      <WelcomeDashboard
        isOpen={isWelcomeOpen && !isLoadingDocument}
        onClose={() => { if (!isClosingDocument) setIsWelcomeOpen(false); }}
        onCloseDocument={handleCloseDocument}
        isClosingDocument={isClosingDocument}
        canClose={hasActiveDocument}
        currentDocument={hasActiveDocument ? {
          title: resolveDocumentTitle({ themeTitle: meta.title, documentPath: documentPath || browserFile?.handle.name, markdown }),
          isSaving: saveStatus === 'saving',
          hasUnsavedChanges: isDocumentDirty || saveStatus === 'unsaved',
          saveError,
        } : undefined}
        isDark={isDark}
        themeMode={themeMode}
        onThemeModeChange={setThemeMode}
        isTauri={isTauriEnvironment()}
        onSelectTemplate={handleSelectTemplate}
        onOpenLocalFile={handleOpenDocument}
        onOpenWordDocument={handleOpenWordDocument}
        onOpenAbout={() => setShowAboutModal(true)}
        drafts={unsavedDrafts}
        onRestoreDraft={handleRestoreDraft}
        onDeleteDraft={handleDeleteDraft}
        onClearAllDrafts={handleClearAllDrafts}
        recentDocuments={recentDocuments}
        onOpenRecent={handleOpenRecent}
        onRemoveRecent={handleRemoveRecent}
        onClearRecent={handleClearRecent}
      />

      {/* Modal Dialog System (replaces native alert and confirm) */}
      {isLoadingDocument && <DocumentLoadingScreen isDark={isDark} />}
      <ModalDialogContainer isDark={isDark} />
      <PwaUpdatePrompt isDark={isDark} />

      <DocumentAssistant
        key={documentId}
        open={isAiFloatOpen && !isWelcomeOpen}
        onOpenChange={setIsAiFloatOpen}
        toolContext={aiToolContext}
        documentId={documentId}
        isDark={isDark}
        initialData={initialAiData}
        onChange={handleAiChange}
        onStorageReady={handleAiStorageReady}
        onBusyChange={handleAiBusyChange}
      />

    </div>
  );
}
