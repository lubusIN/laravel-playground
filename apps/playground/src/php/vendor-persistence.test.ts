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

    it("returns HTTP 503 from api.request when dependencies are incomplete", () => {
      expect(workerContent).toContain("const depCheck = validateDependenciesInstalled();");
      expect(workerContent).toContain("httpStatusCode: 503");
      expect(workerContent).toContain("Composer Dependencies Required");
    });

    it("emits dependenciesComplete and missingPackages in BootstrapStatus", () => {
      expect(workerContent).toContain("dependenciesComplete: depCheck.complete");
      expect(workerContent).toContain("missingPackages: depCheck.missingPackages");
    });

    it("triggers ensureBootstrapped after modifying composer operations", () => {
      expect(workerContent).toContain('await rotatePhpRuntime("composer-package-change");');
      expect(workerContent).toContain("await ensureBootstrapped(ORIGIN, { emitReady: true });");
    });
  });

  describe("App.tsx banner integration", () => {
    const appPath = path.resolve(__dirname, "../ui/App.tsx");
    const appContent = fs.readFileSync(appPath, "utf-8");

    it("updates missingDepsBanner when status changes", () => {
      expect(appContent).toContain("status.dependenciesComplete === false");
      expect(appContent).toContain("setMissingDepsBanner(true)");
      expect(appContent).toContain("status.dependenciesComplete === true && status.installedLaravel");
      expect(appContent).toContain("setMissingDepsBanner(false)");
    });
  });
});

