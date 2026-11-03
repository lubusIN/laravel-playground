/**
 * Project metadata and lifecycle management for Laravel Playground.
 * Manages project identities, display names, recent project tracking,
 * rename, duplicate naming, and deletion helpers decoupled from internal application files.
 */

import type { SnapshotMeta } from "../../php/client";

export interface ProjectEnvironment {
  laravelVersion: string;
  phpVersion: string;
  database: "sqlite";
}

export const DEFAULT_PROJECT_ENVIRONMENT: ProjectEnvironment = {
  laravelVersion: "12.x",
  phpVersion: "8.3",
  database: "sqlite"
};

export type ProjectRecord = {
  id: string;
  name: string;
  snapshotName?: string;
  lastOpenedAt: number;
  createdAt: number;
  environment?: ProjectEnvironment;
};

export const STORAGE_KEY_PROJECTS = "laravel_playground_projects_meta_v1";
export const STORAGE_KEY_ACTIVE_PROJECT_ID = "laravel_playground_active_project_id";

/**
 * Load project records from localStorage.
 */
export function loadProjectRecords(): ProjectRecord[] {
  if (typeof window === "undefined" || !window.localStorage) {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_PROJECTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is ProjectRecord =>
        p && typeof p.id === "string" && typeof p.name === "string" && typeof p.lastOpenedAt === "number"
    ).map((p) => ({
      ...p,
      environment: p.environment || { ...DEFAULT_PROJECT_ENVIRONMENT }
    }));
  } catch {
    return [];
  }
}

/**
 * Save project records to localStorage.
 */
export function saveProjectRecords(records: ProjectRecord[]): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(records));
  } catch (err) {
    console.warn("Failed to persist project records to localStorage:", err);
  }
}

/**
 * Get active project ID from localStorage.
 */
export function getActiveProjectId(): string | null {
  if (typeof window === "undefined" || !window.localStorage) {
    return null;
  }
  try {
    return window.localStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT_ID);
  } catch {
    return null;
  }
}

/**
 * Save active project ID to localStorage.
 */
export function setActiveProjectId(id: string): void {
  if (typeof window === "undefined" || !window.localStorage) {
    return;
  }
  try {
    window.localStorage.setItem(STORAGE_KEY_ACTIVE_PROJECT_ID, id);
  } catch {
    // ignore
  }
}

/**
 * Synchronize project records with existing IndexedDB snapshots and current workspace name.
 */
export function syncProjectsWithSnapshots(
  records: ProjectRecord[],
  snapshots: SnapshotMeta[],
  currentWorkspaceName?: string,
  preferredActiveId?: string | null
): { projects: ProjectRecord[]; activeProject: ProjectRecord } {
  const updated = [...records];
  const now = Date.now();

  // 1. Ensure snapshots from IndexedDB have corresponding project records
  for (const s of snapshots) {
    const existingIndex = updated.findIndex((r) => r.snapshotName === s.name || r.id === s.name);
    const snapUpdatedAt = s.updatedAt ? Date.parse(s.updatedAt) || now : now;
    if (existingIndex >= 0) {
      if (!updated[existingIndex].snapshotName) {
        updated[existingIndex].snapshotName = s.name;
      }
    } else {
      updated.push({
        id: s.name,
        name: s.name,
        snapshotName: s.name,
        lastOpenedAt: snapUpdatedAt,
        createdAt: snapUpdatedAt
      });
    }
  }

  // 2. Identify or create the active project record
  let activeId = preferredActiveId || getActiveProjectId();
  let activeProject = activeId ? updated.find((r) => r.id === activeId) : undefined;

  if (!activeProject) {
    const defaultName = currentWorkspaceName?.trim() || "Untitled Project";
    // Check if there is an existing project matching defaultName
    activeProject = updated.find((r) => r.name.toLowerCase() === defaultName.toLowerCase());
    if (!activeProject) {
      activeProject = {
        id: `proj-${now}-${Math.random().toString(36).slice(2, 7)}`,
        name: defaultName,
        lastOpenedAt: now,
        createdAt: now
      };
      updated.unshift(activeProject);
    }
    setActiveProjectId(activeProject.id);
  } else {
    // If current project exists and was never explicitly renamed, update its name if workspace discovered one
    if (currentWorkspaceName && currentWorkspaceName !== "Untitled Project" && activeProject.name === "Untitled Project") {
      activeProject.name = currentWorkspaceName;
    }
  }

  // Update active project's lastOpenedAt
  activeProject.lastOpenedAt = now;
  saveProjectRecords(updated);

  return { projects: updated, activeProject };
}

