import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ToolingJobView } from "../remoteTooling/jobs";
import { ToolingJobPanel } from "./ToolingJobPanel";
import type { ComposerOperationState } from "../composer/composer-output-parser";
import { ComposerOperationPanel } from "../composer/ComposerOperationPanel";
import { ModalTitle } from "./ModalTitle";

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

/**
 * Format a standard Composer constraint placeholder from a package version,
 * removing unnecessary 'v' prefixes only when followed by digits (e.g. 'v1.4' -> '^1.4').
 */
export function formatComposerConstraint(version: string | null | undefined): string {
  if (!version) return "e.g. ^11.0";
  const trimmed = version.trim();
  if (!trimmed) return "e.g. ^11.0";
  const cleanVersion = trimmed.replace(/^v(?=\d)/i, "");
  if (/^[\^~><=!*]/.test(cleanVersion)) {
    return cleanVersion.replace(/^([\^~><=!]+)v(?=\d)/i, "$1");
  }
  return `^${cleanVersion}`;
}

/**
 * Clean up unnecessary 'v' prefixes from generated or typed constraints
 * only when semantically safe (e.g. '^v1.4' -> '^1.4', 'v1.4' -> '1.4').
 */
export function sanitizeComposerConstraint(constraint: string): string {
  const trimmed = constraint.trim();
  if (!trimmed) return "";
  if (/^v\d/i.test(trimmed)) {
    return trimmed.replace(/^v(?=\d)/i, "");
  }
  if (/^([\^~><=!]+)v\d/i.test(trimmed)) {
    return trimmed.replace(/^([\^~><=!]+)v(?=\d)/i, "$1");
  }
  return trimmed;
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
  initialSelectedPackage,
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
  onDismissOperation,
  onRetryOperation,
  onCancelOperation,
  onOpenLogs,
  onClearNotice,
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
  initialSelectedPackage?: string;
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
  onDismissOperation?: () => void;
  onRetryOperation?: () => void;
  onCancelOperation?: () => void;
  onOpenLogs?: () => void;
  onClearNotice?: () => void;
}) {
  const [tab, setTab] = useState<"installed" | "search">(initialTab || "installed");
  const [filter, setFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "required" | "dev" | "transitive">("all");
  const [query, setQuery] = useState("");
  const [itemConstraints, setItemConstraints] = useState<Record<string, string>>({});
  const [itemDevs, setItemDevs] = useState<Record<string, boolean>>({});
  const [pendingRemoval, setPendingRemoval] = useState<string | null>(null);
  const [selectedPackageName, setSelectedPackageName] = useState<string | null>(
    initialSelectedPackage ?? null
  );
  const [pendingInstallPackage, setPendingInstallPackage] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (initialSelectedPackage) {
      setSelectedPackageName(initialSelectedPackage);
    }
  }, [initialSelectedPackage]);

  // Clear selection if selected package is no longer present after search results change
  useEffect(() => {
    if (selectedPackageName && !searchResults.some((p) => p.name === selectedPackageName)) {
      setSelectedPackageName(null);
      setPendingInstallPackage(null);
    }
  }, [searchResults, selectedPackageName]);

  // Listen for preflight completion if an installation was requested
  useEffect(() => {
    if (
      pendingInstallPackage &&
      preflight &&
      preflight.packageName === pendingInstallPackage &&
      selectedPackageName === pendingInstallPackage
    ) {
      setPendingInstallPackage(null);
      if (preflight.compatible) {
        const rawConstraint = itemConstraints[pendingInstallPackage] ?? "";
        const constraint = sanitizeComposerConstraint(rawConstraint);
        const dev = itemDevs[pendingInstallPackage] ?? false;
        onRequire(pendingInstallPackage, constraint, dev);
      }
    }
  }, [preflight, pendingInstallPackage, selectedPackageName, itemConstraints, itemDevs, onRequire]);

  const prevOpenRef = useRef(false);
  const prevInitialTabRef = useRef(initialTab);
  const onRefreshRef = useRef(onRefresh);
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    const initialTabChanged = initialTab !== prevInitialTabRef.current;
    if ((justOpened || initialTabChanged) && initialTab) {
      setTab(initialTab);
    }
    if (justOpened) {
      onRefreshRef.current();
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
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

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

  // Active selected package in search results
  const selectedPackage = useMemo(() => {
    if (!selectedPackageName) return null;
    return searchResults.find((pkg) => pkg.name === selectedPackageName) || null;
  }, [searchResults, selectedPackageName]);

  const handleSelectPackage = (item: ComposerSearchResult) => {
    if (pendingInstallPackage && pendingInstallPackage !== item.name) {
      setPendingInstallPackage(null);
    }
    setSelectedPackageName(item.name);
    const constraint = itemConstraints[item.name] ?? "";
    const dev = itemDevs[item.name] ?? false;
    if (!preflight || preflight.packageName !== item.name) {
      onPreflight(item.name, constraint, dev);
    }
  };

  const handleCheckAndInstall = () => {
    if (!selectedPackage || busy || activeOperation?.status === "running") return;
    const rawConstraint = itemConstraints[selectedPackage.name] ?? "";
    const constraint = sanitizeComposerConstraint(rawConstraint);
    const dev = itemDevs[selectedPackage.name] ?? false;

    if (
      preflight &&
      preflight.packageName === selectedPackage.name &&
      preflight.compatible
    ) {
      onRequire(selectedPackage.name, constraint, dev);
      return;
    }

    setPendingInstallPackage(selectedPackage.name);
    onPreflight(selectedPackage.name, constraint, dev);
  };

  if (!open) return null;

  const isContentAwareHeight = tab === "search" && !searchResults.length && !loading;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-5 backdrop-blur-sm animate-in fade-in duration-150 select-none font-sans"
      onMouseDown={onClose}
    >
      <div
        className={`flex w-[1160px] max-w-[calc(100vw-40px)] max-h-[calc(100dvh-48px)] flex-col overflow-hidden rounded-[16px] bg-white text-[#171717] border border-[#E5E7EB] shadow-[0_20px_60px_rgba(0,0,0,0.18)] animate-in zoom-in-95 duration-150 ${
          isContentAwareHeight ? "h-auto max-h-[min(75vh,720px)]" : "h-[min(75vh,720px)]"
        }`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between border-b border-[#E5E7EB] px-6 py-5 bg-white shrink-0">
          <div>
            <ModalTitle>Composer Packages</ModalTitle>
            <p className="text-[13px] font-normal text-[#71717A] mt-1">
              Manage dependencies in your playground workspace
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#171717] transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Compact Single-Row Activity Indicator */}
        {activeOperation && activeOperation.status !== "completed" ? (
          <div className="shrink-0">
            <ComposerOperationPanel
              operation={activeOperation}
              onDismiss={onDismissOperation || (() => {})}
              onRetry={onRetryOperation}
              onCancel={onCancelOperation}
              onOpenLogs={onOpenLogs}
            />
          </div>
        ) : null}

        {/* Brief Success Toast Banner */}
        {notice ? (
          <div className="flex items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50/90 px-6 py-2.5 text-xs font-medium text-emerald-900 animate-in fade-in duration-150 shrink-0">
            <div className="flex items-center gap-2 truncate">
              <svg className="h-4 w-4 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
              </svg>
              <span className="truncate">{notice}</span>
            </div>
            {onClearNotice ? (
              <button
                type="button"
                onClick={onClearNotice}
                className="text-emerald-700 hover:text-emerald-900 p-0.5 rounded text-xs leading-none shrink-0"
                title="Dismiss notification"
              >
                ✕
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Tab Navigation: Height 44px, Gap 28px, 2px red bottom accent */}
        <div className="flex items-center gap-7 border-b border-[#E5E7EB] px-6 bg-white h-11 shrink-0">
          <button
            type="button"
            className={`relative h-full flex items-center gap-2 text-[13px] transition ${
              tab === "installed"
                ? "text-[#171717] font-semibold"
                : "text-[#71717A] font-medium hover:text-[#171717]"
            }`}
            onClick={() => setTab("installed")}
          >
            <span>Installed</span>
            <span className="rounded-full px-2 py-0.5 text-[11px] font-medium bg-[#F4F4F5] text-[#71717A] border border-[#E5E7EB]">
              {loading && !installed.length ? (
                <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-[#71717A]" title="Loading..." />
              ) : (
                installed.length
              )}
            </span>
            {tab === "installed" ? (
              <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FF2D20]" />
            ) : null}
          </button>
          <button
            type="button"
            className={`relative h-full flex items-center text-[13px] transition ${
              tab === "search"
                ? "text-[#171717] font-semibold"
                : "text-[#71717A] font-medium hover:text-[#171717]"
            }`}
            onClick={() => setTab("search")}
          >
            <span>Add Package</span>
            {tab === "search" ? (
              <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-[#FF2D20]" />
            ) : null}
          </button>
        </div>

        {/* Content: Installed Tab */}
        {tab === "installed" ? (
          <>
            {/* Installed packages toolbar: Search left -> Category filters center -> Refresh / Update All right */}
            <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-[#E5E7EB] px-6 py-3.5 bg-white shrink-0">
              {/* Search left */}
              <div className="relative flex-1 min-w-[240px] max-w-[400px]">
                <svg
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                </svg>
                <input
                  className="h-[38px] w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] pl-9 pr-8 text-xs text-[#171717] placeholder-slate-400 outline-none focus:border-slate-400 focus:bg-white shadow-2xs transition"
                  placeholder="Search installed packages…"
                  value={filter}
                  onChange={(event) => setFilter(event.target.value)}
                />
                {filter ? (
                  <button
                    type="button"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[#71717A] hover:text-[#171717] text-xs"
                    onClick={() => setFilter("")}
                    aria-label="Clear filter"
                  >
                    ✕
                  </button>
                ) : null}
              </div>

              {/* Segmented Filter Pills center */}
              <div className="inline-flex items-center gap-0.5 rounded-lg border border-[#E5E7EB] bg-[#F4F4F5] p-1 text-xs">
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
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      typeFilter === opt.id
                        ? "bg-white text-[#171717] shadow-xs font-semibold"
                        : "text-[#71717A] hover:text-[#171717]"
                    }`}
                    onClick={() => setTypeFilter(opt.id)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Toolbar Buttons right: Refresh & Update All */}
              <div className="flex items-center gap-2.5">
                <button
                  type="button"
                  className="h-[38px] rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#171717] hover:bg-[#F4F4F5] hover:border-slate-300 transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50"
                  onClick={onRefresh}
                  disabled={loading || busy || activeOperation?.status === "running"}
                >
                  <svg className={`h-3.5 w-3.5 text-[#71717A] ${loading ? "animate-spin" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                  </svg>
                  <span>Refresh</span>
                </button>
                {onUpdateAll ? (
                  <button
                    type="button"
                    className="h-[38px] rounded-lg bg-[#171717] hover:bg-[#262626] text-white px-4 text-xs font-medium flex items-center gap-1.5 shadow-2xs transition disabled:opacity-50"
                    onClick={onUpdateAll}
                    disabled={loading || busy || !connected || activeOperation?.status === "running"}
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
            <div className="min-h-0 flex-1 overflow-y-auto p-6 bg-[#FAFAFA]">
              {loading && !installed.length ? (
                <div className="py-16 text-center text-xs text-[#71717A] flex flex-col items-center justify-center gap-2">
                  <svg className="h-5 w-5 animate-spin text-[#71717A]" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  <span>Reading composer packages…</span>
                </div>
              ) : null}

              {!loading && error && !visibleInstalled.length ? (
                <div className="py-16 text-center text-xs text-[#71717A]">
                  <div className="font-semibold text-[#DC2626] mb-1">Failed to read packages</div>
                  <p className="text-[#71717A] max-w-md mx-auto mb-4">{error}</p>
                  <button
                    type="button"
                    onClick={onRefresh}
                    className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#171717] hover:bg-[#F4F4F5] hover:border-slate-300 transition shadow-2xs"
                  >
                    <svg className="h-3.5 w-3.5 text-[#71717A]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                    </svg>
                    <span>Retry</span>
                  </button>
                </div>
              ) : null}

              {!loading && !error && !visibleInstalled.length ? (
                <div className="py-16 text-center text-xs text-[#71717A]">
                  <div className="font-semibold text-[#171717] mb-1">No packages found</div>
                  <p className="text-[#71717A]">
                    Try adjusting your filter or search Packagist to install new packages.
                  </p>
                </div>
              ) : null}

              {visibleInstalled.length ? (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visibleInstalled.map((item) => {
                    const isProtected = item.name === "laravel/framework";
                    const packageType = item.dev
                      ? "Development"
                      : item.direct
                      ? "Required"
                      : "Transitive";
                    const isConfirming = pendingRemoval === item.name;
                    const isOpRunning = busy || activeOperation?.status === "running";
                    const canUpdate = !isProtected && item.direct && !isOpRunning && connected && !!onUpdate;
                    const canRemove = !isProtected && item.direct && !isOpRunning && connected;

                    return (
                      <div
                        key={item.name}
                        className="flex flex-col justify-between rounded-[12px] border border-[#E5E7EB] bg-white p-5 transition hover:border-slate-300 shadow-[0_1px_2px_rgba(0,0,0,0.03)] min-h-[180px] h-full"
                      >
                        <div>
                          {/* Top Row: Package name left-aligned, category badge right-aligned */}
                          <div className="flex items-start justify-between gap-3">
                            <span
                              className="font-mono text-sm font-semibold text-[#171717] truncate leading-snug flex-1"
                              title={item.name}
                            >
                              {item.name}
                            </span>

                            {/* Restrained neutral category badge (top-right corner) */}
                            <span
                              className={`shrink-0 inline-flex items-center justify-center h-[22px] px-2.5 rounded-[6px] text-[11px] font-medium border ${
                                item.dev
                                  ? "bg-[#F4F4F5] text-[#52525B] border-[#E4E4E7]"
                                  : item.direct
                                  ? "bg-[#F4F4F5] text-[#3F3F46] border-[#E4E4E7]"
                                  : "bg-[#FAFAFA] text-[#71717A] border-[#E4E4E7]"
                              }`}
                            >
                              {packageType}
                            </span>
                          </div>

                          {/* Installed version (6px below name) */}
                          <div className="font-mono text-xs font-normal text-[#71717A] mt-1.5">
                            {item.version.startsWith("v") ? item.version : `v${item.version}`}
                          </div>

                          {/* Description: 12px below version, line height 20px, 2-3 lines */}
                          <p
                            className="mt-3 text-[13px] font-normal text-[#52525B] line-clamp-3 leading-[20px]"
                            title={item.description || undefined}
                          >
                            {item.description || (
                              <span className="text-[13px] font-normal text-[#6B6B6B]">
                                No description provided.
                              </span>
                            )}
                          </p>
                        </div>

                        {/* Actions: at least 18px below content, equal-width buttons pinned to bottom */}
                        <div className="mt-5 pt-1 flex items-center gap-3">
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                className="flex-1 h-9 rounded-lg border border-[#E5E7EB] bg-white text-[13px] font-medium text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#171717] transition text-center shadow-2xs"
                                disabled={isOpRunning}
                                onClick={() => setPendingRemoval(null)}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                className="flex-1 h-9 rounded-lg border border-red-200 bg-red-50 text-[13px] font-medium text-[#DC2626] hover:bg-red-100/70 transition text-center shadow-2xs"
                                disabled={isOpRunning || !connected}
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
                                className={`flex-1 h-9 rounded-lg text-[13px] font-medium transition text-center shadow-2xs ${
                                  canUpdate
                                    ? "border border-[#E5E7EB] bg-white text-[#171717] hover:bg-[#F4F4F5] hover:border-slate-300"
                                    : "border border-[#E5E7EB]/60 bg-[#FAFAFA] text-[#A1A1AA] cursor-not-allowed"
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
                                className={`flex-1 h-9 rounded-lg text-[13px] font-medium transition text-center shadow-2xs ${
                                  canRemove
                                    ? "border border-red-200 bg-white text-[#DC2626] hover:bg-red-50 hover:border-red-300"
                                    : "border border-[#E5E7EB]/60 bg-[#FAFAFA] text-[#A1A1AA] cursor-not-allowed"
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
            {/* Search row: single-purpose search toolbar without version/dev clutter (Height: 40px, Gap: 12px, Horizontal padding: 24px) */}
            <form
              className="border-b border-[#E5E7EB] px-6 py-4 bg-white shrink-0"
              onSubmit={(event) => {
                event.preventDefault();
                if (query.trim() && !busy && activeOperation?.status !== "running") {
                  setSelectedPackageName(null);
                  setPendingInstallPackage(null);
                  onSearch(query);
                }
              }}
            >
              <div className="flex items-center gap-3">
                <div className="relative flex-1">
                  <svg
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#71717A]"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z" />
                  </svg>
                  <input
                    ref={searchRef}
                    className="h-10 w-full rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] pl-10 pr-3 text-xs text-[#171717] placeholder-slate-400 outline-none focus:border-slate-400 focus:bg-white shadow-2xs transition"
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
                  className="h-10 px-5 rounded-lg bg-[#FF2D20] hover:bg-[#E02619] text-xs font-semibold text-white transition disabled:opacity-50 shrink-0 shadow-2xs active:scale-[0.98]"
                  disabled={busy || activeOperation?.status === "running" || query.trim().length < 2}
                >
                  {loading ? "Searching…" : "Search"}
                </button>
              </div>
            </form>

            {/* Standalone Preflight Fallback Banner (only when no package is selected) */}
            {preflight && !selectedPackage && tab === "search" ? (
              <div
                className={`border-b px-6 py-3 text-xs shrink-0 ${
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
                          ? "PHP requirement satisfied"
                          : "Compatibility check failed"}
                      </span>
                      <span className="font-mono text-xs text-[#71717A]">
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
                      className="rounded-lg border border-[#E5E7EB] bg-white px-3 py-1 text-xs font-medium text-[#171717] hover:bg-[#F4F4F5] transition shadow-2xs"
                      onClick={onClearPreflight}
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Search Results Area */}
            <div className="min-h-0 flex-1 overflow-y-auto p-6 bg-[#FAFAFA]">
              {/* Selected Package Detail Panel: shown when user selects a package */}
              {selectedPackage ? (
                <div className="mb-6 rounded-[12px] border border-[#E5E7EB] bg-white p-5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition">
                  {/* Top: Package info on left, close icon on right */}
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="font-mono text-sm font-semibold text-[#171717] leading-snug truncate"
                          title={selectedPackage.name}
                        >
                          {selectedPackage.name}
                        </span>
                        {installedMap.has(selectedPackage.name) ? (
                          <span className="shrink-0 inline-flex items-center h-[20px] px-2 rounded-[4px] text-[11px] font-medium bg-[#ECFDF5] text-[#065F46] border border-[#A7F3D0]">
                            Installed
                          </span>
                        ) : null}
                      </div>

                      <p
                        className="mt-1.5 text-[13px] font-normal text-[#52525B] leading-[20px]"
                        title={selectedPackage.description || undefined}
                      >
                        {selectedPackage.description || (
                          <span className="text-[13px] font-normal text-[#6B6B6B]">No description provided.</span>
                        )}
                      </p>

                      {/* Latest version & requirements row */}
                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#71717A]">
                        <span>
                          Latest:{" "}
                          <span className="font-mono text-[#171717]">
                            {preflight?.packageName === selectedPackage.name && preflight.selectedVersion
                              ? preflight.selectedVersion.startsWith("v")
                                ? preflight.selectedVersion
                                : `v${preflight.selectedVersion}`
                              : "latest stable"}
                          </span>
                        </span>
                        <span>·</span>
                        {preflight?.packageName === selectedPackage.name ? (
                          preflight.compatible ? (
                            <span className="text-[#16A36A] font-medium flex items-center gap-1">
                              <span>✓</span> PHP requirement satisfied
                            </span>
                          ) : (
                            <span className="text-red-600 font-medium flex items-center gap-1">
                              <span>✕</span> Incompatible ({preflight.errors[0] || preflight.missingExtensions.join(", ") || "Requirements failed"})
                            </span>
                          )
                        ) : busy ? (
                          <span>Checking compatibility…</span>
                        ) : (
                          <span>PHP/Laravel requirements verified before install</span>
                        )}
                        {preflight?.packageName === selectedPackage.name && preflight.requiredExtensions.length > 0 ? (
                          <>
                            <span>·</span>
                            <span>Extensions: {preflight.requiredExtensions.map((e) => e.name).join(", ")}</span>
                          </>
                        ) : null}
                      </div>

                      {/* Incompatibility warnings if preflight failed */}
                      {preflight?.packageName === selectedPackage.name && (!preflight.compatible || preflight.errors.length > 0 || preflight.missingExtensions.length > 0) ? (
                        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 space-y-1">
                          {preflight.errors.map((msg) => (
                            <div key={msg} className="font-medium">• {msg}</div>
                          ))}
                          {preflight.missingExtensions.length > 0 ? (
                            <div>• Missing PHP extension(s): {preflight.missingExtensions.join(", ")}</div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {/* Close / Deselect button */}
                    <button
                      type="button"
                      className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#171717] transition shrink-0"
                      onClick={() => {
                        setSelectedPackageName(null);
                        onClearPreflight();
                      }}
                      aria-label="Close details"
                      title="Deselect package"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>

                  {/* Installation controls: Version, Development, Check & Install */}
                  <div className="mt-4 pt-4 border-t border-[#F4F4F5] flex flex-wrap items-center justify-between gap-4">
                    <div className="flex flex-wrap items-center gap-4">
                      {/* Version constraint */}
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-[#71717A] font-medium">Version:</span>
                        <input
                          className="h-8 w-28 rounded-lg border border-[#E5E7EB] bg-white px-2.5 text-xs text-[#171717] placeholder-slate-400 outline-none focus:border-slate-400 shadow-2xs transition"
                          placeholder={
                            preflight?.packageName === selectedPackage.name && preflight.selectedVersion
                              ? formatComposerConstraint(preflight.selectedVersion)
                              : "e.g. ^11.0"
                          }
                          value={itemConstraints[selectedPackage.name] ?? ""}
                          onChange={(e) => {
                            const val = e.target.value;
                            setItemConstraints((prev) => ({ ...prev, [selectedPackage.name]: val }));
                            onClearPreflight();
                          }}
                          disabled={busy || activeOperation?.status === "running"}
                        />
                      </div>

                      {/* Development checkbox */}
                      <label className="flex items-center gap-1.5 cursor-pointer select-none text-xs text-[#171717]">
                        <input
                          type="checkbox"
                          className="h-4 w-4 rounded border-[#D4D4D8] text-[#FF2D20] focus:ring-[#FF2D20] accent-[#FF2D20]"
                          checked={itemDevs[selectedPackage.name] ?? false}
                          onChange={(e) => {
                            const val = e.target.checked;
                            setItemDevs((prev) => ({ ...prev, [selectedPackage.name]: val }));
                            onClearPreflight();
                          }}
                          disabled={busy || activeOperation?.status === "running"}
                        />
                        <span className="text-[#52525B]">Development</span>
                      </label>
                    </div>

                    {/* Primary Action Button: Check & Install (Black primary button, 38px, 13px/600, rounded 8px) */}
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        className="h-[38px] px-4 rounded-[8px] bg-[#171717] hover:bg-[#303030] text-[13px] font-semibold text-white font-sans transition shadow-2xs disabled:opacity-40 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-[#171717]/30 flex items-center gap-1.5"
                        disabled={busy || activeOperation?.status === "running"}
                        onClick={handleCheckAndInstall}
                        title="Inspect compatibility and install package"
                      >
                        {busy && pendingInstallPackage === selectedPackage.name
                          ? "Installing…"
                          : installedMap.has(selectedPackage.name)
                          ? "Reinstall"
                          : "Check & Install"}
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}

              {loading ? (
                <div className="py-16 text-center text-xs text-[#71717A]">
                  Searching Packagist…
                </div>
              ) : null}

              {!loading && !searchResults.length ? (
                <div className="py-16 text-center text-xs text-[#71717A]">
                  <div className="font-semibold text-[#171717] mb-1">Search Packagist</div>
                  <p className="text-[#71717A]">
                    Enter a package name above to search and install Composer packages.
                  </p>
                </div>
              ) : null}

              {!loading && searchResults.length ? (
                <div>
                  {/* Short instruction above the search-result grid */}
                  <p className="text-[13px] font-normal text-[#6B6B6B] mb-3.5 text-left">
                    Select a package to configure installation.
                  </p>

                  {/* Three-column grid for package browsing matching Installed tab */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {searchResults.map((item) => {
                      const isSelected = selectedPackageName === item.name;
                      const isInstalled = installedMap.has(item.name);

                      return (
                        <div
                          key={item.name}
                          role="button"
                          tabIndex={0}
                          aria-pressed={isSelected}
                          onClick={() => handleSelectPackage(item)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              handleSelectPackage(item);
                            }
                          }}
                          className={`rounded-[12px] p-5 h-full flex flex-col justify-between min-h-[160px] transition duration-150 text-left cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[#171717]/20 ${
                            isSelected
                              ? "border border-[#C8CDD3] bg-[#F8F9FA]"
                              : "border border-[#E5E7EB] bg-white hover:bg-[#F8F8F8] hover:border-[#C8CDD3] shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                          }`}
                        >
                          <div>
                            {/* Package name: 14px / 600 */}
                            <div
                              className="font-mono text-sm font-semibold text-[#171717] leading-snug truncate"
                              title={item.name}
                            >
                              {item.name}
                            </div>

                            {/* Description: 13px / 400, max 3 lines, name-to-desc 10px */}
                            <p
                              className="mt-2.5 text-[13px] font-normal text-[#52525B] leading-[20px] line-clamp-3"
                              title={item.description || undefined}
                            >
                              {item.description || (
                                <span className="text-[13px] font-normal text-[#6B6B6B]">No description provided.</span>
                              )}
                            </p>
                          </div>

                          {/* Bottom Row: Metadata left, Select / Selected right */}
                          <div className="mt-auto pt-4 flex items-center justify-between gap-3">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#71717A] min-w-0">
                              <span>{formatCount(item.downloads)} downloads</span>
                              <span>·</span>
                              <span>{formatCount(item.favers)} stars</span>
                              {isInstalled ? (
                                <span className="font-medium text-[#16A36A]">· Installed</span>
                              ) : null}
                            </div>

                            {isSelected ? (
                              <div className="inline-flex items-center gap-1 text-[13px] font-medium text-[#171717] shrink-0 select-none">
                                <svg className="h-3.5 w-3.5 text-[#171717]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                  <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
                                </svg>
                                <span>Selected</span>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1 text-[13px] font-medium text-[#171717] shrink-0 select-none">
                                <span>Select</span>
                                <svg className="h-3.5 w-3.5 text-[#171717]" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                                  <path fillRule="evenodd" d="M3 10a.75.75 0 0 1 .75-.75h10.638L10.23 5.29a.75.75 0 1 1 1.04-1.08l5.5 5.25a.75.75 0 0 1 0 1.08l-5.5 5.25a.75.75 0 1 1-1.04-1.08l4.158-3.96H3.75A.75.75 0 0 1 3 10Z" clipRule="evenodd" />
                                </svg>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </>
        )}

        {/* Tooling job panel if present */}
        {job ? (
          <div className="shrink-0">
            <ToolingJobPanel job={job} onCancel={onCancelJob} />
          </div>
        ) : null}

        {/* Error feedback */}
        {error ? (
          <div className="border-t border-red-200 bg-red-50 px-6 py-2.5 text-xs text-red-700 shrink-0">
            {error}
          </div>
        ) : null}

        {/* Footer: Compact, subtle installed package count; redundant Close button removed */}
        <div className="flex items-center justify-between border-t border-[#E5E7EB] bg-white px-6 py-3 shrink-0">
          <div className="text-xs text-[#71717A] font-normal">
            {tab === "installed"
              ? loading && !installed.length
                ? "Reading composer packages…"
                : `${installed.length} packages installed`
              : `${searchResults.length} search results found`}
          </div>
        </div>
      </div>
    </div>
  );
}
