import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  classifyFileChange,
  fileChangeNotifier,
  AutoRefreshCoordinator,
  getProjectAutoRefresh,
  setProjectAutoRefresh,
  getProjectAutoBuild,
  setProjectAutoBuild
} from "./autoRefreshService";

// Mock localStorage for node test environment
const mockStorage: Record<string, string> = {};
const fakeLocalStorage = {
  getItem: (k: string) => mockStorage[k] || null,
  setItem: (k: string, v: string) => {
    mockStorage[k] = v;
  },
  removeItem: (k: string) => {
    delete mockStorage[k];
  },
  clear: () => {
    for (const k in mockStorage) delete mockStorage[k];
  }
};

if (typeof window === "undefined") {
  (global as any).window = { localStorage: fakeLocalStorage };
} else {
  (window as any).localStorage = fakeLocalStorage;
}

describe("autoRefreshService", () => {
  beforeEach(() => {
    fakeLocalStorage.clear();
    fileChangeNotifier.reset();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("classifyFileChange", () => {
    it("identifies Laravel backend and template files", () => {
      expect(classifyFileChange("/workspace/routes/web.php")).toBe("laravel");
      expect(classifyFileChange("routes/api.php")).toBe("laravel");
      expect(classifyFileChange("app/Http/Controllers/UserController.php")).toBe("laravel");
      expect(classifyFileChange("app/Models/User.php")).toBe("laravel");
      expect(classifyFileChange("resources/views/welcome.blade.php")).toBe("laravel");
      expect(classifyFileChange("resources/views/auth/login.blade.php")).toBe("laravel");
      expect(classifyFileChange("config/app.php")).toBe("laravel");
      expect(classifyFileChange("bootstrap/providers.php")).toBe("laravel");
      expect(classifyFileChange("database/migrations/0001_01_01_create_users_table.php")).toBe("laravel");
      expect(classifyFileChange(".env")).toBe("laravel");
    });

    it("identifies frontend source files and configs", () => {
      expect(classifyFileChange("resources/css/app.css")).toBe("frontend");
      expect(classifyFileChange("resources/js/app.ts")).toBe("frontend");
      expect(classifyFileChange("resources/vue/App.vue")).toBe("frontend");
      expect(classifyFileChange("resources/tsx/Dashboard.tsx")).toBe("frontend");
      expect(classifyFileChange("vite.config.ts")).toBe("frontend");
      expect(classifyFileChange("tailwind.config.js")).toBe("frontend");
      expect(classifyFileChange("package.json")).toBe("frontend");
    });

    it("identifies public static assets excluding build artifacts", () => {
      expect(classifyFileChange("public/favicon.ico")).toBe("public");
      expect(classifyFileChange("public/images/logo.png")).toBe("public");
      expect(classifyFileChange("public/css/legacy.css")).toBe("public");
      // Generated build assets are ignored from triggering source loops
      expect(classifyFileChange("public/build/manifest.json")).toBe("ignore");
      expect(classifyFileChange("public/build/assets/app.js")).toBe("ignore");
      expect(classifyFileChange("public/hot")).toBe("ignore");
    });

    it("ignores runtime caches, vendor, node_modules, and logs", () => {
      expect(classifyFileChange("vendor/autoload.php")).toBe("ignore");
      expect(classifyFileChange("node_modules/vite/bin/vite.js")).toBe("ignore");
      expect(classifyFileChange("storage/logs/laravel.log")).toBe("ignore");
      expect(classifyFileChange("storage/framework/views/compiled.php")).toBe("ignore");
      expect(classifyFileChange("storage/framework/cache/data/abc")).toBe("ignore");
      expect(classifyFileChange("storage/framework/sessions/sess123")).toBe("ignore");
      expect(classifyFileChange("bootstrap/cache/packages.php")).toBe("ignore");
      expect(classifyFileChange(".git/HEAD")).toBe("ignore");
      expect(classifyFileChange(".DS_Store")).toBe("ignore");
      expect(classifyFileChange("")).toBe("ignore");
    });
  });

  describe("FileChangeNotifier", () => {
    it("emits events to subscribers and supports unsubscribe", () => {
      const listener = vi.fn();
      const unsub = fileChangeNotifier.subscribe(listener);

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({
          projectId: "proj-1",
          path: "routes/web.php",
          operation: "update"
        })
      );

      unsub();
      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 2000
      });

      expect(listener).toHaveBeenCalledTimes(1);
    });

    it("deduplicates rapid identical events", () => {
      const listener = vi.fn();
      const unsub = fileChangeNotifier.subscribe(listener);

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      // Immediate duplicate notification within 50ms
      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1020
      });

      expect(listener).toHaveBeenCalledTimes(1);
      unsub();
    });
  });

  describe("Project preferences", () => {
    it("defaults auto-refresh to true and persists toggles", () => {
      expect(getProjectAutoRefresh("proj-abc")).toBe(true);
      setProjectAutoRefresh("proj-abc", false);
      expect(getProjectAutoRefresh("proj-abc")).toBe(false);
      setProjectAutoRefresh("proj-abc", true);
      expect(getProjectAutoRefresh("proj-abc")).toBe(true);
    });

    it("defaults auto-build to false and persists toggles", () => {
      expect(getProjectAutoBuild("proj-abc")).toBe(false);
      setProjectAutoBuild("proj-abc", true);
      expect(getProjectAutoBuild("proj-abc")).toBe(true);
      setProjectAutoBuild("proj-abc", false);
      expect(getProjectAutoBuild("proj-abc")).toBe(false);
    });
  });

  describe("AutoRefreshCoordinator", () => {
    it("debounces and batches multiple Laravel file changes into a single refresh", () => {
      const onRefresh = vi.fn();
      const onBuild = vi.fn().mockResolvedValue(true);

      const coordinator = new AutoRefreshCoordinator({
        projectId: "proj-1",
        autoRefreshEnabled: true,
        autoBuildEnabled: false,
        laravelDebounceMs: 500,
        onRefresh,
        onBuild
      });

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      vi.advanceTimersByTime(200);

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "resources/views/welcome.blade.php",
        operation: "update",
        source: "editor",
        timestamp: 1200
      });

      expect(onRefresh).not.toHaveBeenCalled();

      // Advance past the 500ms debounce
      vi.advanceTimersByTime(550);

      expect(onRefresh).toHaveBeenCalledTimes(1);
      expect(onRefresh).toHaveBeenCalledWith(["routes/web.php", "resources/views/welcome.blade.php"]);

      coordinator.destroy();
    });

    it("defers refresh when user is actively interacting with the preview", () => {
      let interacting = true;
      const onRefresh = vi.fn();
      const onBuild = vi.fn().mockResolvedValue(true);

      const coordinator = new AutoRefreshCoordinator({
        projectId: "proj-1",
        autoRefreshEnabled: true,
        autoBuildEnabled: false,
        laravelDebounceMs: 500,
        isUserInteracting: () => interacting,
        onRefresh,
        onBuild
      });

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      vi.advanceTimersByTime(550);
      // Deferred because user is interacting
      expect(onRefresh).not.toHaveBeenCalled();

      // User finishes interacting
      interacting = false;
      vi.advanceTimersByTime(2600);

      expect(onRefresh).toHaveBeenCalledTimes(1);
      coordinator.destroy();
    });

    it("marks assets as stale on frontend changes and runs Auto Build when enabled", async () => {
      const onRefresh = vi.fn();
      const onBuild = vi.fn().mockResolvedValue(true);
      const onStale = vi.fn();

      const coordinator = new AutoRefreshCoordinator({
        projectId: "proj-1",
        autoRefreshEnabled: true,
        autoBuildEnabled: true,
        frontendDebounceMs: 1000,
        onRefresh,
        onBuild,
        onStaleAssetsChanged: onStale
      });

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "resources/css/app.css",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      expect(coordinator.getIsStale()).toBe(true);
      expect(onStale).toHaveBeenCalledWith(true);

      await vi.advanceTimersByTimeAsync(1100);

      expect(onBuild).toHaveBeenCalledTimes(1);
      expect(coordinator.getIsStale()).toBe(false);
      expect(onRefresh).toHaveBeenCalledTimes(1);

      coordinator.destroy();
    });

    it("cancels pending refreshes when project changes", () => {
      const onRefresh = vi.fn();
      const onBuild = vi.fn().mockResolvedValue(true);

      const coordinator = new AutoRefreshCoordinator({
        projectId: "proj-1",
        autoRefreshEnabled: true,
        autoBuildEnabled: false,
        laravelDebounceMs: 500,
        onRefresh,
        onBuild
      });

      fileChangeNotifier.notify({
        projectId: "proj-1",
        path: "routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 1000
      });

      // Switch project
      coordinator.updateOptions({ projectId: "proj-2" });

      vi.advanceTimersByTime(1000);
      expect(onRefresh).not.toHaveBeenCalled();

      coordinator.destroy();
    });
  });

  describe("FileChangeNotifier source & forceReload deduplication", () => {
    it("does not suppress an immediate forceReload revert right after an editor save (<80ms)", () => {
      const listener = vi.fn();
      const unsub = fileChangeNotifier.subscribe(listener);

      fileChangeNotifier.notify({
        projectId: "proj-sync",
        path: "/workspace/routes/web.php",
        operation: "update",
        source: "editor",
        timestamp: 5000
      });

      fileChangeNotifier.notify({
        projectId: "proj-sync",
        path: "/workspace/routes/web.php",
        operation: "update",
        source: "revert",
        forceReload: true,
        timestamp: 5020
      });

      expect(listener).toHaveBeenCalledTimes(2);
      expect(listener.mock.calls[0][0].source).toBe("editor");
      expect(listener.mock.calls[1][0].source).toBe("revert");
      expect(listener.mock.calls[1][0].forceReload).toBe(true);

      unsub();
    });
  });
});
