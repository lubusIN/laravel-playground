import { DiffEditor } from "@monaco-editor/react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { isExcludedFromTracking } from "../../php/trackingExclusions";
import { ModalTitle } from "./ModalTitle";

export type FileChangeStatus = "added" | "modified" | "deleted";

function StatusBadge({ status }: { status: FileChangeStatus }) {
  if (status === "added") {
    return (
      <span className="inline-flex items-center rounded-md border border-[#BBF7D0] bg-[#F0FDF4] px-2 py-0.5 text-[10px] font-semibold text-[#15803D]">
        Added
      </span>
    );
  }
  if (status === "modified") {
    return (
      <span className="inline-flex items-center rounded-md border border-[#FDE68A] bg-[#FFFBEB] px-2 py-0.5 text-[10px] font-semibold text-[#B45309]">
        Modified
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-md border border-[#FECACA] bg-[#FEF2F2] px-2 py-0.5 text-[10px] font-semibold text-[#B91C1C]">
      Deleted
    </span>
  );
}

function rel(path: string): string {
  if (path.startsWith("/workspace/")) return path.slice("/workspace/".length);
  return path.replace(/^\/+/, "");
}

function languageForPath(path: string): string {
  if (path.endsWith(".blade.php")) return "html";
  if (path.endsWith(".php")) return "php";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".ts") || path.endsWith(".tsx")) return "typescript";
  if (path.endsWith(".js") || path.endsWith(".jsx")) return "javascript";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".sql")) return "sql";
  if (path.endsWith(".yaml") || path.endsWith(".yml")) return "yaml";
  return "plaintext";
}

export type ChangesModalProps = {
  open: boolean;
  loading: boolean;
  busy: boolean;
  error: string | null;
  changes: null | {
    baselineReady: boolean;
    trackingUnavailable?: boolean;
    added: string[];
    modified: string[];
    deleted: string[];
  };
  dirtyFiles?: Set<string>;
  onClose: () => void;
  onOpenFile: (path: string) => void;
  onFetchDiff: (path: string) => Promise<{ baseline: string | null; current: string | null; note?: string }>;
  onRevertPaths: (paths: string[]) => void;
  onRevertAll: () => void;
  // Optional for backward compatibility
  onRefresh?: () => void;
  onSetBaseline?: () => void;
  onViewDiff?: (path: string) => void;
};