/**
 * Return up to `limit` projects sorted by lastOpenedAt (newest first).
 */
export function getRecentProjects(
  projects: ProjectRecord[],
  activeId: string,
  limit = 5
): Array<ProjectRecord & { isCurrent: boolean }> {
  return [...projects]
    .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
    .slice(0, limit)
    .map((p) => ({
      ...p,
      isCurrent: p.id === activeId
    }));
}

/**
 * Validates and renames a project.
 * Does NOT touch Laravel files (.env, composer.json) — updates display metadata only.
 */
export function renameProject(
  records: ProjectRecord[],
  id: string,
  rawNewName: string
): { updatedRecords: ProjectRecord[]; updatedProject: ProjectRecord } {
  const trimmed = rawNewName.trim();
  if (!trimmed) {
    throw new Error("Project name cannot be empty.");
  }
  if (trimmed.length > 60) {
    throw new Error("Project name must be 60 characters or less.");
  }

  const index = records.findIndex((r) => r.id === id);
  if (index === -1) {
    throw new Error("Project not found.");
  }

  const updatedProject = {
    ...records[index],
    name: trimmed
  };

  const updatedRecords = [...records];
  updatedRecords[index] = updatedProject;
  saveProjectRecords(updatedRecords);

  return { updatedRecords, updatedProject };
}

/**
 * Generates a clean duplicate name like "Gymie (Copy)", "Gymie (Copy 2)", etc.
 */
export function generateDuplicateName(baseName: string, existingNames: string[]): string {
  const cleaned = baseName.trim() || "Untitled Project";
  const existingSet = new Set(existingNames.map((n) => n.trim().toLowerCase()));

  // Remove existing " (Copy)" or " (Copy N)" if present to find core root
  const match = cleaned.match(/^(.*?)(?:\s+\(Copy(?:\s+(\d+))?\))?$/i);
  const core = (match && match[1] ? match[1].trim() : cleaned) || cleaned;

  let candidate = `${core} (Copy)`;
  if (!existingSet.has(candidate.toLowerCase())) {
    return candidate;
  }

  let counter = 2;
  while (existingSet.has(`${core} (Copy ${counter})`.toLowerCase())) {
    counter++;
  }
  return `${core} (Copy ${counter})`;
}

export const STORAGE_KEY_PROJECT_WORKSPACE_PREFIX = "laravel_playground_project_ws_";

export interface ProjectWorkspaceState {
  openFiles: string[];
  activeFile: string;
  previewPath: string;
}

/**
 * Load project-specific workspace state (open editor tabs, active file, preview URL).
 */
export function getProjectWorkspaceState(projectId: string): ProjectWorkspaceState | null {
  if (typeof window === "undefined" || !window.localStorage || !projectId) {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PROJECT_WORKSPACE_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && Array.isArray(parsed.openFiles) && typeof parsed.activeFile === "string") {
      return {
        openFiles: parsed.openFiles.filter((f: unknown): f is string => typeof f === "string"),
        activeFile: parsed.activeFile,
        previewPath: typeof parsed.previewPath === "string" ? parsed.previewPath : "/"
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Save project-specific workspace state to localStorage.
 */
export function saveProjectWorkspaceState(projectId: string, state: ProjectWorkspaceState): void {
  if (typeof window === "undefined" || !window.localStorage || !projectId) {
    return;
  }
  try {
    window.localStorage.setItem(
      `${STORAGE_KEY_PROJECT_WORKSPACE_PREFIX}${projectId}`,
      JSON.stringify(state)
    );
  } catch {
    // ignore
  }
}

/**
 * Remove project-specific workspace state from localStorage.
 */
export function removeProjectWorkspaceState(projectId: string): void {
  if (typeof window === "undefined" || !window.localStorage || !projectId) {
    return;
  }
  try {
    window.localStorage.removeItem(`${STORAGE_KEY_PROJECT_WORKSPACE_PREFIX}${projectId}`);
  } catch {
    // ignore
  }
}

/**
 * Removes a project record from metadata and clears its workspace state.
 */
export function removeProjectRecord(records: ProjectRecord[], id: string): ProjectRecord[] {
  const updated = records.filter((r) => r.id !== id);
  saveProjectRecords(updated);
  removeProjectWorkspaceState(id);
  const activeId = getActiveProjectId();
  if (activeId === id) {
    const nextActive = updated.length > 0 ? updated[0].id : "";
    if (nextActive) {
      setActiveProjectId(nextActive);
    } else {
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY_ACTIVE_PROJECT_ID);
      }
    }
  }
  return updated;
}

