import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ProjectRecord, ProjectEnvironment } from "../projects/projectService";
import {
  DEFAULT_PROJECT_ENVIRONMENT,
  loadProjectRecords,
  saveProjectRecords,
  renameProject,
  generateDuplicateName,
  removeProjectRecord
} from "../projects/projectService";
import { RenameProjectModal } from "./RenameProjectModal";
import { DeleteProjectModal } from "./DeleteProjectModal";
import { PlaygroundLogo, PlaygroundBrand } from "./Brand";
import { ModalTitle } from "./ModalTitle";
import { CreateNewProjectModal } from "./CreateNewProjectModal";

export { DEFAULT_PROJECT_ENVIRONMENT, type ProjectEnvironment, PlaygroundLogo, PlaygroundBrand };

// Backward-compatible AdvancedSetupOptions if any existing import references it
export interface AdvancedSetupOptions {
  composerInstall: boolean;
  npmInstall: boolean;
  buildAssets: boolean;
  runMigrations: boolean;
  runSeeders: boolean;
  initSqlite: boolean;
}

export const DEFAULT_ADVANCED_SETUP_OPTIONS: AdvancedSetupOptions = {
  composerInstall: true,
  npmInstall: true,
  buildAssets: true,
  runMigrations: true,
  runSeeders: false,
  initSqlite: true
};

export const VERIFIED_ENVIRONMENT_MATRIX = [
  {
    laravelVersion: "12.x",
    laravelLabel: "Laravel 12.x",
    compatiblePhpVersions: [
      { version: "8.3", label: "PHP 8.3", isSupported: true },
      { version: "8.4", label: "PHP 8.4", isSupported: true }
    ],
    supportedDatabases: [
      { id: "sqlite" as const, label: "SQLite" }
    ]
  },
  {
    laravelVersion: "13.x",
    laravelLabel: "Laravel 13.x",
    compatiblePhpVersions: [
      { version: "8.3", label: "PHP 8.3", isSupported: true },
      { version: "8.4", label: "PHP 8.4", isSupported: true }
    ],
    supportedDatabases: [
      { id: "sqlite" as const, label: "SQLite" }
    ]
  }
];

export function formatRelativeDate(timestamp: number | string): string {
  try {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return "";
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday =
      d.getDate() === yesterday.getDate() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getFullYear() === yesterday.getFullYear();

    const hours = d.getHours().toString().padStart(2, "0");
    const minutes = d.getMinutes().toString().padStart(2, "0");
    const timeStr = `${hours}:${minutes}`;

    if (isToday) return `today at ${timeStr}`;
    if (isYesterday) return `yesterday at ${timeStr}`;

    const isCurrentYear = d.getFullYear() === now.getFullYear();
    const dateStr = d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      ...(isCurrentYear ? {} : { year: "numeric" })
    });
    return `${dateStr} at ${timeStr}`;
  } catch {
    return "";
  }
}

export interface WelcomeScreenProps {
  savedProjects?: ProjectRecord[];
  recentProjects?: ProjectRecord[];
  lastProject?: ProjectRecord | null;
  onNewProject: (projectName?: string, environment?: ProjectEnvironment) => void | Promise<void>;
  onImportZip: (options?: any, file?: File) => void;
  onOpenLocalFolder?: () => void;
  onOpenProject: (projectId: string) => void;
  onContinueLast: () => void;
  onRenameProject?: (projectId: string, newName: string) => void;
  onDuplicateProject?: (projectId: string) => void;
  onDeleteProject?: (projectId: string) => void;
}

// Alias to shared CreateNewProjectModal for backwards compatibility
const NewProjectModal = CreateNewProjectModal;

interface ProjectRowProps {
  project: ProjectRecord;
  isLast: boolean;
  onOpen: () => void;
  onRename: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function ProjectRow({
  project,
  isLast,
  onOpen,
  onRename,
  onDuplicate,
  onDelete
}: ProjectRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [menuOpen]);

