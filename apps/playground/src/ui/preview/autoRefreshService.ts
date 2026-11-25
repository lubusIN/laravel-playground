/**
 * Auto Refresh & File Change Notification Service for Laravel Playground.
 * Detects persisted file changes, classifies them, batches/debounces updates,
 * coordinates optional Vivari Auto Build, and triggers non-disruptive preview refreshes.
 */

export type FileChangeSource =
  | "editor"
  | "explorer"
  | "terminal"
  | "import"
  | "runtime"
  | "external"
  | "revert"
  | "snapshot"
  | "search-replace";

export interface ProjectFileChange {
  projectId: string;
  path: string;
  operation: "create" | "update" | "delete" | "rename";
  oldPath?: string;
  source: FileChangeSource;
  timestamp: number;
  /** When true, open clean buffers (or confirmed user-reverted buffers) force-reload from disk cleanly. */
  forceReload?: boolean;
  /** Optional list of affected paths for batch operations (revert, snapshot, terminal, import). */
  paths?: string[];
  /** Optional known new text to avoid redundant reads when already in memory. */
  content?: string;
}

export type FileChangeCategory = "ignore" | "laravel" | "frontend" | "public";

/**
 * Normalize any workspace file path into canonical `/workspace/...` form.
 * Relative paths like `routes/web.php` or `/routes/web.php` map to `/workspace/routes/web.php`.
 */
export function canonicalizeWorkspacePath(rawPath: string): string {
  if (!rawPath) return "/workspace";
  let p = String(rawPath).replace(/\\/g, "/").replace(/\/+/g, "/").trim();
  p = p.replace(/^lp:/, "").replace(/^(?:\.\/)+/, "");
  if (!p || p === "/" || p === ".") return "/workspace";
  if (p.length > 1 && p.endsWith("/")) {
    p = p.slice(0, -1);
  }
  if (p === "/workspace" || p === "workspace") return "/workspace";
  if (p.startsWith("/workspace/")) return p;
  if (p.startsWith("workspace/")) return `/${p}`;
  const stripped = p.replace(/^\/+/, "").replace(/^(?:\.\/)+/, "");
  return stripped ? `/workspace/${stripped}` : "/workspace";
}

/**
 * Return true when `candidatePath` equals `targetPath`, or `targetPath` is `/workspace`
 * or a parent directory of `candidatePath`.
 */
export function isSameOrDescendantWorkspacePath(candidatePath: string, targetPath: string): boolean {
  const candidate = canonicalizeWorkspacePath(candidatePath);
  const target = canonicalizeWorkspacePath(targetPath);
  if (target === "/workspace") return true;
  return candidate === target || candidate.startsWith(`${target}/`);
}

/**
 * Classifies a workspace file path to determine whether and how it should trigger a refresh or build.
 */
