import React, { useEffect, useState } from 'react';
import { RefreshCw, Sparkles, X } from 'lucide-react';
import {
  PWA_UPDATE_AVAILABLE_EVENT,
  requestPwaUpdate,
  type PwaUpdateAvailableEvent,
} from '../utils/pwaUpdates';

interface PwaUpdatePromptProps {
  isDark: boolean;
}

export const PwaUpdatePrompt: React.FC<PwaUpdatePromptProps> = ({ isDark }) => {
  const [worker, setWorker] = useState<ServiceWorker | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [updating, setUpdating] = useState(false);

  useEffect(() => {
    const handleUpdateAvailable = (event: Event) => {
      const detail = (event as PwaUpdateAvailableEvent).detail;
      setWorker(detail.worker);
      setDismissed(false);
    };

    window.addEventListener(PWA_UPDATE_AVAILABLE_EVENT, handleUpdateAvailable);
    return () => window.removeEventListener(PWA_UPDATE_AVAILABLE_EVENT, handleUpdateAvailable);
  }, []);

  if (!worker) return null;

  const handleUpdate = () => {
    setUpdating(true);
    requestPwaUpdate(worker);
  };

  if (dismissed) {
    return (
      <button
        type="button"
        onClick={() => setDismissed(false)}
        className={`fixed bottom-5 right-5 z-[120] flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-bold shadow-xl border backdrop-blur-md transition-colors ${
          isDark
            ? 'bg-[#181818]/95 text-white border-blue-500/40 shadow-black/40 hover:border-blue-400'
            : 'bg-white/95 text-slate-900 border-blue-400/50 shadow-slate-900/20 hover:border-blue-500'
        }`}
        title="有新版本可用"
      >
        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
        <RefreshCw className="w-3.5 h-3.5" />
        <span>更新可用</span>
      </button>
    );
  }

  return (
    <div
      role="alertdialog"
      aria-labelledby="pwa-update-title"
      aria-describedby="pwa-update-desc"
      className={`fixed bottom-5 right-5 z-[120] w-[calc(100vw-2.5rem)] max-w-sm rounded-2xl border p-4 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-bottom-3 ${
        isDark
          ? 'bg-[#181818]/95 border-zinc-700 text-zinc-100 shadow-black/60'
          : 'bg-white/95 border-slate-200 text-slate-900 shadow-slate-900/20'
      }`}
    >
      <div className="flex items-start gap-3">
        <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
          isDark ? 'bg-blue-500/10 border-blue-500/20 text-blue-400' : 'bg-blue-50 border-blue-100 text-blue-600'
        }`}>
          <Sparkles className="w-4 h-4" />
        </div>

        <div className="flex-1 min-w-0 space-y-1">
          <div className="flex items-center justify-between gap-2">
            <h4 id="pwa-update-title" className="text-sm font-bold">
              有新版本可用
            </h4>
            <button
              type="button"
              onClick={() => setDismissed(true)}
              disabled={updating}
              className={`p-1 rounded-lg transition-colors disabled:opacity-50 ${
                isDark ? 'text-zinc-400 hover:text-white hover:bg-zinc-800' : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
              }`}
              aria-label="稍后更新"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p id="pwa-update-desc" className={`text-xs leading-relaxed ${isDark ? 'text-zinc-300' : 'text-slate-600'}`}>
            请确认文档已保存。更新后应用会自动刷新。
          </p>

          <div className="flex items-center justify-end gap-2 pt-2.5">
            <button
              type="button"
              onClick={() => setDismissed(true)}
              disabled={updating}
              className={`px-3 py-1.5 text-xs font-semibold rounded-xl border transition-colors disabled:opacity-50 ${
                isDark ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800' : 'border-slate-200 text-slate-600 hover:bg-slate-100'
              }`}
            >
              稍后更新
            </button>
            <button
              type="button"
              onClick={handleUpdate}
              disabled={updating}
              className="px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-xl shadow-sm transition-colors flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${updating ? 'animate-spin' : ''}`} />
              <span>{updating ? '更新中...' : '立即更新'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
