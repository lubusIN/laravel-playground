import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PlaygroundApi, SearchMatch } from "../../php/client";
import {
  parseFilePath,
  rankFileMatches,
  getHighlightedSegments,
  getRecentFiles,
  addRecentFile,
  clearRecentFiles,
  type FileSearchMatch
} from "../search/searchUtils";
import {
  type SearchScope,
  type CodeMatchItem,
  type FileMatchGroup,
  type ReplacePlan,
  type UndoOperation,
  formatSearchMatches,
  groupMatchesByFile,
  replaceOneInText,
  calculateReplaceAllPlan,
  applyReplaceAllPlan,
  applyUndoOperation
} from "../search/searchReplaceService";
import { fileChangeNotifier } from "../preview/autoRefreshService";
import { getActiveProjectId } from "../projects/projectService";

export type QuickSearchPopoverProps = {
  isOpen: boolean;
  initialMode?: "files" | "code";
  initialReplace?: boolean;
  projectName: string;
  api: PlaygroundApi | null;
  activeFilePath?: string;
  activeFileText?: string;
  fileBuffers?: Record<string, { text: string; dirty: boolean }>;
  onFileContentChanged?: (path: string, newText: string) => void;
  onClose: () => void;
  onOpenFile: (path: string, options?: { lineNumber?: number; column?: number }) => void;
};

function FileIcon({ filename }: { filename: string }) {
  const name = filename.toLowerCase();
  const cls = "h-4 w-4 shrink-0";
  const stroke = "currentColor";

  const ext = (() => {
    if (name.endsWith(".blade.php")) return "blade";
    const idx = name.lastIndexOf(".");
    return idx === -1 ? "" : name.slice(idx + 1);
  })();

  const tint =
    ext === "php" || ext === "blade"
      ? "text-indigo-600"
      : ext === "json"
        ? "text-amber-600"
        : ext === "css"
          ? "text-blue-600"
          : ext === "js" || ext === "ts" || ext === "tsx"
            ? "text-amber-600"
            : name === ".env"
              ? "text-emerald-600"
              : "text-slate-500";

  return (
    <svg className={`${cls} ${tint}`} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8">
      <path d="M8 3h7l4 4v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M15 3v5h5" />
    </svg>
  );
}

function ChevronIcon({ expanded }: { expanded: boolean }) {
  return (
    <svg
      className={`h-3.5 w-3.5 text-[#667085] transition-transform duration-150 shrink-0 ${
        expanded ? "rotate-90" : "rotate-0"
      }`}
      viewBox="0 0 20 20"
      fill="currentColor"
    >
      <path
        fillRule="evenodd"
        d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
        clipRule="evenodd"
      />
    </svg>
  );
}

function ReplaceIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor">
      <path
        fillRule="evenodd"
        d="M15.312 11.424a5.5 5.5 0 0 1-9.201 2.466l-.312-.31V15a.75.75 0 0 1-1.5 0v-3.75A.75.75 0 0 1 5 10.5h3.75a.75.75 0 0 1 0 1.5H6.621a4 4 0 0 0 6.691-1.78.75.75 0 1 1 1.45.404ZM4.688 8.576a5.5 5.5 0 0 1 9.201-2.466l.312.31V5a.75.75 0 0 1 1.5 0v3.75A.75.75 0 0 1 15 9.5h-3.75a.75.75 0 0 1 0-1.5h2.129A4 4 0 0 0 6.688 9.78a.75.75 0 0 1-1.45-.404Z"
        clipRule="evenodd"
      />
    </svg>
  );
}