export function classifyFileChange(rawPath: string): FileChangeCategory {
  if (!rawPath) return "ignore";

  // Normalize path by stripping leading slashes and optional '/workspace/' prefix
  let path = rawPath.replace(/\\/g, "/");
  path = path.replace(/^\/+/, "");
  if (path.startsWith("workspace/")) {
    path = path.slice("workspace/".length);
  }

  // 1. Ignored paths (runtime cache, logs, temporary files, vendor packages)
  if (
    path.startsWith(".git/") ||
    path.startsWith("node_modules/") ||
    path.startsWith("vendor/") ||
    path.startsWith("storage/logs/") ||
    path.startsWith("storage/framework/cache/") ||
    path.startsWith("storage/framework/sessions/") ||
    path.startsWith("storage/framework/views/") ||
    path.startsWith("storage/framework/testing/") ||
    path.startsWith("bootstrap/cache/") ||
    path.startsWith(".playground_") ||
    path.startsWith(".idea/") ||
    path.startsWith(".vscode/") ||
    path.endsWith(".swp") ||
    path.endsWith(".swo") ||
    path.endsWith("~") ||
    path.endsWith(".DS_Store")
  ) {
    return "ignore";
  }

  // 2. Frontend assets (Styles, Scripts, UI components, Bundler configs)
  if (
    path.startsWith("resources/css/") ||
    path.startsWith("resources/js/") ||
    path.startsWith("resources/ts/") ||
    path.startsWith("resources/tsx/") ||
    path.startsWith("resources/jsx/") ||
    path.startsWith("resources/vue/") ||
    path.startsWith("resources/scss/") ||
    path.startsWith("resources/sass/") ||
    path.startsWith("resources/less/") ||
    path === "vite.config.js" ||
    path === "vite.config.ts" ||
    path === "vite.config.mjs" ||
    path === "vite.config.cjs" ||
    path === "tailwind.config.js" ||
    path === "tailwind.config.ts" ||
    path === "tailwind.config.cjs" ||
    path === "tailwind.config.mjs" ||
    path === "postcss.config.js" ||
    path === "postcss.config.cjs" ||
    path === "postcss.config.mjs" ||
    path === "package.json"
  ) {
    return "frontend";
  }

  // 3. Public static assets (Directly served files like images, fonts, static css/js outside compiled build)
  if (path.startsWith("public/")) {
    // Generated Vite bundles inside public/build should not trigger source refreshes directly
    if (path.startsWith("public/build/") || path === "public/hot") {
      return "ignore";
    }
    return "public";
  }

  // 4. Laravel Backend / Blade / Config / Routes / Migrations / Environment
  if (
    path.startsWith("routes/") ||
    path.startsWith("app/") ||
    path.startsWith("resources/views/") ||
    path.startsWith("config/") ||
    path.startsWith("bootstrap/") ||
    path.startsWith("database/") ||
    path === ".env" ||
    path === ".env.example" ||
    path.endsWith(".blade.php") ||
    path.endsWith(".php")
  ) {
    return "laravel";
  }

  return "ignore";
}

type FileChangeListener = (change: ProjectFileChange) => void;

/**
 * Project-scoped File Change Notification Bus.
 * Emits events only upon confirmed successful writes, with deduplication.
 */
export class FileChangeNotifier {
  private listeners = new Set<FileChangeListener>();
  private recentEvents = new Map<string, { operation: string; source: string; timestamp: number }>();

  subscribe(listener: FileChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  notify(change: ProjectFileChange): void {
    const canonicalPath = canonicalizeWorkspacePath(change.path);
    const key = `${change.projectId}:${canonicalPath}:${change.source}`;
    const now = change.timestamp || Date.now();
    const prev = this.recentEvents.get(key);

    // Deduplicate rapid identical notifications (< 80ms) from the same source,
    // unless forceReload is explicitly requested (e.g., rapid revert/reload).
    if (
      !change.forceReload &&
      prev &&
      prev.operation === change.operation &&
      prev.source === change.source &&
      Math.abs(now - prev.timestamp) < 80
    ) {
      return;
    }

    this.recentEvents.set(key, { operation: change.operation, source: change.source, timestamp: now });

    // Clean up old entries periodically
    if (this.recentEvents.size > 200) {
      for (const [k, v] of this.recentEvents.entries()) {
        if (now - v.timestamp > 10000) {
          this.recentEvents.delete(k);
        }
      }
    }

    for (const listener of this.listeners) {
      try {
        listener(change);
      } catch (err) {
        console.error("Error in file change listener:", err);
      }
    }
  }

  clearProject(projectId: string): void {
    for (const key of Array.from(this.recentEvents.keys())) {
      if (key.startsWith(`${projectId}:`)) {
        this.recentEvents.delete(key);
      }
    }
  }

  reset(): void {
    this.recentEvents.clear();
  }
}

export const fileChangeNotifier = new FileChangeNotifier();

/**
 * Storage helpers for project-specific Auto Refresh and Auto Build preferences.
 */
export function getProjectAutoRefresh(projectId: string): boolean {
  if (typeof window === "undefined" || !window.localStorage) return true;
  try {
    const val = window.localStorage.getItem(`lp_auto_refresh_${projectId}`);
    return val === null ? true : val === "true";
  } catch {
    return true;
  }
}

export function setProjectAutoRefresh(projectId: string, enabled: boolean): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(`lp_auto_refresh_${projectId}`, String(enabled));
  } catch {
    // ignore
  }
}

