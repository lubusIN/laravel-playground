import React from "react";

export function ExportModal({
  open,
  busy,
  onClose,
  onExportFullZip,
  onExportCleanZip
}: {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onExportFullZip: () => void;
  onExportCleanZip: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[520px] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 pt-5 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100 shadow-xs">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 6H5.25A2.25 2.25 0 0 0 3 8.25v10.5A2.25 2.25 0 0 0 5.25 21h10.5A2.25 2.25 0 0 0 18 18.75V10.5m-10.5 6L21 3m0 0h-5.25M21 3v5.25" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Export Playground</h2>
              <p className="text-xs text-slate-500 mt-0.5">Download your Laravel application archive</p>
            </div>
          </div>
          <button
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Options */}
        <div className="p-6 space-y-3">
          {/* Complete ZIP */}
          <button
            className="group flex w-full items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-red-500 hover:shadow-md transition disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              onClose();
              onExportFullZip();
            }}
          >
            <div className="space-y-1 pr-3">
              <div className="text-xs font-bold text-slate-900 group-hover:text-red-600 transition-colors">
                Export Complete ZIP
              </div>
              <div className="text-[11px] text-slate-500 leading-relaxed">
                Full workspace archive including installed vendor dependencies & packages
              </div>
            </div>
            <span className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 group-hover:bg-[#ff2d20] group-hover:text-white transition">
              Download ↓
            </span>
          </button>

          {/* Clean Source ZIP */}
          <button
            className="group flex w-full items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-red-500 hover:shadow-md transition disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              onClose();
              onExportCleanZip();
            }}
          >
            <div className="space-y-1 pr-3">
              <div className="text-xs font-bold text-slate-900 group-hover:text-red-600 transition-colors">
                Export Clean Source ZIP
              </div>
              <div className="text-[11px] text-slate-500 leading-relaxed">
                Lightweight application code without vendor/ directory (ideal for git or sharing)
              </div>
            </div>
            <span className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 group-hover:bg-[#ff2d20] group-hover:text-white transition">
              Download ↓
            </span>
          </button>
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
          <button
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
