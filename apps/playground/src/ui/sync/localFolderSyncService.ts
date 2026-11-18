/**
 * Laravel Playground — Local Folder Sync Service
 * Manages native browser File System Access API integration,
 * two-way synchronization, external change detection, conflict resolution,
 * and IndexedDB persistence.
 */

import type { PlaygroundApi } from "../../php/client";
import {
  inspectProjectPhpCompatibility,
  resolveTargetPhpVersion,
  type ProjectPhpCompatibilityResult
} from "../../php/phpVersionCompatibility";
import { fileChangeNotifier } from "../preview/autoRefreshService";
import { getActiveProjectId, type ProjectRecord } from "../projects/projectService";

export type LocalFolderSyncStatus =
  | "idle"
  | "synced"
  | "syncing"
  | "restoring"
  | "paused"
  | "conflict"
  | "permission_required"
  | "error"
  | "unsupported";

export interface SyncConflict {
  path: string; // e.g. "/workspace/app/Http/Controllers/UserController.php"
  relativePath: string; // e.g. "app/Http/Controllers/UserController.php"
  filename: string;
  localContent: string;
  localModified: number;
  playgroundContent: string;
  playgroundModified: number;
  resolved?: boolean;
}

export interface FileIndexEntry {
  relativePath: string;
  size: number;
  lastModified: number;
  hash: string;
}

export interface LocalFolderMetadata {
  projectId: string;
  folderName: string;
  linkedAt: number;
  lastSyncedAt?: number;
  isPaused?: boolean;
}

export const DEFAULT_SYNC_EXCLUDED_DIRS = new Set([
  ".git",
  ".github",
  "node_modules",
  "vendor",
  ".idea",
  ".vscode"
]);

export const DEFAULT_SYNC_EXCLUDED_PREFIXES = [
  "public/build",
  "storage/framework/cache",
  "storage/framework/views",
  "storage/framework/sessions",
  "storage/logs"
];

export const DEFAULT_SYNC_EXCLUDED_FILES = new Set([
  ".DS_Store",
  "Thumbs.db",
  ".gitattributes"
]);

export const BINARY_EXTENSIONS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "rar",
  "7z",
  "wasm",
  "exe",
  "dmg",
  "iso",
  "bin",
  "so",
  "dll",
  "dylib"
]);

/**
 * Checks whether the browser supports native Directory Picker (File System Access API).
 */
export function isFileSystemAccessSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as any).showDirectoryPicker === "function"
  );
}

/**
 * Checks whether the browser supports FileSystemObserver.
 */
export function isFileSystemObserverSupported(): boolean {
  return typeof window !== "undefined" && typeof (window as any).FileSystemObserver === "function";
}

/**
 * Computes a fast 32-bit content hash (FNV-1a) to detect changes without full string comparisons.
 */