export function getProjectAutoBuild(projectId: string): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    const val = window.localStorage.getItem(`lp_auto_build_${projectId}`);
    return val === null ? false : val === "true";
  } catch {
    return false;
  }
}

export function setProjectAutoBuild(projectId: string, enabled: boolean): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(`lp_auto_build_${projectId}`, String(enabled));
  } catch {
    // ignore
  }
}

export interface AutoRefreshCoordinatorOptions {
  projectId: string;
  autoRefreshEnabled: boolean;
  autoBuildEnabled: boolean;
  onRefresh: (changedPaths: string[]) => void | Promise<void>;
  onBuild: () => Promise<boolean>;
  onStaleAssetsChanged?: (stale: boolean) => void;
  isUserInteracting?: () => boolean;
  interactionMaxWaitMs?: number;
  laravelDebounceMs?: number;
  frontendDebounceMs?: number;
}

/**
 * Coordinates debounce timers, change batching, active user interaction deferrals,
 * and optional Vivari Auto Build execution.
 */
export class AutoRefreshCoordinator {
  private projectId: string;
  private autoRefreshEnabled: boolean;
  private autoBuildEnabled: boolean;
  private onRefresh: (changedPaths: string[]) => void | Promise<void>;
  private onBuild: () => Promise<boolean>;
  private onStaleAssetsChanged?: (stale: boolean) => void;
  private isUserInteracting: () => boolean;

  private laravelDebounceMs: number;
  private frontendDebounceMs: number;

  private pendingLaravelPaths = new Set<string>();
  private pendingFrontendPaths = new Set<string>();

  private laravelTimer: any = null;
  private frontendTimer: any = null;
  private deferralTimer: any = null;

  private isBuilding = false;
  private hasQueuedBuild = false;
  private isStale = false;

  private unsubscribe?: () => void;

  constructor(options: AutoRefreshCoordinatorOptions) {
    this.projectId = options.projectId;
    this.autoRefreshEnabled = options.autoRefreshEnabled;
    this.autoBuildEnabled = options.autoBuildEnabled;
    this.onRefresh = options.onRefresh;
    this.onBuild = options.onBuild;
    this.onStaleAssetsChanged = options.onStaleAssetsChanged;
    this.isUserInteracting = options.isUserInteracting || (() => false);

    this.laravelDebounceMs = options.laravelDebounceMs ?? 600;
    this.frontendDebounceMs = options.frontendDebounceMs ?? 2500;

    this.unsubscribe = fileChangeNotifier.subscribe((change) => {
      this.handleFileChange(change);
    });
  }

  updateOptions(options: Partial<AutoRefreshCoordinatorOptions>): void {
    if (options.projectId !== undefined && options.projectId !== this.projectId) {
      this.cancelPending();
      this.projectId = options.projectId;
      this.setStale(false);
    }
    if (options.autoRefreshEnabled !== undefined) {
      this.autoRefreshEnabled = options.autoRefreshEnabled;
    }
    if (options.autoBuildEnabled !== undefined) {
      this.autoBuildEnabled = options.autoBuildEnabled;
      // If auto-build was just enabled and assets are stale, trigger a build
      if (this.autoBuildEnabled && this.isStale && !this.isBuilding) {
        this.scheduleBuild();
      }
    }
    if (options.onRefresh !== undefined) this.onRefresh = options.onRefresh;
    if (options.onBuild !== undefined) this.onBuild = options.onBuild;
    if (options.onStaleAssetsChanged !== undefined) this.onStaleAssetsChanged = options.onStaleAssetsChanged;
    if (options.isUserInteracting !== undefined) this.isUserInteracting = options.isUserInteracting;
  }

