import React, { useState, useMemo } from 'react';
import { 
  History, 
  RotateCcw, 
  Trash2, 
  X, 
  Clock, 
  FileText, 
  Check, 
  Copy, 
  Sparkles, 
  Palette, 
  Save, 
  ArrowRight,
  Tag
} from 'lucide-react';
import type { DocumentHistoryEntry, DocumentTheme } from '../types';
import { getHistoryCreationType } from '../utils/documentHistory';
import { computeLineDiff, getCharacterChangeStats } from '../utils/diffUtils';
import { modal } from '../utils/modalDialog';

interface DocumentHistoryModalProps {
  isOpen: boolean;
  isDark: boolean;
  history: DocumentHistoryEntry[];
  currentMarkdown: string;
  currentTheme: DocumentTheme;
  onClose: () => void;
  onRestore: (entry: DocumentHistoryEntry) => void;
  onDelete: (entry: DocumentHistoryEntry) => void;
  onClear: () => void;
  onCreateVersion: () => void;
}

export const DocumentHistoryModal: React.FC<DocumentHistoryModalProps> = ({
  isOpen,
  isDark,
  history,
  currentMarkdown,
  currentTheme,
  onClose,
  onRestore,
  onDelete,
  onClear,
  onCreateVersion,
}) => {
  const [selectedEntryId, setSelectedEntryId] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const reversedHistory = useMemo(() => {
    return [...history].reverse();
  }, [history]);

  const selectedEntry = useMemo(() => {
    if (!reversedHistory.length) return null;
    return reversedHistory.find((e) => e.id === selectedEntryId) || reversedHistory[0];
  }, [reversedHistory, selectedEntryId]);

  const getStyleUpdateStatus = (entry: DocumentHistoryEntry) => {
    const { id: _entryId, name: _entryName, description: _entryDescription, ...entryStyle } = entry.theme || {};
    const { id: _currentId, name: _currentName, description: _currentDescription, ...currentStyle } = currentTheme || {};
    return JSON.stringify(entryStyle) === JSON.stringify(currentStyle);
  };

  const selectedDiff = useMemo(() => {
    // 面板关闭时不算 diff：App 每次按键都会重渲染本组件，整篇 LCS 会压到输入路径上。
    if (!isOpen || !selectedEntry) return [];
    return computeLineDiff(selectedEntry.markdown, currentMarkdown);
  }, [isOpen, selectedEntry, currentMarkdown]);

  const selectedCharacterChanges = useMemo(() => {
    return getCharacterChangeStats(selectedDiff);
  }, [selectedDiff]);

  // 版本号只来自历史条目的 versionId；meta.version 是封面的“文档版本”（如 V1.0），
  // 与历史版本不是一回事，不在这里展示。
  const selectedEntryVersion = selectedEntry?.versionId ? `v${selectedEntry.versionId}` : '';
  /** 最新快照代表文档当前状态，不参与单独删除 */
  const latestEntryId = reversedHistory[0]?.id;

  if (!isOpen) return null;

  const handleDeleteClick = async (entry: DocumentHistoryEntry) => {
    if (entry.id === latestEntryId) return;

    const timeStr = new Date(entry.createdAt).toLocaleString();
    const ok = await modal.confirm({
      title: '删除历史快照',
      message: `确定删除 ${timeStr} 的历史快照吗？此操作无法撤销。`,
      confirmText: '删除快照',
      cancelText: '取消',
      variant: 'danger',
    });
    if (ok) {
      onDelete(entry);
      if (selectedEntry?.id === entry.id) setSelectedEntryId('');
    }
  };

  const handleRestoreClick = async (entry: DocumentHistoryEntry) => {
    const timeStr = new Date(entry.createdAt).toLocaleString();
    const entryVersion = entry.versionId ? `v${entry.versionId}` : '';
    const ok = await modal.confirm({
      title: '恢复历史快照',
      message: `确定要恢复至 ${timeStr}${entryVersion ? `（${entryVersion}）` : ''} 的快照吗？\n当前未保存的修改将被此历史快照覆盖。`,
      confirmText: '确认恢复',
      cancelText: '取消',
      variant: 'warning',
    });
    if (ok) {
      onRestore(entry);
      onClose();
    }
  };

  const handleClearClick = async () => {
    const ok = await modal.confirm({
      title: '清空历史快照',
      message: '确定清空所有文档历史快照记录吗？此操作将彻底删除历史记录且无法撤销。',
      confirmText: '清空记录',
      cancelText: '取消',
      variant: 'danger',
    });
    if (ok) {
      onClear();
      setSelectedEntryId('');
    }
  };

  const handleCopyContent = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  return (
    <div 
      className="fixed inset-0 z-[70] bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200" 
      role="dialog" 
      aria-modal="true" 
      aria-label="编辑历史"
    >
      <div 
        className={`w-full max-w-4xl h-[min(760px,85vh)] border rounded-2xl shadow-2xl flex flex-col overflow-hidden transition-colors ${
          isDark 
            ? 'bg-[#161616] border-zinc-800 text-zinc-100' 
            : 'bg-white border-slate-200 text-slate-900 shadow-2xl'
        }`}
      >
        {/* Header */}
        <div className={`h-15 px-6 border-b flex items-center justify-between shrink-0 ${
          isDark ? 'border-zinc-800 bg-[#191919]' : 'border-slate-100 bg-slate-50/70'
        }`}>
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-blue-600/10 text-blue-600 border border-blue-500/20 flex items-center justify-center">
              <History className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold tracking-tight">版本历史</h2>
                <span className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                  isDark ? 'bg-zinc-800 text-zinc-300' : 'bg-slate-200/80 text-slate-700'
                }`}>
                  共 {history.length} 个快照
                </span>
              </div>
              <p className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-slate-400'}`}>
                AI 编辑前也会自动保留安全版本，可随时预览或回滚
              </p>
            </div>
          </div>

          <button 
            onClick={onClose} 
            className={`p-2 rounded-lg transition ${
              isDark ? 'hover:bg-zinc-800 text-zinc-400 hover:text-white' : 'hover:bg-slate-200/80 text-slate-500 hover:text-slate-800'
            }`} 
            title="关闭窗口 (Esc)"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Version Bar */}
        <div className={`px-6 py-3 border-b flex items-center justify-between gap-3 shrink-0 ${
          isDark ? 'border-zinc-800/80 bg-[#161616]' : 'border-slate-100 bg-white'
        }`}>
          <div className={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
            历史版本号仅用于历史版本记录，与文档的实际版本号无关。
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onCreateVersion}
              className="text-xs flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition"
            >
              <Save className="w-3.5 h-3.5" />
              保存当前版本
            </button>
            {history.length > 0 && (
              <button 
                onClick={handleClearClick} 
                className={`text-xs flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition ${
                  isDark 
                    ? 'border-red-500/20 text-red-400 hover:bg-red-500/10' 
                    : 'border-red-200 text-red-600 hover:bg-red-50'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>清空全部历史</span>
              </button>
            )}
          </div>
        </div>

        {/* Content: Left Timeline List + Right Preview */}
        {reversedHistory.length > 0 ? (
          <div className="flex-1 min-h-0 grid grid-cols-1 md:grid-cols-[340px_minmax(0,1fr)] overflow-hidden">
            
            {/* Timeline Snapshot List */}
            <div className={`overflow-y-auto p-4 border-r space-y-2 ${
              isDark ? 'border-zinc-800 bg-[#161616]' : 'border-slate-100 bg-slate-50/40'
            }`}>
              {reversedHistory.map((entry, index) => {
                const isSelected = selectedEntry?.id === entry.id;
                const creationType = getHistoryCreationType(entry);
                const isManual = creationType === 'manual';
                const isSystem = creationType === 'system';
                const isTool = creationType === 'tool';
                const dateObj = new Date(entry.createdAt);
                const entryVersion = entry.versionId ? `v${entry.versionId}` : '';

                return (
                  <div
                    key={entry.id}
                    onClick={() => setSelectedEntryId(entry.id)}
                    className={`relative p-3 rounded-xl border text-left cursor-pointer transition-all ${
                      isSelected
                        ? 'border-blue-500 ring-2 ring-blue-500/20 bg-blue-50/10 shadow-xs'
                        : isDark 
                        ? 'border-zinc-800 hover:border-zinc-700 bg-zinc-900/40 hover:bg-zinc-900' 
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="flex items-center gap-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold tracking-tight ${
                          isManual
                            ? 'bg-blue-600/15 text-blue-500 border border-blue-500/20'
                            : isSystem
                              ? 'bg-emerald-600/15 text-emerald-500 border border-emerald-500/20'
                              : isTool
                                ? 'bg-violet-600/15 text-violet-500 border border-violet-500/20'
                                : 'bg-zinc-600/15 text-zinc-500 border border-zinc-500/20'
                        }`}>
                          {isManual ? '用户主动' : isSystem ? '系统自动' : isTool ? '工具调用' : '历史快照'}
                        </span>
                        {index === 0 && (
                          <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            isDark ? 'bg-zinc-800 text-zinc-300' : 'bg-slate-200 text-slate-700'
                          }`}>
                            最新
                          </span>
                        )}
                      </div>
                      <span className={`text-[10px] font-mono shrink-0 ${isDark ? 'text-zinc-500' : 'text-slate-400'}`}>
                        {dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-xs font-semibold">
                        {dateObj.toLocaleDateString([], { year: 'numeric', month: '2-digit', day: '2-digit' })}
                      </span>
                      {entryVersion && (
                        <span
                          className={`flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold truncate max-w-[110px] ${
                            isSelected
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                              : isDark
                              ? 'border-zinc-700 bg-zinc-800/60 text-emerald-400'
                              : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          }`}
                          title={`快照版本：${entryVersion}`}
                        >
                          <Tag className="w-2.5 h-2.5 shrink-0" />
                          <span className="truncate">{entryVersion}</span>
                        </span>
                      )}
                    </div>

                    {entry.note && (
                      <div className={`mb-1 text-[11px] truncate ${isDark ? 'text-zinc-400' : 'text-slate-500'}`} title={entry.note}>
                        {entry.note}
                      </div>
                    )}

                    <div className={`flex items-end justify-between gap-3 text-[11px] ${
                      isDark ? 'text-zinc-400' : 'text-slate-500'
                    }`}>
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="flex items-center gap-1 shrink-0">
                          <FileText className="w-3 h-3 text-zinc-500" />
                          {entry.markdown.length} 字符
                        </span>
                        {entry.theme?.name && (
                          <span className="flex items-center gap-1 truncate max-w-[120px]">
                            <Palette className="w-3 h-3 text-zinc-500 shrink-0" />
                            {entry.theme.name}
                          </span>
                        )}
                      </div>
                      {index !== 0 && (
                        <button
                          onClick={(event) => {
                            event.stopPropagation();
                            void handleDeleteClick(entry);
                          }}
                          title="删除该快照"
                          className={`p-1 -mb-1 -mr-1 rounded-md shrink-0 transition ${
                            isDark
                              ? 'text-zinc-500 hover:text-red-400 hover:bg-red-500/10'
                              : 'text-slate-400 hover:text-red-600 hover:bg-red-50'
                          }`}
                          aria-label="删除该快照"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Snapshot Detail & Preview Panel */}
            {selectedEntry ? (
              <div className={`flex flex-col min-h-0 overflow-hidden ${
                isDark ? 'bg-[#181818]' : 'bg-white'
              }`}>
                {/* Preview Toolbar */}
                <div className={`px-6 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0 ${
                  isDark ? 'border-zinc-800 bg-[#1a1a1a]' : 'border-slate-100 bg-slate-50/80'
                }`}>
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="min-w-0">
                      <div className="text-xs font-bold flex items-center gap-2 flex-wrap">
                        <span>快照内容预览</span>
                        <span className={`text-[10px] font-normal px-2 py-0.5 rounded-full whitespace-nowrap ${
                          isDark ? 'bg-zinc-800 text-zinc-300' : 'bg-slate-200 text-slate-600'
                        }`}>
                          {new Date(selectedEntry.createdAt).toLocaleString()}
                        </span>
                        <span
                          className={`flex items-center gap-1 text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full border whitespace-nowrap ${
                            selectedEntryVersion
                              ? isDark
                                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                                : 'bg-emerald-50 border-emerald-200 text-emerald-700'
                              : isDark
                              ? 'bg-zinc-800 border-zinc-700 text-zinc-500'
                              : 'bg-slate-100 border-slate-200 text-slate-500'
                          }`}
                          title={selectedEntryVersion ? `快照版本号：${selectedEntryVersion}` : '该快照没有版本号'}
                        >
                          <Tag className="w-3 h-3" />
                          {selectedEntryVersion || '无版本号'}
                        </span>
                      </div>
                      <div className={`text-[11px] mt-1 flex flex-wrap items-center gap-x-1.5 ${
                        isDark ? 'text-zinc-400' : 'text-slate-500'
                      }`}>
                        <span className="whitespace-nowrap">
                          字数: {selectedEntry.markdown.length} 字符
                        </span>
                        <span className="flex items-center gap-1 font-mono whitespace-nowrap">
                          <span className={`font-semibold ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`}>+{selectedCharacterChanges.added}</span>
                          <span className={isDark ? 'text-zinc-600' : 'text-slate-300'}>/</span>
                          <span className={`font-semibold ${isDark ? 'text-red-400' : 'text-red-600'}`}>-{selectedCharacterChanges.removed}</span>
                        </span>
                        <span>·</span>
                        <span className="truncate max-w-[240px]">
                          排版样式：{getStyleUpdateStatus(selectedEntry) ? '无更新' : '有更新'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Actions */}
                  <div className="flex items-center gap-2 shrink-0">
                    {selectedEntry.id !== latestEntryId && (
                      <button
                        onClick={() => void handleDeleteClick(selectedEntry)}
                        title="删除当前选中的历史快照"
                        className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                          isDark
                            ? 'border-red-500/25 text-red-400 hover:bg-red-500/10'
                            : 'border-red-200 text-red-600 hover:bg-red-50'
                        }`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>删除</span>
                      </button>
                    )}

                    <button
                      onClick={() => void handleCopyContent(selectedEntry.markdown)}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition ${
                        copied
                          ? 'border-emerald-500 text-emerald-500'
                          : isDark ? 'border-zinc-700 hover:bg-zinc-800 text-zinc-300' : 'border-slate-200 hover:bg-white text-slate-700'
                      }`}
                      title="仅复制该快照的 Markdown 文本至剪贴板"
                    >
                      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copied ? '已复制' : '复制'}</span>
                    </button>

                    <button
                      onClick={() => handleRestoreClick(selectedEntry)}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold flex items-center gap-1.5 transition shadow-xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>恢复</span>
                    </button>
                  </div>
                </div>

                {/* Preview text view */}
                <div className="flex-1 overflow-y-auto p-6 font-mono text-xs leading-relaxed select-text">
                  <div className={`rounded-xl border overflow-hidden ${
                    isDark ? 'bg-zinc-900/60 border-zinc-800' : 'bg-slate-50 border-slate-200'
                  }`}>
                    {selectedDiff.length === 0 ? (
                      <div className={`p-4 whitespace-pre-wrap ${isDark ? 'text-zinc-300' : 'text-slate-800'}`}>
                        {selectedEntry.markdown || '(正文内容为空)'}
                      </div>
                    ) : (
                      <div>
                        {selectedDiff.map((line, lineIndex) => (
                          <div
                            key={`${lineIndex}-${line.type}-${line.content}`}
                            className={`grid grid-cols-[42px_minmax(0,1fr)] border-b last:border-b-0 ${
                              line.type === 'removed'
                                ? isDark ? 'bg-red-950/35 text-red-300' : 'bg-red-50 text-red-800'
                                : line.type === 'added'
                                  ? isDark ? 'bg-emerald-950/35 text-emerald-300' : 'bg-emerald-50 text-emerald-800'
                                  : isDark ? 'text-zinc-400' : 'text-slate-600'
                            } ${isDark ? 'border-zinc-800/70' : 'border-slate-200/80'}`}
                          >
                            <span className={`px-2 py-1 border-r text-right select-none ${
                              isDark ? 'border-zinc-800 text-zinc-600' : 'border-slate-200 text-slate-400'
                            }`}>
                              {line.type === 'removed' ? '-' : line.type === 'added' ? '+' : ' '}
                              {line.oldLineNumber || line.newLineNumber || ''}
                            </span>
                            <span className="px-3 py-1 whitespace-pre-wrap break-words">{line.content || ' '}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}

          </div>
        ) : (
          /* Empty state */
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
            <div className={`w-16 h-16 rounded-2xl flex items-center justify-center mb-3 ${
              isDark ? 'bg-zinc-800/80 text-zinc-500' : 'bg-slate-100 text-slate-400'
            }`}>
              <History className="w-8 h-8" />
            </div>
            <h3 className="text-sm font-bold mb-1">尚无文档历史记录</h3>
            <p className={`text-xs max-w-sm mb-4 ${isDark ? 'text-zinc-500' : 'text-slate-400'}`}>
              创建一个版本记录吧
            </p>
          </div>
        )}

      </div>
    </div>
  );
};
