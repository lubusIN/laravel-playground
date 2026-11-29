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
      expect(workerContent).toContain("restoreDependencies: name => runWorkspaceCommand(() => restoreDependencies(name))");
    });

    it("triggers ensureBootstrapped after modifying composer operations", () => {
      expect(workerContent).toContain('await rotatePhpRuntime("composer-package-change");');
      expect(workerContent).toContain("await ensureBootstrapped(ORIGIN, { emitReady: true });");
    });

    it("prevents base rootfs.zip from overwriting persistent vendor and filters stale bootstrap cache", () => {
      expect(workerContent).toContain('options?: { skipVendor?: boolean }');
      expect(workerContent).toContain('if (path.startsWith("bootstrap/cache/") && path.endsWith(".php")) return false;');
      expect(workerContent).toContain('if (options?.skipVendor && path.startsWith("vendor/")) return false;');
      expect(workerContent).toContain("clearLaravelBootstrapCachePhp();");
    });

    it("injects Playground Early Exception Guard into public/index.php to prevent Class 'view' does not exist masking", () => {
      expect(workerContent).toContain("function ensurePlaygroundEarlyExceptionGuard()");
      expect(workerContent).toContain("Playground Early Exception Guard");
      expect(workerContent).toContain("!$app->bound('view')");
      expect(workerContent).toContain("msg.action === \"bootstrap_error\"");
    });

    it("handles metapackages, custom install paths, and preserves phpVersion across settings updates", () => {
      // Metapackages must be skipped when validating packages on disk
      expect(workerContent).toContain('if (p.type === "metapackage") continue;');
      expect(workerContent).toContain('if (inst?.type === "metapackage")');

      // Uses effectiveRuntimeVersion based on activePhpTargetVersion
      expect(workerContent).toContain("const effectiveRuntimeVersion = cachedRuntimePhpVersion || (activePhpTargetVersion === \"8.4\" ? \"8.4.17\" : \"8.3.30\");");

      // IDB settings updates in setPersistVendor and setMemoryLimit preserve phpVersion
      expect(workerContent).toContain("phpVersion: activePhpTargetVersion,");

      // Guards against duplicate concurrent restoreDependencies operations
      expect(workerContent).toContain("let isRestoringDependencies = false;");
      expect(workerContent).toContain("if (isRestoringDependencies)");

      // Ensures runComposer prevents premature auto-restore
      expect(workerContent).toContain("await ensureBootstrapped(ORIGIN, { emitReady: true, skipAutoRestore: true });");

      // Checks active filesystem first before failing restoration
      expect(workerContent).toContain("const currentCheck: any = validateDependenciesInstalled();");
      expect(workerContent).toContain("if (currentCheck.complete) {");
      expect(workerContent).toContain("if (finalCheck.phpCompatible === false && finalCheck.phpIncompatibility)");
      expect(workerContent).toContain("if (finalCheck.missingPackages && finalCheck.missingPackages.length > 0)");
      expect(workerContent).toContain("No local snapshot found with complete dependencies.");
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

    it("refreshes status on terminal command completion and preview reload to eliminate stale status", () => {
      // Terminal onReloadPreview re-fetches getStatus to clear stale status after composer install
      expect(appContent).toContain("const freshStatus = await api.getStatus();");
      expect(appContent).toContain("setStatus(freshStatus);");
    });

    it("renders PreviewErrorCard without destructive Reset Playground button", () => {
      expect(appContent).toContain("<PreviewErrorCard");
      expect(appContent).not.toContain("Reset Playground");
    });

    it("wires Back to Editor to switch view preserving project state", () => {
      expect(appContent).toContain('onBackToEditor={() => {');
      expect(appContent).toContain('setView("code");');
    });

    it("passes projectId and onOpenFile to FloatingTerminalCard in App.tsx", () => {
      expect(appContent).toContain('projectId={activeProjectId || "default"}');
      expect(appContent).toContain('onOpenFile={(p, l) => openFile(p, l ? { lineNumber: l } : undefined).catch(() => {})}');
    });
  });

  describe("Laravel Framework Freshness & Prevention of Stale Snapshot Overwrite", () => {
    const termPath = path.resolve(__dirname, "../ui/components/Terminal.tsx");
    const termContent = fs.readFileSync(termPath, "utf-8");

    it("validates installed package major versions against locked versions in validateDependenciesInstalled", () => {
      expect(workerContent).toContain("const lockedMajor = p.version.replace(/^v/i, \"\").split(\".\")[0];");
      expect(workerContent).toContain("const installedMajor = inst.version.replace(/^v/i, \"\").split(\".\")[0];");
      expect(workerContent).toContain("version mismatch: locked");
    });

    it("verifies Middleware class contains preventRequestForgery when Laravel 13 is expected", () => {
      expect(workerContent).toContain("isL13Expected");
      expect(workerContent).toContain("preventRequestForgery");
      expect(workerContent).toContain("outdated Middleware class missing preventRequestForgery");
    });

    it("filters out outdated snapshot candidates during restoreDependencies before unpacking vendor", () => {
      expect(workerContent).toContain('candMajor && lockedLaravelMajor && candMajor !== lockedLaravelMajor');
      expect(workerContent).toContain('Skipping snapshot candidate');
      expect(workerContent).toContain('missing preventRequestForgery for Laravel 13');
    });

    it("synchronizes current named project snapshot on successful composer modification", () => {
      expect(workerContent).toContain("if (currentProjectSnapshotName)");
      expect(workerContent).toContain("await saveSnapshot(currentProjectSnapshotName, { includeVendor: true });");
    });

    it("reattaches PHP bridge and recreates request handler on runtime rotation", () => {
      expect(workerContent).toContain("requestHandler = createRequestHandler();");
      expect(workerContent).toContain("registerPhpBridge(php);");
    });

    it("self-heals stale Middleware class in preview by detecting preventRequestForgery and rotating runtime", () => {
      expect(workerContent).toContain("function responseIndicatesUndefinedMethodPreventRequestForgery(res: any)");
      expect(workerContent).toContain('await rotatePhpRuntime("stale-middleware-method");');
    });

    it("keeps Composer dependency and snapshot persistence inside the owning worker operation", () => {
      const terminalComposer = termContent.slice(termContent.indexOf("async function runComposerCmd"), termContent.indexOf("async function runNode"));
      expect(terminalComposer).toContain("await api.runComposer(args)");
      expect(terminalComposer).not.toMatch(/api\.(saveSnapshot|saveProjectDependencies)\b/);
      expect(workerContent).toContain("await saveSnapshot(currentProjectSnapshotName, { includeVendor: true });");
    });
  });
});