  return (
    <div className="flex items-center justify-between min-h-[66px] py-3.5 px-4 hover:bg-[#FAFAFA] transition text-left">
      <div className="min-w-0 pr-3">
        <div className="flex items-center gap-1.5 truncate">
          <span
            className="text-sm font-semibold text-[#171717] truncate"
            title={project.name}
          >
            {project.name}
          </span>
          {isLast ? (
            <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-[10px] font-medium text-[#71717A]">
              Recent
            </span>
          ) : null}
        </div>
        <div className="text-xs text-[#71717A] mt-0.5">
          Last opened {formatRelativeDate(project.lastOpenedAt)}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onOpen}
          className={`rounded-lg px-3.5 py-1.5 text-[13px] font-medium transition shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028] ${
            isLast
              ? "bg-[#EF3028] text-white hover:bg-[#DC2626]"
              : "border border-[#E5E5E5] bg-white text-[#171717] hover:bg-[#F5F5F5]"
          }`}
        >
          {isLast ? "Continue" : "Open"}
        </button>

        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setMenuOpen((prev) => !prev);
            }}
            aria-label={`Options for ${project.name}`}
            title="Project options"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#71717A] hover:bg-[#F0F0F0] hover:text-[#171717] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028]"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
              <circle cx="12" cy="5" r="1.75" />
              <circle cx="12" cy="12" r="1.75" />
              <circle cx="12" cy="19" r="1.75" />
            </svg>
          </button>

          {menuOpen ? (
            <div
              className="absolute right-0 top-full mt-1 w-32 rounded-lg border border-[#E5E5E5] bg-white py-1 shadow-lg z-30 animate-in fade-in zoom-in-95 duration-100"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onRename();
                }}
                className="w-full px-3 py-1.5 text-left text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition"
              >
                Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDuplicate();
                }}
                className="w-full px-3 py-1.5 text-left text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition"
              >
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onDelete();
                }}
                className="w-full px-3 py-1.5 text-left text-xs font-medium text-[#EF3028] hover:bg-red-50 transition"
              >
                Delete
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export interface AllProjectsModalProps {
  open: boolean;
  projects: ProjectRecord[];
  lastProjectId?: string | null;
  onClose: () => void;
  onSelectProject: (id: string) => void;
  onRenameProject?: (id: string, newName: string) => void;
  onDuplicateProject?: (id: string) => void;
  onDeleteProject?: (id: string) => void;
}

export function AllProjectsModal({
  open,
  projects,
  lastProjectId,
  onClose,
  onSelectProject,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject
}: AllProjectsModalProps) {
  const [search, setSearch] = useState("");
  const [projectToRename, setProjectToRename] = useState<ProjectRecord | null>(null);
  const [projectToDelete, setProjectToDelete] = useState<ProjectRecord | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setSearch("");
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const sortedProjects = useMemo(() => {
    return [...projects].sort((a, b) => (b.lastOpenedAt || 0) - (a.lastOpenedAt || 0));
  }, [projects]);

  if (!open) return null;

  const filtered = sortedProjects.filter((p) =>
    p.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs select-none animate-in fade-in duration-150"
        onClick={onClose}
      >
        <div
          className="w-full max-w-[540px] rounded-xl border border-[#E5E5E5] bg-white p-5 shadow-xl text-left flex flex-col max-h-[85vh]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-3 border-b border-[#E5E5E5] shrink-0">
            <div>
              <ModalTitle>All Projects</ModalTitle>
              <p className="text-xs font-normal text-[#71717A] mt-0.5">Select a project to continue</p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028]"
              aria-label="Close"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* Search (only for 5 or more projects) */}
          {projects.length >= 5 ? (
            <div className="mt-3 shrink-0">
              <input
                type="text"
                placeholder="Search projects..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-[34px] w-full rounded-lg border border-[#E5E5E5] bg-white px-3 text-xs text-[#171717] placeholder-[#8C95A6] outline-none transition focus:border-[#EF3028] focus:ring-1 focus:ring-[#EF3028]"
              />
            </div>
          ) : null}

          {/* Project List */}
          <div className="mt-3 overflow-y-auto max-h-[420px] divide-y divide-[#E5E5E5] rounded-lg border border-[#E5E5E5]">
            {projects.length === 0 ? (
              <div className="py-8 px-4 text-center">
                <div className="text-sm font-semibold text-[#171717]">No projects yet</div>
                <p className="mt-1 text-xs text-[#71717A]">
                  Create a new project or import an existing one to get started.
                </p>
              </div>
            ) : filtered.length > 0 ? (
              filtered.map((p) => {
                const isLast = p.id === lastProjectId;
                return (
                  <ProjectRow
                    key={p.id}
                    project={p}
                    isLast={isLast}
                    onOpen={() => {
                      onSelectProject(p.id);
                      onClose();
                    }}
                    onRename={() => setProjectToRename(p)}
                    onDuplicate={() => {
                      if (onDuplicateProject) {
                        onDuplicateProject(p.id);
                      }
                    }}
                    onDelete={() => setProjectToDelete(p)}
                  />
                );
              })
            ) : (
              <div className="py-8 px-4 text-center text-xs text-[#71717A]">
                No projects found matching &ldquo;{search}&rdquo;.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Rename Modal */}
      {projectToRename ? (
        <RenameProjectModal
          open={Boolean(projectToRename)}
          currentName={projectToRename.name}
          onClose={() => setProjectToRename(null)}
          onRename={(newName) => {
            if (onRenameProject) {
              onRenameProject(projectToRename.id, newName);
            }
            setProjectToRename(null);
          }}
        />
      ) : null}

      {/* Delete Confirmation Modal */}
      {projectToDelete ? (
        <DeleteProjectModal
          open={Boolean(projectToDelete)}
          projectName={projectToDelete.name}
          isDeleting={isDeleting}
          error={deleteError}
          onClose={() => {
            if (!isDeleting) {
              setProjectToDelete(null);
              setDeleteError(null);
            }
          }}
          onConfirmDelete={async () => {
            if (onDeleteProject) {
              setIsDeleting(true);
              setDeleteError(null);
              try {
                await onDeleteProject(projectToDelete.id);
                setProjectToDelete(null);
              } catch (err) {
                setDeleteError(err instanceof Error ? err.message : "Failed to delete project.");
              } finally {
                setIsDeleting(false);
              }
            } else {
              setProjectToDelete(null);
            }
          }}
        />
      ) : null}
    </>
  );
}

