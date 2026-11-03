import React, { useEffect, useRef, useState } from "react";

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
  onNewProject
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

