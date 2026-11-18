import React, { useState, useEffect, useMemo, useRef } from "react";
import type { PlaygroundApi } from "../../php/client";
import type { ArtisanCommandDefinition, ArtisanNamespaceGroup } from "../artisanExplorer/types";
import {
  discoverArtisanCommands,
  fetchCommandDefinition,
  groupCommandsByNamespace,
  filterCommands,
  buildArtisanCommandLine,
  isDestructiveCommand,
  isGlobalOption
} from "../artisanExplorer/artisanDiscoveryService";

export interface ArtisanCommandExplorerProps {
  api: PlaygroundApi;
  projectId?: string;
  initialCommands?: ArtisanCommandDefinition[];
  onRunCommand: (commandLine: string) => void;
  onClose: () => void;
}

export function ArtisanCommandExplorer({
  api,
  projectId = "default",
  initialCommands,
  onRunCommand,
  onClose
}: ArtisanCommandExplorerProps) {
  const [commands, setCommands] = useState<ArtisanCommandDefinition[]>(() => initialCommands || []);
  const [loading, setLoading] = useState(() => !initialCommands || initialCommands.length === 0);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCommandName, setSelectedCommandName] = useState<string | null>(() => {
    if (initialCommands && initialCommands.length > 0) {
      const preferred =
        initialCommands.find((c) => c.name === "make:model") ||
        initialCommands.find((c) => c.name === "migrate") ||
        initialCommands[0];
      return preferred.name;
    }
    return null;
  });
  const [selectedDetail, setSelectedDetail] = useState<ArtisanCommandDefinition | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Form input states for current command
  const [argumentValues, setArgumentValues] = useState<Record<string, string>>({});
  const [optionValues, setOptionValues] = useState<Record<string, string | boolean>>({});
  const [validationError, setValidationError] = useState<string | null>(null);
  const [destructiveConfirmed, setDestructiveConfirmed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [showGlobalOptions, setShowGlobalOptions] = useState(false);
  const [mobilePane, setMobilePane] = useState<"list" | "details">("list");

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const commandListRef = useRef<HTMLDivElement | null>(null);

  // 1. Fetch commands from project runtime
  const loadCommands = async (force = false) => {
    if (!force && initialCommands && initialCommands.length > 0 && commands.length > 0) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const list = await discoverArtisanCommands(api, projectId, force);
      setCommands(list);
      // Select default command if none selected
      if (list.length > 0 && !selectedCommandName) {
        const preferred =
          list.find((c) => c.name === "make:model") ||
          list.find((c) => c.name === "migrate") ||
          list[0];
        setSelectedCommandName(preferred.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadCommands(false);
  }, [api, projectId]);

  // Focus search input on mount
  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  // Filter commands by search query
  const filteredCommands = useMemo(() => {
    return filterCommands(commands, searchQuery);
  }, [commands, searchQuery]);

  // Group filtered commands by namespace
  const groupedNamespaces: ArtisanNamespaceGroup[] = useMemo(() => {
    return groupCommandsByNamespace(filteredCommands);
  }, [filteredCommands]);

  // Flat list for keyboard navigation
  const flatFilteredCommands = useMemo(() => {
    const flat: ArtisanCommandDefinition[] = [];
    for (const group of groupedNamespaces) {
      flat.push(...group.commands);
    }
    return flat;
  }, [groupedNamespaces]);

  // Active command definition (either full detail or list summary)
  const activeCommand: ArtisanCommandDefinition | null = useMemo(() => {
    if (!selectedCommandName) return null;
    if (selectedDetail && selectedDetail.name === selectedCommandName) {
      return selectedDetail;
    }
    return commands.find((c) => c.name === selectedCommandName) || null;
  }, [selectedCommandName, selectedDetail, commands]);

  // Scroll selected command into view when mounted or when selection changes
  const scrollCommandIntoView = (name: string) => {
    const el = document.getElementById(`artisan-cmd-${name}`);
    if (el) {
      el.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  };

  useEffect(() => {
    if (selectedCommandName) {
      scrollCommandIntoView(selectedCommandName);
    }
  }, [selectedCommandName]);

  // Load detailed definition if necessary when selected command changes
  useEffect(() => {
    if (!selectedCommandName) {
      setSelectedDetail(null);
      setArgumentValues({});
      setOptionValues({});
      setValidationError(null);
      setDestructiveConfirmed(false);
      return;
    }

    const basic = commands.find((c) => c.name === selectedCommandName);
    if (!basic) return;

    // Reset inputs for new command
    setArgumentValues({});
    setOptionValues({});
    setValidationError(null);
    setDestructiveConfirmed(false);

    // If basic definition already has arguments/options populated, use it
    if (basic.arguments.length > 0 || basic.options.length > 0) {
      setSelectedDetail(basic);
      return;
    }

    // Otherwise fetch detailed definition via `php artisan help <command> --format=json`
    let cancelled = false;
    setLoadingDetail(true);
    fetchCommandDefinition(api, selectedCommandName)
      .then((detail) => {
        if (!cancelled && detail) {
          setSelectedDetail(detail);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedCommandName, commands, api]);

  // Split options into command-specific vs global
  const { commandSpecificOptions, globalOptions } = useMemo(() => {
    if (!activeCommand) return { commandSpecificOptions: [], globalOptions: [] };
    const specific: typeof activeCommand.options = [];
    const global: typeof activeCommand.options = [];
    for (const opt of activeCommand.options) {
      if (isGlobalOption(opt)) {
        global.push(opt);
      } else {
        specific.push(opt);
      }
    }
    return { commandSpecificOptions: specific, globalOptions: global };
  }, [activeCommand]);

  // Check if required arguments are missing
  const isMissingRequiredArgs = useMemo(() => {
    if (!activeCommand) return false;
    for (const arg of activeCommand.arguments) {
      if (arg.isRequired) {
        const val = argumentValues[arg.name];
        if (!val || !val.trim()) {
          return true;
        }
      }
    }
    return false;
  }, [activeCommand, argumentValues]);

  // Live command preview
  const commandPreview = useMemo(() => {
    if (!activeCommand) return "";
    return buildArtisanCommandLine(activeCommand, argumentValues, optionValues);
  }, [activeCommand, argumentValues, optionValues]);

  // Destructive check
  const destructiveInfo = useMemo(() => {
    if (!activeCommand) return { isDestructive: false };
    return isDestructiveCommand(activeCommand);
  }, [activeCommand]);

  // Copy command preview
  const handleCopy = async () => {
    if (!commandPreview) return;
    try {
      await navigator.clipboard.writeText(commandPreview);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  // Run command handler
  const handleRun = () => {
    if (!activeCommand) return;

    // 1. Validate required arguments
    for (const arg of activeCommand.arguments) {
      if (arg.isRequired) {
        const val = argumentValues[arg.name];
        if (!val || !val.trim()) {
          setValidationError(`The "${arg.name}" argument is required.`);
          return;
        }
      }
    }

    // 2. Validate destructive confirmation
    if (destructiveInfo.isDestructive && !destructiveConfirmed) {
      setValidationError("Please confirm execution of this destructive command.");
      return;
    }

    setValidationError(null);
    onRunCommand(commandPreview);
  };

  // Keyboard navigation across command list
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
      return;
    }

    if (!flatFilteredCommands.length) return;

    const currentIndex = flatFilteredCommands.findIndex((c) => c.name === selectedCommandName);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const nextIndex = currentIndex < flatFilteredCommands.length - 1 ? currentIndex + 1 : 0;
      setSelectedCommandName(flatFilteredCommands[nextIndex].name);
      scrollCommandIntoView(flatFilteredCommands[nextIndex].name);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prevIndex = currentIndex > 0 ? currentIndex - 1 : flatFilteredCommands.length - 1;
      setSelectedCommandName(flatFilteredCommands[prevIndex].name);
      scrollCommandIntoView(flatFilteredCommands[prevIndex].name);
    } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      if (!isMissingRequiredArgs && (!destructiveInfo.isDestructive || destructiveConfirmed)) {
        handleRun();
      }
    }
  };

  return (
    <div className="flex h-full flex-col bg-white text-[#171717] font-sans overflow-hidden">
      {/* 1. Header: ← Artisan Command Explorer on left, Refresh on right */}
      <div className="px-5 py-3.5 flex items-center justify-between border-b border-[#E5E5E5] bg-white shrink-0">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-[#71717A] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer flex items-center justify-center"
            title="Return to Terminal"
            aria-label="Back to Terminal"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
            </svg>
          </button>
          <h2 className="text-[16px] font-semibold text-[#171717] tracking-tight">Artisan Command Explorer</h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => loadCommands(true)}
            disabled={loading}
            className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs font-medium text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
            title="Refresh commands from project"
          >
            <svg
              className={`w-3.5 h-3.5 ${loading ? "animate-spin text-[#171717]" : "text-[#6B6B6B]"}`}
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            <span>{loading ? "Discovering…" : "Refresh"}</span>
          </button>
        </div>
      </div>

      {/* 2. Main Two-Area Body (Responsive: side-by-side on sm+, switchable on mobile) */}
      <div className="flex-1 min-h-0 flex flex-col sm:flex-row overflow-hidden">
        {/* Left Area: Search & Grouped Command List */}
        <div
          className={`${
            mobilePane === "details" ? "hidden sm:flex" : "flex"
          } w-full sm:w-[300px] md:w-[320px] shrink-0 border-r border-[#E5E5E5] flex-col bg-white overflow-hidden`}
        >
          {/* Search Box */}
          <div className="p-3 border-b border-[#E5E5E5] shrink-0">
            <div className="relative">
              <svg
                className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#8C95A6]"
                viewBox="0 0 20 20"
                fill="currentColor"
              >
                <path
                  fillRule="evenodd"
                  d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                  clipRule="evenodd"
                />
              </svg>
              <input
                ref={searchInputRef}
                type="text"
                placeholder="Search Artisan commands…"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                className="w-full rounded-lg border border-[#E5E5E5] bg-[#F8F9FA] pl-8 pr-3 py-1.5 text-xs text-[#171717] placeholder:text-[#8C95A6] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#171717] transition"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[11px] text-[#8C95A6] hover:text-[#171717]"
                >
                  ✕
                </button>
              )}
            </div>
          </div>

          {/* Command List */}
          <div ref={commandListRef} className="flex-1 min-h-0 overflow-y-auto">
            {loading && commands.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6B6B6B] space-y-2">
                <div className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700" />
                <div>Discovering project Artisan commands…</div>
              </div>
            ) : error && commands.length === 0 ? (
              <div className="p-4 text-xs text-[#DC2626] space-y-2">
                <div className="font-semibold">Unable to load commands</div>
                <div className="text-[11px] text-[#6B6B6B] break-words">{error}</div>
                <button
                  type="button"
                  onClick={() => loadCommands(true)}
                  className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs font-medium text-[#171717] hover:bg-[#F9FAFB]"
                >
                  Retry
                </button>
              </div>
            ) : filteredCommands.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#6B6B6B]">
                No commands match &ldquo;{searchQuery}&rdquo;
              </div>
            ) : (
              <div className="pb-3">
                {groupedNamespaces.map((group) => (
                  <div key={group.namespace}>
                    <div className="sticky top-0 z-10 px-3.5 py-1.5 bg-[#FAFAFA] border-b border-[#F0F0F0] text-[10px] font-semibold text-[#8C95A6] uppercase tracking-wider select-none">
                      {group.title}
                    </div>
                    <div className="divide-y divide-[#F0F0F0]">
                      {group.commands.map((cmd) => {
                        const isSelected = cmd.name === selectedCommandName;
                        return (
                          <div
                            key={cmd.name}
                            id={`artisan-cmd-${cmd.name}`}
                            onClick={() => {
                              setSelectedCommandName(cmd.name);
                              setMobilePane("details");
                            }}
                            className={`py-2.5 px-3.5 cursor-pointer transition select-none ${
                              isSelected
                                ? "bg-[#F5F5F5] border-l-2 border-l-[#FF2D20] text-[#171717]"
                                : "border-l-2 border-l-transparent hover:bg-[#F9FAFB] text-[#374151]"
                            }`}
                          >
                            <div className="font-mono text-[13px] font-semibold leading-snug text-[#171717] truncate">
                              {cmd.name}
                            </div>
                            {cmd.description && (
                              <div className="font-sans text-[12px] font-normal text-[#6B6B6B] line-clamp-2 mt-0.5 leading-relaxed">
                                {cmd.description}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Area: Selected Command Details, Configuration, & Persistent Footer */}
        <div
          className={`${
            mobilePane === "list" ? "hidden sm:flex" : "flex"
          } flex-1 min-w-0 flex-col bg-[#FAFAFA] overflow-hidden`}
        >
          {!activeCommand ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-[#6B6B6B] space-y-2 select-none">
              <div className="font-medium text-[#171717] text-sm">No command selected</div>
              <div className="max-w-xs text-[#8C95A6]">
                Select an Artisan command from the list on the left to configure its arguments and options.
              </div>
            </div>
          ) : (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* Scrollable Configuration Body */}
              <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
                {/* Mobile Back Button */}
                <div className="sm:hidden -mt-2 mb-2">
                  <button
                    type="button"
                    onClick={() => setMobilePane("list")}
                    className="text-xs text-[#6B6B6B] hover:text-[#171717] font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <span>←</span>
                    <span>Back to command list</span>
                  </button>
                </div>

                {/* Command Title & Description */}
                <div>
                  <div className="flex items-center justify-between">
                    <h3 className="font-mono text-lg font-bold text-[#171717] tracking-tight">
                      {activeCommand.name}
                    </h3>
                    {loadingDetail && (
                      <span className="text-[11px] text-[#8C95A6]">Loading details…</span>
                    )}
                  </div>
                  {activeCommand.description && (
                    <p className="text-xs text-[#6B6B6B] mt-1 leading-relaxed">
                      {activeCommand.description}
                    </p>
                  )}
                  {activeCommand.help && activeCommand.help !== activeCommand.description && (
                    <p className="text-[11px] text-[#8C95A6] mt-1.5 leading-relaxed bg-white border border-[#E5E5E5] p-2.5 rounded-lg whitespace-pre-wrap">
                      {activeCommand.help}
                    </p>
                  )}
                </div>

                {/* Destructive Warning if applicable */}
                {destructiveInfo.isDestructive && (
                  <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 text-xs text-red-900 space-y-1.5">
                    <div className="flex items-center gap-1.5 font-semibold text-red-900">
                      <span>⚠️ Destructive Command</span>
                    </div>
                    <div className="text-[11px] text-red-800 leading-relaxed">
                      {destructiveInfo.reason}
                    </div>
                    <label className="flex items-center gap-2 pt-1 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={destructiveConfirmed}
                        onChange={(e) => setDestructiveConfirmed(e.target.checked)}
                        className="rounded border-red-300 text-[#FF2D20] focus:ring-[#FF2D20]"
                      />
                      <span className="text-[11px] font-medium text-red-900">
                        I understand and confirm running this command
                      </span>
                    </label>
                  </div>
                )}

                {/* Arguments Form */}
                {activeCommand.arguments.length > 0 && (
                  <div className="space-y-3">
                    <h4 className="text-[11px] font-semibold text-[#8C95A6] uppercase tracking-wider select-none">
                      Arguments
                    </h4>
                    <div className="space-y-3">
                      {activeCommand.arguments.map((arg) => (
                        <div key={arg.name} className="space-y-1">
                          <div className="flex items-center justify-between">
                            <label className="font-mono text-[13px] font-medium text-[#171717] flex items-center gap-1.5">
                              <span>{arg.name}</span>
                              {arg.isRequired ? (
                                <span className="text-[#DC2626] font-sans text-[11px] font-semibold">*required</span>
                              ) : (
                                <span className="text-[#8C95A6] font-sans text-[11px]">optional</span>
                              )}
                            </label>
                            {arg.description && (
                              <span className="font-sans text-[12px] text-[#6B6B6B]">{arg.description}</span>
                            )}
                          </div>
                          <input
                            type="text"
                            placeholder={arg.default ? String(arg.default) : `Enter ${arg.name}…`}
                            value={argumentValues[arg.name] ?? ""}
                            onChange={(e) => {
                              setArgumentValues((prev) => ({
                                ...prev,
                                [arg.name]: e.target.value
                              }));
                              setValidationError(null);
                            }}
                            className={`w-full rounded-lg border ${
                              arg.isRequired && validationError && (!argumentValues[arg.name] || !argumentValues[arg.name].trim())
                                ? "border-red-400 focus:border-red-500 focus:ring-red-400"
                                : "border-[#E5E7EB] focus:border-[#171717] focus:ring-[#171717]"
                            } bg-white px-3 py-1.5 font-mono text-[13px] text-[#171717] placeholder:text-[#8C95A6] focus:outline-none focus:ring-1 transition`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Command-Specific Options Form (Compact option rows without cards) */}
                {commandSpecificOptions.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold text-[#8C95A6] uppercase tracking-wider select-none pb-1">
                      Options
                    </h4>
                    <div className="space-y-1">
                      {commandSpecificOptions.map((opt) => (
                        <div key={opt.name}>
                          {opt.acceptValue ? (
                            <div className="py-2 space-y-1">
                              <div className="flex items-center justify-between text-xs">
                                <label className="font-mono text-[13px] font-medium text-[#171717]">
                                  {opt.name}
                                  {opt.shortcut ? (
                                    <span className="text-[#8C95A6] font-normal"> ({opt.shortcut})</span>
                                  ) : null}
                                  {opt.isValueRequired ? (
                                    <span className="text-[#DC2626] font-sans text-[10px] font-semibold ml-1">*required</span>
                                  ) : null}
                                </label>
                                {opt.description && (
                                  <span className="font-sans text-[12px] text-[#6B6B6B] max-w-[60%] truncate text-right">
                                    {opt.description}
                                  </span>
                                )}
                              </div>
                              <input
                                type="text"
                                placeholder={opt.default ? String(opt.default) : `Value for ${opt.name}…`}
                                value={(optionValues[opt.name] as string) ?? ""}
                                onChange={(e) =>
                                  setOptionValues((prev) => ({
                                    ...prev,
                                    [opt.name]: e.target.value
                                  }))
                                }
                                className="w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-1.5 font-mono text-[13px] text-[#171717] placeholder:text-[#8C95A6] focus:border-[#171717] focus:outline-none focus:ring-1 focus:ring-[#171717] transition"
                              />
                            </div>
                          ) : (
                            <label className="flex items-start gap-2.5 py-1.5 cursor-pointer select-none group min-h-[38px]">
                              <input
                                type="checkbox"
                                checked={Boolean(optionValues[opt.name])}
                                onChange={(e) =>
                                  setOptionValues((prev) => ({
                                    ...prev,
                                    [opt.name]: e.target.checked
                                  }))
                                }
                                className="mt-0.5 h-4 w-4 rounded border-[#D1D5DB] text-[#FF2D20] focus:ring-[#FF2D20] shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <span className="font-mono text-[13px] font-medium text-[#171717] group-hover:text-black">
                                  {opt.name}
                                  {opt.shortcut ? (
                                    <span className="text-[#8C95A6] font-normal"> ({opt.shortcut})</span>
                                  ) : null}
                                </span>
                                {opt.description && (
                                  <span className="block font-sans text-[12px] font-normal text-[#6B6B6B] leading-relaxed mt-0.5">
                                    {opt.description}
                                  </span>
                                )}
                              </div>
                            </label>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Collapsible Global Options */}
                {globalOptions.length > 0 && (
                  <div className="pt-2 border-t border-[#F0F0F0]">
                    <button
                      type="button"
                      onClick={() => setShowGlobalOptions((v) => !v)}
                      className="text-[11px] font-semibold text-[#8C95A6] hover:text-[#171717] flex items-center gap-1.5 uppercase tracking-wider select-none cursor-pointer"
                    >
                      <span>{showGlobalOptions ? "▾" : "▸"}</span>
                      <span>Global Options ({globalOptions.length})</span>
                    </button>
                    {showGlobalOptions && (
                      <div className="mt-2 pl-3 space-y-1 border-l-2 border-[#E5E5E5]">
                        {globalOptions.map((opt) => (
                          <label key={opt.name} className="flex items-start gap-2.5 py-1 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={Boolean(optionValues[opt.name])}
                              onChange={(e) =>
                                setOptionValues((prev) => ({
                                  ...prev,
                                  [opt.name]: e.target.checked
                                }))
                              }
                              className="mt-0.5 h-3.5 w-3.5 rounded border-[#D1D5DB] text-[#FF2D20] focus:ring-[#FF2D20] shrink-0"
                            />
                            <div className="flex-1 min-w-0">
                              <span className="font-mono text-[12px] text-[#374151]">{opt.name}</span>
                              {opt.description && (
                                <span className="block font-sans text-[11px] text-[#8C95A6]">{opt.description}</span>
                              )}
                            </div>
                          </label>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 3. Persistent Footer (Always visible during scrolling) */}
              <div className="border-t border-[#E5E5E5] bg-white p-4 shrink-0 space-y-3">
                {/* Persistent Command Preview */}
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between text-[10px] font-semibold text-[#8C95A6] uppercase tracking-wider select-none">
                    <span>Command Preview</span>
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="rounded border border-[#E5E5E5] bg-white px-2 py-0.5 text-[10px] text-[#6B6B6B] hover:text-[#171717] hover:bg-slate-50 transition cursor-pointer shadow-2xs font-sans font-medium"
                    >
                      {copied ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <div className="font-mono text-[12.5px] leading-relaxed text-[#171717] overflow-x-auto whitespace-nowrap select-text no-scrollbar">
                    {commandPreview}
                  </div>
                </div>

                {/* Execution Button & Validation Status */}
                <div className="flex items-center justify-between gap-3">
                  {validationError ? (
                    <div className="text-[12px] text-[#DC2626] font-medium truncate flex-1">
                      {validationError}
                    </div>
                  ) : (
                    <div className="text-[11px] text-[#8C95A6] truncate select-none flex-1">
                      {destructiveInfo.isDestructive && !destructiveConfirmed
                        ? "Confirm destructive action above to run"
                        : isMissingRequiredArgs
                        ? "Fill required arguments to run"
                        : "Ready to run in Terminal"}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={handleRun}
                    disabled={isMissingRequiredArgs || (destructiveInfo.isDestructive && !destructiveConfirmed)}
                    className="inline-flex items-center justify-center h-[38px] rounded-lg bg-[#FF2D20] px-5 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    Run in Terminal
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
