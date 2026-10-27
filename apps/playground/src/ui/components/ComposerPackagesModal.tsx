import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ToolingJobView } from "../remoteTooling/jobs";
import { ToolingJobPanel } from "./ToolingJobPanel";
import type { ComposerOperationState } from "../composer/composer-output-parser";

export type ComposerPackage = {
  name: string;
  version: string;
  description: string;
  direct: boolean;
  dev: boolean;
  license: string[];
};

export type ComposerSearchResult = {
  name: string;
  description: string;
  url: string;
  downloads: number;
  favers: number;
};

export type ComposerPreflight = {
  packageName: string;
  constraint: string;
  dev: boolean;
  compatible: boolean;
  selectedVersion: string | null;
  phpVersion: string;
  requiredExtensions: Array<{ name: string; constraints: string[] }>;
  missingExtensions: string[];
  warnings: string[];
  errors: string[];
  output: { stdout: string; stderr: string };
};

export function formatCount(value: number): string {
  return new Intl.NumberFormat(undefined, { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

export function ComposerPackagesModal({
  open,
  connected,
  installed,
  searchResults,
  loading,
  busy,
  error,
  notice,
  preflight,
  job,
  activeOperation,
  initialTab,
  onClose,
  onRefresh,
  onConnect: _onConnect,
  onSearch,
  onPreflight,
  onClearPreflight,
  onRequire,
  onUpdate,
  onUpdateAll,
  onRemove,
  onCancelJob,
  onOpenActiveOperation,
}: {
  open: boolean;
  connected: boolean;
  installed: ComposerPackage[];
  searchResults: ComposerSearchResult[];
  loading: boolean;
  busy: boolean;
  error: string | null;
  notice: string | null;
  preflight: ComposerPreflight | null;
  job: ToolingJobView | null;
  activeOperation?: ComposerOperationState | null;
  initialTab?: "installed" | "search";
  onClose: () => void;
  onRefresh: () => void;
  onConnect: () => void;
  onSearch: (query: string) => void;
  onPreflight: (packageName: string, constraint: string, dev: boolean) => void;
  onClearPreflight: () => void;
  onRequire: (packageName: string, constraint: string, dev: boolean) => void;
  onUpdate?: (packageName: string, dev: boolean) => void;
  onUpdateAll?: () => void;
  onRemove: (packageName: string, dev: boolean) => void;
  onCancelJob: () => void;
  onOpenActiveOperation?: () => void;
}) {
  const [tab, setTab] = useState<"installed" | "search">(initialTab || "installed");
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "required" | "dev" | "transitive">("all");
  const [query, setQuery] = useState("");
  const [constraint, setConstraint] = useState("");
  const [installAsDev, setInstallAsDev] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const prevOpenRef = useRef(false);
  const prevInitialTabRef = useRef(initialTab);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const initialTabChanged = initialTab !== prevInitialTabRef.current;
    if ((justOpened || initialTabChanged) && initialTab) {
      setTab(initialTab);
    }
    prevOpenRef.current = open;
    prevInitialTabRef.current = initialTab;
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    setPendingRemoval(null);
  }, [open]);

  useEffect(() => {
    if (!open || tab !== "search") return;
    setTimeout(() => searchRef.current?.focus(), 0);
  }, [open, tab]);

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onClose]);

  // Fast lookup for installed packages
  const installedMap = useMemo(() => {
    const map = new Map<string, ComposerPackage>();
    for (const pkg of installed) {
      map.set(pkg.name, pkg);
    }
    return map;
  }, [installed]);

  // Filtered list of installed packages
  const visibleInstalled = useMemo(() => {
    const normalized = filter.trim().toLowerCase();
    return installed.filter((item) => {
      if (typeFilter === "required" && (!item.direct || item.dev)) return false;
      if (typeFilter === "dev" && !item.dev) return false;
      if (typeFilter === "transitive" && item.direct) return false;

      if (!normalized) return true;
      return `${item.name} ${item.description}`.toLowerCase().includes(normalized);
    });
  }, [filter, installed, typeFilter]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-[1100px] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 bg-white">
          <div>
            <h2 className="text-base font-bold tracking-tight text-slate-900">
              Composer Packages
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Manage dependencies in your playground workspace
            </p>
          </div>
          <button
            type="button"
            className="rounded-full p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition"
            onClick={onClose}
            disabled={busy}
            aria-label="Close"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Active Composer Operation Live Banner */}
        {activeOperation && activeOperation.status === "running" ? (
          <div className="flex items-center justify-between border-b border-amber-200/80 bg-amber-50 px-6 py-2 text-xs text-amber-900 animate-in fade-in">
            <div className="flex items-center gap-2 min-w-0 truncate">
              <span className="h-2 w-2 rounded-full bg-amber-500 animate-pulse shrink-0" />
              <span className="truncate">
                Composer operation in progress: <strong className="font-mono">{activeOperation.packageName}</strong> (
                {activeOperation.stageMessage})
              </span>
            </div>
            {onOpenActiveOperation ? (
              <button
                type="button"
                onClick={onOpenActiveOperation}
                className="shrink-0 rounded-xl border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-50 transition ml-3"
              >
                View Output
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Tab Navigation */}
        <div className="flex items-center gap-6 border-b border-slate-100 px-6 pt-1 bg-white">
          <button
            type="button"
            className={`border-b-2 pb-3 pt-2 text-xs font-semibold transition flex items-center gap-2 ${
              tab === "installed"
                ? "border-[#ff2d20] text-[#ff2d20]"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
            onClick={() => setTab("installed")}
          >
            <span>Installed</span>
            <span
              className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
                tab === "installed"
                  ? "bg-red-50 text-[#ff2d20]"
                  : "bg-slate-100 text-slate-500"
              }`}
            >
              {installed.length}
            </span>
          </button>
          <button
            type="button"
            className={`border-b-2 pb-3 pt-2 text-xs font-semibold transition ${
              tab === "search"
                ? "border-[#ff2d20] text-[#ff2d20]"
                : "border-transparent text-slate-500 hover:text-slate-900"
            }`}
            onClick={() => setTab("search")}
          >
            Add Package
          </button>
        </div>

        {/* Content: Installed Tab */}
        {tab === "installed" ? (
          <>
            {/* Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-6 py-3 bg-white">
              {/* Search with magnifying glass icon */}
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <svg
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                </svg>
                <input
                  className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-8 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-slate-300 shadow-2xs transition"
                  placeholder="Search installed packages…"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
                {filter ? (
                  <button
                    type="button"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-600 text-xs"
                    onClick={() => setFilter("")}
                    aria-label="Clear filter"
                  >
                    ✕
                  </button>
                ) : null}
              </div>

              {/* Segmented Filter Pills */}
              <div className="inline-flex items-center gap-1 rounded-2xl border border-slate-200/80 bg-slate-100/70 p-1 text-xs">
                {(
                  [
                    { id: "all", label: "All" },
                    { id: "required", label: "Required" },
                    { id: "dev", label: "Development" },
                    { id: "transitive", label: "Transitive" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`rounded-xl px-3 py-1 text-xs font-medium transition ${
                      typeFilter === opt.id
                        ? "bg-white text-slate-900 shadow-xs"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                    onClick={() => setTypeFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Toolbar Buttons: Refresh & Update All */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50"
                  onClick={onRefresh}
                  disabled={loading || busy}
                >
                  <svg className="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                  </svg>
                  <span>Refresh</span>
                </button>
                {onUpdateAll ? (
                  <button
                    type="button"
                    className="rounded-xl bg-[#2e3440] hover:bg-[#232731] text-white px-4 py-2 text-xs font-semibold flex items-center gap-1.5 shadow-xs transition disabled:opacity-50"
                    onClick={onUpdateAll}
                    disabled={loading || busy || !connected}
                    title="Run composer update to update all installed packages"
                  >
                    <svg className="h-3.5 w-3.5 text-white" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
                    </svg>
                    <span>Update All</span>
                  </button>
                ) : null}
              </div>
            </div>

            {/* Three-Column Grid */}
            <div className="min-h-0 flex-1 overflow-y-auto p-6 bg-slate-50">
              {loading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Reading composer packages…
                </div>
              ) : null}

              {!loading && !visibleInstalled.length ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  <div className="font-medium text-slate-700 mb-1">No packages found</div>
                  <p className="text-slate-400">
                    Try adjusting your filter or search Packagist to install new packages.
                  </p>
                </div>
              ) : null}

              {!loading && visibleInstalled.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleInstalled.map((item) => {
                    const isProtected = item.name === "laravel/framework";
                    const packageType = item.dev
                      ? "Development"
                      : item.direct
                      ? "Required"
                      : "Transitive";
                    const isConfirming = pendingRemoval === item.name;
                    const canUpdate = !isProtected && item.direct && !busy && connected && !!onUpdate;
                    const canRemove = !isProtected && item.direct && !busy && connected;

                    return (
                      <div
                        key={item.name}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 transition hover:border-slate-300 shadow-2xs"
                      >
                        <div>
                          {/* Package name */}
                          <div
                            className="font-mono text-sm font-bold text-slate-900 truncate leading-snug"
                            title={item.name}
                          >
                            {item.name}
                          </div>

                          {/* Installed version */}
                          <div className="font-mono text-xs text-slate-500 mt-1">
                            {item.version.startsWith("v") ? item.version : `v${item.version}`}
                          </div>

                          {/* Description: max 2 lines with consistent min-height */}
                          <p
                            className="mt-2.5 text-xs text-slate-600 line-clamp-2 leading-relaxed min-h-[2.5rem]"
                            title={item.description || undefined}
                          >
                            {item.description || (
                              <span className="italic text-slate-400">
                                No description provided.
                              </span>
                            )}
                          </p>

                          {/* Package type: subtle text label */}
                          <div className="mt-3 text-xs font-medium text-slate-400">
                            {packageType}
                          </div>
                        </div>

                        {/* Actions */}
                        <div className="mt-4 flex items-center gap-3">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                className="flex-1 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 transition text-center shadow-2xs"
                                disabled={busy}
                                onClick={() => setPendingRemoval(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="flex-1 rounded-xl border border-red-200 bg-red-50 py-2 text-xs font-semibold text-red-600 hover:bg-red-100 transition text-center shadow-2xs"
                                disabled={busy || !connected}
                                onClick={() => {
                                  setPendingRemoval(null);
                                  onRemove(item.name, item.dev);
                                }}
                              >
                                Confirm
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                className={`flex-1 rounded-xl py-2 text-xs font-semibold transition text-center ${
                                  canUpdate
                                    ? "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:border-slate-300 shadow-2xs"
                                    : "border border-slate-200/60 bg-slate-50/50 text-slate-400 cursor-not-allowed"
                                }`}
                                disabled={!canUpdate}
                                onClick={() => onUpdate?.(item.name, item.dev)}
                                title={
                                  isProtected
                                    ? "Core framework package cannot be updated directly"
                                    : !item.direct
                                    ? "Transitive dependencies cannot be updated directly"
                                    : `Update ${item.name}`
                                }
                              >
                                Update
                              </button>
                              <button
                                type="button"
                                className={`flex-1 rounded-xl py-2 text-xs font-semibold transition text-center ${
                                  canRemove
                                    ? "border border-red-200 bg-white text-red-500 hover:bg-red-50 hover:text-red-600 hover:border-red-300 shadow-2xs"
                                    : "border border-slate-200/60 bg-slate-50/50 text-slate-400 cursor-not-allowed"
                                }`}
                                disabled={!canRemove}
                                onClick={() => setPendingRemoval(item.name)}
                                title={
                                  isProtected
                                    ? "Core framework package cannot be removed"
                                    : !item.direct
                                    ? "Transitive dependencies cannot be removed directly"
                                    : `Remove ${item.name}`
                                }
                              >
                                Remove
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </>
        ) : (
          /* Content: Add Package Tab */
          <>
            {/* Search Toolbar */}
            <form
              className="border-b border-slate-100 px-6 py-3 bg-white"
              onSubmit={(event) => {
                event.preventDefault();
                if (query.trim() && !busy) onSearch(query);
              }}
            >
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[260px] max-w-lg">
                  <svg
                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                  </svg>
                  <input
                    ref={searchRef}
                    className="w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 outline-none focus:border-slate-300 shadow-2xs transition"
                    placeholder="Search Packagist (e.g. spatie/laravel-permission, nesbot/carbon)..."
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      onClearPreflight();
                    }}
                  />
                </div>

                <button
                  type="submit"
                  className="rounded-xl bg-[#ff2d20] hover:bg-[#e02619] px-4 py-2 text-xs font-semibold text-white transition disabled:opacity-50 shrink-0 shadow-xs active:scale-[0.98]"
                  disabled={busy || query.trim().length < 2}
                >
                  {loading ? "Searching…" : "Search"}
                </button>

                <div className="flex items-center gap-4 text-xs text-slate-600">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      className="rounded border-slate-300 text-[#ff2d20] focus:ring-[#ff2d20] accent-[#ff2d20]"
                      checked={installAsDev}
                      onChange={(event) => {
                        setInstallAsDev(event.target.checked);
                        onClearPreflight();
                      }}
                      disabled={busy}
                    />
                    <span className="font-medium text-slate-700">Development (--dev)</span>
                  </label>

                  <label className="flex items-center gap-1.5">
                    <span className="text-slate-400 text-xs">Version:</span>
                    <input
                      className="w-28 rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 outline-none focus:border-slate-300 shadow-2xs transition"
                      placeholder="e.g. ^11.0"
                      value={constraint}
                      onChange={(event) => {
                        setConstraint(event.target.value);
                        onClearPreflight();
                      }}
                      disabled={busy}
                    />
                  </label>
                </div>
              </div>
            </form>

            {/* Preflight Inspection Banner */}
            {preflight && tab === "search" ? (
              <div
                className={`border-b px-6 py-3 text-xs ${
                  preflight.compatible
                    ? "border-emerald-200 bg-emerald-50/70 text-emerald-900"
                    : "border-red-200 bg-red-50/70 text-red-900"
                }`}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ${
                          preflight.compatible
                            ? "bg-emerald-200 text-emerald-900"
                            : "bg-red-200 text-red-900"
                        }`}
                      >
                        {preflight.compatible ? "✓" : "!"}
                      </span>
                      <span className="font-semibold">
                        {preflight.compatible
                          ? "Compatible with PHP 8.3 runtime"
                          : "Compatibility check failed"}
                      </span>
                      <span className="font-mono text-xs text-slate-500">
                        {preflight.packageName}
                        {preflight.selectedVersion ? ` (${preflight.selectedVersion})` : ""}
                      </span>
                    </div>

                    {preflight.errors.map((msg) => (
                      <div key={msg} className="mt-1 text-red-700 font-medium">
                        {msg}
                      </div>
                    ))}

                    {preflight.missingExtensions.length ? (
                      <div className="mt-1 text-red-700">
                        Missing extensions: {preflight.missingExtensions.join(", ")}
                      </div>
                    ) : null}

                    {preflight.warnings.map((msg) => (
                      <div key={msg} className="mt-1 text-amber-700">
                        {msg}
                      </div>
                    ))}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      className="rounded-xl border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                      onClick={onClearPreflight}
                    >
                      Dismiss
                    </button>
                    {preflight.compatible ? (
                      <button
                        type="button"
                        className="rounded-xl bg-[#ff2d20] hover:bg-[#e02619] px-3 py-1 text-xs font-semibold text-white transition shadow-2xs"
                        disabled={busy}
                        onClick={() => onRequire(preflight.packageName, preflight.constraint, preflight.dev)}
                      >
                        Install Now
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {/* Three-Column Search Results Grid */}
            <div className="min-h-0 flex-1 overflow-y-auto p-6 bg-slate-50">
              {loading ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  Searching Packagist…
                </div>
              ) : null}

              {!loading && !searchResults.length ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  <div className="font-medium text-slate-700 mb-1">Search Packagist</div>
                  <p className="text-slate-400">
                    Enter a package name above to search and install Composer packages.
                  </p>
                </div>
              ) : null}

              {!loading && searchResults.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {searchResults.map((item) => {
                    const isInstalled = installedMap.has(item.name);
                    const installedPkg = installedMap.get(item.name);

                    return (
                      <div
                        key={item.name}
                        className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-5 transition hover:border-slate-300 shadow-2xs"
                      >
                        <div>
                          {/* Package name */}
                          <div
                            className="font-mono text-sm font-bold text-slate-900 truncate leading-snug"
                            title={item.name}
                          >
                            {item.name}
                          </div>

                          {/* Stats or installed version */}
                          <div className="font-mono text-xs text-slate-500 mt-1">
                            {isInstalled && installedPkg
                              ? `Installed (${
                                  installedPkg.version.startsWith("v")
                                    ? installedPkg.version
                                    : `v${installedPkg.version}`
                                })`
                              : `${formatCount(item.downloads)} downloads · ${formatCount(item.favers)} stars`}
                          </div>

                          {/* Description */}
                          <p
                            className="mt-2.5 text-xs text-slate-600 line-clamp-2 leading-relaxed min-h-[2.5rem]"
                            title={item.description || undefined}
                          >
                            {item.description || (
                              <span className="italic text-slate-400">
                                No description provided.
                              </span>
                            )}
                          </p>

                          {/* Subtle text label if already installed */}
                          {isInstalled ? (
                            <div className="mt-3 text-xs font-medium text-slate-400">
                              Already Installed
                            </div>
                          ) : (
                            <div className="mt-3 text-xs font-medium text-transparent select-none">
                              Available
                            </div>
                          )}
                        </div>

                        {/* Actions */}
                        <div className="mt-4 flex items-center gap-3">
                          <button
                            type="button"
                            className="flex-1 rounded-xl border border-slate-200 bg-white py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-40 transition shadow-2xs text-center"
                            disabled={busy}
                            onClick={() => onPreflight(item.name, constraint, installAsDev)}
                            title="Inspect package requirements and compatibility"
                          >
                            Check
                          </button>
                          <button
                            type="button"
                            className="flex-1 rounded-xl border border-red-200 bg-white py-2 text-xs font-semibold text-red-500 hover:bg-red-50 hover:text-red-600 hover:border-red-300 disabled:opacity-40 disabled:cursor-not-allowed transition shadow-2xs text-center"
                            disabled={busy}
                            onClick={() => onRequire(item.name, constraint, installAsDev)}
                            title="Install package via Composer"
                          >
                            {isInstalled ? "Reinstall" : "Install"}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </>
        )}

        {/* Tooling job panel if present */}
        {job ? <ToolingJobPanel job={job} onCancel={onCancelJob} /> : null}

        {/* Error / Notice feedback */}
        {error ? (
          <div className="border-t border-red-200 bg-red-50 px-6 py-2.5 text-xs text-red-700">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="border-t border-emerald-200 bg-emerald-50 px-6 py-2.5 text-xs text-emerald-800">
            {notice}
          </div>
        ) : null}

        {/* Footer */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-white px-6 py-3.5">
          <div className="text-xs text-slate-500 font-medium">
            {tab === "installed"
              ? `${installed.length} packages installed`
              : `${searchResults.length} search results`}
          </div>
          <button
            type="button"
            className="rounded-xl border border-slate-200 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-2xs"
            onClick={onClose}
            disabled={busy}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
