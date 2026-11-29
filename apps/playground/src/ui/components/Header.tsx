import React, { useEffect, useRef, useState } from "react";
import { ProjectDropdown, type RecentProjectItem } from "./ProjectDropdown";
import type { LocalFolderSyncStatus } from "../sync/localFolderSyncService";
import { formatElapsedTime } from "../composer/composer-output-parser";
import {
  STANDARD_DEPLOYMENT_FEATURES,
  type DeploymentFeatures,
} from "../../setup/deploymentConfig";
import { useBranding } from "../branding/BrandingContext";
import { PoweredByPlayground, ProductLogo } from "./Brand";

export type HeaderProps = {
  projectName: string;
  features?: DeploymentFeatures;
  filesOpen: boolean;
  onToggleSidebar: () => void;
  onOpenSearch: (mode?: "files" | "code") => void;
  // Project management actions
  recentProjects?: RecentProjectItem[];
  isDuplicating?: boolean;
  onSwitchProject?: (projectId: string) => void;
  onOpenSnapshots: () => void;
  onRenameProject: () => void;
  onDuplicateProject: () => void;
  onDeleteProject: () => void;
  onOpenWelcome?: () => void;
  onNewProject?: () => void;
  onOpenLocalFolder?: () => void;
  // Local folder sync status & actions
  isLocalFolder?: boolean;
  localFolderName?: string;
  syncStatus?: LocalFolderSyncStatus;
  isSyncPaused?: boolean;
  onSyncNow?: () => void;
  onTogglePauseSync?: () => void;
  onDisconnectLocalFolder?: () => void;
  onResolveConflict?: () => void;
  onRequestPermission?: () => void;
  // Workspace / project actions (optional/overflow)
  onReset?: () => void;
  onOpenImport?: () => void;
  onOpenExport?: () => void;
  onOpenSettings?: () => void;
  // Save & changes
  saveStatus: "saved" | "saving" | "unsaved" | "failed";
  dirty: boolean;
  onSave: () => void;
  changesCount: number;
  onOpenChanges: () => void;
  // Build assets
  buildState: "idle" | "ready" | "installing" | "building" | "completed" | "failed";
  buildError?: string | null;
  assetsStale?: boolean;
  onBuildAssets: () => void;
  // Auto refresh & build toggles
  autoRefresh?: boolean;
  autoBuild?: boolean;
  onToggleAutoRefresh?: () => void;
  onToggleAutoBuild?: () => void;
  // Keyboard shortcuts & tooling
  onOpenKeyboardShortcuts?: () => void;
  onOpenRemoteTooling?: () => void;
  onOpenHelp?: () => void;
  // Secondary / overflow actions
  onOpenPackages?: () => void;
  onOpenTerminal?: () => void;
  onOpenDatabase?: () => void;
  onOpenLogs?: () => void;
  // Composer operation persistent indicator
  activeComposerOp?: import("../composer/composer-output-parser").ComposerOperationState | null;
  composerDialogOpen?: boolean;
};

