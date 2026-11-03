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

export type QuickSearchPopoverProps = {
  isOpen: boolean;
  initialMode?: "files" | "code";
  projectName: string;
  api: PlaygroundApi | null;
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

export function QuickSearchPopover({
  isOpen,
  initialMode = "files",
  projectName,
  api,
  onClose,
  onOpenFile
}: QuickSearchPopoverProps) {
  const [mode, setMode] = useState<"files" | "code">(initialMode);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);

  // Files mode state
  const [allFiles, setAllFiles] = useState<string[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [recentFilesList, setRecentFilesList] = useState<string[]>([]);

  // Code search state & options
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [includeVendor, setIncludeVendor] = useState(false);
  const [codeMatches, setCodeMatches] = useState<SearchMatch[]>([]);
  const [searchingCode, setSearchingCode] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const isMac = typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/.test(navigator.platform);

  // Reset or set initial mode when opened
  useEffect(() => {
    if (isOpen) {
      setMode(initialMode);
      setQuery("");
      setSelectedIndex(0);
      setRecentFilesList(getRecentFiles(projectName));
      setTimeout(() => inputRef.current?.focus(), 50);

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
  }, [isOpen, initialMode, projectName, api]);

  // Ranked file matches
  const fileMatches: FileSearchMatch[] = useMemo(() => {
    if (mode !== "files" || !query.trim()) return [];
    return rankFileMatches(allFiles, query);
  }, [mode, query, allFiles]);

  // Code search effect with debounce
  useEffect(() => {
    if (!isOpen || mode !== "code" || !api) {
      setCodeMatches([]);
      return;
    }

    const q = query.trim();
    if (!q) {
      setCodeMatches([]);
      setSearchingCode(false);
      return;
    }

    setSearchingCode(true);
    const timer = setTimeout(() => {
      api
        .searchText(q, { caseSensitive, wholeWord, includeVendor })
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
  }, [isOpen, mode, query, caseSensitive, wholeWord, includeVendor, api]);

  // Clamp selectedIndex when results change
  const currentTotal = mode === "files" ? (query.trim() ? fileMatches.length : recentFilesList.length) : codeMatches.length;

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

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((idx) => (currentTotal > 0 ? (idx + 1) % currentTotal : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((idx) => (currentTotal > 0 ? (idx - 1 + currentTotal) % currentTotal : 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (mode === "files") {
        if (query.trim() && fileMatches[selectedIndex]) {
          handleSelectFile(fileMatches[selectedIndex]!.path);
        } else if (!query.trim() && recentFilesList[selectedIndex]) {
          handleSelectFile(recentFilesList[selectedIndex]!);
        }
      } else if (mode === "code" && codeMatches[selectedIndex]) {
        const match = codeMatches[selectedIndex]!;
        handleSelectFile(match.path, match.line, match.column);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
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
        {/* Top Header: Input & Mode Switcher */}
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
            placeholder={mode === "files" ? "Search files by name or path..." : "Search code across project..."}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
          />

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

        {/* Filters bar for Code Mode */}
        {mode === "code" ? (
          <div className="flex items-center justify-between border-b border-[#E4E7EC] bg-[#F5F6F8] px-4 py-1.5 text-xs text-[#667085]">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCaseSensitive((c) => !c)}
                className={`rounded border px-1.5 py-0.5 text-[11px] font-mono transition ${
                  caseSensitive
                    ? "border-[#F52B26] bg-red-50 text-[#F52B26] font-bold"
                    : "border-[#E4E7EC] bg-white text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24]"
                }`}
                title="Match Case"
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
                title="Match Whole Word"
              >
                \b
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

            <div className="text-[11px] text-[#667085]">
              {searchingCode ? (
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#F52B26] animate-ping" />
                  Searching…
                </span>
              ) : (
                <span>{codeMatches.length} results</span>
              )}
            </div>
          </div>
        ) : null}

        {/* Results List */}
        <div ref={listRef} className="max-h-[380px] overflow-y-auto divide-y divide-[#E4E7EC] text-xs">
          {mode === "files" ? (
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
            /* Code Mode Results */
            <div>
              {query.trim() === "" ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>Type to search code across all files.</p>
                </div>
              ) : searchingCode ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>Searching code…</p>
                </div>
              ) : codeMatches.length === 0 ? (
                <div className="p-8 text-center text-[#667085]">
                  <p>No code matches for "{query}"</p>
                </div>
              ) : (
                codeMatches.map((match, idx) => {
                  const isSelected = idx === selectedIndex;
                  const { filename, dir } = parseFilePath(match.path);
                  return (
                    <div
                      key={`${match.path}:${match.line}:${match.column}`}
                      data-index={idx}
                      onClick={() => handleSelectFile(match.path, match.line, match.column)}
                      className={`flex flex-col gap-1 px-4 py-2.5 cursor-pointer transition ${
                        isSelected
                          ? "bg-red-50/70 border-l-2 border-[#F52B26] text-[#171B24]"
                          : "hover:bg-[#F5F6F8] text-[#171B24]"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2 truncate">
                          <FileIcon filename={filename} />
                          <span className="font-semibold text-[#171B24]">{filename}</span>
                          <span className="text-[#667085] text-[11px] truncate">{dir}</span>
                        </div>
                        <span className="text-[11px] font-mono text-[#667085] shrink-0">
                          L{match.line}:{match.column}
                        </span>
                      </div>

                      <div className="rounded bg-[#F5F6F8] border border-[#E4E7EC] px-2 py-1 font-mono text-[11px] text-[#171B24] truncate">
                        {match.lineText}
                      </div>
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
            <span>Esc Close</span>
          </div>
          <div>{loadingFiles ? "Indexing workspace files…" : `${allFiles.length} files indexed`}</div>
        </div>
      </div>
    </div>
  );
}

