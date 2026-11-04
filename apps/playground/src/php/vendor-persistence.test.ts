import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { isExcludedFromTracking } from "./trackingExclusions";

describe("Composer Vendor Persistence & Project Isolation", () => {
  const workerPath = path.resolve(__dirname, "./worker-thread.ts");
  const workerContent = fs.readFileSync(workerPath, "utf-8");

  describe("File Tracking Exclusions and Options", () => {
    it("excludes vendor by default when includeVendor is false or omitted", () => {
      expect(isExcludedFromTracking("/workspace/vendor/autoload.php")).toBe(true);
      expect(isExcludedFromTracking("/workspace/vendor/laravel/sanctum/src/Sanctum.php")).toBe(true);
      expect(isExcludedFromTracking("/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Application.php")).toBe(true);
    });

    it("preserves vendor packages when includeVendor is true", () => {
      expect(isExcludedFromTracking("/workspace/vendor/autoload.php", { includeVendor: true })).toBe(false);
      expect(isExcludedFromTracking("/workspace/vendor/laravel/sanctum/src/Sanctum.php", { includeVendor: true })).toBe(false);
      expect(isExcludedFromTracking("/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Application.php", { includeVendor: true })).toBe(false);
    });

    it("continues to exclude caches and non-essential files even when includeVendor is true", () => {
      expect(isExcludedFromTracking("/workspace/.composer/cache/repo.json", { includeVendor: true })).toBe(true);
      expect(isExcludedFromTracking("/workspace/node_modules/vite/package.json", { includeVendor: true })).toBe(true);
      expect(isExcludedFromTracking("/workspace/vendor/some/pkg/.git/config", { includeVendor: true })).toBe(true);
      expect(isExcludedFromTracking("/workspace/vendor/.DS_Store", { includeVendor: true })).toBe(true);
      expect(isExcludedFromTracking("/workspace/storage/logs/laravel.log", { includeVendor: true })).toBe(true);
    });
  });

  describe("worker-thread.ts implementation verification", () => {
    it("defines shouldSkipImportPath with an includeVendor parameter defaulting to false", () => {
      expect(workerContent).toMatch(/function\s+shouldSkipImportPath\s*\(\s*absPath:\s*string,\s*includeVendor:\s*boolean\s*=\s*false\s*\):\s*boolean/);
      expect(workerContent).toContain("return isExcludedFromTracking(absPath, { includeVendor });");
    });

    it("passes shouldIncludeVendor to shouldSkipImportPath in exportOverlayZipBytes", () => {
      expect(workerContent).toContain("if (shouldSkipImportPath(abs, shouldIncludeVendor)) return;");
    });

    it("passes shouldIncludeVendor to shouldSkipImportPath in restoreOverlayFromIdb", () => {
      expect(workerContent).toContain("if (shouldSkipImportPath(abs, shouldIncludeVendor)) continue;");
    });

    it("passes shouldPersistVendor to shouldSkipImportPath in importZip", () => {
      expect(workerContent).toContain("if (shouldSkipImportPath(fullPath, shouldPersistVendor)) continue;");
    });

    it("implements validateDependenciesInstalled checking composer.lock and composer.json", () => {
      expect(workerContent).toContain("function validateDependenciesInstalled(): { complete: boolean; missingPackages: string[] }");
      expect(workerContent).toContain('safeIsFile("/workspace/composer.lock")');
      expect(workerContent).toContain('safeIsFile("/workspace/composer.json")');
    });

    it("returns HTTP 503 from api.request when dependencies are incomplete without injecting dark-blue HTML", () => {
      expect(workerContent).toContain("const depCheck = validateDependenciesInstalled();");
      expect(workerContent).toContain("httpStatusCode: 503");
      expect(workerContent).toContain("503 Service Unavailable: Dependencies missing or incomplete.");
      expect(workerContent).not.toContain("Composer Dependencies Required");
    });

    it("emits dependenciesComplete, missingPackages, and dependenciesInstalledOnce in BootstrapStatus", () => {
      expect(workerContent).toContain("dependenciesComplete: depCheck.complete");
      expect(workerContent).toContain("missingPackages: depCheck.missingPackages");
      expect(workerContent).toContain("dependenciesInstalledOnce: !!dependenciesInstalledOnce");
    });

    it("exposes restoreDependencies for durable local snapshot recovery", () => {
      expect(workerContent).toContain("async function restoreDependencies(snapshotName?: string)");
      expect(workerContent).toContain("restoreDependencies,");
    });

    it("triggers ensureBootstrapped after modifying composer operations", () => {
      expect(workerContent).toContain('await rotatePhpRuntime("composer-package-change");');
      expect(workerContent).toContain("await ensureBootstrapped(ORIGIN, { emitReady: true });");
    });

    it("prevents base rootfs.zip from overwriting persistent vendor and filters stale bootstrap cache", () => {
      expect(workerContent).toContain('options?: { skipVendor?: boolean }');
      expect(workerContent).toContain('if (cleanPath.startsWith("bootstrap/cache/") && cleanPath.endsWith(".php"))');
      expect(workerContent).toContain('if (options?.skipVendor && cleanPath.startsWith("vendor/"))');
      expect(workerContent).toContain("clearLaravelBootstrapCachePhp();");
    });

    it("injects Playground Early Exception Guard into public/index.php to prevent Class 'view' does not exist masking", () => {
      expect(workerContent).toContain("function ensurePlaygroundEarlyExceptionGuard()");
      expect(workerContent).toContain("Playground Early Exception Guard");
      expect(workerContent).toContain("!$app->bound('view')");
      expect(workerContent).toContain("msg.action === \"bootstrap_error\"");
    });
  });

  describe("Dependency Recovery UI & Preview Integration", () => {
    const appPath = path.resolve(__dirname, "../ui/App.tsx");
    const appContent = fs.readFileSync(appPath, "utf-8");

    it("does not render redundant top banner", () => {
      expect(appContent).not.toContain("missingDepsBanner");
    });

    it("renders DependencyRecoveryCard in the preview container when dependencies are unavailable", () => {
      expect(appContent).toContain("<DependencyRecoveryCard");
      expect(appContent).toContain("dependenciesUnavailable");
      expect(appContent).toContain("status.dependenciesComplete === false");
    });

    it("renders PreviewErrorCard without destructive Reset Playground button", () => {
      expect(appContent).toContain("<PreviewErrorCard");
      expect(appContent).not.toContain("Reset Playground");
    });

    it("wires Back to Editor to switch view preserving project state", () => {
      expect(appContent).toContain('onBackToEditor={() => {');
      expect(appContent).toContain('setView("code");');
    });
  });
});