export function QuickSearchPopover({
  isOpen,
  initialMode = "files",
  initialReplace = false,
  projectName,
  api,
  activeFilePath,
  fileBuffers = {},
  onFileContentChanged,
  onClose,
  onOpenFile
}: QuickSearchPopoverProps) {
  const [mode, setMode] = useState<"files" | "code">(initialMode);
  const [showReplace, setShowReplace] = useState<boolean>(initialReplace);
  const [query, setQuery] = useState("");
  const [replaceText, setReplaceText] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Files mode state
  const [allFiles, setAllFiles] = useState<string[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [recentFilesList, setRecentFilesList] = useState<string[]>([]);

  // Code search state & options
  const [searchScope, setSearchScope] = useState<SearchScope>("project");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [isRegex, setIsRegex] = useState(false);
  const [includeVendor, setIncludeVendor] = useState(false);
  const [codeMatches, setCodeMatches] = useState<SearchMatch[]>([]);
  const [searchingCode, setSearchingCode] = useState(false);
  const [regexError, setRegexError] = useState<string | null>(null);
  const [searchNonce, setSearchNonce] = useState(0);

  // Group collapse state
  const [collapsedFiles, setCollapsedFiles] = useState<Set<string>>(new Set());

  // Replace All & Undo state
  const [replacePlan, setReplacePlan] = useState<ReplacePlan | null>(null);
  const [executingReplace, setExecutingReplace] = useState(false);
  const [lastUndo, setLastUndo] = useState<UndoOperation | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState<{ type: "success" | "error" | "info"; text: string } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isMac = typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

  // Reset or set initial mode when opened
  useEffect(() => {
    if (isOpen) {
      const targetMode = initialReplace ? "code" : initialMode;
      setMode(targetMode);
      setShowReplace(Boolean(initialReplace));
      setQuery("");
      setReplaceText("");
      setSelectedIndex(0);
      setReplacePlan(null);
      setLastUndo(null);
      setFeedbackMsg(null);
      setCollapsedFiles(new Set());
      setRecentFilesList(getRecentFiles(projectName));

      setTimeout(() => {
        inputRef.current?.focus();
      }, 50);

      // Fetch all files for file search
      if (api) {
        setLoadingFiles(true);
        api
          .allFiles()
          .then((files) => setAllFiles(files))
          .catch(() => setAllFiles([]))
          .finally(() => setLoadingFiles(false));
      }
    }
  }, [isOpen, initialMode, initialReplace, projectName, api]);

  // Ranked file matches for files mode
  const fileMatches: FileSearchMatch[] = useMemo(() => {
    if (mode !== "files" || !query.trim()) return [];
    return rankFileMatches(allFiles, query);
  }, [mode, query, allFiles]);

  // Code search effect with debounce
  useEffect(() => {
    if (!isOpen || mode !== "code" || !api) {
      setCodeMatches([]);
      setRegexError(null);
      return;
    }

    const q = query.trim();
    if (!q) {
      setCodeMatches([]);
      setSearchingCode(false);
      setRegexError(null);
      return;
    }

    if (isRegex) {
      try {
        new RegExp(q);
        setRegexError(null);
      } catch (err) {
        setRegexError((err as Error).message);
        setCodeMatches([]);
        setSearchingCode(false);
        return;
      }
    } else {
      setRegexError(null);
    }

    setSearchingCode(true);
    const targetPath = searchScope === "file" && activeFilePath ? activeFilePath : undefined;

    const timer = setTimeout(() => {
      api
        .searchText(q, {
          caseSensitive,
          wholeWord,
          isRegex,
          includeVendor,
          targetPath
        })
        .then((res) => {
          setCodeMatches(res);
          setSelectedIndex(0);
        })
        .catch(() => {
          setCodeMatches([]);
        })
        .finally(() => {
          setSearchingCode(false);
        });
    }, 180);

    return () => clearTimeout(timer);
  }, [
    isOpen,
    mode,
    query,
    caseSensitive,
    wholeWord,
    isRegex,
    includeVendor,
    searchScope,
    activeFilePath,
    searchNonce,
    api
  ]);

  // Format matches and group by file
  const fileGroups: FileMatchGroup[] = useMemo(() => {
    if (mode !== "code" || !query.trim()) return [];
    const formatted = formatSearchMatches(codeMatches, query, {
      caseSensitive,
      wholeWord,
      isRegex
    });
    return groupMatchesByFile(formatted);
  }, [mode, codeMatches, query, caseSensitive, wholeWord, isRegex]);

  // Flat list of matches currently visible (excluding collapsed groups)
  const flatMatches: CodeMatchItem[] = useMemo(() => {
    const list: CodeMatchItem[] = [];
    for (const group of fileGroups) {
      if (!collapsedFiles.has(group.path)) {
        list.push(...group.matches);
      }
    }
    return list;
  }, [fileGroups, collapsedFiles]);

  // Clamp selectedIndex when results change
  const currentTotal =
    mode === "files"
      ? query.trim()
        ? fileMatches.length
        : recentFilesList.length
      : flatMatches.length;

  useEffect(() => {
    if (selectedIndex >= currentTotal && currentTotal > 0) {
      setSelectedIndex(currentTotal - 1);
    }
  }, [currentTotal, selectedIndex]);

  // Scroll active item into view
  useEffect(() => {
    if (!listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(`[data-index="${selectedIndex}"]`);
    if (activeEl) {
      activeEl.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  const handleSelectFile = (path: string, line?: number, col?: number) => {
    addRecentFile(projectName, path);
    onOpenFile(path, line ? { lineNumber: line, column: col } : undefined);
    onClose();
  };

  const toggleFileCollapse = (path: string) => {
    setCollapsedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const triggerSearch = () => {
    setSearchNonce((n) => n + 1);
  };

  // Replace single match
  const handleReplaceSingle = async (match: CodeMatchItem) => {
    if (!api || !query.trim()) return;
    try {
      let currentContent = "";
      if (fileBuffers[match.path]) {
        currentContent = fileBuffers[match.path]!.text;
      } else {
        currentContent = await api.readText(match.path);
      }

      const updated = replaceOneInText(
        currentContent,
        {
          line: match.line,
          column: match.column,
          matchLength: match.matchLength,
          matchText: match.matchText
        },
        replaceText,
        { caseSensitive, wholeWord, isRegex }
      );

      await api.writeText(match.path, updated, { projectId: getActiveProjectId() || "default" });
      onFileContentChanged?.(match.path, updated);
      fileChangeNotifier.notify({
        projectId: getActiveProjectId() || "default",
        path: match.path,
        operation: "update",
        source: "search-replace",
        forceReload: true,
        content: updated,
        timestamp: Date.now()
      });
      setFeedbackMsg({ type: "success", text: `Replaced 1 match in ${match.filename}.` });
      triggerSearch();
    } catch {
      setFeedbackMsg({ type: "error", text: "Failed to replace match." });
    }
  };

  // Calculate Replace All Preview Plan
  const handlePreviewReplaceAll = async () => {
    if (!api || !query.trim() || flatMatches.length === 0) return;
    try {
      const plan = await calculateReplaceAllPlan(
        api,
        fileGroups,
        query,
        replaceText,
        { caseSensitive, wholeWord, isRegex },
        fileBuffers
      );
      if (plan.totalMatches === 0) {
        setFeedbackMsg({ type: "info", text: "No matches found to replace." });
        return;
      }
      setReplacePlan(plan);
    } catch {
      setFeedbackMsg({ type: "error", text: "Failed to calculate replacement preview." });
    }
  };

  // Execute Replace All Plan
  const handleConfirmReplaceAll = async () => {
    if (!api || !replacePlan) return;
    setExecutingReplace(true);
    try {
      const undo = await applyReplaceAllPlan(api, replacePlan);
      for (const [path, newContent] of replacePlan.proposedReplacements.entries()) {
        onFileContentChanged?.(path, newContent);
      }
      setLastUndo(undo);
      setReplacePlan(null);
      setFeedbackMsg({
        type: "success",
        text: `Replaced ${undo.totalReplaced} ${undo.totalReplaced === 1 ? "occurrence" : "occurrences"} across ${undo.fileCount} ${undo.fileCount === 1 ? "file" : "files"}.`
      });
      triggerSearch();
    } catch {
      setFeedbackMsg({ type: "error", text: "Failed to apply replacements." });
    } finally {
      setExecutingReplace(false);
    }
  };

  // Undo previous batch replacement
  const handleUndo = async () => {
    if (!api || !lastUndo) return;
    try {
      await applyUndoOperation(api, lastUndo);
      for (const [path, prevText] of Object.entries(lastUndo.previousContents)) {
        onFileContentChanged?.(path, prevText);
      }
      setFeedbackMsg({
        type: "info",
        text: `Reverted replacements in ${lastUndo.fileCount} ${lastUndo.fileCount === 1 ? "file" : "files"}.`
      });
      setLastUndo(null);
      triggerSearch();
    } catch {
      setFeedbackMsg({ type: "error", text: "Failed to undo replacement." });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((idx) => (currentTotal > 0 ? (idx + 1) % currentTotal : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((idx) => (currentTotal > 0 ? (idx - 1 + currentTotal) % currentTotal : 0));
    } else if (e.key === "Enter") {
      if (e.shiftKey) {
        // Shift+Enter navigates to previous match
        e.preventDefault();
        setSelectedIndex((idx) => (currentTotal > 0 ? (idx - 1 + currentTotal) % currentTotal : 0));
        return;
      }
      if (replacePlan) {
        e.preventDefault();
        handleConfirmReplaceAll();
        return;
      }
      e.preventDefault();
      if (mode === "files") {
        if (query.trim() && fileMatches[selectedIndex]) {
          handleSelectFile(fileMatches[selectedIndex]!.path);
        } else if (!query.trim() && recentFilesList[selectedIndex]) {
          handleSelectFile(recentFilesList[selectedIndex]!);
        }
      } else if (mode === "code") {
        const match = flatMatches[selectedIndex];
        if (match) {
          handleSelectFile(match.path, match.line, match.column);
        }
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (replacePlan) {
        setReplacePlan(null);
      } else {
        onClose();
      }
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "h") {
      e.preventDefault();
      if (mode === "files") {
        setMode("code");
      }
      setShowReplace((v) => !v);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && lastUndo) {
      e.preventDefault();
      handleUndo();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 backdrop-blur-[2px] pt-14 px-4 select-none animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl overflow-hidden rounded-2xl border border-[#E4E7EC] bg-white shadow-2xl ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Row 1: Search Input & Mode Switcher */}
        <div className="flex items-center gap-2 border-b border-[#E4E7EC] px-4 py-3">
          <svg className="h-4 w-4 text-[#667085] shrink-0" viewBox="0 0 20 20" fill="currentColor">
            <path
              fillRule="evenodd"
              d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
              clipRule="evenodd"
            />
          </svg>

          <input
            ref={inputRef}
            type="text"
            className="flex-1 bg-transparent text-sm text-[#171B24] placeholder:text-[#667085] focus:outline-none"
            placeholder={
              mode === "files"
                ? "Search files by name or path..."
                : showReplace
                  ? "Find in files..."
                  : "Search code across project..."
            }
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
          />

          {/* Code Mode: Toggle Replace Button */}
          {mode === "code" ? (
            <button
              type="button"
              onClick={() => {
                setShowReplace((prev) => {
                  const next = !prev;
                  if (next) {
                    setTimeout(() => replaceInputRef.current?.focus(), 50);
                  }
                  return next;
                });
              }}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition border ${
                showReplace
                  ? "border-[#F52B26]/30 bg-red-50 text-[#F52B26] font-semibold"
                  : "border-[#E4E7EC] text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
              }`}
              title={`Toggle Replace (${isMac ? "⌘⇧H" : "^⇧H"})`}
            >
              <ReplaceIcon />
              <span>Replace</span>
            </button>
          ) : null}

          {/* Mode Tabs */}
          <div className="flex items-center gap-1 rounded-lg bg-[#F5F6F8] p-0.5 text-xs font-medium text-[#667085]">
            <button
              type="button"
              onClick={() => {
                setMode("files");
                inputRef.current?.focus();
              }}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                mode === "files" ? "bg-white text-[#171B24] shadow-2xs font-semibold" : "hover:text-[#171B24]"
              }`}
            >
              <span>Files</span>
              <span className="text-[10px] text-[#667085]">{isMac ? "⌘P" : "^P"}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("code");
                inputRef.current?.focus();
              }}
              className={`flex items-center gap-1 rounded-md px-2.5 py-1 transition ${
                mode === "code" ? "bg-white text-[#171B24] shadow-2xs font-semibold" : "hover:text-[#171B24]"
              }`}
            >
              <span>Code</span>
              <span className="text-[10px] text-[#667085]">{isMac ? "⌘⇧F" : "^⇧F"}</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24] transition"
            title="Close (Esc)"
          >
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>

        {/* Row 2: Replace Input & Action Buttons (when Replace is active) */}
        {mode === "code" && showReplace ? (
          <div className="flex items-center gap-2 border-b border-[#E4E7EC] bg-[#FAFAFA] px-4 py-2 animate-in slide-in-from-top-1 duration-100">
            <div className="flex items-center justify-center h-4 w-4 text-[#667085] shrink-0">
              <svg className="h-3.5 w-3.5 text-[#667085]" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M12.207 2.232a.75.75 0 0 0 .025 1.06l1.72 1.708H6.5a4.5 4.5 0 0 0-4.5 4.5v3.25a.75.75 0 0 0 1.5 0V9.5A3 3 0 0 1 6.5 6.5h7.452l-1.72 1.708a.75.75 0 1 0 1.056 1.065l3-2.98a.75.75 0 0 0 0-1.066l-3-2.98a.75.75 0 0 0-1.081-.015Z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <input
              ref={replaceInputRef}
              type="text"
              className="flex-1 bg-transparent text-xs text-[#171B24] placeholder:text-[#667085] focus:outline-none"
              placeholder="Replace with..."
              value={replaceText}
              onChange={(e) => setReplaceText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  if (flatMatches[selectedIndex]) {
                    handleReplaceSingle(flatMatches[selectedIndex]);
                  }
                }
              }}
            />
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (flatMatches[selectedIndex]) {
                    handleReplaceSingle(flatMatches[selectedIndex]);
                  }
                }}
                disabled={flatMatches.length === 0}
                className="rounded-md border border-[#E4E7EC] bg-white px-2.5 py-1 text-xs font-medium text-[#171B24] hover:bg-[#F5F6F8] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                title="Replace selected occurrence"
              >
                Replace
              </button>
              <button
                type="button"
                onClick={handlePreviewReplaceAll}
                disabled={flatMatches.length === 0}
                className="rounded-md bg-[#F52B26] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#E02420] disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs"
                title="Preview and replace all occurrences"
              >
                Replace All
              </button>
            </div>
          </div>
        ) : null}

        {/* Undo / Feedback Banner */}
        {lastUndo ? (
          <div className="flex items-center justify-between border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2 truncate">
              <svg className="h-4 w-4 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm3.857-9.809a.75.75 0 0 0-1.214-.882l-3.483 4.79-1.88-1.88a.75.75 0 1 0-1.06 1.061l2.5 2.5a.75.75 0 0 0 1.137-.089l4-5.5Z"
                  clipRule="evenodd"
                />
              </svg>
              <span>
                Replaced <strong>{lastUndo.totalReplaced}</strong> occurrences across{" "}
                <strong>{lastUndo.fileCount}</strong> {lastUndo.fileCount === 1 ? "file" : "files"}.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleUndo}
                className="rounded bg-white px-2.5 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-300 hover:bg-emerald-100 transition shadow-2xs"
              >
                Undo
              </button>
              <button
                type="button"
                onClick={() => setLastUndo(null)}
                className="text-emerald-700 hover:text-emerald-950 p-0.5"
                title="Dismiss"
              >
                ✕
              </button>
            </div>
          </div>
        ) : feedbackMsg ? (
          <div
            className={`flex items-center justify-between border-b px-4 py-1.5 text-xs ${
              feedbackMsg.type === "error"
                ? "border-red-200 bg-red-50 text-red-900"
                : feedbackMsg.type === "success"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-900"
                  : "border-blue-200 bg-blue-50 text-blue-900"
            }`}
          >
            <span>{feedbackMsg.text}</span>
            <button
              type="button"
              onClick={() => setFeedbackMsg(null)}
              className="text-slate-500 hover:text-slate-800 p-0.5 text-[11px]"
            >
              ✕
            </button>
          </div>
        ) : null}

        {/* Filters & Options bar for Code Mode */}
        {mode === "code" ? (
          <div className="flex items-center justify-between border-b border-[#E4E7EC] bg-[#F5F6F8] px-4 py-1.5 text-xs text-[#667085]">
            <div className="flex items-center gap-2">
              {/* Scope Selector: Entire Project vs Current File */}
              <div className="flex items-center rounded-md bg-white border border-[#E4E7EC] p-0.5 text-[11px] font-medium shadow-2xs">
                <button
                  type="button"
                  onClick={() => setSearchScope("project")}
                  className={`rounded px-2 py-0.5 transition ${
                    searchScope === "project"
                      ? "bg-[#171B24] text-white font-semibold"
                      : "text-[#667085] hover:text-[#171B24]"
                  }`}
                >
                  Entire Project
                </button>
                <button
                  type="button"
                  onClick={() => activeFilePath && setSearchScope("file")}
                  disabled={!activeFilePath}
                  title={
                    activeFilePath
                      ? `Search in ${parseFilePath(activeFilePath).filename}`
                      : "No active file open in editor"
                  }
                  className={`rounded px-2 py-0.5 transition ${
                    searchScope === "file"
                      ? "bg-[#171B24] text-white font-semibold"
                      : !activeFilePath
                        ? "text-[#D0D5DD] cursor-not-allowed"
                        : "text-[#667085] hover:text-[#171B24]"
                  }`}
                >
                  Current File
                </button>
              </div>

              <div className="h-3.5 w-px bg-[#E4E7EC]" />

              {/* Compact Options: Aa, \b, .*, Include Vendor */}
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCaseSensitive((c) => !c)}
                  className={`rounded border px-1.5 py-0.5 text-[11px] font-mono transition ${
                    caseSensitive
                      ? "border-[#F52B26] bg-red-50 text-[#F52B26] font-bold"
                      : "border-[#E4E7EC] bg-white text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
                  }`}
                  title="Match Case (Aa)"
                >
                  Aa
                </button>
                <button
                  type="button"
                  onClick={() => setWholeWord((w) => !w)}
                  className={`rounded border px-1.5 py-0.5 text-[11px] font-mono transition ${
                    wholeWord
                      ? "border-[#F52B26] bg-red-50 text-[#F52B26] font-bold"
                      : "border-[#E4E7EC] bg-white text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
                  }`}
                  title="Match Whole Word (\b)"
                >
                  \b
                </button>
                <button
                  type="button"
                  onClick={() => setIsRegex((r) => !r)}
                  className={`rounded border px-1.5 py-0.5 text-[11px] font-mono transition ${
                    isRegex
                      ? "border-[#F52B26] bg-red-50 text-[#F52B26] font-bold"
                      : "border-[#E4E7EC] bg-white text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
                  }`}
                  title="Use Regular Expression (.*)"
                >
                  .*
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeVendor((v) => !v)}
                  className={`rounded border px-2 py-0.5 text-[11px] transition ${
                    includeVendor
                      ? "border-[#F52B26] bg-red-50 text-[#F52B26] font-medium"
                      : "border-[#E4E7EC] bg-white text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
                  }`}
                  title="Include vendor and dependencies"
                >
                  Include Vendor
                </button>
              </div>
            </div>

            {/* Match summary */}
            <div className="text-[11px] text-[#667085] shrink-0">
              {searchingCode ? (
                <span className="flex items-center gap-1.5">
                  <span className="h-2 w-2 rounded-full bg-[#F52B26] animate-ping" />
                  Searching…
                </span>
              ) : regexError ? (
                <span className="text-red-500 font-mono text-[10px]">Invalid regex</span>
              ) : (
                <span>
                  {codeMatches.length} {codeMatches.length === 1 ? "match" : "matches"} across{" "}
                  {fileGroups.length} {fileGroups.length === 1 ? "file" : "files"}
                </span>
              )}
            </div>
          </div>
        ) : null}

        {/* Results List or Replace All Preview Overlay */}
        <div ref={listRef} className="max-h-[380px] overflow-y-auto divide-y divide-[#E4E7EC] text-xs">
          {replacePlan ? (
            /* Replace All Confirmation Preview */
            <div className="p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between border-b border-[#E4E7EC] pb-2">
                <div>
                  <h3 className="text-sm font-semibold text-[#171B24]">Confirm Replace All</h3>
                  <p className="text-xs text-[#667085] mt-0.5">
                    Replace <strong className="text-[#171B24]">{replacePlan.totalMatches}</strong> occurrences
                    across <strong className="text-[#171B24]">{replacePlan.fileCount}</strong>{" "}
                    {replacePlan.fileCount === 1 ? "file" : "files"} with{" "}
                    <span className="font-semibold text-[#F52B26]">"{replacePlan.replaceText}"</span>?
                  </p>
                </div>
              </div>

              {replacePlan.files.some((f) => f.hasUnsavedChanges) ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 flex items-start gap-2">
                  <span className="text-base shrink-0 leading-none">⚠️</span>
                  <div>
                    <p className="font-medium">Unsaved changes detected</p>
                    <p className="text-amber-800 text-[11px] mt-0.5">
                      Target files have unsaved changes in the editor. Replacements will be merged directly with
                      your active editor buffers and saved to disk.
                    </p>
                  </div>
                </div>
              ) : null}

              <div className="divide-y divide-[#E4E7EC] border border-[#E4E7EC] rounded-lg overflow-hidden bg-[#FAFAFA] text-xs max-h-[200px] overflow-y-auto">
                {replacePlan.files.map((file) => (
                  <div key={file.path} className="flex items-center justify-between px-3 py-2 bg-white">
                    <div className="flex items-center gap-2 truncate">
                      <FileIcon filename={file.filename} />
                      <span className="font-medium text-[#171B24]">{file.filename}</span>
                      <span className="text-[#667085] text-[11px] truncate">{file.relativePath}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {file.hasUnsavedChanges ? (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          Unsaved buffer
                        </span>
                      ) : null}
                      <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                        {file.count} {file.count === 1 ? "match" : "matches"}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E4E7EC]">
                <button
                  type="button"
                  onClick={() => setReplacePlan(null)}
                  className="rounded-lg border border-[#E4E7EC] bg-white px-3 py-1.5 text-xs font-medium text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24] transition shadow-2xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={executingReplace}
                  onClick={handleConfirmReplaceAll}
                  className="rounded-lg bg-[#F52B26] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#E02420] transition shadow-2xs disabled:opacity-50"
                >
                  {executingReplace ? "Replacing…" : `Confirm Replace All (${replacePlan.totalMatches})`}
                </button>
              </div>
            </div>
          ) : mode === "files" ? (
            query.trim() ? (
              fileMatches.length === 0 ? (
                <div className="p-8 text-center text-slate-400">
                  <p>No files matching "{query}"</p>
                </div>
              ) : (
                fileMatches.map((item, idx) => {
                  const isSelected = idx === selectedIndex;
                  const fnSegments = getHighlightedSegments(item.filename, item.highlightIndices);
                  const dirSegments = item.dirHighlightIndices?.length
                    ? getHighlightedSegments(item.dir, item.dirHighlightIndices)
                    : null;

                  return (
                    <div
                      key={item.path}
                      data-index={idx}
                      onClick={() => handleSelectFile(item.path)}
                      className={`flex items-center justify-between px-4 py-2.5 cursor-pointer transition ${
                        isSelected
                          ? "bg-red-50/70 border-l-2 border-[#F52B26] text-[#171B24]"
                          : "hover:bg-[#F5F6F8] text-[#171B24]"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 truncate">
                        <FileIcon filename={item.filename} />
                        <span className="font-medium text-[#171B24]">
                          {fnSegments.map((seg, sIdx) =>
                            seg.highlight ? (
                              <span key={sIdx} className="font-bold text-[#F52B26] underline">
                                {seg.text}
                              </span>
                            ) : (
                              <span key={sIdx}>{seg.text}</span>
                            )
                          )}
                        </span>
                        <span className="text-[#667085] text-[11px] truncate">
                          {dirSegments ? (
                            dirSegments.map((seg, sIdx) =>
                              seg.highlight ? (
                                <span key={sIdx} className="font-semibold text-[#F52B26] underline">
                                  {seg.text}
                                </span>
                              ) : (
                                <span key={sIdx}>{seg.text}</span>
                              )
                            )
                          ) : (
                            item.dir
                          )}
                        </span>
                      </div>

                      {isSelected ? (
                        <span className="text-[10px] text-[#667085] font-mono">↵ open</span>
                      ) : null}
                    </div>
                  );
                })
              )
            ) : (
              /* Empty Query: Show Recent Files */
              <div>
                <div className="flex items-center justify-between bg-[#F5F6F8] px-4 py-1.5 text-[11px] font-semibold text-[#667085]">
                  <span>Recent Files</span>
                  {recentFilesList.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        clearRecentFiles(projectName);
                        setRecentFilesList([]);
                      }}
                      className="text-[#667085] hover:text-[#F52B26] transition"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>

                {recentFilesList.length === 0 ? (
                  <div className="p-8 text-center text-[#667085]">
                    <p>No recent files. Type to search all project files.</p>
                  </div>
                ) : (
                  recentFilesList.map((path, idx) => {
                    const isSelected = idx === selectedIndex;
                    const { filename, dir } = parseFilePath(path);
                    return (
                      <div
                        key={path}
                        data-index={idx}
                        onClick={() => handleSelectFile(path)}
                        className={`flex items-center justify-between px-4 py-2.5 cursor-pointer transition ${
                          isSelected
                            ? "bg-red-50/70 border-l-2 border-[#F52B26] text-[#171B24]"
                            : "hover:bg-[#F5F6F8] text-[#171B24]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 truncate">
                          <FileIcon filename={filename} />
                          <span className="font-medium text-[#171B24]">{filename}</span>
                          <span className="text-[#667085] text-[11px] truncate">{dir}</span>
                        </div>
                        {isSelected ? (
                          <span className="text-[10px] text-[#667085] font-mono">↵ open</span>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            )
          ) : (
            /* Code Mode Results Grouped by File */
            <div>
              {query.trim() === "" ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>Type to search code across project files.</p>
                </div>
              ) : searchingCode ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>Searching code…</p>
                </div>
              ) : regexError ? (
                <div className="p-8 text-center text-red-500 font-mono text-xs">
                  <p>Invalid regular expression syntax</p>
                  <p className="text-[11px] text-[#667085] mt-1">{regexError}</p>
                </div>
              ) : fileGroups.length === 0 ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>No code matches for "{query}"</p>
                </div>
              ) : (
                fileGroups.map((group) => {
                  const isCollapsed = collapsedFiles.has(group.path);

                  return (
                    <div key={group.path} className="border-b border-[#E4E7EC] last:border-b-0">
                      {/* Group Header */}
                      <div
                        onClick={() => toggleFileCollapse(group.path)}
                        className="flex items-center justify-between bg-[#F9FAFB] hover:bg-[#F2F4F7] px-4 py-2 cursor-pointer transition select-none"
                      >
                        <div className="flex items-center gap-2 truncate">
                          <ChevronIcon expanded={!isCollapsed} />
                          <FileIcon filename={group.filename} />
                          <span className="font-semibold text-[#171B24] text-xs">{group.filename}</span>
                          <span className="text-[#667085] text-[11px] truncate">{group.dir}</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="rounded-full bg-white border border-[#E4E7EC] px-2 py-0.5 text-[10px] font-medium text-[#667085]">
                            {group.matches.length} {group.matches.length === 1 ? "match" : "matches"}
                          </span>
                        </div>
                      </div>

                      {/* Matches in File Group */}
                      {!isCollapsed ? (
                        <div className="divide-y divide-[#F2F4F7]">
                          {group.matches.map((match) => {
                            const flatIdx = flatMatches.findIndex((m) => m.id === match.id);
                            const isSelected = flatIdx === selectedIndex;

                            return (
                              <div
                                key={match.id}
                                data-index={flatIdx}
                                onClick={() => handleSelectFile(match.path, match.line, match.column)}
                                className={`group flex items-center justify-between px-4 py-2 cursor-pointer transition ${
                                  isSelected
                                    ? "bg-red-50/70 border-l-2 border-[#F52B26] text-[#171B24]"
                                    : "hover:bg-[#F9FAFB] text-[#171B24]"
                                }`}
                              >
                                <div className="flex items-center gap-2 min-w-0 flex-1 pr-3">
                                  <span className="rounded bg-slate-100 text-slate-600 font-mono text-[10px] px-1.5 py-0.5 shrink-0">
                                    L{match.line}:{match.column}
                                  </span>
                                  <div className="font-mono text-[11px] text-[#344054] truncate">
                                    <span>{match.previewBefore}</span>
                                    <mark className="bg-amber-200 text-amber-950 font-semibold px-0.5 rounded">
                                      {match.previewMatch}
                                    </mark>
                                    <span>{match.previewAfter}</span>
                                  </div>
                                </div>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {showReplace ? (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleReplaceSingle(match);
                                      }}
                                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 rounded border border-[#E4E7EC] bg-white px-2 py-0.5 text-[11px] font-medium text-[#171B24] hover:border-[#F52B26] hover:text-[#F52B26] transition shadow-2xs"
                                      title="Replace this occurrence"
                                    >
                                      Replace
                                    </button>
                                  ) : null}
                                  {isSelected ? (
                                    <span className="text-[10px] text-[#667085] font-mono">↵ open</span>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Footer info & keyboard hint */}
        <div className="flex items-center justify-between border-t border-[#E4E7EC] bg-[#F5F6F8] px-4 py-2 text-[11px] text-[#667085]">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>⇧↵ Prev</span>
            <span>Esc Close</span>
            {mode === "code" && showReplace ? <span>⌘Z Undo</span> : null}
          </div>
          <div>{loadingFiles ? "Indexing workspace files…" : `${allFiles.length} files indexed`}</div>
        </div>
      </div>
    </div>
  );
}