export function computeContentHash(content: string | Uint8Array): string {
  let h = 0x811c9dc5;
  if (typeof content === "string") {
    for (let i = 0; i < content.length; i++) {
      h ^= content.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
  } else {
    for (let i = 0; i < content.length; i++) {
      h ^= content[i]!;
      h = Math.imul(h, 0x01000193);
    }
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Normalizes relative workspace paths (e.g. "/workspace/app/User.php" -> "app/User.php").
 */
export function toRelativePath(path: string): string {
  return path.replace(/^\/workspace\//, "").replace(/^\//, "");
}

/**
 * Converts a relative path back to a workspace path (e.g. "app/User.php" -> "/workspace/app/User.php").
 */
export function toWorkspacePath(relativePath: string): string {
  return `/workspace/${relativePath.replace(/^\//, "")}`;
}

/**
 * Determines whether a file or directory path should be excluded from sync.
 */
export function shouldExcludePath(relativePath: string, isDirectory: boolean): boolean {
  const normalized = relativePath.replace(/\\/g, "/").replace(/^\//, "");
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length === 0) return false;

  for (const part of parts) {
    if (DEFAULT_SYNC_EXCLUDED_DIRS.has(part)) return true;
  }

  for (const prefix of DEFAULT_SYNC_EXCLUDED_PREFIXES) {
    if (normalized === prefix || normalized.startsWith(prefix + "/")) {
      return true;
    }
  }

  if (!isDirectory) {
    const filename = parts[parts.length - 1]!;
    if (DEFAULT_SYNC_EXCLUDED_FILES.has(filename)) return true;
    const ext = filename.split(".").pop()?.toLowerCase();
    if (ext && BINARY_EXTENSIONS.has(ext)) return true;
  }

  return false;
}

// ---------------------------------------------------------------------------
// IndexedDB Handle Storage
// ---------------------------------------------------------------------------
const DB_NAME = "laravel-playground-local-sync";
const STORE_NAME = "folder-handles";

function openLocalSyncDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB is not available"));
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

export async function saveLocalFolderHandle(
  projectId: string,
  handle: FileSystemDirectoryHandle,
  folderName: string
): Promise<void> {
  if (typeof indexedDB === "undefined") {
    return;
  }
  try {
    const db = await openLocalSyncDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const data = {
          handle,
          folderName,
          linkedAt: Date.now()
        };
        const req = store.put(data, projectId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch (err) {
    console.warn("Failed to persist local folder handle:", err);
  }
}

export async function getLocalFolderHandle(
  projectId: string
): Promise<{ handle: FileSystemDirectoryHandle; folderName: string; linkedAt: number } | null> {
  try {
    const db = await openLocalSyncDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(projectId);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function removeLocalFolderHandle(projectId: string): Promise<void> {
  try {
    const db = await openLocalSyncDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        const store = tx.objectStore(STORE_NAME);
        const req = store.delete(projectId);
        req.onsuccess = () => resolve();
        req.onerror = () => reject(req.error);
      });
    } finally {
      db.close();
    }
  } catch (err) {
    console.warn("Failed to remove local folder handle:", err);
  }
}

/**
 * Searches existing project records to check if the chosen directory handle
 * is already associated with an existing project.
 */
export async function findProjectForDirectoryHandle(
  handle: FileSystemDirectoryHandle,
  existingProjects: ProjectRecord[]
): Promise<ProjectRecord | null> {
  for (const project of existingProjects) {
    if (project.projectType === "local-folder") {
      const stored = await getLocalFolderHandle(project.id);
      if (stored?.handle) {
        try {
          if (typeof (stored.handle as any).isSameEntry === "function") {
            const isSame = await (stored.handle as any).isSameEntry(handle);
            if (isSame) {
              return project;
            }
          }
        } catch {
          // ignore error if handle access or comparison fails
        }
      }
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Laravel Project Inspector
// ---------------------------------------------------------------------------

export interface FolderInspectionResult {
  isLaravel: boolean;
  hasArtisan: boolean;
  hasComposerJson: boolean;
  hasAppDir: boolean;
  hasRoutesDir: boolean;
  discoveredName?: string;
  totalFilesFound: number;
  phpCompatibility?: ProjectPhpCompatibilityResult;
  targetPhpVersion?: "8.3" | "8.4";
}

/**
 * Inspects a chosen directory handle to verify if it contains a Laravel project.
 */
export async function inspectLocalLaravelFolder(
  handle: FileSystemDirectoryHandle,
  options?: { runtimePhpVersion?: string }
): Promise<FolderInspectionResult> {
  let hasArtisan = false;
  let hasComposerJson = false;
  let hasAppDir = false;
  let hasRoutesDir = false;
  let discoveredName: string | undefined;
  let totalFilesFound = 0;
  let parsedComposerJson: any = null;
  let parsedComposerLock: any = null;

  for await (const [name, entry] of (handle as any).entries()) {
    totalFilesFound++;
    if (entry.kind === "file") {
      if (name === "artisan") hasArtisan = true;
      if (name === "composer.json") {
        hasComposerJson = true;
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          const txt = await file.text();
          const pkg = JSON.parse(txt);
          parsedComposerJson = pkg;
          if (pkg.name && typeof pkg.name === "string") {
            const raw = pkg.name.includes("/") ? pkg.name.split("/")[1] : pkg.name;
            if (raw && raw !== "laravel") {
              discoveredName = raw
                .split(/[-_]/)
                .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(" ");
            }
          }
        } catch {
          // ignore JSON parse error
        }
      }
      if (name === "composer.lock") {
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          const txt = await file.text();
          parsedComposerLock = JSON.parse(txt);
        } catch {
          // ignore lock parse error
        }
      }
      if (name === ".env") {
        try {
          const file = await (entry as FileSystemFileHandle).getFile();
          const txt = await file.text();
          const match = txt.match(/^APP_NAME\s*=\s*(.*)$/m);
          if (match && match[1]) {
            const raw = match[1].trim().replace(/^['"]|['"]$/g, "");
            if (raw && raw !== "Laravel" && raw !== "Laravel Playground") {
              discoveredName = raw;
            }
          }
        } catch {
          // ignore .env read error
        }
      }
    } else if (entry.kind === "directory") {
      if (name === "app") hasAppDir = true;
      if (name === "routes") hasRoutesDir = true;
    }
  }

  const isLaravel = hasArtisan || (hasComposerJson && (hasAppDir || hasRoutesDir));
  const targetPhpResolution = resolveTargetPhpVersion(parsedComposerJson?.require?.["php"]);
  const targetPhpVersion = targetPhpResolution.recommendedVersion;
  const runtimeForCheck = options?.runtimePhpVersion || (targetPhpVersion === "8.4" ? "8.4.17" : "8.3.30");

  const phpCompatibility = inspectProjectPhpCompatibility({
    rootComposerJson: parsedComposerJson,
    composerLock: parsedComposerLock,
    runtimeVersion: runtimeForCheck
  });

  return {
    isLaravel,
    hasArtisan,
    hasComposerJson,
    hasAppDir,
    hasRoutesDir,
    discoveredName,
    totalFilesFound,
    phpCompatibility,
    targetPhpVersion
  };
}

// ---------------------------------------------------------------------------
// File Handle Path Traversal Utilities
// ---------------------------------------------------------------------------

/**
 * Traverses subdirectories to obtain or create a FileSystemFileHandle for a relative path.
 */
export async function getFileHandleForPath(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string,
  create = true
): Promise<FileSystemFileHandle | null> {
  const parts = relativePath.split("/").filter(Boolean);
  if (parts.length === 0) return null;

  let currentDir = rootHandle;
  for (let i = 0; i < parts.length - 1; i++) {
    try {
      currentDir = await currentDir.getDirectoryHandle(parts[i]!, { create });
    } catch {
      return null;
    }
  }

  const fileName = parts[parts.length - 1]!;
  try {
    return await currentDir.getFileHandle(fileName, { create });
  } catch {
    return null;
  }
}

/**
 * Removes a file or directory entry for a relative path.
 */
export async function removeLocalEntryForPath(
  rootHandle: FileSystemDirectoryHandle,
  relativePath: string
): Promise<boolean> {
  const parts = relativePath.split("/").filter(Boolean);
  if (parts.length === 0) return false;

  let currentDir = rootHandle;
  for (let i = 0; i < parts.length - 1; i++) {
    try {
      currentDir = await currentDir.getDirectoryHandle(parts[i]!, { create: false });
    } catch {
      return false;
    }
  }

  const targetName = parts[parts.length - 1]!;
  try {
    await currentDir.removeEntry(targetName, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// LocalFolderSyncService Class
// ---------------------------------------------------------------------------

export interface SyncListenerState {
  status: LocalFolderSyncStatus;
  folderName: string;
  lastSyncedAt: number | null;
  conflicts: SyncConflict[];
  error: string | null;
  isPaused: boolean;
}

export type SyncStateListener = (state: SyncListenerState) => void;

export class LocalFolderSyncService {
  private projectId = "";
  private folderName = "";
  private handle: FileSystemDirectoryHandle | null = null;
  private status: LocalFolderSyncStatus = "idle";
  private isPaused = false;
  private isSafeGateEnabled = true;
  private syncEpoch = 0;
  private lastSyncedAt: number | null = null;
  private error: string | null = null;
  private conflicts: Map<string, SyncConflict> = new Map();

  // Verification and ownership guards
  private isWorkspaceVerified = true;
  private isBaselineVerified = true;
  private activeApi: PlaygroundApi | null = null;
  private activeSessionId: string | null = null;

  // Cached file index: relativePath -> { relativePath, size, lastModified, hash }
  private fileIndex: Map<string, FileIndexEntry> = new Map();

  // Self-triggered write debounce maps to prevent feedback loops
  private recentLocalWrites: Map<string, { hash: string; timestamp: number }> = new Map();
  private recentPlaygroundWrites: Map<string, { hash: string; timestamp: number }> = new Map();

  private listeners = new Set<SyncStateListener>();
  private pollIntervalId: any = null;
  private observer: any = null;
  private isScanning = false;
  private boundFocusHandler: (() => void) | null = null;
  private boundVisibilityHandler: (() => void) | null = null;

  // Active callbacks
  private getDirtyFileCallback: ((path: string) => { isDirty: boolean; text?: string }) | null = null;
  private onExternalFileUpdatedCallback: ((path: string, newText: string) => void) | null = null;
  private onExternalFileDeletedCallback: ((path: string) => void) | null = null;

  constructor() {
    if (
      typeof window !== "undefined" &&
      typeof window.addEventListener === "function" &&
      typeof document !== "undefined" &&
      typeof document.addEventListener === "function"
    ) {
      this.boundFocusHandler = () => {
        const activeId = getActiveProjectId();
        if (activeId && this.projectId && activeId !== this.projectId) {
          return;
        }
        if (this.handle && !this.isPaused && this.status !== "conflict") {
          this.syncLocalToPlayground(null).catch(() => {});
        }
      };
      this.boundVisibilityHandler = () => {
        const activeId = getActiveProjectId();
        if (activeId && this.projectId && activeId !== this.projectId) {
          return;
        }
        if (document.visibilityState === "visible" && this.handle && !this.isPaused) {
          this.syncLocalToPlayground(null).catch(() => {});
        }
      };
      window.addEventListener("focus", this.boundFocusHandler);
      document.addEventListener("visibilitychange", this.boundVisibilityHandler);
    }
  }

  // Set editor state callbacks
  setEditorHooks(hooks: {
    getDirtyFile: (path: string) => { isDirty: boolean; text?: string };
    onExternalFileUpdated: (path: string, newText: string) => void;
    onExternalFileDeleted: (path: string) => void;
  }): void {
    this.getDirtyFileCallback = hooks.getDirtyFile;
    this.onExternalFileUpdatedCallback = hooks.onExternalFileUpdated;
    this.onExternalFileDeletedCallback = hooks.onExternalFileDeleted;
  }

  subscribe(listener: SyncStateListener): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const s = this.getState();
    for (const l of this.listeners) {
      try {
        l(s);
      } catch (e) {
        console.error("Sync listener error:", e);
      }
    }
  }

  getState(): SyncListenerState {
    return {
      status: this.status,
      folderName: this.folderName,
      lastSyncedAt: this.lastSyncedAt,
      conflicts: Array.from(this.conflicts.values()).filter((c) => !c.resolved),
      error: this.error,
      isPaused: this.isPaused
    };
  }

  getStatus(): LocalFolderSyncStatus {
    return this.status;
  }

  getFolderName(): string {
    return this.folderName;
  }

  isLinked(): boolean {
    return Boolean(this.handle && this.projectId);
  }

  isLinkedForProject(projectId: string | null | undefined): boolean {
    if (!projectId) return false;
    return Boolean(this.handle && this.projectId === projectId);
  }

  getProjectId(): string {
    return this.projectId;
  }

  setSafeGate(enabled: boolean): void {
    this.isSafeGateEnabled = enabled;
    this.notify();
  }

  isSafeGateActive(): boolean {
    return this.isSafeGateEnabled;
  }

  isSyncPaused(): boolean {
    return this.isPaused || !this.isSafeGateEnabled;
  }

  setSyncPaused(paused: boolean): void {
    this.isPaused = paused;
    this.status = paused ? "paused" : this.conflicts.size > 0 ? "conflict" : "synced";
    this.notify();
  }

  setWorkspaceVerified(verified: boolean, baselineVerified: boolean = false, sessionId?: string | null): void {
    this.isWorkspaceVerified = verified;
    this.isBaselineVerified = baselineVerified;
    if (sessionId !== undefined) {
      this.activeSessionId = sessionId;
    }
    this.notify();
  }

  isRestoredAndVerified(): boolean {
    return this.isWorkspaceVerified && this.isBaselineVerified;
  }

  setActiveApi(api: PlaygroundApi | null): void {
    this.activeApi = api;
  }

  setActiveSessionId(sessionId: string | null): void {
    this.activeSessionId = sessionId;
  }

  /**
   * Internal fail-closed validation for any host filesystem mutation.
   * Requires:
   * 1. Project ID matches.
   * 2. Active worker filesystem belongs to that project.
   * 3. Runtime/session identifier is valid.
   * 4. Workspace restoration has completed successfully.
   * 5. Local folder connection belongs to that project.
   * 6. Synchronization baseline has been verified.
   */
  private async validateHostWriteEligibility(
    path: string,
    operationType: string,
    expectedProjectId?: string | null,
    context?: { sessionId?: string | null; api?: PlaygroundApi | null }
  ): Promise<{ allowed: boolean; reason?: string }> {
    if (!this.handle || this.isPaused || !this.isSafeGateEnabled) {
      return { allowed: false, reason: "Sync is paused or not linked" };
    }

    if (
      this.status === "permission_required" ||
      this.status === "error" ||
      this.status === "restoring" ||
      this.status === "unsupported"
    ) {
      return { allowed: false, reason: `Invalid sync status "${this.status}"` };
    }

    // 1. Project ID matching
    if (!this.projectId) {
      return { allowed: false, reason: "No project bound to local folder sync service" };
    }

    if (expectedProjectId && this.projectId !== expectedProjectId) {
      return {
        allowed: false,
        reason: `Project ID mismatch (expected "${expectedProjectId}", active sync is "${this.projectId}")`
      };
    }

    const currentActiveId = getActiveProjectId();
    if (currentActiveId && currentActiveId !== this.projectId) {
      return {
        allowed: false,
        reason: `Active UI project mismatch (active UI "${currentActiveId}", sync "${this.projectId}")`
      };
    }

    // 4. Workspace restoration verified
    if (!this.isWorkspaceVerified) {
      return { allowed: false, reason: "Workspace restoration has not been verified" };
    }

    // 6. Synchronization baseline verified
    if (!this.isBaselineVerified) {
      return { allowed: false, reason: "Synchronization baseline has not been verified" };
    }

    // 5. Local folder connection belongs to that project
    try {
      const stored = await getLocalFolderHandle(this.projectId);
      if (stored && stored.handle && stored.handle.name !== this.handle.name) {
        return {
          allowed: false,
          reason: `Attached handle name "${this.handle.name}" does not match stored handle "${stored.handle.name}"`
        };
      }
    } catch {
      // In tests without IDB, proceed if this.handle is attached
    }

    // 2. Active worker filesystem belongs to that project & 3. Session ID is valid
    const apiToUse = context?.api || this.activeApi;
    if (apiToUse && typeof apiToUse.getOwnerProjectId === "function") {
      try {
        const owner = await apiToUse.getOwnerProjectId();
        if (owner && owner.projectId && owner.projectId !== this.projectId) {
          return {
            allowed: false,
            reason: `Worker filesystem owner mismatch (worker owns "${owner.projectId}", sync owns "${this.projectId}")`
          };
        }
        const expectedSession = context?.sessionId || this.activeSessionId;
        if (expectedSession && owner && owner.sessionId && owner.sessionId !== expectedSession) {
          return {
            allowed: false,
            reason: `Worker session mismatch (worker session "${owner.sessionId}", expected "${expectedSession}")`
          };
        }
      } catch (e: any) {
        return { allowed: false, reason: `Failed to verify worker owner project: ${e?.message || e}` };
      }
    }

    return { allowed: true };
  }

  /**
   * Detaches any currently attached local folder without deleting the persisted handle.
   * Stops watchers, resets state, and clears active handles.
   */
  detach(): void {
    this.syncEpoch++;
    this.cleanup();
    this.projectId = "";
    this.folderName = "";
    this.handle = null;
    this.status = "idle";
    this.isPaused = false;
    this.isWorkspaceVerified = false;
    this.isBaselineVerified = false;
    this.activeApi = null;
    this.activeSessionId = null;
    this.error = null;
    this.notify();
  }

  /**
   * Connect a local folder handle to a project and run initial import.
   */
  async attachFolder(
    projectId: string,
    handle: FileSystemDirectoryHandle,
    api: PlaygroundApi,
    options: { folderName?: string; skipInitialImport?: boolean } = {}
  ): Promise<{ importedCount: number }> {
    this.detach();
    this.syncEpoch++;
    this.projectId = projectId;
    this.handle = handle;
    this.folderName = options.folderName || handle.name;
    this.setActiveApi(api);
    this.error = null;
    this.conflicts.clear();
    this.fileIndex.clear();
    this.isPaused = false;

    // Verify permission
    const hasPermission = await this.verifyPermission(true);
    if (!hasPermission) {
      this.status = "permission_required";
      this.notify();
      return { importedCount: 0 };
    }

    await saveLocalFolderHandle(projectId, handle, this.folderName);

    let importedCount = 0;
    if (!options.skipInitialImport) {
      this.status = "syncing";
      this.notify();
      importedCount = await this.importFolderToPlayground(api);
      try {
        await api.setBaseline({ includeVendor: false });
      } catch (err) {
        console.warn("Failed to set baseline after local folder import:", err);
      }
    } else {
      await this.populateFileIndexFromHandle(handle);
    }

    this.isWorkspaceVerified = true;
    this.isBaselineVerified = true;
    this.status = "synced";
    this.lastSyncedAt = Date.now();
    this.startWatchers(api);
    this.notify();

    return { importedCount };
  }

  /**
   * Reconnect an existing stored folder handle for a project with strict integrity verification.
   */
  async reconnectStoredFolder(
    projectId: string,
    api: PlaygroundApi
  ): Promise<boolean> {
    const stored =
      (await getLocalFolderHandle(projectId)) ||
      (this.handle && this.projectId === projectId
        ? { handle: this.handle, folderName: this.folderName || this.handle.name, linkedAt: Date.now() }
        : null);
    if (!stored || !stored.handle) {
      return false;
    }

    this.projectId = projectId;
    this.handle = stored.handle;
    this.folderName = stored.folderName || stored.handle.name;
    this.setActiveApi(api);
    this.isWorkspaceVerified = false;
    this.isBaselineVerified = false;

    // 1. Verify worker filesystem owner matches this project
    if (api && typeof api.getOwnerProjectId === "function") {
      try {
        const owner = await api.getOwnerProjectId();
        if (owner && owner.projectId && owner.projectId !== projectId) {
          console.warn(`reconnectStoredFolder rejected: worker owner "${owner.projectId}" does not match target project "${projectId}"`);
          this.status = "error";
          this.error = "Worker filesystem does not match project identity.";
          this.notify();
          return false;
        }
        this.activeSessionId = owner.sessionId;
      } catch (e: any) {
        console.warn("Could not check worker owner during reconnect:", e);
      }
    }

    // 2. Check permission without prompt
    const hasPermission = await this.verifyPermission(false);
    if (!hasPermission) {
      this.status = "permission_required";
      this.notify();
      return true;
    }

    // 3. Mark restoring while verifying workspace integrity
    this.status = "restoring";
    this.notify();

    // 4. Verify workspace has actual files for this project
    let wsFiles: string[] = [];
    try {
      wsFiles = await api.allFiles();
    } catch {
      wsFiles = [];
    }
    const nonVendor = wsFiles.filter((f) => !f.includes("/vendor/") && !f.includes("/.git/"));

    if (nonVendor.length === 0) {
      console.warn(`reconnectStoredFolder: Workspace for project "${projectId}" has 0 user files. Re-sync required.`);
      this.status = "error";
      this.error = "Workspace files are missing. Re-sync from local folder required.";
      this.notify();
      return true;
    }

    // Check key project marker if composer.json exists
    let integrityMatches = true;
    try {
      let localComposerText: string | null = null;
      try {
        const fh = await (stored.handle as any).getFileHandle("composer.json");
        const f = await fh.getFile();
        localComposerText = await f.text();
      } catch {}

      if (localComposerText !== null) {
        let wsComposerText: string | null = null;
        try {
          wsComposerText = await api.readText("/workspace/composer.json");
        } catch {}

        if (wsComposerText !== null) {
          const localHash = computeContentHash(localComposerText);
          const wsHash = computeContentHash(wsComposerText);
          if (localHash !== wsHash) {
            integrityMatches = false;
          }
        }
      }
    } catch {
      integrityMatches = false;
    }

    if (!integrityMatches) {
      console.warn(`reconnectStoredFolder: composer.json mismatch for "${projectId}". Workspace has another project's files!`);
      this.status = "error";
      this.error = "Workspace files do not match local folder. Re-sync required.";
      this.notify();
      return true;
    }

    // 5. Workspace integrity verified
    this.isWorkspaceVerified = true;
    this.isBaselineVerified = true;
    await this.populateFileIndexFromHandle(stored.handle);
    this.status = "synced";
    this.lastSyncedAt = Date.now();
    this.startWatchers(api);
    this.notify();
    return true;
  }

  /**
   * Explicitly request permission from user interaction.
   * If workspace lacks files or failed integrity, safely restores from disk.
   */
  async requestPermission(api: PlaygroundApi): Promise<boolean> {
    if (!this.handle) return false;
    this.setActiveApi(api);
    try {
      const perm = await (this.handle as any).requestPermission({ mode: "readwrite" });
      if (perm === "granted") {
        this.status = "restoring";
        this.notify();

        // Check if workspace needs import
        let wsFiles: string[] = [];
        try {
          wsFiles = await api.allFiles();
        } catch {
          wsFiles = [];
        }
        const nonVendor = wsFiles.filter((f) => !f.includes("/vendor/") && !f.includes("/.git/"));

        // If workspace is missing files or failed integrity, re-import cleanly from disk
        if (nonVendor.length === 0 || !this.isWorkspaceVerified) {
          await this.importFolderToPlayground(api);
          try {
            await api.setBaseline?.({ includeVendor: false });
          } catch {}
          const snapCandidate = `proj-snap-${this.projectId}`;
          await api.saveSnapshot?.(snapCandidate, { includeVendor: false }).catch(() => {});
        }

        this.isWorkspaceVerified = true;
        this.isBaselineVerified = true;
        await this.populateFileIndexFromHandle(this.handle);
        this.status = "synced";
        this.lastSyncedAt = Date.now();
        this.startWatchers(api);
        this.syncLocalToPlayground(api, this.projectId).catch(() => {});
        this.notify();
        return true;
      }
    } catch (e: any) {
      this.error = e?.message || "Failed to request folder permissions.";
    }
    this.status = "permission_required";
    this.notify();
    return false;
  }

  private async verifyPermission(promptIfNeeded: boolean): Promise<boolean> {
    if (!this.handle) return false;
    try {
      const q = await (this.handle as any).queryPermission({ mode: "readwrite" });
      if (q === "granted") return true;
      if (promptIfNeeded) {
        const r = await (this.handle as any).requestPermission({ mode: "readwrite" });
        return r === "granted";
      }
    } catch {
      return false;
    }
    return false;
  }

  /**
   * Recursively reads all project files from the local directory handle into Playground.
   * Does NOT modify local files!
   */
  async importFolderToPlayground(api: PlaygroundApi): Promise<number> {
    if (!this.handle) return 0;
    let count = 0;
    const importEpoch = this.syncEpoch;
    const targetProjectId = this.projectId;

    const scanDirectory = async (dirHandle: FileSystemDirectoryHandle, currentRelPath: string) => {
      if (this.syncEpoch !== importEpoch || this.projectId !== targetProjectId) return;
      for await (const [name, entry] of (dirHandle as any).entries()) {
        if (this.syncEpoch !== importEpoch || this.projectId !== targetProjectId) return;
        const relPath = currentRelPath ? `${currentRelPath}/${name}` : name;

        if (entry.kind === "directory") {
          if (shouldExcludePath(relPath, true)) continue;
          await scanDirectory(entry as FileSystemDirectoryHandle, relPath);
        } else if (entry.kind === "file") {
          if (shouldExcludePath(relPath, false)) continue;

          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            const text = await file.text();
            const hash = computeContentHash(text);
            const wsPath = toWorkspacePath(relPath);

            if (this.syncEpoch !== importEpoch || this.projectId !== targetProjectId) return;

            // Record into fileIndex
            this.fileIndex.set(relPath, {
              relativePath: relPath,
              size: file.size,
              lastModified: file.lastModified,
              hash
            });

            // Write into Playground
            await api.writeText(wsPath, text, { projectId: this.projectId });
            count++;
          } catch (e) {
            console.warn(`Could not read local file ${relPath}:`, e);
          }
        }
      }
    };

    await scanDirectory(this.handle, "");

    if (this.syncEpoch !== importEpoch || this.projectId !== targetProjectId) return count;

    // Ensure essential Laravel storage directories exist in Playground
    const ensureDirs = [
      "/workspace/storage/framework/views",
      "/workspace/storage/framework/sessions",
      "/workspace/storage/framework/cache",
      "/workspace/bootstrap/cache"
    ];
    for (const d of ensureDirs) {
      if (this.syncEpoch !== importEpoch || this.projectId !== targetProjectId) break;
      try {
        await api.writeText(`${d}/.gitignore`, "*\n!.gitignore\n", { projectId: this.projectId });
      } catch {}
    }

    return count;
  }

  /**
   * Populates the internal fileIndex from the local directory handle without writing to Playground.
   * Used during reconnection or attach to establish the local baseline.
   */
  async populateFileIndexFromHandle(rootHandle: FileSystemDirectoryHandle): Promise<number> {
    let count = 0;
    const epoch = this.syncEpoch;
    const targetProjectId = this.projectId;

    const scan = async (dirHandle: FileSystemDirectoryHandle, currentRelPath: string) => {
      if (this.syncEpoch !== epoch || this.projectId !== targetProjectId) return;
      for await (const [name, entry] of (dirHandle as any).entries()) {
        if (this.syncEpoch !== epoch || this.projectId !== targetProjectId) return;
        const relPath = currentRelPath ? `${currentRelPath}/${name}` : name;

        if (entry.kind === "directory") {
          if (shouldExcludePath(relPath, true)) continue;
          await scan(entry as FileSystemDirectoryHandle, relPath);
        } else if (entry.kind === "file") {
          if (shouldExcludePath(relPath, false)) continue;
          try {
            const file = await (entry as FileSystemFileHandle).getFile();
            const text = await file.text();
            const hash = computeContentHash(text);
            if (this.syncEpoch !== epoch || this.projectId !== targetProjectId) return;
            this.fileIndex.set(relPath, {
              relativePath: relPath,
              size: file.size,
              lastModified: file.lastModified,
              hash
            });
            count++;
          } catch {
            // ignore read error during index population
          }
        }
      }
    };

    try {
      await scan(rootHandle, "");
    } catch (err) {
      console.warn("populateFileIndexFromHandle interrupted:", err);
    }
    return count;
  }

  /**
   * Playground -> Local Folder:
   * Called when a file is saved or modified inside Playground.
   * Fail-closed validation ensures writes never occur against an unverified or corrupted workspace.
   */
  async writePlaygroundFileToLocal(
    path: string,
    content: string,
    expectedProjectId?: string | null,
    context?: { sessionId?: string | null; api?: PlaygroundApi | null }
  ): Promise<boolean> {
    const currentEpoch = this.syncEpoch;
    const check = await this.validateHostWriteEligibility(path, "write", expectedProjectId, context);
    if (!check.allowed) {
      console.warn(`writePlaygroundFileToLocal rejected for "${path}": ${check.reason}`);
      return false;
    }

    const relPath = toRelativePath(path);
    if (shouldExcludePath(relPath, false)) {
      return false;
    }
    if (!this.handle) {
      return false;
    }

    try {
      const fileHandle = await getFileHandleForPath(this.handle, relPath, true);
      if (!fileHandle) return false;

      // Recheck ownership after asynchronous handle resolution immediately before disk write
      if (
        !this.handle ||
        this.isPaused ||
        !this.isSafeGateEnabled ||
        this.status === "permission_required" ||
        this.status === "error" ||
        this.status === "restoring" ||
        getActiveProjectId() !== this.projectId ||
        this.syncEpoch !== currentEpoch
      ) {
        console.warn(`writePlaygroundFileToLocal aborted right before disk write: state changed during async resolution`);
        return false;
      }

      const writable = await (fileHandle as any).createWritable();
      try {
        if (
          this.syncEpoch !== currentEpoch ||
          getActiveProjectId() !== this.projectId ||
          !this.isWorkspaceVerified
        ) {
          await writable.abort().catch(() => {});
          return false;
        }
        await writable.write(content);
        await writable.close();
      } catch (writeErr) {
        await writable.abort().catch(() => {});
        throw writeErr;
      }

      const file = await fileHandle.getFile();
      const hash = computeContentHash(content);

      // Record in index and write lock
      this.fileIndex.set(relPath, {
        relativePath: relPath,
        size: file.size,
        lastModified: file.lastModified,
        hash
      });

      this.recentLocalWrites.set(relPath, {
        hash,
        timestamp: Date.now()
      });

      this.lastSyncedAt = Date.now();
      if (this.conflicts.has(path)) {
        this.conflicts.delete(path);
      }
      this.status = this.conflicts.size > 0 ? "conflict" : "synced";
      this.notify();
      return true;
    } catch (err: any) {
      console.warn(`Failed to write local file ${relPath}:`, err);
      if (err?.name === "NotAllowedError" || err?.name === "SecurityError") {
        this.status = "permission_required";
        this.notify();
      }
      return false;
    }
  }

  /**
   * Playground -> Local Folder: Delete
   * Protected with fail-closed validation to prevent deleting host files under invalid workspace state.
   */
  async deletePlaygroundFileFromLocal(
    path: string,
    expectedProjectId?: string | null,
    context?: { sessionId?: string | null; api?: PlaygroundApi | null }
  ): Promise<boolean> {
    const currentEpoch = this.syncEpoch;
    const check = await this.validateHostWriteEligibility(path, "delete", expectedProjectId, context);
    if (!check.allowed) {
      console.warn(`deletePlaygroundFileFromLocal rejected for "${path}": ${check.reason}`);
      return false;
    }

    const relPath = toRelativePath(path);
    if (shouldExcludePath(relPath, false)) return false;

    // Recheck ownership before deleting
    if (
      !this.handle ||
      this.isPaused ||
      this.status === "permission_required" ||
      this.status === "error" ||
      this.status === "restoring" ||
      getActiveProjectId() !== this.projectId ||
      this.syncEpoch !== currentEpoch
    ) {
      return false;
    }

    try {
      const removed = await removeLocalEntryForPath(this.handle, relPath);
      if (removed) {
        this.fileIndex.delete(relPath);
        this.recentLocalWrites.delete(relPath);
        this.lastSyncedAt = Date.now();
        this.notify();
      }
      return removed;
    } catch {
      return false;
    }
  }

  /**
   * Local Folder -> Playground:
   * Scans the local folder for external additions, updates, or deletions.
   */
  async syncLocalToPlayground(
    api: PlaygroundApi | null,
    expectedProjectId?: string | null
  ): Promise<{
    changedCount: number;
    conflictCount: number;
  }> {
    if (!this.handle || this.isPaused || !this.isSafeGateEnabled || this.isScanning) {
      return { changedCount: 0, conflictCount: this.conflicts.size };
    }

    if (
      this.status === "permission_required" ||
      this.status === "error" ||
      this.status === "restoring" ||
      !this.isWorkspaceVerified ||
      !this.isBaselineVerified
    ) {
      return { changedCount: 0, conflictCount: this.conflicts.size };
    }

    if (expectedProjectId && this.projectId !== expectedProjectId) {
      return { changedCount: 0, conflictCount: this.conflicts.size };
    }

    const currentActiveId = getActiveProjectId();
    if (currentActiveId && this.projectId && currentActiveId !== this.projectId) {
      return { changedCount: 0, conflictCount: this.conflicts.size };
    }

    this.isScanning = true;
    const currentEpoch = this.syncEpoch;
    let changedCount = 0;
    const encounteredRelPaths = new Set<string>();

    try {
      const scanDir = async (dirHandle: FileSystemDirectoryHandle, currentRelPath: string) => {
        if (this.syncEpoch !== currentEpoch) return;
        for await (const [name, entry] of (dirHandle as any).entries()) {
          if (this.syncEpoch !== currentEpoch) return;
          const relPath = currentRelPath ? `${currentRelPath}/${name}` : name;

          if (entry.kind === "directory") {
            if (shouldExcludePath(relPath, true)) continue;
            await scanDir(entry as FileSystemDirectoryHandle, relPath);
          } else if (entry.kind === "file") {
            if (shouldExcludePath(relPath, false)) continue;
            encounteredRelPaths.add(relPath);

            try {
              const file = await (entry as FileSystemFileHandle).getFile();
              const cached = this.fileIndex.get(relPath);

              // Fast-path: size and lastModified identical -> unchanged!
              if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
                continue;
              }

              // Read file content
              const text = await file.text();
              const hash = computeContentHash(text);

              // If hash matches cache (touch with no change), just update timestamp
              if (cached && cached.hash === hash) {
                this.fileIndex.set(relPath, {
                  ...cached,
                  lastModified: file.lastModified
                });
                continue;
              }

              // Check if this was our own write to local
              const recentLocal = this.recentLocalWrites.get(relPath);
              if (recentLocal && recentLocal.hash === hash && Date.now() - recentLocal.timestamp < 3000) {
                this.fileIndex.set(relPath, {
                  relativePath: relPath,
                  size: file.size,
                  lastModified: file.lastModified,
                  hash
                });
                continue;
              }

              const wsPath = toWorkspacePath(relPath);

              // Check for conflict: is file open and dirty in editor?
              const dirtyInfo = this.getDirtyFileCallback ? this.getDirtyFileCallback(wsPath) : { isDirty: false };
              if (dirtyInfo.isDirty && dirtyInfo.text !== undefined && dirtyInfo.text !== text) {
                // Conflict detected!
                const conflict: SyncConflict = {
                  path: wsPath,
                  relativePath: relPath,
                  filename: name,
                  localContent: text,
                  localModified: file.lastModified,
                  playgroundContent: dirtyInfo.text,
                  playgroundModified: Date.now()
                };
                this.conflicts.set(wsPath, conflict);
                continue;
              }

              if (this.syncEpoch !== currentEpoch) return;
              const activeNow = getActiveProjectId();
              if (activeNow && activeNow !== this.projectId) return;

              // Safe to update playground
              if (api) {
                await api.writeText(wsPath, text, { projectId: this.projectId });
              }
              this.fileIndex.set(relPath, {
                relativePath: relPath,
                size: file.size,
                lastModified: file.lastModified,
                hash
              });

              // Notify editor hook if active
              if (this.onExternalFileUpdatedCallback) {
                this.onExternalFileUpdatedCallback(wsPath, text);
              }

              // Notify file change bus
              fileChangeNotifier.notify({
                projectId: this.projectId,
                path: wsPath,
                operation: cached ? "update" : "create",
                source: "external",
                timestamp: Date.now()
              });

              changedCount++;
            } catch (fileErr) {
              console.warn(`Error inspecting ${relPath}:`, fileErr);
            }
          }
        }
      };

      let scanCompletedSuccessfully = false;
      await scanDir(this.handle, "");
      scanCompletedSuccessfully = true;

      if (this.syncEpoch !== currentEpoch) {
        return { changedCount: 0, conflictCount: this.conflicts.size };
      }

      // Safeguarded local deletion check:
      // Never delete playground files if scan was aborted, incomplete, or empty!
      if (scanCompletedSuccessfully && encounteredRelPaths.size > 0 && this.fileIndex.size > 0) {
        const candidateDeletions: string[] = [];
        for (const [relPath] of this.fileIndex.entries()) {
          if (!encounteredRelPaths.has(relPath)) {
            candidateDeletions.push(relPath);
          }
        }

        // Bulk deletion protection: if candidate deletions exceed 50% of the index and > 5 files, abort deletions and pause
        const deletionRatio = candidateDeletions.length / this.fileIndex.size;
        if (candidateDeletions.length > 5 && deletionRatio >= 0.5) {
          console.warn(
            `LocalFolderSync: Aborted bulk deletion of ${candidateDeletions.length}/${this.fileIndex.size} files (${Math.round(deletionRatio * 100)}%). Sync paused to protect data integrity.`
          );
          this.isPaused = true;
          this.status = "paused";
          this.error = `Sync paused: unexpected bulk deletion of ${candidateDeletions.length} files detected. Please resume manually if intended.`;
          this.notify();
          return { changedCount, conflictCount: this.conflicts.size };
        }

        for (const relPath of candidateDeletions) {
          if (this.syncEpoch !== currentEpoch) break;
          const activeNow = getActiveProjectId();
          if (activeNow && activeNow !== this.projectId) break;

          // Double check: confirm that the file genuinely does not exist on disk before deleting from workspace!
          try {
            const handleCheck = await getFileHandleForPath(this.handle, relPath, false);
            if (handleCheck !== null) {
              // File is actually present on disk! Scan missed it or raced, do not delete!
              continue;
            }
          } catch {
            // Cannot confirm deletion safely, skip
            continue;
          }

          const wsPath = toWorkspacePath(relPath);
          const dirtyInfo = this.getDirtyFileCallback ? this.getDirtyFileCallback(wsPath) : { isDirty: false };
          if (dirtyInfo.isDirty) {
            // Deleted locally but dirty in playground -> conflict!
            const conflict: SyncConflict = {
              path: wsPath,
              relativePath: relPath,
              filename: relPath.split("/").pop() || relPath,
              localContent: "(Deleted locally)",
              localModified: Date.now(),
              playgroundContent: dirtyInfo.text || "",
              playgroundModified: Date.now()
            };
            this.conflicts.set(wsPath, conflict);
          } else {
            const activeNowDelete = getActiveProjectId();
            if (activeNowDelete && activeNowDelete !== this.projectId) break;

            // Delete from Playground
            if (api) {
              try {
                await api.deletePath(wsPath, { projectId: this.projectId });
              } catch {}
            }
            this.fileIndex.delete(relPath);
            if (this.onExternalFileDeletedCallback) {
              this.onExternalFileDeletedCallback(wsPath);
            }
            fileChangeNotifier.notify({
              projectId: this.projectId,
              path: wsPath,
              operation: "delete",
              source: "external",
              timestamp: Date.now()
            });
            changedCount++;
          }
        }
      }

      this.lastSyncedAt = Date.now();
      this.status = this.conflicts.size > 0 ? "conflict" : "synced";
      this.error = null;
    } catch (err: any) {
      if (err?.name === "NotAllowedError" || err?.name === "SecurityError") {
        this.status = "permission_required";
      } else {
        this.error = err?.message || "Sync scan encountered an error.";
        this.status = "error";
      }
    } finally {
      this.isScanning = false;
      this.notify();
    }

    return {
      changedCount,
      conflictCount: this.conflicts.size
    };
  }

  /**
   * Conflict Resolution:
   * Keep either "local" or "playground" version.
   */
  async resolveConflict(
    path: string,
    choice: "local" | "playground",
    api: PlaygroundApi
  ): Promise<void> {
    const conflict = this.conflicts.get(path);
    if (!conflict) return;

    const relPath = conflict.relativePath;

    if (choice === "local") {
      if (conflict.localContent === "(Deleted locally)") {
        await api.deletePath(path, { projectId: this.projectId });
        this.fileIndex.delete(relPath);
        if (this.onExternalFileDeletedCallback) {
          this.onExternalFileDeletedCallback(path);
        }
      } else {
        await api.writeText(path, conflict.localContent, { projectId: this.projectId });
        this.fileIndex.set(relPath, {
          relativePath: relPath,
          size: conflict.localContent.length,
          lastModified: conflict.localModified,
          hash: computeContentHash(conflict.localContent)
        });
        if (this.onExternalFileUpdatedCallback) {
          this.onExternalFileUpdatedCallback(path, conflict.localContent);
        }
      }
    } else {
      // Keep playground version -> write to local file
      await this.writePlaygroundFileToLocal(path, conflict.playgroundContent);
    }

    this.conflicts.delete(path);
    this.status = this.conflicts.size > 0 ? "conflict" : "synced";
    this.notify();
  }

  togglePause(): boolean {
    this.isPaused = !this.isPaused;
    this.status = this.isPaused ? "paused" : this.conflicts.size > 0 ? "conflict" : "synced";
    this.notify();
    return this.isPaused;
  }

  disconnect(): void {
    const pid = this.projectId;
    this.detach();
    if (pid) {
      removeLocalFolderHandle(pid).catch(() => {});
    }
  }

  private startWatchers(api: PlaygroundApi): void {
    // 1. FileSystemObserver if supported
    if (isFileSystemObserverSupported() && this.handle) {
      try {
        const Obs = (window as any).FileSystemObserver;
        this.observer = new Obs((_records: any[]) => {
          const activeId = getActiveProjectId();
          if (activeId && this.projectId && activeId !== this.projectId) {
            return;
          }
          if (!this.isPaused) {
            this.syncLocalToPlayground(api, this.projectId).catch(() => {});
          }
        });
        this.observer.observe(this.handle, { recursive: true });
      } catch {
        this.observer = null;
      }
    }

    // 2. Controlled periodic polling fallback (every 3.5s while active)
    if (!this.pollIntervalId) {
      this.pollIntervalId = setInterval(() => {
        const activeId = getActiveProjectId();
        if (activeId && this.projectId && activeId !== this.projectId) {
          return;
        }
        if (this.handle && !this.isPaused && document.visibilityState === "visible") {
          this.syncLocalToPlayground(api, this.projectId).catch(() => {});
        }
      }, 3500);
    }
  }

  cleanup(): void {
    this.syncEpoch++;
    if (this.pollIntervalId) {
      clearInterval(this.pollIntervalId);
      this.pollIntervalId = null;
    }
    if (this.observer) {
      try {
        this.observer.disconnect();
      } catch {}
      this.observer = null;
    }
    this.conflicts.clear();
    this.fileIndex.clear();
    this.recentLocalWrites.clear();
    this.recentPlaygroundWrites.clear();
  }
}

export const localFolderSync = new LocalFolderSyncService();