export function ChangesModal({
  open,
  loading,
  busy,
  error,
  changes,
  dirtyFiles,
  onClose,
  onOpenFile,
  onFetchDiff,
  onRevertPaths,
  onRevertAll
}: ChangesModalProps) {
  // Navigation & view states
  const [activeDiffPath, setActiveDiffPath] = useState<string | null>(null);
  const [diffMode, setDiffMode] = useState<"side-by-side" | "inline">("side-by-side");
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "modified" | "added" | "deleted">("all");

  // Confirmations
  const [confirmAll, setConfirmAll] = useState(false);
  const [confirmRevertPath, setConfirmRevertPath] = useState<string | null>(null);

  // Diff inspection data
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffNote, setDiffNote] = useState<string | undefined>(undefined);
  const [diffBaseline, setDiffBaseline] = useState<string | null>(null);
  const [diffCurrent, setDiffCurrent] = useState<string | null>(null);
  const [currentHunk, setCurrentHunk] = useState(0);
  const [totalHunks, setTotalHunks] = useState(0);

  const diffEditorRef = useRef<any>(null);
  const diffNavRef = useRef<any>(null);

  // Parse changed items (with exclusion filtering for safety)
  const items = useMemo(() => {
    const c = changes;
    if (!c) return [];
    const out: Array<{ kind: FileChangeStatus; path: string }> = [];
    for (const p of c.added ?? []) {
      if (!isExcludedFromTracking(p)) out.push({ kind: "added", path: p });
    }
    for (const p of c.modified ?? []) {
      if (!isExcludedFromTracking(p)) out.push({ kind: "modified", path: p });
    }
    for (const p of c.deleted ?? []) {
      if (!isExcludedFromTracking(p)) out.push({ kind: "deleted", path: p });
    }
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }, [changes]);

  // Counts
  const addedCount = useMemo(() => items.filter((i) => i.kind === "added").length, [items]);
  const modifiedCount = useMemo(() => items.filter((i) => i.kind === "modified").length, [items]);
  const deletedCount = useMemo(() => items.filter((i) => i.kind === "deleted").length, [items]);

  // Filtered items
  const filteredItems = useMemo(() => {
    return items.filter((it) => {
      if (statusFilter !== "all" && it.kind !== statusFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const rPath = rel(it.path).toLowerCase();
        if (!rPath.includes(q)) return false;
      }
      return true;
    });
  }, [items, statusFilter, searchQuery]);

  // Load diff when activeDiffPath changes
  useEffect(() => {
    if (!activeDiffPath || !open) {
      setDiffBaseline(null);
      setDiffCurrent(null);
      setDiffNote(undefined);
      setDiffError(null);
      setCurrentHunk(0);
      setTotalHunks(0);
      return;
    }

    let isMounted = true;
    setDiffLoading(true);
    setDiffError(null);
    setDiffNote(undefined);

    onFetchDiff(activeDiffPath)
      .then((res) => {
        if (!isMounted) return;
        setDiffBaseline(res.baseline);
        setDiffCurrent(res.current);
        setDiffNote(res.note);
      })
      .catch((err) => {
        if (!isMounted) return;
        setDiffError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (isMounted) setDiffLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [activeDiffPath, open, onFetchDiff]);

  // Keyboard navigation for escape key
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (activeDiffPath) {
          setActiveDiffPath(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, activeDiffPath, onClose]);

  // Reset internal states on modal close
  useEffect(() => {
    if (!open) {
      setActiveDiffPath(null);
      setConfirmAll(false);
      setConfirmRevertPath(null);
      setSearchQuery("");
      setStatusFilter("all");
    }
  }, [open]);

  if (!open) return null;

  // Active diff item metadata
  const activeItem = items.find((i) => i.path === activeDiffPath);
  const activeIndex = items.findIndex((i) => i.path === activeDiffPath);
  const hasPrevFile = activeIndex > 0;
  const hasNextFile = activeIndex >= 0 && activeIndex < items.length - 1;

  // Monaco mount handler
  const handleDiffMount = (editor: any, monaco: any) => {
    diffEditorRef.current = editor;
    try {
      const nav = monaco.editor.createDiffNavigator(editor, {
        followsCaret: true,
        ignoreCharChanges: true
      });
      diffNavRef.current = nav;

      const updateLineChanges = () => {
        try {
          const hunks = editor.getLineChanges() || [];
          setTotalHunks(hunks.length);
          setCurrentHunk(hunks.length > 0 ? 1 : 0);
        } catch {
          // ignore
        }
      };

      editor.onDidUpdateDiff(updateLineChanges);
      updateLineChanges();
    } catch {
      // ignore
    }

    if (typeof document !== "undefined" && (document as any).fonts?.ready) {
      (document as any).fonts.ready.then(() => {
        try {
          monaco.editor?.remeasureFonts?.();
          editor?.layout?.();
        } catch {}
      });
    }
  };

  const handleNextHunk = () => {
    if (diffNavRef.current && diffNavRef.current.canNavigate()) {
      diffNavRef.current.next();
      setCurrentHunk((prev) => (totalHunks > 0 ? Math.min(prev + 1, totalHunks) : prev));
    }
  };

  const handlePrevHunk = () => {
    if (diffNavRef.current && diffNavRef.current.canNavigate()) {
      diffNavRef.current.previous();
      setCurrentHunk((prev) => (totalHunks > 0 ? Math.max(prev - 1, 1) : prev));
    }
  };

  const handlePrevFile = () => {
    if (hasPrevFile) {
      setActiveDiffPath(items[activeIndex - 1].path);
    }
  };

  const handleNextFile = () => {
    if (hasNextFile) {
      setActiveDiffPath(items[activeIndex + 1].path);
    }
  };

  const handleRevertSingle = (path: string) => {
    onRevertPaths([path]);
    setConfirmRevertPath(null);
    if (activeDiffPath === path) {
      setActiveDiffPath(null);
    }
  };

  // Subtitle generation
  const subtitle = loading
    ? "Checking for changes…"
    : changes?.trackingUnavailable
    ? "Tracking unavailable"
    : items.length === 0
    ? "No changes"
    : `${items.length} ${items.length === 1 ? "file" : "files"} changed`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[2px] animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className={`flex w-full flex-col overflow-hidden rounded-2xl bg-white text-[#171717] shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/10 transition-all duration-200 ${
          activeDiffPath
            ? "h-[88vh] max-h-[90vh] w-[92vw] max-w-[1300px]"
            : "max-h-[82vh] max-w-[740px]"
        }`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* ============================================================== */}
        {/* HEADER */}
        {/* ============================================================== */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#DADDE2] px-6 py-4">
          {activeDiffPath ? (
            /* Diff View Header */
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setActiveDiffPath(null)}
                className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition"
                title="Return to file list"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
                </svg>
                <span>Changes</span>
              </button>

              <div className="h-4 w-[1px] bg-[#DADDE2]" />

              {activeItem ? <StatusBadge status={activeItem.kind} /> : null}

              <div className="min-w-0">
                <div className="font-mono text-sm font-semibold text-[#171717] truncate" title={activeDiffPath}>
                  {rel(activeDiffPath)}
                </div>
              </div>
            </div>
          ) : (
            /* Changes List Header */
            <div>
              <div className="flex items-center gap-2">
                <ModalTitle>Changes</ModalTitle>
                <span className="text-xs text-[#667085] font-medium">• {subtitle}</span>
              </div>
            </div>
          )}

          {/* Close Button */}
          <button
            type="button"
            className="rounded-lg p-1.5 text-[#667085] hover:bg-[#F6F6F6] hover:text-[#171717] transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ============================================================== */}
        {/* VIEW: DIFF DETAIL MODE */}
        {/* ============================================================== */}
        {activeDiffPath ? (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-white">
            {/* Diff Toolbar */}
            <div className="flex shrink-0 items-center justify-between border-b border-[#DADDE2] bg-[#FAFBFB] px-6 py-2.5 text-xs">
              {/* Toggle Side by Side / Inline */}
              <div className="inline-flex rounded-lg border border-[#DADDE2] bg-white p-0.5 shadow-2xs">
                <button
                  type="button"
                  onClick={() => setDiffMode("side-by-side")}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    diffMode === "side-by-side"
                      ? "bg-[#171717] text-white"
                      : "text-[#525252] hover:bg-[#F6F6F6]"
                  }`}
                >
                  Side by Side
                </button>
                <button
                  type="button"
                  onClick={() => setDiffMode("inline")}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    diffMode === "inline"
                      ? "bg-[#171717] text-white"
                      : "text-[#525252] hover:bg-[#F6F6F6]"
                  }`}
                >
                  Inline
                </button>
              </div>

              {/* Hunk & File Navigation Controls */}
              <div className="flex items-center gap-3">
                {/* Hunk counter & arrows */}
                <div className="flex items-center gap-1.5 text-xs text-[#525252]">
                  <span className="font-medium text-[#171717]">
                    {totalHunks > 0 ? `Change ${currentHunk} of ${totalHunks}` : "No differences"}
                  </span>
                  <div className="flex items-center gap-1 ml-1">
                    <button
                      type="button"
                      disabled={totalHunks <= 0 || currentHunk <= 1}
                      onClick={handlePrevHunk}
                      className="rounded-lg border border-[#DADDE2] bg-white p-1 text-[#171717] hover:bg-[#F6F6F6] disabled:opacity-40 transition"
                      title="Previous change (↑)"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
                      </svg>
                    </button>
                    <button
                      type="button"
                      disabled={totalHunks <= 0 || currentHunk >= totalHunks}
                      onClick={handleNextHunk}
                      className="rounded-lg border border-[#DADDE2] bg-white p-1 text-[#171717] hover:bg-[#F6F6F6] disabled:opacity-40 transition"
                      title="Next change (↓)"
                    >
                      <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
                      </svg>
                    </button>
                  </div>
                </div>

                {/* File navigation */}
                {items.length > 1 ? (
                  <div className="flex items-center gap-1 border-l border-[#DADDE2] pl-3">
                    <button
                      type="button"
                      disabled={!hasPrevFile}
                      onClick={handlePrevFile}
                      className="flex items-center gap-1 rounded-lg border border-[#DADDE2] bg-white px-2 py-1 text-[11px] font-medium text-[#171717] hover:bg-[#F6F6F6] disabled:opacity-40 transition"
                      title="Previous changed file"
                    >
                      <span>← Prev</span>
                    </button>
                    <span className="text-[11px] text-[#667085] px-1">
                      {activeIndex + 1}/{items.length}
                    </span>
                    <button
                      type="button"
                      disabled={!hasNextFile}
                      onClick={handleNextFile}
                      className="flex items-center gap-1 rounded-lg border border-[#DADDE2] bg-white px-2 py-1 text-[11px] font-medium text-[#171717] hover:bg-[#F6F6F6] disabled:opacity-40 transition"
                      title="Next changed file"
                    >
                      <span>Next →</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>

            {/* Column labels for Side by Side */}
            {diffMode === "side-by-side" ? (
              <div className="grid grid-cols-2 border-b border-[#DADDE2] bg-[#F9FAFB] text-[11px] font-semibold text-[#667085]">
                <div className="border-r border-[#DADDE2] px-4 py-1.5">
                  <span>ORIGINAL {activeItem?.kind === "added" ? "(None)" : ""}</span>
                </div>
                <div className="px-4 py-1.5">
                  <span>CURRENT {activeItem?.kind === "deleted" ? "(Deleted)" : ""}</span>
                </div>
              </div>
            ) : null}

            {/* Diff Banners */}
            {diffNote ? (
              <div className="border-b border-[#DADDE2] bg-[#F9FAFB] px-6 py-2 text-xs text-[#525252]">
                {diffNote}
              </div>
            ) : null}
            {diffError ? (
              <div className="border-b border-red-200 bg-red-50 px-6 py-2 text-xs font-medium text-red-700">
                {diffError}
              </div>
            ) : null}

            {/* Monaco Diff Editor */}
            <div className="min-h-0 flex-1 relative bg-white">
              {diffLoading ? (
                <div className="flex h-full items-center justify-center text-xs text-[#667085] italic">
                  Loading diff comparison…
                </div>
              ) : diffBaseline === null && diffCurrent === null ? (
                <div className="flex h-full items-center justify-center text-xs text-[#667085]">
                  Diff is not available for this file.
                </div>
              ) : (
                <DiffEditor
                  height="100%"
                  language={languageForPath(activeDiffPath)}
                  original={diffBaseline ?? ""}
                  modified={diffCurrent ?? ""}
                  onMount={handleDiffMount}
                  options={{
                    readOnly: true,
                    renderSideBySide: diffMode === "side-by-side",
                    minimap: { enabled: false },
                    fontFamily: "'JetBrains Mono', 'SFMono-Regular', Consolas, monospace",
                    fontSize: 13,
                    fontWeight: "400",
                    lineHeight: 21,
                    fontLigatures: false,
                    wordWrap: "on",
                    scrollBeyondLastLine: false,
                    originalEditable: false
                  }}
                />
              )}
            </div>

            {/* Diff View Footer */}
            <div className="flex shrink-0 items-center justify-between border-t border-[#DADDE2] bg-[#FAFBFB] px-6 py-3">
              <div className="text-xs text-[#667085]">
                {activeItem?.kind === "added"
                  ? "Reverting will delete this newly added file."
                  : activeItem?.kind === "deleted"
                  ? "Reverting will restore the deleted file from reference."
                  : "Reverting will restore original contents."}
              </div>

              {confirmRevertPath === activeDiffPath ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-red-700">Confirm revert?</span>
                  <button
                    type="button"
                    className="rounded-lg border border-[#DADDE2] bg-white px-2.5 py-1 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                    onClick={() => setConfirmRevertPath(null)}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className="rounded-lg bg-[#EF3028] px-3 py-1 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50 transition shadow-2xs"
                    onClick={() => handleRevertSingle(activeDiffPath)}
                  >
                    Revert File
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-2xs disabled:opacity-50"
                  onClick={() => setConfirmRevertPath(activeDiffPath)}
                >
                  {activeItem?.kind === "added"
                    ? "Delete File"
                    : activeItem?.kind === "deleted"
                    ? "Restore File"
                    : "Revert File"}
                </button>
              )}
            </div>
          </div>
        ) : (
          /* ============================================================== */
          /* VIEW: CHANGED FILES LIST MODE */
          /* ============================================================== */
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Filter / Search Bar (only show when items.length >= 2) */}
            {items.length >= 2 ? (
              <div className="shrink-0 border-b border-[#DADDE2] bg-[#FAFBFB] px-6 py-3">
                <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
                  {/* Search field (flex-grow: 1, min-w-0) */}
                  <div className="relative min-w-0 flex-1">
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search changed files..."
                      className="h-[34px] w-full rounded-lg border border-[#DADDE2] bg-white py-1.5 pl-8 pr-3 text-xs text-[#171717] placeholder-[#9CA3AF] focus:border-[#171717] focus:outline-hidden focus:ring-1 focus:ring-[#171717] transition"
                    />
                    <svg
                      className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#9CA3AF]"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z"
                      />
                    </svg>
                  </div>

                  {/* Status filter pills aligned right (flex-shrink: 0) */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setStatusFilter("all")}
                      className={`h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                        statusFilter === "all"
                          ? "bg-[#171717] text-white"
                          : "bg-[#F6F6F6] text-[#525252] hover:bg-[#EAEAEA]"
                      }`}
                    >
                      All ({items.length})
                    </button>
                    {modifiedCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setStatusFilter("modified")}
                        className={`h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          statusFilter === "modified"
                            ? "bg-[#171717] text-white"
                            : "bg-[#F6F6F6] text-[#525252] hover:bg-[#EAEAEA]"
                        }`}
                      >
                        Modified ({modifiedCount})
                      </button>
                    ) : null}
                    {addedCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setStatusFilter("added")}
                        className={`h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          statusFilter === "added"
                            ? "bg-[#171717] text-white"
                            : "bg-[#F6F6F6] text-[#525252] hover:bg-[#EAEAEA]"
                        }`}
                      >
                        Added ({addedCount})
                      </button>
                    ) : null}
                    {deletedCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => setStatusFilter("deleted")}
                        className={`h-[34px] rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                          statusFilter === "deleted"
                            ? "bg-[#171717] text-white"
                            : "bg-[#F6F6F6] text-[#525252] hover:bg-[#EAEAEA]"
                        }`}
                      >
                        Deleted ({deletedCount})
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* List Body */}
            <div className="flex-1 overflow-y-auto px-6 py-2">
              {loading ? (
                <div className="py-12 text-center text-xs text-[#667085] italic">
                  Checking for changes…
                </div>
              ) : error || changes?.trackingUnavailable ? (
                <div className="py-12 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-amber-50 text-amber-700 border border-amber-200">
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 7.5h.008v.008H12v-.008Z"
                      />
                    </svg>
                  </div>
                  <div className="text-sm font-semibold text-[#171717]">Change tracking unavailable</div>
                  <p className="mt-1 text-xs text-[#667085]">
                    {error ?? "Change tracking is currently unavailable for this project."}
                  </p>
                </div>
              ) : !items.length ? (
                /* Clean Empty State */
                <div className="py-14 text-center">
                  <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[#F0FDF4] text-[#15803D] border border-[#BBF7D0]">
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                    </svg>
                  </div>
                  <div className="text-sm font-semibold text-[#171717]">No changes</div>
                  <p className="mt-1 text-xs text-[#667085]">Your project files are up to date.</p>
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="py-10 text-center text-xs text-[#667085]">
                  No changed files match your filter.
                </div>
              ) : (
                <div className="divide-y divide-[#F0F2F5]">
                  {filteredItems.map((it) => {
                    const isDirty = dirtyFiles?.has(it.path);
                    return (
                      <div
                        key={`${it.kind}:${it.path}`}
                        className="group flex items-center justify-between py-2.5 hover:bg-[#FAFBFB] px-2 -mx-2 rounded-lg transition"
                      >
                        <div
                          className="min-w-0 cursor-pointer pr-4 flex items-center gap-2.5"
                          onClick={() => {
                            if (it.kind !== "deleted") onOpenFile(it.path);
                          }}
                          title={it.path}
                        >
                          <StatusBadge status={it.kind} />
                          <span className="font-mono text-xs font-medium text-[#171717] hover:text-[#EF3028] truncate transition-colors">
                            {rel(it.path)}
                          </span>
                          {isDirty ? (
                            <span className="rounded bg-amber-50 px-1.5 py-0.2 text-[9px] font-medium text-amber-700 border border-amber-200/60">
                              Unsaved
                            </span>
                          ) : null}
                        </div>

                        {/* Actions */}
                        <div className="flex shrink-0 items-center gap-1.5">
                          {confirmRevertPath === it.path ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-[11px] font-medium text-red-700">
                                {isDirty ? "Discard unsaved & revert?" : "Revert?"}
                              </span>
                              <button
                                type="button"
                                className="rounded-lg border border-[#DADDE2] bg-white px-2 py-0.5 text-xs text-[#171717] hover:bg-[#F6F6F6] transition"
                                onClick={() => setConfirmRevertPath(null)}
                              >
                                No
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                className="rounded-lg bg-[#EF3028] px-2 py-0.5 text-xs font-medium text-white hover:bg-[#DC2626] transition disabled:opacity-50"
                                onClick={() => handleRevertSingle(it.path)}
                              >
                                Yes
                              </button>
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="rounded-lg border border-[#DADDE2] bg-white px-2.5 py-1 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs disabled:opacity-50"
                                disabled={busy}
                                onClick={() => setActiveDiffPath(it.path)}
                                title="Compare changes side-by-side"
                              >
                                Compare
                              </button>
                              <button
                                type="button"
                                className="rounded-lg border border-transparent px-2 py-1 text-xs font-medium text-[#667085] hover:text-red-600 hover:bg-red-50 hover:border-red-200 transition disabled:opacity-50"
                                disabled={busy}
                                onClick={() => setConfirmRevertPath(it.path)}
                                title={
                                  it.kind === "added"
                                    ? "Delete added file"
                                    : it.kind === "deleted"
                                    ? "Restore deleted file"
                                    : "Revert changes"
                                }
                              >
                                Revert
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* List Footer with Revert All (only when changes exist) */}
            {items.length > 0 ? (
              <div className="shrink-0 border-t border-[#DADDE2] bg-[#FAFBFB] px-6 py-3">
                {confirmAll ? (
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-red-800 font-medium">
                      Revert all <span className="font-bold">{items.length}</span> changed files? This will restore files to their original state
                      {items.some((it) => dirtyFiles?.has(it.path))
                        ? " and discard unsaved editor edits"
                        : ""}
                      .
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        className="rounded-lg border border-[#DADDE2] bg-white px-3 py-1 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                        onClick={() => setConfirmAll(false)}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        className="rounded-lg bg-[#EF3028] px-3.5 py-1 text-xs font-medium text-white hover:bg-[#DC2626] disabled:opacity-50 transition shadow-2xs"
                        onClick={() => {
                          setConfirmAll(false);
                          onRevertAll();
                        }}
                      >
                        Revert All
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busy || loading}
                      onClick={() => setConfirmAll(true)}
                      className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50 hover:border-red-300 transition shadow-2xs disabled:opacity-50"
                      title="Restore all files to their original reference state"
                    >
                      Revert All
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
