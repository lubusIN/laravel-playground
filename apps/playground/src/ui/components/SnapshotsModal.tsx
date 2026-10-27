import React, { useEffect, useMemo, useRef, useState } from "react";
import type { SnapshotMeta } from "../../php/client";

function formatSize(bytes: number): string {
  if (!bytes || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${n.toFixed(u === 0 ? 0 : 1)} ${units[u]}`;
}

function formatWhen(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString();
  } catch {
    return iso;
  }
}

export function SnapshotsModal({
  open,
  snapshots,
  loading,
  onClose,
  onRefresh,
  onSave,
  onRestore,
  onDelete
}: {
  open: boolean;
  snapshots: SnapshotMeta[];
  loading: boolean;
  onClose: () => void;
  onRefresh: () => void;
  onSave: (name: string) => void;
  onRestore: (name: string) => void;
  onDelete: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setName("");
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const hasName = useMemo(() => !!name.trim(), [name]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[760px] max-h-[85vh] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 pt-5 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100 shadow-xs">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect width="7" height="7" x="3" y="3" rx="1" />
                <rect width="7" height="7" x="14" y="3" rx="1" />
                <rect width="7" height="7" x="14" y="14" rx="1" />
                <rect width="7" height="7" x="3" y="14" rx="1" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Snapshots</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Save and restore point-in-time workspace states (files and SQLite database)
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs flex items-center gap-1.5"
              onClick={onRefresh}
              title="Refresh snapshot list"
            >
              <svg className="h-3.5 w-3.5 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
              <span>Refresh</span>
            </button>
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
        </div>

        {/* Input for new snapshot */}
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <input
              ref={inputRef}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-xs transition"
              placeholder="Snapshot name (e.g. 'auth-ready', 'test-migration')"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (hasName) onSave(name);
                }
              }}
            />
            <button
              className="rounded-xl bg-[#ff2d20] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition disabled:opacity-50 shrink-0"
              disabled={!hasName || loading}
              onClick={() => onSave(name)}
            >
              Save Snapshot
            </button>
          </div>
          <div className="mt-2 text-[11px] text-slate-500">
            Restoring a snapshot resets the workspace to that saved state. Unsaved editor changes will be replaced.
          </div>
        </div>

        {/* Snapshot list */}
        <div className="flex-1 overflow-auto p-6 space-y-2.5 min-h-[160px] max-h-[460px]">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500 italic">Loading snapshots…</div>
          ) : snapshots.length ? (
            snapshots.map((s) => (
              <div
                key={s.name}
                className="group flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 hover:border-slate-300 hover:shadow-xs transition"
                title={s.name}
              >
                <div className="min-w-0 pr-4">
                  <div className="text-xs font-semibold text-slate-900 truncate">{s.name}</div>
                  <div className="mt-1 text-[11px] text-slate-500 flex items-center gap-2">
                    <span>{formatWhen(s.updatedAt)}</span>
                    <span className="text-slate-300">•</span>
                    <span>{formatSize(s.bytes)}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 transition shadow-xs"
                    onClick={() => onRestore(s.name)}
                  >
                    Restore
                  </button>
                  <button
                    className="rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-xs"
                    onClick={() => onDelete(s.name)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              <div className="font-medium text-slate-700 mb-1">No snapshots yet</div>
              <p className="text-slate-400">Save a snapshot above to create a restore point for this Playground.</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex justify-end border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
          <button
            className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
            onClick={onClose}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
