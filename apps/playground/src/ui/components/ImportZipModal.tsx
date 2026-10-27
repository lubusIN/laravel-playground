import React, { useEffect, useMemo, useRef, useState } from "react";

export function ImportZipModal({
  open,
  busy,
  error,
  onClose,
  onImport,
}: {
  open: boolean;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onImport: (file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");
  const [persistVendor, setPersistVendor] = useState(true);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setFile(null);
    setMode("merge");
    setPersistVendor(true);
    setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  const canImport = useMemo(() => !!file && !busy, [busy, file]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[760px] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-slate-100 px-6 pt-5 pb-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-red-50 text-red-600 border border-red-100 shadow-xs">
              <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 13.5 12 21m0 0-7.5-7.5M12 21V3" />
              </svg>
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 tracking-tight">Import ZIP Archive</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Import a locally built Laravel project into <span className="font-mono">/workspace</span>
              </p>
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

        {/* Content */}
        <div className="p-6 space-y-4">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4">
            <div className="text-xs text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-800">Recommendation:</span> Run{" "}
              <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800">composer install</code>{" "}
              locally, then compress your project into a ZIP (including <code className="font-mono bg-white px-1.5 py-0.5 rounded border border-slate-200 text-slate-800">vendor/</code>) and import it here.
            </div>
            <div className="mt-3.5 flex items-center gap-3">
              <input
                ref={inputRef}
                type="file"
                accept=".zip,application/zip"
                className="block w-full text-xs text-slate-600 file:mr-3.5 file:rounded-xl file:border file:border-slate-200 file:bg-white file:px-3.5 file:py-2 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-50 file:transition cursor-pointer"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onClose();
                  }
                }}
              />
              <button
                className="rounded-xl bg-[#ff2d20] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition disabled:opacity-50 shrink-0"
                disabled={!canImport}
                onClick={() => {
                  if (!file) return;
                  onImport(file, { mode, persistVendor });
                }}
              >
                {busy ? "Importing…" : "Import Archive"}
              </button>
            </div>
          </div>

          <div className="grid gap-3.5 md:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900">Import Mode</div>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700 pt-1">
                <input
                  type="radio"
                  name="importMode"
                  className="mt-0.5 text-red-600 accent-[#ff2d20]"
                  checked={mode === "merge"}
                  onChange={() => setMode("merge")}
                  disabled={busy}
                />
                <div>
                  <span className="font-medium">Merge into current workspace</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">Overwrites matching files, keeps other files untouched</p>
                </div>
              </label>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700 pt-1">
                <input
                  type="radio"
                  name="importMode"
                  className="mt-0.5 text-red-600 accent-[#ff2d20]"
                  checked={mode === "replace"}
                  onChange={() => setMode("replace")}
                  disabled={busy}
                />
                <div>
                  <span className="font-medium">Replace entire workspace</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">Clears existing workspace files and SQLite DB first</p>
                </div>
              </label>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-2">
              <div className="text-xs font-bold text-slate-900">Package Storage</div>
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-slate-700 pt-1">
                <input
                  type="checkbox"
                  className="mt-0.5 rounded text-red-600 accent-[#ff2d20]"
                  checked={persistVendor}
                  onChange={(e) => setPersistVendor(e.target.checked)}
                  disabled={busy}
                />
                <div>
                  <span className="font-medium">Persist vendor/ directory</span>
                  <p className="text-[11px] text-slate-500 mt-0.5">Stores vendor in browser storage across page reloads</p>
                </div>
              </label>
            </div>
          </div>

          {error ? (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-medium">
              {error}
            </div>
          ) : null}

          {file ? (
            <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
              <span>Selected file:</span>
              <span className="font-mono font-medium text-slate-800">{file.name}</span>
              <span>({Math.max(1, Math.round(file.size / 1024))} KB)</span>
            </div>
          ) : null}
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
