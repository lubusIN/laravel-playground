import React, { useEffect, useRef, useState } from "react";
import type { LocalFolderSyncStatus } from "../sync/localFolderSyncService";

export type RecentProjectItem = {
  id: string;
  name: string;
  isCurrent: boolean;
};

export type ProjectDropdownProps = {
  projectName: string;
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
};

export function ProjectDropdown({
  projectName,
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
  onRequestPermission
}: ProjectDropdownProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Close on outside click or Escape
  useEffect(() => {
    if (!open) return;

    function handleMouseDown(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }

    window.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  // Keyboard navigation within the dropdown
  function handleMenuKeyDown(e: React.KeyboardEvent) {
    if (!menuRef.current) return;
    const focusable = Array.from(
      menuRef.current.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])')
    );
    const currentIndex = focusable.indexOf(document.activeElement as HTMLElement);

    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = currentIndex < focusable.length - 1 ? currentIndex + 1 : 0;
      focusable[next]?.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = currentIndex > 0 ? currentIndex - 1 : focusable.length - 1;
      focusable[prev]?.focus();
    }
  }

  const displayName = projectName || "Untitled Project";
  const hasMultipleProjects = recentProjects.length > 0;

  return (
    <div className="relative" ref={containerRef}>
      {/* Trigger Button: Project Name + Dropdown Indicator */}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="Project options & recent projects"
        className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-sm font-semibold text-[#171717] hover:bg-[#F4F4F5] transition tracking-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F52B26]/20 focus-visible:border-[#F52B26]"
      >
        <span className="truncate max-w-[180px] sm:max-w-[260px]">{displayName}</span>
        <svg
          className={`h-4 w-4 text-[#71717A] transition-transform duration-150 ${
            open ? "rotate-180 text-[#171717]" : ""
          }`}
          viewBox="0 0 20 20"
          fill="currentColor"
        >
          <path
            fillRule="evenodd"
            d="M5.22 8.22a.75.75 0 0 1 1.06 0L10 11.94l3.72-3.72a.75.75 0 1 1 1.06 1.06l-4.25 4.25a.75.75 0 0 1-1.06 0L5.22 9.28a.75.75 0 0 1 0-1.06Z"
            clipRule="evenodd"
          />
        </svg>
      </button>

      {/* Anchored Dropdown Menu */}
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label="Project actions"
          onKeyDown={handleMenuKeyDown}
          className="absolute left-0 top-full mt-1.5 w-[280px] sm:w-[300px] rounded-xl border border-[#E5E7EB] bg-white py-1.5 text-xs text-[#171717] shadow-lg ring-1 ring-black/5 z-50 animate-in fade-in slide-in-from-top-1 duration-150 select-none"
        >
          {/* Top Header: Active Project Info */}
          <div className="px-3.5 py-2 border-b border-[#E5E7EB]">
            <div className="font-semibold text-sm text-[#171717] truncate" title={displayName}>
              {displayName}
            </div>
            <div className="text-[11px] text-[#71717A] mt-0.5">Current project</div>
          </div>

          {/* Section: RECENT PROJECTS (shown if projects exist) */}
          {hasMultipleProjects ? (
            <div className="py-1">
              <div className="px-3.5 pt-1.5 pb-1 text-[10px] font-semibold text-[#71717A] uppercase tracking-wider">
                Recent Projects
              </div>
              <div className="space-y-0.5">
                {recentProjects.map((p) => (
                  <button
                    key={p.id}
                    role="menuitem"
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      if (!p.isCurrent && onSwitchProject) {
                        onSwitchProject(p.id);
                      }
                    }}
                    className={`flex w-[calc(100%-8px)] items-center justify-between mx-1 px-2.5 py-1.5 rounded-lg text-left transition ${
                      p.isCurrent
                        ? "bg-[#F4F4F5] font-medium text-[#171717]"
                        : "text-[#171717] hover:bg-[#F4F4F5]"
                    }`}
                  >
                    <div className="flex items-center gap-2 truncate pr-2">
                      <svg
                        className="h-3.5 w-3.5 text-[#71717A] shrink-0"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                      >
                        <path
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          d="M3.75 9.776c.112-.017.227-.026.344-.026h15.812c.117 0 .232.009.344.026m-16.5 0a2.25 2.25 0 0 0-1.883 2.542l.857 6a2.25 2.25 0 0 0 2.227 1.932H19.05a2.25 2.25 0 0 0 2.227-1.932l.857-6a2.25 2.25 0 0 0-1.883-2.542m-16.5 0V6A2.25 2.25 0 0 1 6 3.75h3.879a1.5 1.5 0 0 1 1.06.44l2.122 2.12a1.5 1.5 0 0 0 1.06.44H18A2.25 2.25 0 0 1 20.25 9v.776"
                        />
                      </svg>
                      <span className="truncate">{p.name}</span>
                    </div>

                    {p.isCurrent ? (
                      <svg
                        className="h-4 w-4 text-[#16A36A] shrink-0"
                        viewBox="0 0 20 20"
                        fill="currentColor"
                        aria-label="Active project"
                      >
                        <path
                          fillRule="evenodd"
                          d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                          clipRule="evenodd"
                        />
                      </svg>
                    ) : null}
                  </button>
                ))}

                {/* View all projects item */}
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSnapshots();
                  }}
                  className="flex w-[calc(100%-8px)] items-center justify-between mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#71717A] hover:text-[#171717] hover:bg-[#F4F4F5] transition"
                >
                  <span>View all projects</span>
                  <svg className="h-3.5 w-3.5 text-[#71717A] shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path
                      fillRule="evenodd"
                      d="M8.22 5.22a.75.75 0 0 1 1.06 0l4.25 4.25a.75.75 0 0 1 0 1.06l-4.25 4.25a.75.75 0 0 1-1.06-1.06L11.94 10 8.22 6.28a.75.75 0 0 1 0-1.06Z"
                      clipRule="evenodd"
                    />
                  </svg>
                </button>
              </div>
            </div>
          ) : null}

          {/* Section: Project Actions */}
          <div className="border-t border-[#E5E7EB] my-1 pt-1 space-y-0.5">
            {onNewProject ? (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setOpen(false);
                  onNewProject();
                }}
                className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
              >
                <svg
                  className="h-3.5 w-3.5 text-[#71717A] shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
                <span>New project</span>
              </button>
            ) : null}

            {onOpenLocalFolder ? (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenLocalFolder();
                }}
                className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
              >
                <svg
                  className="h-3.5 w-3.5 text-blue-600 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
                  />
                </svg>
                <span>Open local folder</span>
              </button>
            ) : null}

            {/* Section: Local Folder Sync Controls */}
            {isLocalFolder ? (
              <div className="border-t border-[#E5E7EB] my-1 pt-1.5 pb-1">
                <div className="px-3.5 pb-1 flex items-center justify-between text-[10px] font-semibold text-[#71717A] uppercase tracking-wider">
                  <span>Local Folder</span>
                  <span
                    className={`capitalize font-mono text-[10px] ${
                      syncStatus === "synced"
                        ? "text-emerald-600"
                        : syncStatus === "syncing" || syncStatus === "restoring"
                          ? "text-blue-600"
                          : syncStatus === "conflict"
                            ? "text-amber-600"
                            : syncStatus === "permission_required" || syncStatus === "error"
                              ? "text-red-600"
                              : "text-[#71717A]"
                    }`}
                  >
                    {syncStatus === "permission_required"
                      ? "Permission needed"
                      : syncStatus === "error"
                        ? "Re-sync needed"
                        : syncStatus === "conflict"
                          ? "Conflict"
                          : syncStatus}
                  </span>
                </div>
                <div className="px-3.5 py-1 text-xs text-[#171717] font-medium truncate flex items-center gap-1.5">
                  <svg className="h-3.5 w-3.5 text-blue-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                    <path d="M2 4.75C2 3.784 2.784 3 3.75 3h4.836c.464 0 .909.184 1.237.513l1.414 1.414a1.75 1.75 0 0 0 1.238.513h4.775c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 17.25 17H3.75A1.75 1.75 0 0 1 2 15.25v-10.5Z" />
                  </svg>
                  <span className="truncate">{localFolderName || "Linked Folder"}</span>
                </div>
                <div className="space-y-0.5 mt-1">
                  {(syncStatus === "permission_required" || syncStatus === "error") && onRequestPermission ? (
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onRequestPermission();
                      }}
                      className="flex w-[calc(100%-8px)] items-center gap-2 mx-1 px-2.5 py-1.5 rounded-lg text-left text-red-600 hover:bg-red-50 font-medium transition"
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z" clipRule="evenodd" />
                      </svg>
                      <span>{syncStatus === "error" ? "Re-sync Local Folder" : "Grant Folder Permission"}</span>
                    </button>
                  ) : null}

                  {syncStatus === "conflict" && onResolveConflict ? (
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onResolveConflict();
                      }}
                      className="flex w-[calc(100%-8px)] items-center gap-2 mx-1 px-2.5 py-1.5 rounded-lg text-left text-amber-700 hover:bg-amber-50 font-medium transition"
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                        <path fillRule="evenodd" d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
                      </svg>
                      <span>Resolve Conflict</span>
                    </button>
                  ) : null}

                  {onSyncNow ? (
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onSyncNow();
                      }}
                      className="flex w-[calc(100%-8px)] items-center gap-2 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
                    >
                      <svg className="h-3.5 w-3.5 text-[#71717A] shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                      </svg>
                      <span>Sync Now</span>
                    </button>
                  ) : null}

                  {onTogglePauseSync ? (
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onTogglePauseSync();
                      }}
                      className="flex w-[calc(100%-8px)] items-center gap-2 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
                    >
                      {isSyncPaused ? (
                        <>
                          <svg className="h-3.5 w-3.5 text-emerald-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M6.3 2.841A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.269l9.344-5.89a1.5 1.5 0 0 0 0-2.538L6.3 2.84Z" />
                          </svg>
                          <span>Resume Sync</span>
                        </>
                      ) : (
                        <>
                          <svg className="h-3.5 w-3.5 text-amber-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                            <path d="M5.75 3a.75.75 0 0 0-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 0 0 .75-.75V3.75A.75.75 0 0 0 7.25 3h-1.5ZM12.75 3a.75.75 0 0 0-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 0 0 .75-.75V3.75a.75.75 0 0 0-.75-.75h-1.5Z" />
                          </svg>
                          <span>Pause Sync</span>
                        </>
                      )}
                    </button>
                  ) : null}

                  {onDisconnectLocalFolder ? (
                    <button
                      role="menuitem"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onDisconnectLocalFolder();
                      }}
                      className="flex w-[calc(100%-8px)] items-center gap-2 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#71717A] hover:text-[#F52B26] hover:bg-red-50/50 transition"
                    >
                      <svg className="h-3.5 w-3.5 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244" />
                      </svg>
                      <span>Disconnect Folder</span>
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                onRenameProject();
              }}
              className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
            >
              <svg
                className="h-3.5 w-3.5 text-[#71717A] shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125"
                />
              </svg>
              <span>Rename project</span>
            </button>

            <button
              role="menuitem"
              type="button"
              disabled={isDuplicating}
              onClick={() => {
                setOpen(false);
                onDuplicateProject();
              }}
              className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition disabled:opacity-50"
            >
              {isDuplicating ? (
                <svg className="h-3.5 w-3.5 animate-spin text-[#71717A] shrink-0" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
              ) : (
                <svg
                  className="h-3.5 w-3.5 text-[#71717A] shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75"
                  />
                </svg>
              )}
              <span>{isDuplicating ? "Duplicating…" : "Duplicate project"}</span>
            </button>

            {onOpenWelcome ? (
              <button
                role="menuitem"
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenWelcome();
                }}
                className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#171717] hover:bg-[#F4F4F5] transition"
              >
                <svg
                  className="h-3.5 w-3.5 text-[#71717A] shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" />
                </svg>
                <span>Welcome screen</span>
              </button>
            ) : null}
          </div>

          {/* Section: Destructive Action */}
          <div className="border-t border-[#E5E7EB] my-1 pt-1">
            <button
              role="menuitem"
              type="button"
              onClick={() => {
                setOpen(false);
                onDeleteProject();
              }}
              className="flex w-[calc(100%-8px)] items-center gap-2.5 mx-1 px-2.5 py-1.5 rounded-lg text-left text-[#F52B26] hover:bg-red-50/70 transition"
            >
              <svg
                className="h-3.5 w-3.5 text-[#F52B26] shrink-0"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                />
              </svg>
              <span className="font-medium">Delete project</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

