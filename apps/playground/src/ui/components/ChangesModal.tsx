import React, { useMemo, useState } from "react";

function Badge({ kind }: { kind: "A" | "M" | "D" }) {
  if (kind === "A") {
    return <span className="rounded-full bg-emerald-50 border border-emerald-200/60 px-2 py-0.5 text-[10px] font-bold text-emerald-700">Added</span>;
  }
  if (kind === "M") {
    return <span className="rounded-full bg-amber-50 border border-amber-200/60 px-2 py-0.5 text-[10px] font-bold text-amber-700">Modified</span>;
  }
  return <span className="rounded-full bg-red-50 border border-red-200/60 px-2 py-0.5 text-[10px] font-bold text-red-700">Deleted</span>;
}

function rel(path: string): string {
  if (path.startsWith("/workspace/")) return path.slice("/workspace/".length);
  return path;
}

export function ChangesModal({
  open,
  loading,
  busy,
  error,
  changes,
  onClose,
  onRefresh,
  onSetBaseline,
  onRevertAll,
  onRevertPaths,
  onViewDiff,
  onOpenFile,
}: {
  open: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  changes: null | { baselineReady: boolean; added: string[]; modified: string[]; deleted: string[] };
  onClose: () => void;
  onRefresh: () => void;
  onSetBaseline: () => void;
  onRevertAll: () => void;
  onRevertPaths: (paths: string[]) => void;
  onViewDiff: (path: string) => void;
  onOpenFile: (path: string) => void;
}) {
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmBaseline, setConfirmBaseline] = useState(false);

  const items = useMemo(() => {
    const c = changes;
    if (!c) return [];
    const out: Array<{ kind: "A" | "M" | "D"; path: string }> = [];
    for (const p of c.added ?? []) out.push({ kind: "A", path: p });
    for (const p of c.modified ?? []) out.push({ kind: "M", path: p });
    for (const p of c.deleted ?? []) out.push({ kind: "D", path: p });
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }, [changes]);

  const hasChanges = !!items.length;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[840px] max-h-[85vh] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 pt-5 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100 shadow-xs">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M7.5 21 3 16.5m0 0L7.5 12M3 16.5h13.5m0-13.5L21 7.5m0 0L16.5 12M21 7.5H7.5" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Tracked Changes</h2>
              <p className="text-xs text-slate-500 mt-0.5">Workspace status and file modifications vs baseline snapshot</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs disabled:opacity-50 flex items-center gap-1.5"
              disabled={loading || busy}
              onClick={onRefresh}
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

        {/* Status Bar */}
        <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/70 px-6 py-3 text-xs">
          <div className="text-slate-600 flex items-center gap-2">
            <span className="font-medium text-slate-500">Baseline status:</span>
            <span className="font-semibold text-slate-900">
              {changes ? (changes.baselineReady ? "Ready" : "Missing") : loading ? "Loading…" : "Unknown"}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs disabled:opacity-50"
              disabled={loading || busy}
              onClick={() => setConfirmBaseline(true)}
              title="Use the current workspace as the new baseline"
            >
              Set Current as Baseline
            </button>
            <button
              className="rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-xs disabled:opacity-50"
              disabled={loading || busy || !hasChanges}
              onClick={() => setConfirmAll(true)}
              title="Revert all changes to baseline"
            >
              Revert All
            </button>
          </div>
        </div>

        {confirmAll ? (
          <div className="border-b border-red-100 bg-red-50/80 px-6 py-3.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="text-red-900 font-medium">
                Revert <span className="font-bold">{items.length}</span> changed files? This cannot be undone.
              </div>
              <div className="flex items-center gap-2">
                <button
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs"
                  onClick={() => setConfirmAll(false)}
                >
                  Cancel
                </button>
                <button
                  className="rounded-xl bg-red-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 transition shadow-xs"
                  disabled={busy}
                  onClick={() => {
                    setConfirmAll(false);
                    onRevertAll();
                  }}
                >
                  Confirm Revert
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {confirmBaseline ? (
          <div className="border-b border-amber-100 bg-amber-50/80 px-6 py-3.5 text-xs">
            <div className="flex items-center justify-between">
              <div className="text-amber-900 font-medium">
                Set baseline to current workspace? Future diffs will compare against this state.
              </div>
              <div className="flex items-center gap-2">
                <button
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs"
                  onClick={() => setConfirmBaseline(false)}
                >
                  Cancel
                </button>
                <button
                  className="rounded-xl bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50 transition shadow-xs"
                  disabled={busy}
                  onClick={() => {
                    setConfirmBaseline(false);
                    onSetBaseline();
                  }}
                >
                  Update Baseline
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Changes List */}
        <div className="flex-1 overflow-auto p-6 space-y-2 max-h-[500px]">
          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500 italic">Reading workspace status…</div>
          ) : error ? (
            <div className="py-8 text-center text-xs text-red-600 font-medium">{error}</div>
          ) : !changes ? (
            <div className="py-10 text-center text-xs text-slate-500">No data available.</div>
          ) : !items.length ? (
            <div className="py-12 text-center text-xs text-slate-500">
              <div className="font-medium text-slate-700 mb-1">Workspace is clean</div>
              <p className="text-slate-400">No tracked changes found compared to baseline snapshot.</p>
            </div>
          ) : (
            items.map((it) => (
              <div
                key={`${it.kind}:${it.path}`}
                className="group flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 hover:border-slate-300 hover:shadow-xs transition"
              >
                <div
                  className="min-w-0 cursor-pointer pr-4"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (it.kind !== "D") onOpenFile(it.path);
                  }}
                  title={it.path}
                >
                  <div className="font-mono flex items-center gap-2.5 text-xs">
                    <Badge kind={it.kind} />
                    <span className="truncate font-medium text-slate-800 hover:text-red-600 transition-colors">
                      {rel(it.path)}
                    </span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition shadow-xs disabled:opacity-50"
                    disabled={busy}
                    onClick={() => onViewDiff(it.path)}
                    title="View file diff"
                  >
                    Diff
                  </button>
                  <button
                    className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-xs disabled:opacity-50"
                    disabled={busy}
                    onClick={() => onRevertPaths([it.path])}
                    title={it.kind === "A" ? "Delete file" : it.kind === "D" ? "Restore file" : "Revert file"}
                  >
                    Revert
                  </button>
                </div>
              </div>
            ))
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