export function Header({
  projectName,
  features = STANDARD_DEPLOYMENT_FEATURES,
  filesOpen,
  onToggleSidebar,
  onOpenSearch,
  recentProjects = [],
  isDuplicating = false,
  onSwitchProject,
  onOpenSnapshots,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject,
  onOpenWelcome,
  onNewProject,
  onOpenLocalFolder,
  isLocalFolder = false,
  localFolderName,
  syncStatus = "idle",
  isSyncPaused = false,
  onSyncNow,
  onTogglePauseSync,
  onDisconnectLocalFolder,
  onResolveConflict,
  onRequestPermission,
  onReset,
  onOpenImport,
  onOpenExport,
  onOpenSettings,
  saveStatus,
  dirty,
  onSave,
  changesCount,
  onOpenChanges,
  buildState,
  buildError,
  assetsStale = false,
  onBuildAssets,
  autoRefresh = true,
  autoBuild = false,
  onToggleAutoRefresh,
  onToggleAutoBuild,
  onOpenKeyboardShortcuts,
  onOpenRemoteTooling,
  onOpenHelp,
  onOpenPackages,
  onOpenTerminal,
  onOpenDatabase,
  onOpenLogs,
  activeComposerOp,
  composerDialogOpen = false,
}: HeaderProps) {
  const [composerNow, setComposerNow] = useState(Date.now());
  const [overflowMenuOpen, setOverflowMenuOpen] = useState(false);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);

  // Live timer tick for composer operation
  useEffect(() => {
    if (!activeComposerOp || activeComposerOp.status !== "running") return;
    const interval = window.setInterval(() => setComposerNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [activeComposerOp?.status]);

  // Close overflow menu on outside click or Escape, and support Arrow navigation
  useEffect(() => {
    if (!overflowMenuOpen) return;

    function handleDown(e: MouseEvent) {
      if (overflowMenuRef.current && !overflowMenuRef.current.contains(e.target as Node)) {
        setOverflowMenuOpen(false);
      }
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOverflowMenuOpen(false);
        const trigger = overflowMenuRef.current?.querySelector<HTMLButtonElement>("button");
        trigger?.focus();
        return;
      }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const menu = overflowMenuRef.current;
        if (!menu) return;
        const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>("[role='menu'] button:not([disabled])"));
        if (buttons.length === 0) return;
        e.preventDefault();
        const activeIdx = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (e.key === "ArrowDown") {
          const next = activeIdx >= 0 && activeIdx < buttons.length - 1 ? activeIdx + 1 : 0;
          buttons[next]?.focus();
        } else {
          const prev = activeIdx > 0 ? activeIdx - 1 : buttons.length - 1;
          buttons[prev]?.focus();
        }
      }
    }
    window.addEventListener("mousedown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [overflowMenuOpen]);

  const isMac = typeof navigator !== "undefined" && /Mac|iPod|iPhone|iPad/.test(navigator.platform);
  const { branding } = useBranding();

  return (
    <header className="relative z-30 flex h-[60px] w-full shrink-0 select-none items-center justify-between border-b border-[#E5E7EB] bg-white px-4 text-[#171717]">
      {/* LEFT: Sidebar Toggle & Project Dropdown */}
      <div className="flex items-center gap-2.5 shrink-0 z-10">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label={filesOpen ? "Collapse sidebar" : "Expand sidebar"}
          title={filesOpen ? "Collapse sidebar" : "Expand sidebar"}
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
            filesOpen
              ? "border-[#E5E7EB] bg-[#F4F4F5] text-[#171717]"
              : "border-[#E5E7EB] bg-white text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#171717]"
          }`}
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
            <rect x="3" y="3" width="18" height="18" rx="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M9 3v18" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>

        {/* Project Name Dropdown (hidden when project management is restricted; replaced by product identity) */}
        {features.switchProject ||
        features.createProject ||
        features.deleteProject ||
        features.duplicateProject ||
        features.renameProject ||
        features.localFolderSync ? (
          <ProjectDropdown
            projectName={projectName}
            recentProjects={recentProjects}
            isDuplicating={isDuplicating}
            onSwitchProject={onSwitchProject}
            onOpenSnapshots={onOpenSnapshots}
            onRenameProject={onRenameProject}
            onDuplicateProject={onDuplicateProject}
            onDeleteProject={onDeleteProject}
            onOpenWelcome={onOpenWelcome}
            onNewProject={onNewProject}
            onOpenLocalFolder={onOpenLocalFolder}
            isLocalFolder={isLocalFolder}
            localFolderName={localFolderName}
            syncStatus={syncStatus}
            isSyncPaused={isSyncPaused}
            onSyncNow={onSyncNow}
            onTogglePauseSync={onTogglePauseSync}
            onDisconnectLocalFolder={onDisconnectLocalFolder}
            onResolveConflict={onResolveConflict}
            onRequestPermission={onRequestPermission}
          />
        ) : (
          <div
            data-testid="dedicated-project-title"
            className="flex h-9 items-center gap-2.5 px-2 text-sm font-semibold text-[#171717] tracking-tight"
          >
            {branding.isCustomShellBranded || branding.assets.logo ? (
              <ProductLogo
                appName={branding.appName || projectName || "Project"}
                logoUrl={branding.assets.logo}
                logoDarkUrl={branding.assets.logoDark}
                primaryColor={branding.primaryColor}
                primaryForeground={branding.primaryForeground}
                website={branding.website}
                size="small"
              />
            ) : (
              <span className="truncate max-w-[180px] sm:max-w-[260px]">
                {projectName || "Project"}
              </span>
            )}
            {branding.showPoweredBy ? (
              <PoweredByPlayground className="hidden lg:inline-flex border-l border-[#E5E7EB] pl-2.5" />
            ) : null}
          </div>
        )}

        {/* Compact Local Folder Sync Status Pill */}
        {isLocalFolder ? (
          <div className="hidden sm:flex items-center">
            {syncStatus === "synced" ? (
              <span
                className="flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-800 shadow-2xs"
                title={`Synced with local folder "${localFolderName}"`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>Synced</span>
              </span>
            ) : syncStatus === "syncing" ? (
              <span className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 shadow-2xs">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-ping" />
                <span>Syncing…</span>
              </span>
            ) : syncStatus === "restoring" ? (
              <span className="flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800 shadow-2xs">
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500 animate-spin" />
                <span>Restoring…</span>
              </span>
            ) : syncStatus === "error" ? (
              <button
                type="button"
                onClick={onRequestPermission}
                className="flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-100 px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-200 transition shadow-2xs"
                title="Folder sync error. Click to re-sync folder."
              >
                <span className="h-1.5 w-1.5 rounded-full bg-red-600 animate-pulse" />
                <span>Re-sync Folder</span>
              </button>
            ) : syncStatus === "paused" ? (
              <button
                type="button"
                onClick={onTogglePauseSync}
                className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-100 transition shadow-2xs"
                title="Sync paused. Click to resume."
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-500" />
                <span>Paused</span>
              </button>
            ) : syncStatus === "conflict" ? (
              <button
                type="button"
                onClick={onResolveConflict}
                className="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-100 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-200 animate-pulse transition shadow-2xs"
                title="File conflict detected. Click to resolve."
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-600" />
                <span>Conflict</span>
              </button>
            ) : syncStatus === "permission_required" ? (
              <button
                type="button"
                onClick={onRequestPermission}
                className="flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-100 px-2.5 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-200 transition shadow-2xs"
                title="Folder permission needed. Click to grant."
              >
                <span className="h-1.5 w-1.5 rounded-full bg-red-600" />
                <span>Grant Access</span>
              </button>
            ) : (
              <span className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600">
                <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
                <span>Local Sync</span>
              </span>
            )}
          </div>
        ) : null}
      </div>

      {/* CENTER: Global Search Bar (True centered) */}
      <div className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-full max-w-[280px] sm:max-w-[360px] md:max-w-[420px] px-2 sm:px-4 flex justify-center">
        <button
          type="button"
          onClick={() => onOpenSearch("files")}
          className="pointer-events-auto group flex h-9 w-full items-center justify-between rounded-lg border border-[#E5E7EB] bg-[#FAFAFA] px-3 text-xs text-[#171717] shadow-2xs transition hover:border-slate-300 hover:bg-[#F4F4F5] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary-ring)] focus-visible:border-[var(--brand-primary)]"
          title="Search files across project (⌘K or ⌘P)"
        >
          <div className="flex items-center gap-2 truncate">
            <svg
              className="h-4 w-4 text-[#71717A] group-hover:text-[#171717] transition-colors shrink-0"
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11ZM2 9a7 7 0 1 1 12.452 4.391l3.328 3.329a.75.75 0 1 1-1.06 1.06l-3.329-3.328A7 7 0 0 1 2 9Z"
                clipRule="evenodd"
              />
            </svg>
            <span className="truncate text-[#71717A] group-hover:text-[#171717] transition-colors font-normal">
              Search files...
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0 ml-2">
            <kbd className="rounded border border-[#E5E7EB] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#71717A] shadow-2xs group-hover:border-slate-300">
              {isMac ? "⌘ K" : "Ctrl+K"}
            </kbd>
          </div>
        </button>
      </div>

      {/* RIGHT: Save status, Changes button, Build Assets, Overflow */}
      <div className="flex items-center gap-2 sm:gap-2.5 shrink-0 z-10">
        {/* Save Status (Quiet status indicator) */}
        {saveStatus === "saving" ? (
          <div className="flex h-9 items-center gap-1.5 px-2.5 text-xs text-[#71717A]" title="Saving changes…">
            <svg className="h-4 w-4 animate-spin text-[#71717A] shrink-0" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
            <span className="hidden sm:inline">Saving…</span>
          </div>
        ) : saveStatus === "unsaved" || (dirty && saveStatus !== "failed") ? (
          <button
            type="button"
            onClick={onSave}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-[#171717] transition hover:bg-[#F4F4F5] hover:border-[#E5E7EB]"
            title="Unsaved changes. Click to save (⌘S)"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#F52B26] shrink-0" />
            <span>Save</span>
          </button>
        ) : saveStatus === "failed" ? (
          <button
            type="button"
            onClick={onSave}
            className="flex h-9 items-center gap-1.5 rounded-lg border border-red-200/50 px-2.5 text-xs font-medium text-[#F52B26] transition hover:bg-red-50"
            title="Save failed. Click to retry."
          >
            <svg className="h-4 w-4 text-[#F52B26] shrink-0" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
            </svg>
            <span>Save failed</span>
          </button>
        ) : (
          <div className="flex h-9 items-center gap-1.5 px-2.5 text-xs text-[#71717A]" title="All changes saved">
            <svg className="h-4 w-4 text-[#16A36A] shrink-0" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
            </svg>
            <span className="hidden sm:inline">Saved</span>
          </div>
        )}

        {/* Changes Button (Ghost / text style) */}
        {features.changesAndDiff ? (
          <button
            type="button"
            onClick={onOpenChanges}
            title="View changes"
            className="group flex h-9 items-center gap-1.5 rounded-lg border border-transparent px-2.5 text-xs font-medium text-[#171717] transition hover:bg-[#F4F4F5] hover:border-[#E5E7EB]"
          >
            <svg className="h-4 w-4 text-[#71717A] group-hover:text-[#171717] transition-colors shrink-0" viewBox="0 0 24 24" fill="currentColor">
              <path fillRule="evenodd" d="M15.97 2.47a.75.75 0 0 1 1.06 0l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H7.5a.75.75 0 0 1 0-1.5h11.69l-3.22-3.22a.75.75 0 0 1 0-1.06Zm-7.94 9a.75.75 0 0 1 0 1.06l-3.22 3.22H16.5a.75.75 0 0 1 0 1.5H4.81l3.22 3.22a.75.75 0 1 1-1.06 1.06l-4.5-4.5a.75.75 0 0 1 0-1.06l4.5-4.5a.75.75 0 0 1 1.06 0Z" clipRule="evenodd" />
            </svg>
            <span className="hidden sm:inline">Changes</span>
            {changesCount > 0 ? (
              <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-50 border border-red-200/80 px-1 text-[10px] font-semibold text-[#F52B26]">
                {changesCount}
              </span>
            ) : null}
          </button>
        ) : null}

        {/* Persistent Composer Operation Indicator (visible when dialog is closed or active) */}
        {activeComposerOp && !composerDialogOpen ? (
          <button
            type="button"
            data-testid="composer-persistent-indicator"
            onClick={onOpenPackages}
            title={
              activeComposerOp.status === "running"
                ? `Composer operation in progress: ${activeComposerOp.type} ${activeComposerOp.packageName}. Click to view.`
                : activeComposerOp.status === "completed"
                ? `Composer operation completed: ${activeComposerOp.packageName}. Click to view.`
                : `Composer operation failed: ${activeComposerOp.packageName}. Click to view.`
            }
            className={`flex h-9 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition shadow-2xs ${
              activeComposerOp.status === "running"
                ? "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100/80 animate-in fade-in"
                : activeComposerOp.status === "completed"
                ? "border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100/80 animate-in fade-in"
                : "border-red-300 bg-red-50 text-red-800 hover:bg-red-100/80 animate-in fade-in"
            }`}
          >
            {activeComposerOp.status === "running" ? (
              <svg className="h-3.5 w-3.5 animate-spin text-amber-600 shrink-0" viewBox="0 0 24 24" fill="none">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
              </svg>
            ) : activeComposerOp.status === "completed" ? (
              <svg className="h-3.5 w-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
              </svg>
            ) : (
              <svg className="h-3.5 w-3.5 text-red-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
              </svg>
            )}

            <span className="truncate max-w-[150px] sm:max-w-[220px]">
              {activeComposerOp.status === "running" ? (
                <>
                  {activeComposerOp.type === "remove" ? "Removing" : activeComposerOp.type === "update" ? "Updating" : "Installing"}{" "}
                  <span className="font-mono">{activeComposerOp.packageName === "*" ? "packages" : activeComposerOp.packageName}…</span>
                </>
              ) : activeComposerOp.status === "completed" ? (
                <>
                  <span className="font-mono">{activeComposerOp.packageName === "*" ? "Packages" : activeComposerOp.packageName}</span>{" "}
                  {activeComposerOp.type === "remove" ? "removed" : activeComposerOp.type === "update" ? "updated" : "installed"}
                </>
              ) : (
                <>
                  <span className="font-mono">{activeComposerOp.packageName}</span> failed
                </>
              )}
            </span>

            {activeComposerOp.status === "running" ? (
              <span className="font-mono text-[11px] text-amber-700/90 shrink-0">
                {formatElapsedTime(activeComposerOp.startedAt, composerNow)}
              </span>
            ) : null}
          </button>
        ) : null}

        {/* Build Assets Button (Primary recognized action) */}
        <button
          type="button"
          onClick={onBuildAssets}
          disabled={buildState === "building" || buildState === "installing"}
          title={
            buildState === "failed" && buildError
              ? `Build failed: ${buildError}. Click to retry.`
              : assetsStale
              ? "Frontend source changes detected — click to build assets"
              : "Build frontend assets with Vite & Vivari"
          }
          className={`flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition shadow-2xs ${
            buildState === "installing" || buildState === "building"
              ? "border-amber-300 bg-amber-50 text-amber-800 animate-pulse"
              : buildState === "completed"
              ? "border-emerald-300 bg-emerald-50 text-[#16A36A]"
              : buildState === "failed"
              ? "border-red-300 bg-red-50 text-[#F52B26]"
              : assetsStale
              ? "border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100/70"
              : "border-[#E5E7EB] bg-white text-[#171717] hover:bg-[#F4F4F5] hover:border-slate-300 active:bg-slate-100"
          }`}
        >
          {buildState === "building" || buildState === "installing" ? (
            <svg className="h-4 w-4 animate-spin text-amber-600 shrink-0" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
            </svg>
          ) : buildState === "completed" ? (
            <svg className="h-4 w-4 text-[#16A36A] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
            </svg>
          ) : buildState === "failed" ? (
            <svg className="h-4 w-4 text-[#F52B26] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          ) : (
            <svg className="h-4 w-4 text-[#F52B26] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
            </svg>
          )}
          <span className="hidden sm:inline">
            {buildState === "installing"
              ? "Installing…"
              : buildState === "building"
              ? "Building…"
              : buildState === "completed"
              ? "Built"
              : buildState === "failed"
              ? "Build failed"
              : assetsStale
              ? "Build Needed"
              : "Build Assets"}
          </span>
          {assetsStale && (buildState === "idle" || buildState === "ready") ? (
            <span className="h-1.5 w-1.5 rounded-full bg-amber-500 animate-pulse shrink-0" />
          ) : null}
        </button>

        {/* Overflow Menu (···) — Compact borderless icon button */}
        <div className="relative" ref={overflowMenuRef}>
          <button
            type="button"
            onClick={() => setOverflowMenuOpen((o) => !o)}
            aria-label="More actions"
            title="More actions"
            aria-haspopup="menu"
            aria-expanded={overflowMenuOpen}
            className={`flex h-9 w-9 items-center justify-center rounded-lg border transition ${
              overflowMenuOpen
                ? "border-[#E5E7EB] bg-[#F4F4F5] text-[#171717]"
                : "border-transparent text-[#71717A] hover:border-[#E5E7EB] hover:bg-[#F4F4F5] hover:text-[#171717]"
            }`}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="12" r="1.75" />
              <circle cx="6" cy="12" r="1.75" />
              <circle cx="18" cy="12" r="1.75" />
            </svg>
          </button>

          {overflowMenuOpen ? (
            <div
              role="menu"
              aria-label="More options"
              className="absolute right-0 top-full mt-1.5 w-[250px] rounded-xl border border-[#E5E7EB] bg-white p-1 text-xs text-[#171717] shadow-xl ring-1 ring-black/5 z-50 animate-in fade-in slide-in-from-top-1 duration-150"
            >
              {/* AUTOMATION Section */}
              <div className="px-3 pt-2 pb-1 text-[10px] font-semibold tracking-wider text-[#71717A] uppercase">
                Automation
              </div>
              <div className="space-y-0.5">
                {onToggleAutoRefresh ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoRefresh}
                    onClick={onToggleAutoRefresh}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs text-[#171717] hover:bg-[#F4F4F5] transition cursor-pointer"
                  >
                    <span className="font-medium text-[#171717]">Auto Refresh</span>
                    <span className={`text-[11px] font-semibold ${autoRefresh ? "text-[#171717]" : "text-[#71717A]"}`}>
                      {autoRefresh ? "On" : "Off"}
                    </span>
                  </button>
                ) : null}

                {onToggleAutoBuild ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoBuild}
                    onClick={onToggleAutoBuild}
                    className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-xs text-[#171717] hover:bg-[#F4F4F5] transition cursor-pointer"
                  >
                    <span className="font-medium text-[#171717]">Auto Build</span>
                    <span className={`text-[11px] font-semibold ${autoBuild ? "text-[#171717]" : "text-[#71717A]"}`}>
                      {autoBuild ? "On" : "Off"}
                    </span>
                  </button>
                ) : null}
              </div>

              {/* WORKSPACE Section */}
              <div className="my-1 border-t border-[#E5E7EB]" />
              <div className="px-3 pt-1 pb-1 text-[10px] font-semibold tracking-wider text-[#71717A] uppercase">
                Workspace
              </div>
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setOverflowMenuOpen(false);
                    onOpenKeyboardShortcuts?.();
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-3 py-1.5 text-left text-xs text-[#171717] hover:bg-[#F4F4F5] transition cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <svg className="h-4 w-4 text-[#71717A]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="2" y="4" width="20" height="16" rx="2" strokeLinecap="round" strokeLinejoin="round" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M6 8h.001M10 8h.001M14 8h.001M18 8h.001M6 12h.001M10 12h.001M14 12h.001M18 12h.001M8 16h8" />
                    </svg>
                    <span className="font-medium text-[#171717]">Keyboard Shortcuts</span>
                  </div>
                  <kbd className="text-[10px] text-[#71717A] font-mono border border-[#E5E7EB] rounded px-1 py-0.5 bg-[#F4F4F5]">
                    {isMac ? "⌘/" : "Ctrl+/"}
                  </kbd>
                </button>
              </div>

              {/* HELP & FEEDBACK (only shown if real destination provided) */}
              {onOpenHelp ? (
                <>
                  <div className="my-1 border-t border-[#E5E7EB]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setOverflowMenuOpen(false);
                      onOpenHelp();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-lg px-3 py-1.5 text-left text-xs text-[#171717] hover:bg-[#F4F4F5] transition cursor-pointer"
                  >
                    <svg className="h-4 w-4 text-[#71717A]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3m.08 4h.01" />
                    </svg>
                    <span className="font-medium text-[#171717]">Help &amp; Feedback</span>
                  </button>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
