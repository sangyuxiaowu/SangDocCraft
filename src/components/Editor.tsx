import React, { forwardRef, useEffect, useImperativeHandle, useState } from 'react';
import { EditorSelection } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { foldEffect } from '@codemirror/language';
import { 
  Heading1, 
  Heading2, 
  Heading3, 
  Heading4,
  Bold, 
  Italic, 
  Superscript,
  Subscript,
  List, 
  ListOrdered, 
  Quote, 
  Code, 
  Table, 
  Minus, 
  FilePlus, 
  FileCode,
  Type,
  Image as ImageIcon,
  Sparkles,
  GitPullRequest,
  Settings,
  RotateCcw,
  Search,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  X
} from 'lucide-react';
import { openSearchPanel } from '@codemirror/search';
import { getPageBreakInsertion } from '../utils/pageBreaks';
import type { DocumentAsset } from '../types';
import { ImagePicker } from './ImagePicker';
import { HtmlTemplateManager } from './HtmlTemplateManager';
import { formatImageDimensionSuffix } from '../utils/imageDimensions';
import { createDocumentAsset } from '../utils/documentPackage';
import { putDocumentAsset } from '../utils/imageRepository';
import { registerAssetUrl } from '../utils/assetUrlRegistry';
import { DiffReviewSession } from '../types/ai';
import { useMarkdownEditor } from './editor/useMarkdownEditor';
import { getReviewPositions } from './editor/aiReview';
import { getMarkdownFoldBlocks } from './editor/markdownExtensions';
import { getDiffSummary } from '../utils/diffUtils';
import type { EditorTypography } from './editor/editorTheme';
import type { DocumentColors } from '../utils/documentColors';

interface EditorProps {
  value: string;
  documentStyle?: DocumentColors;
  onChange: (val: string) => void;
  onNavigateToPreview?: (position: number) => void;
  scrollSyncEnabled?: boolean;
  onScrollSyncEnabledChange?: (enabled: boolean) => void;
  onScrollPositionChange?: (position: number) => void;
  assets: DocumentAsset[];
  uiMode?: 'dark' | 'light';
  documentId: string;
  onAssetsChanged: () => Promise<void>;
  saveStatus: 'saved' | 'saving' | 'unsaved';
  lastSavedAt: string | null;
  reviewSession?: DiffReviewSession | null;
  onAcceptHunk?: (hunkId: string) => void;
  onRejectHunk?: (hunkId: string) => void;
  onAcceptAllHunks?: () => void;
  onRejectAllHunks?: () => void;
  onApplyResolution?: () => void;
  onCancelReview?: () => void;
  onOpenAiAssistant?: () => void;
}

export interface EditorHandle {
  insertAtSelection: (text: string) => void;
  navigateToPosition: (position: number) => void;
  scrollToPosition: (position: number) => void;
}

const DEFAULT_EDITOR_TYPOGRAPHY: EditorTypography = {
  fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
  fontSize: 12,
  lineHeight: 1.625,
};

const EDITOR_TYPOGRAPHY_STORAGE_KEY = 'sangdoccraft_editor_typography';

export function getSelectionStats(text: string) {
  const characters = Array.from(text).length;
  const lines = text === '' ? 0 : text.split(/\r\n|\r|\n/).length;
  return {
    characters,
    textCharacters: Array.from(text.replace(/[\p{P}\s]/gu, '')).length,
    charactersWithoutLineBreaks: Array.from(text.replace(/[\r\n]/g, '')).length,
    charactersWithoutSpacesAndLineBreaks: Array.from(text.replace(/[\s]/gu, '')).length,
    lines,
    nonEmptyLines: text === '' ? 0 : text.split(/\r\n|\r|\n/).filter((line) => line.trim().length > 0).length,
  };
}

function loadEditorTypography(): EditorTypography {
  try {
    const saved = localStorage.getItem(EDITOR_TYPOGRAPHY_STORAGE_KEY);
    if (!saved) return DEFAULT_EDITOR_TYPOGRAPHY;
    return { ...DEFAULT_EDITOR_TYPOGRAPHY, ...JSON.parse(saved) };
  } catch {
    return DEFAULT_EDITOR_TYPOGRAPHY;
  }
}