export function WelcomeScreen({
  savedProjects = [],
  recentProjects = [],
  lastProject = null,
  onNewProject,
  onImportZip,
  onOpenLocalFolder,
  onOpenProject,
  onContinueLast,
  onRenameProject,
  onDuplicateProject,
  onDeleteProject
}: WelcomeScreenProps) {
  const [newProjectModalOpen, setNewProjectModalOpen] = useState(false);
  const [isSubmittingNewProject, setIsSubmittingNewProject] = useState(false);
  const [allProjectsModalOpen, setAllProjectsModalOpen] = useState(false);
  const [isDraggingZip, setIsDraggingZip] = useState(false);

  const allProjects = savedProjects.length > 0 ? savedProjects : recentProjects;
  const hasMultipleProjects = allProjects.length > 1;
  const isReturningUser = Boolean(lastProject);

  return (
    <div className="min-h-screen w-full bg-[#FAFAFA] text-[#171717] flex flex-col justify-center items-center py-12 px-4 sm:px-6 select-none font-sans">
      <div className="w-full max-w-[580px] flex flex-col items-start text-left">
        {/* Branding: Playground for Laravel */}
        <PlaygroundBrand className="w-fit mb-5 sm:mb-6" />

        {/* Heading & Subtitle: Left-aligned with period */}
        <h1 className="text-[30px] sm:text-[32px] font-semibold tracking-tight text-[#171717] leading-tight">
          {isReturningUser ? "Welcome back." : "Get started."}
        </h1>
        <p className="mt-2 text-sm sm:text-[15px] font-normal text-[#71717A] leading-normal">
          {isReturningUser
            ? "Continue your work or start something new."
            : "Create a Laravel project or import an existing one."}
        </p>

        {/* LAST PROJECT (only for returning user) */}
        {lastProject ? (
          <div className="mt-7 sm:mt-8 w-full text-left">
            <div className="text-xs font-medium tracking-wide uppercase text-[#71717A] mb-2 px-0.5">
              Last Project
            </div>
            <div className="w-full rounded-xl border border-[#D6D6D6] bg-white p-4 sm:p-4.5 flex items-center justify-between shadow-[0_1px_3px_rgba(0,0,0,0.05)] hover:border-[#C8C8C8] transition group">
              <div className="flex items-center gap-3.5 min-w-0 pr-4">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#71717A] shrink-0">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <div className="text-base font-semibold text-[#171717] truncate">
                    {lastProject.name}
                  </div>
                  <div className="text-xs font-normal text-[#71717A] mt-0.5">
                    Last opened {formatRelativeDate(lastProject.lastOpenedAt)}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={onContinueLast}
                className="rounded-lg bg-[#EF3028] px-4 py-2 text-[13px] sm:text-sm font-medium text-white shadow-2xs hover:bg-[#DC2626] transition shrink-0 flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028]"
              >
                <span>Continue</span>
                <span aria-hidden="true">→</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* START SOMETHING NEW */}
        <div className="mt-7 sm:mt-8 w-full text-left">
          <div className="text-xs font-medium tracking-wide uppercase text-[#71717A] mb-2 px-0.5">
            Start Something New
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 w-full">
            {/* Card 1: New Project */}
            <button
              type="button"
              onClick={() => setNewProjectModalOpen(true)}
              className="group flex items-center gap-3 h-[74px] sm:h-[78px] rounded-xl border border-[#E5E5E5] bg-white px-4 text-left shadow-2xs hover:bg-[#F8F8F8] hover:border-[#C8C8C8] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028]"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#171717] group-hover:bg-[#EBEBEB] transition shrink-0">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#171717]">New Project</div>
                <div className="text-[13px] font-normal text-[#71717A] mt-0.5 truncate">Start with Laravel</div>
              </div>
            </button>

            {/* Card 2: Import ZIP */}
            <button
              type="button"
              onClick={() => onImportZip()}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDraggingZip(true);
              }}
              onDragLeave={() => setIsDraggingZip(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDraggingZip(false);
                const file = e.dataTransfer.files?.[0];
                if (file && file.name.endsWith(".zip")) {
                  onImportZip(undefined, file);
                }
              }}
              className={`group flex items-center gap-3 h-[74px] sm:h-[78px] rounded-xl border bg-white px-4 text-left shadow-2xs transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028] ${isDraggingZip
                  ? "border-[#EF3028] ring-2 ring-[#EF3028]/20 bg-red-50/20"
                  : "border-[#E5E5E5] hover:bg-[#F8F8F8] hover:border-[#C8C8C8]"
                }`}
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#171717] group-hover:bg-[#EBEBEB] transition shrink-0">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#171717]">Import ZIP</div>
                <div className="text-[13px] font-normal text-[#71717A] mt-0.5 truncate">Import from ZIP file</div>
              </div>
            </button>

            {/* Card 3: Open Local Folder */}
            {onOpenLocalFolder ? (
              <button
                type="button"
                onClick={onOpenLocalFolder}
                className="group flex items-center gap-3 h-[74px] sm:h-[78px] rounded-xl border border-[#E5E5E5] bg-white px-4 text-left shadow-2xs hover:bg-[#F8F8F8] hover:border-[#C8C8C8] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028]"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#171717] group-hover:bg-[#EBEBEB] transition shrink-0">
                  <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#171717]">Open Local Folder</div>
                  <div className="text-[13px] font-normal text-[#71717A] mt-0.5 truncate">Live two-way local sync</div>
                </div>
              </button>
            ) : null}

            {/* Card 4: Link & Badge Generator */}
            <a
              href="/link-generator"
              className="group flex items-center gap-3 h-[74px] sm:h-[78px] rounded-xl border border-[#E5E5E5] bg-white px-4 text-left shadow-2xs hover:bg-[#F8F8F8] hover:border-[#C8C8C8] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0052FF]"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5F5F5] text-[#171717] group-hover:bg-[#EBEBEB] transition shrink-0">
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 0 1 1.242 7.244l-4.5 4.5a4.5 4.5 0 0 1-6.364-6.364l1.757-1.757m13.35-.622 1.757-1.757a4.5 4.5 0 0 0-6.364-6.364l-4.5 4.5a4.5 4.5 0 0 0 1.242 7.244" />
                </svg>
              </div>
              <div className="min-w-0">
                <div className="text-sm font-medium text-[#171717]">Link &amp; Badge Generator</div>
                <div className="text-[13px] font-normal text-[#71717A] mt-0.5 truncate">Shareable links &amp; README badges</div>
              </div>
            </a>
          </div>
        </div>

        {/* View all projects (quieter secondary action, only if multiple saved projects exist) */}
        {hasMultipleProjects ? (
          <div className="mt-5 sm:mt-6 text-left w-full">
            <button
              type="button"
              onClick={() => setAllProjectsModalOpen(true)}
              className="inline-flex items-center gap-1.5 text-[13px] sm:text-sm font-medium text-[#171717] hover:text-[#EF3028] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#EF3028] rounded-lg"
            >
              <span>View all projects</span>
              <span aria-hidden="true">→</span>
            </button>
          </div>
        ) : null}
      </div>

      {/* Modals */}
      <CreateNewProjectModal
        open={newProjectModalOpen}
        onClose={() => {
          if (!isSubmittingNewProject) {
            setNewProjectModalOpen(false);
          }
        }}
        isSubmitting={isSubmittingNewProject}
        onCreate={async (name, env) => {
          setIsSubmittingNewProject(true);
          try {
            await onNewProject(name, env);
            setNewProjectModalOpen(false);
          } finally {
            setIsSubmittingNewProject(false);
          }
        }}
      />

      <AllProjectsModal
        open={allProjectsModalOpen}
        projects={allProjects}
        lastProjectId={lastProject?.id}
        onClose={() => setAllProjectsModalOpen(false)}
        onSelectProject={(id) => onOpenProject(id)}
        onRenameProject={onRenameProject}
        onDuplicateProject={onDuplicateProject}
        onDeleteProject={onDeleteProject}
      />
    </div>
  );
}