  private setStale(stale: boolean): void {
    if (this.isStale !== stale) {
      this.isStale = stale;
      this.onStaleAssetsChanged?.(stale);
    }
  }

  public getIsStale(): boolean {
    return this.isStale;
  }

  public getHasPendingRefresh(): boolean {
    return this.pendingLaravelPaths.size > 0 || this.deferralTimer !== null;
  }

  handleFileChange(change: ProjectFileChange): void {
    if (change.projectId !== this.projectId) return;

    const category = classifyFileChange(change.path);
    if (category === "ignore") return;

    if (category === "laravel" || category === "public") {
      this.pendingLaravelPaths.add(change.path);
      if (this.autoRefreshEnabled) {
        this.scheduleRefresh();
      }
    } else if (category === "frontend") {
      this.pendingFrontendPaths.add(change.path);
      this.setStale(true);

      if (this.autoBuildEnabled) {
        this.scheduleBuild();
      }
    }
  }

  private scheduleRefresh(): void {
    if (this.laravelTimer) {
      clearTimeout(this.laravelTimer);
      this.laravelTimer = null;
    }

    this.laravelTimer = setTimeout(() => {
      this.laravelTimer = null;
      this.executeRefreshWithInteractionCheck();
    }, this.laravelDebounceMs);
  }

  private executeRefreshWithInteractionCheck(): void {
    if (this.deferralTimer) {
      clearTimeout(this.deferralTimer);
      this.deferralTimer = null;
    }

    // Check if user is actively typing in a preview form or interacting
    if (this.isUserInteracting()) {
      // Defer refresh by 2500ms
      this.deferralTimer = setTimeout(() => {
        this.deferralTimer = null;
        this.executeRefreshWithInteractionCheck();
      }, 2500);
      return;
    }

    this.flushRefresh();
  }

  public flushRefresh(): void {
    if (this.laravelTimer) {
      clearTimeout(this.laravelTimer);
      this.laravelTimer = null;
    }
    if (this.deferralTimer) {
      clearTimeout(this.deferralTimer);
      this.deferralTimer = null;
    }

    const paths = Array.from(this.pendingLaravelPaths);
    this.pendingLaravelPaths.clear();

    try {
      this.onRefresh(paths);
    } catch (err) {
      console.error("Auto refresh execution failed:", err);
    }
  }

  private scheduleBuild(): void {
    if (this.frontendTimer) {
      clearTimeout(this.frontendTimer);
      this.frontendTimer = null;
    }

    this.frontendTimer = setTimeout(() => {
      this.frontendTimer = null;
      this.triggerBuild();
    }, this.frontendDebounceMs);
  }

  private async triggerBuild(): Promise<void> {
    if (this.isBuilding) {
      this.hasQueuedBuild = true;
      return;
    }

    this.isBuilding = true;
    try {
      const success = await this.onBuild();
      if (success) {
        this.setStale(false);
        this.pendingFrontendPaths.clear();
        // Refresh preview after successful asset build and synchronization
        if (this.autoRefreshEnabled) {
          this.flushRefresh();
        }
      }
    } catch (err) {
      console.error("Auto build failed:", err);
    } finally {
      this.isBuilding = false;

      // Handle queued build if changes occurred during compilation
      if (this.hasQueuedBuild) {
        this.hasQueuedBuild = false;
        setTimeout(() => {
          this.triggerBuild();
        }, 500);
      }
    }
  }

  cancelPending(): void {
    if (this.laravelTimer) {
      clearTimeout(this.laravelTimer);
      this.laravelTimer = null;
    }
    if (this.frontendTimer) {
      clearTimeout(this.frontendTimer);
      this.frontendTimer = null;
    }
    if (this.deferralTimer) {
      clearTimeout(this.deferralTimer);
      this.deferralTimer = null;
    }
    this.pendingLaravelPaths.clear();
    this.pendingFrontendPaths.clear();
    this.hasQueuedBuild = false;
  }

  destroy(): void {
    this.cancelPending();
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }
}