export const Editor = forwardRef<EditorHandle, EditorProps>(({ 
  value, 
  documentStyle,
  onChange, 
  onNavigateToPreview, 
  scrollSyncEnabled = false,
  onScrollSyncEnabledChange,
  onScrollPositionChange,
  assets, 
  uiMode = 'dark', 
  documentId, 
  onAssetsChanged, 
  saveStatus, 
  lastSavedAt,
  reviewSession,
  onAcceptHunk,
  onRejectHunk,
  onAcceptAllHunks,
  onRejectAllHunks,
  onApplyResolution,
  onCancelReview,
  onOpenAiAssistant
}, ref) => {
  const [showImagePicker, setShowImagePicker] = useState(false);
  const [showHtmlTemplates, setShowHtmlTemplates] = useState(false);
  const [isPastingImage, setIsPastingImage] = useState(false);
  const [editorTypography, setEditorTypography] = useState(loadEditorTypography);
  const [selectedText, setSelectedText] = useState('');
  const isDark = uiMode === 'dark';
  const { hostRef, viewRef, navigateToPosition, scrollToPosition } = useMarkdownEditor({
    value, documentId, isDark, typography: editorTypography, reviewSession, onAcceptHunk, onRejectHunk,
    onChange, onSelectionChange: setSelectedText, onPaste: handlePaste,
    scrollSyncEnabled, onNavigateToPreview, onScrollPositionChange,
  });

  useEffect(() => {
    localStorage.setItem(EDITOR_TYPOGRAPHY_STORAGE_KEY, JSON.stringify(editorTypography));
  }, [editorTypography]);

  // Insert helper for formatting buttons
  const insertText = (before: string, after: string = '', defaultText: string = '') => {
    const view = viewRef.current;
    if (!view || reviewSession) return;
    const { from: start, to: end } = view.state.selection.main;
    const selectedText = view.state.sliceDoc(start, end);
    const insertContent = selectedText || defaultText;
    const replacement = `${before}${insertContent}${after}`;
    view.dispatch({
      changes: { from: start, to: end, insert: replacement },
      selection: EditorSelection.single(start + before.length, start + before.length + insertContent.length),
      userEvent: 'input.format',
      annotations: isolateHistory.of('full'),
    });
    view.focus();
  };
  async function handlePaste(event: ClipboardEvent, view: EditorView) {
    const imageItem = Array.from(event.clipboardData?.items ?? []).find((item) => item.type.startsWith('image/'));
    if (!imageItem) return;
    event.preventDefault();

    const file = imageItem.getAsFile();
    if (!file) return;
    const { from: selectionStart, to: selectionEnd } = view.state.selection.main;

    setIsPastingImage(true);
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const now = new Date();
      const timestamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}_${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const asset = await createDocumentAsset(data, {
        fileName: `screenshot_${timestamp}.png`,
        description: '剪贴板截图',
        mediaType: file.type || 'image/png',
        scope: 'document',
      });

      await putDocumentAsset(documentId, asset);
      registerAssetUrl(asset);
      await onAssetsChanged();

      const imageMarkdown = `\n\n![截图_${timestamp.slice(-4)}](@images/${asset.id})\n\n`;
      if (viewRef.current !== view || view.state.readOnly) return;
      const start = Math.min(selectionStart, view.state.doc.length);
      const end = Math.min(selectionEnd, view.state.doc.length);
      view.dispatch({
        changes: { from: start, to: end, insert: imageMarkdown },
        selection: EditorSelection.cursor(start + imageMarkdown.length),
        userEvent: 'input.paste',
        annotations: isolateHistory.of('full'),
      });
      view.focus();
    } catch (error) {
      console.error('Failed to process pasted screenshot:', error);
    } finally {
      setIsPastingImage(false);
    }
  }

  const insertTable = () => {
    const tableTemplate = `\n\n<!-- caption: 题注内容 -->\n| 表头1 | 表头2 | 表头3 |\n| :--- | :---: | ---: |\n| 内容数据A | 中心对齐 | 右对齐 |\n| 内容数据B | 中心对齐 | 右对齐 |\n\n`;
    insertText(tableTemplate, '', '');
  };

  const insertPageBreak = () => {
    const view = viewRef.current;
    if (!view || reviewSession) return;
    const insertion = getPageBreakInsertion(view.state.doc.toString(), view.state.selection.main.from);
    view.dispatch({ selection: { anchor: insertion.position } });
    insertText(insertion.text);
  };

  useImperativeHandle(ref, () => ({
    insertAtSelection: (text: string) => insertText(text),
    navigateToPosition,
    scrollToPosition,
  }));

  const lineCount = value.split('\n').length;
  const wordCount = value.length;
  const selectionStats = getSelectionStats(selectedText);

  const btnHoverClass = isDark
    ? 'hover:bg-[#2A2A2A] text-zinc-300 hover:text-white'
    : 'hover:bg-slate-200 text-slate-700 hover:text-slate-900';

  const dividerClass = isDark ? 'bg-[#2A2A2A]' : 'bg-slate-200';

  return (
    <div className={`flex flex-col h-full ${isDark ? 'bg-[#181818] text-white' : 'bg-white text-slate-900'} transition-colors duration-200`}>
      
      {/* Format Toolbar */}
      <div className={`${isDark ? 'bg-[#121212] border-[#2A2A2A] text-zinc-300' : 'bg-slate-50 border-slate-200 text-slate-700'} border-b px-3 py-2 flex items-center gap-1 flex-wrap text-xs transition-colors duration-200`}>
        
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('# ', '', '')}
          className={`p-1.5 rounded transition font-bold ${btnHoverClass}`}
          title="一级标题 H1"
        >
          <Heading1 className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('## ', '', '')}
          className={`p-1.5 rounded transition font-bold ${btnHoverClass}`}
          title="二级标题 H2"
        >
          <Heading2 className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('### ', '', '')}
          className={`p-1.5 rounded transition font-bold ${btnHoverClass}`}
          title="三级标题 H3"
        >
          <Heading3 className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('#### ', '', '')}
          className={`p-1.5 rounded transition font-bold ${btnHoverClass}`}
          title="四级标题 H4"
        >
          <Heading4 className="w-4 h-4" />
        </button>

        <div className={`w-px h-4 mx-1 ${dividerClass}`} />

        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('**', '**', '加粗文本')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="粗体"
        >
          <Bold className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('*', '*', '斜体文本')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="斜体"
        >
          <Italic className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('<sup>', '</sup>', '上标文本')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="上标"
        >
          <Superscript className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('<sub>', '</sub>', '下标文本')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="下标"
        >
          <Subscript className="w-4 h-4" />
        </button>

        <div className={`w-px h-4 mx-1 ${dividerClass}`} />

        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('* ', '', '')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="无序列表"
        >
          <List className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('1. ', '', '')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="有序列表"
        >
          <ListOrdered className="w-4 h-4" />
        </button>

        <div className={`w-px h-4 mx-1 ${dividerClass}`} />

        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('> ', '', '')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="引用块"
        >
          <Quote className="w-4 h-4" />
        </button>
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => insertText('```json\n', '\n```', '// 代码内容')}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="代码块"
        >
          <Code className="w-4 h-4" />
        </button>

        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={insertTable}
          className={`p-1.5 rounded transition flex items-center gap-1 ${btnHoverClass}`}
          title="插入格式化表格"
        >
          <Table className="w-4 h-4 text-blue-500" />
        </button>

        <button
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setShowImagePicker(true)}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="从图片库插入图片"
        >
          <ImageIcon className="w-4 h-4 text-blue-500" />
        </button>

        <button
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setShowHtmlTemplates(true)}
          disabled={!!reviewSession}
          className={`p-1.5 rounded transition disabled:opacity-40 ${btnHoverClass}`}
          title="HTML 模板管理"
          aria-label="HTML 模板管理"
        >
          <FileCode className="w-4 h-4 text-blue-500" />
        </button>

        <div className={`w-px h-4 mx-1 ${dividerClass}`} />

        {/* Page Break Tag Insert */}
        <button
          onMouseDown={(e) => e.preventDefault()}
          onClick={insertPageBreak}
          className={`p-1.5 rounded transition ${btnHoverClass}`}
          title="插入强行分页标志 <!-- pagebreak -->"
        >
          <FilePlus className="w-4 h-4" />
        </button>

        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            const view = viewRef.current;
            if (view) openSearchPanel(view);
          }}
          className={`p-1.5 rounded transition disabled:opacity-40 ${btnHoverClass}`}
          title="查找和替换 (Ctrl+F / Cmd+F)"
          aria-label="查找和替换"
        >
          <Search className="w-4 h-4" />
        </button>

        {/* AI Assistant Quick Trigger */}
        {onOpenAiAssistant && (
          <>
            <div className={`w-px h-4 mx-1 ${dividerClass}`} />
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={onOpenAiAssistant}
              className={`p-1.5 rounded transition flex items-center gap-1.5 text-blue-500 hover:bg-blue-500/10 font-medium ${
                reviewSession ? 'bg-blue-500/10 ring-1 ring-blue-500/30' : ''
              }`}
              title="打开 AI 辅助写作浮窗"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="text-xs hidden sm:inline">AI 辅助</span>
            </button>
          </>
        )}

        {reviewSession && (
          <div className="ml-auto flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 text-[11px] font-semibold">
            <GitPullRequest className="w-3 h-3" />
            <span>对比审查中</span>
          </div>
        )}

        <details className={`${reviewSession ? '' : 'ml-auto'} relative group`}>
          <summary
            className={`list-none p-1.5 rounded transition cursor-pointer [&::-webkit-details-marker]:hidden ${btnHoverClass}`}
            title="编辑器字体设置"
            aria-label="编辑器字体设置"
          >
            <Settings className="w-4 h-4" />
          </summary>
          <div className={`absolute right-0 top-9 z-30 w-64 border rounded-md shadow-xl p-3 normal-case tracking-normal ${
            isDark ? 'bg-[#181818] border-zinc-700 text-zinc-200' : 'bg-white border-slate-200 text-slate-700'
          }`}>
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-bold">编辑器字体</span>
              <button
                type="button"
                onClick={() => setEditorTypography(DEFAULT_EDITOR_TYPOGRAPHY)}
                className={`p-1 rounded transition ${btnHoverClass}`}
                title="恢复默认字体设置"
                aria-label="恢复默认字体设置"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
            <label className="block mb-3">
              <span className="block text-[11px] mb-1">字体</span>
              <select
                aria-label="编辑器字体"
                value={editorTypography.fontFamily}
                onChange={(event) => setEditorTypography((current) => ({ ...current, fontFamily: event.target.value }))}
                className={`w-full h-8 px-2 rounded border text-xs outline-none focus:border-blue-500 ${
                  isDark ? 'bg-[#121212] border-zinc-700' : 'bg-white border-slate-300'
                }`}
              >
                <option value="ui-monospace, SFMono-Regular, Consolas, monospace">等宽字体</option>
                <option value="'Microsoft YaHei', sans-serif">微软雅黑</option>
                <option value="SimSun, serif">宋体</option>
                <option value="KaiTi, serif">楷体</option>
              </select>
            </label>
            <label className="block mb-3">
              <span className="flex justify-between text-[11px] mb-1"><span>字号</span><strong>{editorTypography.fontSize}px</strong></span>
              <input
                type="range"
                aria-label="编辑器字号"
                min="10"
                max="32"
                step="1"
                value={editorTypography.fontSize}
                onChange={(event) => setEditorTypography((current) => ({ ...current, fontSize: Number(event.target.value) }))}
                className="w-full accent-blue-500"
              />
            </label>
            <label className="block">
              <span className="flex justify-between text-[11px] mb-1"><span>行距</span><strong>{editorTypography.lineHeight.toFixed(1)}</strong></span>
              <input
                type="range"
                aria-label="编辑器行距"
                min="1.2"
                max="2.4"
                step="0.1"
                value={editorTypography.lineHeight}
                onChange={(event) => setEditorTypography((current) => ({ ...current, lineHeight: Number(event.target.value) }))}
                className="w-full accent-blue-500"
              />
            </label>
          </div>
        </details>

      </div>

      {reviewSession && (() => {
        const summary = getDiffSummary(reviewSession.hunks);
        const matchesOriginal = value.replace(/\r\n/g, '\n') === reviewSession.originalText.replace(/\r\n/g, '\n');
        const reviewButton = 'inline-flex h-7 shrink-0 items-center justify-center gap-1.5 rounded border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-40';
        const neutralButton = isDark
          ? 'border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white'
          : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900';
        const navigateChange = (direction: 1 | -1) => {
          const view = viewRef.current;
          if (!view || !matchesOriginal) return;
          const positions = getReviewPositions(view.state.doc, reviewSession.hunks);
          const cursor = view.state.selection.main.from;
          const target = direction === 1
            ? positions.find(position => position.from > cursor) ?? positions[0]
            : [...positions].reverse().find(position => position.from < cursor) ?? positions[positions.length - 1];
          if (target) navigateToPosition(target.from);
        };
        return (
          <div className={`shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 border-b text-xs ${isDark ? 'bg-[#121212] border-[#2A2A2A]' : 'bg-slate-50 border-slate-200'}`}>
            <span className="font-medium">AI 修改：{summary.totalChanges} 处 <span className={summary.pendingCount ? (isDark ? 'text-amber-400' : 'text-amber-700') : (isDark ? 'text-emerald-400' : 'text-emerald-700')}>· 待确认 {summary.pendingCount} 处</span></span>
            {!matchesOriginal && <span className="text-rose-500">正文已变化，无法显示行内差异</span>}
            <div className="flex items-center gap-1">
              <button type="button" className={`${reviewButton} ${neutralButton} w-7 px-0`} onClick={() => navigateChange(-1)} disabled={!matchesOriginal} title="上一处变更" aria-label="上一处变更"><ChevronUp className="w-4 h-4" /></button>
              <button type="button" className={`${reviewButton} ${neutralButton} w-7 px-0`} onClick={() => navigateChange(1)} disabled={!matchesOriginal} title="下一处变更" aria-label="下一处变更"><ChevronDown className="w-4 h-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" className={`${reviewButton} ${isDark ? 'border-emerald-800 bg-emerald-950/40 text-emerald-300 hover:bg-emerald-900/60' : 'border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`} onClick={onAcceptAllHunks}><CheckCheck className="w-3.5 h-3.5" />全部接受</button>
              <button type="button" className={`${reviewButton} ${neutralButton}`} onClick={onRejectAllHunks}><RotateCcw className="w-3.5 h-3.5" />全部保留原文</button>
              <button type="button" className={`${reviewButton} border-blue-600 bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-100 ${isDark ? 'disabled:border-zinc-700 disabled:bg-zinc-800 disabled:text-zinc-400' : 'disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-500'}`} disabled={summary.pendingCount > 0} onClick={onApplyResolution}><Check className="w-3.5 h-3.5" />完成审查</button>
              <button type="button" className={`${reviewButton} ${neutralButton} w-7 px-0`} onClick={onCancelReview} title="取消审查" aria-label="取消审查"><X className="w-4 h-4" /></button>
            </div>
          </div>
        );
      })()}

      {/* Editor Content Area */}
      <div className={`flex-1 relative flex overflow-hidden ${isDark ? 'bg-[#0A0A0A]' : 'bg-white'}`}>
        <div ref={hostRef} className="w-full h-full min-w-0" />
      </div>

      {/* Editor Footer Status */}
      <div className={`h-8 shrink-0 ${isDark ? 'bg-[#121212] border-[#2A2A2A] text-zinc-500' : 'bg-slate-50 border-slate-200 text-slate-600'} border-t px-3 md:px-4 flex items-center justify-between text-[10px] font-bold uppercase tracking-widest transition-colors duration-200`}>
        <div className="flex min-w-0 items-center gap-3 sm:gap-4">
          <label className={`flex items-center gap-1.5 shrink-0 normal-case tracking-normal cursor-pointer ${scrollSyncEnabled ? 'text-blue-500' : ''}`}>
            <input
              type="checkbox"
              role="switch"
              aria-label="滚动同步"
              checked={scrollSyncEnabled}
              onChange={(event) => onScrollSyncEnabledChange?.(event.target.checked)}
              className="peer sr-only"
            />
            <span className={`relative w-7 h-4 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-1 ${
              scrollSyncEnabled ? 'bg-blue-600' : isDark ? 'bg-zinc-700' : 'bg-slate-300'
            }`}>
              <span className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white shadow-sm transition-transform ${scrollSyncEnabled ? 'translate-x-3' : ''}`} />
            </span>
            <span>滚动同步</span>
          </label>
          <span>行数: <strong className={isDark ? 'text-zinc-200' : 'text-slate-800'}>{lineCount}</strong></span>
          <span>字符数: <strong className={isDark ? 'text-zinc-200' : 'text-slate-800'}>{wordCount}</strong></span>
          {selectedText && (
            <span className="relative group normal-case tracking-normal cursor-default text-blue-500" tabIndex={0}>
              已选择 <strong>{selectionStats.characters}</strong> 字符
              <span className={`absolute hidden group-hover:block group-focus:block left-0 bottom-6 z-30 w-52 rounded-md border p-3 shadow-xl text-[11px] leading-5 font-normal ${
                isDark ? 'bg-[#181818] border-zinc-700 text-zinc-200' : 'bg-white border-slate-200 text-slate-700'
              }`} role="tooltip">
                <span className="flex justify-between"><span>字符数</span><strong>{selectionStats.characters}</strong></span>
                <span className="flex justify-between"><span>文字数（不含标点符号）</span><strong>{selectionStats.textCharacters}</strong></span>
                <span className="flex justify-between"><span>字符数（不含换行）</span><strong>{selectionStats.charactersWithoutLineBreaks}</strong></span>
                <span className="flex justify-between"><span>字符数（不含空格和换行）</span><strong>{selectionStats.charactersWithoutSpacesAndLineBreaks}</strong></span>
                <span className="flex justify-between"><span>行数</span><strong>{selectionStats.lines}</strong></span>
                <span className="flex justify-between"><span>非空行数</span><strong>{selectionStats.nonEmptyLines}</strong></span>
              </span>
            </span>
          )}
          {isPastingImage && <span className="text-indigo-500 normal-case tracking-normal animate-pulse">正在转存粘贴截图...</span>}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {saveStatus === 'saving' && <span className="text-blue-500 normal-case tracking-normal animate-pulse">正在保存草稿...</span>}
          {saveStatus === 'unsaved' && <span className="text-amber-500 normal-case tracking-normal">有未保存修改</span>}
          {saveStatus === 'saved' && (
            <span className="text-emerald-500 normal-case tracking-normal">
              已保存{lastSavedAt ? ` ${lastSavedAt}` : ''}
            </span>
          )}
          <div className={`w-px h-3 ${isDark ? 'bg-[#2A2A2A]' : 'bg-slate-200'}`} />
          <FileCode className="w-3.5 h-3.5 text-blue-500" />
        </div>
      </div>

      <ImagePicker
        isOpen={showImagePicker}
        assets={assets}
        isDark={isDark}
        showDimensions
        onClose={() => setShowImagePicker(false)}
        onSelect={(reference, asset, dimensions) => {
          const altText = (asset.description || asset.fileName).replace(/[[\]]/g, '');
          insertText(`\n\n![${altText}](${reference})${formatImageDimensionSuffix(dimensions)}\n\n`);
          setShowImagePicker(false);
        }}
      />

      {showHtmlTemplates && (
        <HtmlTemplateManager
          isDark={isDark}
          documentStyle={documentStyle}
          onClose={() => setShowHtmlTemplates(false)}
          onInsert={(block) => {
            const view = viewRef.current;
            if (!view || reviewSession) return;
            const start = view.state.selection.main.from;
            const insertion = view.state.toText(`\n\n${block}\n\n`).toString();
            insertText(insertion);
            const end = start + insertion.length;
            const blocks = getMarkdownFoldBlocks(view.state).filter((fold) =>
              fold.kind === 'html' && fold.start >= start && fold.to <= end,
            );
            view.dispatch({
              selection: EditorSelection.cursor(end),
              effects: blocks.map((fold) => foldEffect.of(fold)),
            });
            setShowHtmlTemplates(false);
          }}
        />
      )}

    </div>
  );
});

Editor.displayName = 'Editor';
