import { describe, expect, it, vi } from "vitest";
import React from "react";
import fs from "fs";
import path from "path";
import { ChangesModal, type ChangesModalProps } from "./ChangesModal";
import { isExcludedFromTracking, normalizeTrackedPath } from "../../php/trackingExclusions";

describe("ChangesModal component & Tracking Exclusions", () => {
  const baseProps: ChangesModalProps = {
    open: true,
    loading: false,
    busy: false,
    error: null,
    changes: {
      baselineReady: true,
      added: ["/workspace/app/Models/Member.php"],
      modified: ["/workspace/routes/web.php"],
      deleted: ["/workspace/resources/views/old.blade.php"]
    },
    onClose: vi.fn(),
    onOpenFile: vi.fn(),
    onFetchDiff: vi.fn().mockResolvedValue({ baseline: "original text", current: "modified text" }),
    onRevertPaths: vi.fn(),
    onRevertAll: vi.fn()
  };

  describe("Centralized tracking exclusion policy", () => {
    it("normalizes paths correctly across various formats", () => {
      expect(normalizeTrackedPath("/workspace/.composer/cache/files/foo.zip")).toBe(
        ".composer/cache/files/foo.zip"
      );
      expect(normalizeTrackedPath("./.composer/cache/files/foo.zip")).toBe(
        ".composer/cache/files/foo.zip"
      );
      expect(normalizeTrackedPath("workspace/app/Services/../Models/User.php")).toBe(
        "app/Models/User.php"
      );
      expect(normalizeTrackedPath("app/Services/ComposerCacheService.php")).toBe(
        "app/Services/ComposerCacheService.php"
      );
    });

    it("excludes machine-generated Composer cache and internal files", () => {
      expect(isExcludedFromTracking("/workspace/.composer/cache/files/anourvalar/eloquent-serialize/1.0.zip")).toBe(true);
      expect(isExcludedFromTracking(".composer/cache/files/bezhanSalleh/filament-plugin-essentials/1.0.zip")).toBe(true);
      expect(isExcludedFromTracking("./.composer/cache/repo/https---repo.packagist.org/packages.json")).toBe(true);
      expect(isExcludedFromTracking("/workspace/.composer/config.json")).toBe(true);
    });

    it("excludes runtime dependencies, caches, and build outputs", () => {
      expect(isExcludedFromTracking("/workspace/node_modules/vite/package.json")).toBe(true);
      expect(isExcludedFromTracking("vendor/laravel/framework/composer.json")).toBe(true);
      expect(isExcludedFromTracking("vendor/laravel/framework/composer.json", { includeVendor: true })).toBe(false);
      expect(isExcludedFromTracking(".git/config")).toBe(true);
      expect(isExcludedFromTracking("storage/logs/laravel.log")).toBe(true);
      expect(isExcludedFromTracking("storage/framework/cache/data/ab/cd/foo")).toBe(true);
      expect(isExcludedFromTracking("storage/framework/sessions/12345")).toBe(true);
      expect(isExcludedFromTracking("storage/framework/views/compiled.blade.php")).toBe(true);
      expect(isExcludedFromTracking("bootstrap/cache/config.php")).toBe(true);
      expect(isExcludedFromTracking("public/build/manifest.json")).toBe(true);
      expect(isExcludedFromTracking("public/build/assets/app-123.js")).toBe(true);
      expect(isExcludedFromTracking("public/__tools__/adminer.php")).toBe(true);
      expect(isExcludedFromTracking("database/database.sqlite")).toBe(true);
      expect(isExcludedFromTracking("database/database.sqlite-wal")).toBe(true);
      expect(isExcludedFromTracking(".playground_bootstrapped")).toBe(true);
      expect(isExcludedFromTracking(".cache/npm/foo")).toBe(true);
      expect(isExcludedFromTracking(".DS_Store")).toBe(true);
      expect(isExcludedFromTracking("__MACOSX/._app")).toBe(true);
    });

    it("preserves genuine project source files and configuration", () => {
      // Must NOT exclude user-authored files with substring similarity
      expect(isExcludedFromTracking("app/Services/ComposerCacheService.php")).toBe(false);
      expect(isExcludedFromTracking("app/Models/Member.php")).toBe(false);
      expect(isExcludedFromTracking("routes/web.php")).toBe(false);
      expect(isExcludedFromTracking("resources/views/welcome.blade.php")).toBe(false);
      expect(isExcludedFromTracking("config/app.php")).toBe(false);
      expect(isExcludedFromTracking("database/migrations/2024_01_01_000000_create_users_table.php")).toBe(false);
      expect(isExcludedFromTracking("database/seeders/DatabaseSeeder.php")).toBe(false);
      expect(isExcludedFromTracking("tests/Feature/ExampleTest.php")).toBe(false);

      // Must NOT exclude lockfiles and environment configs
      expect(isExcludedFromTracking(".env")).toBe(false);
      expect(isExcludedFromTracking(".env.example")).toBe(false);
      expect(isExcludedFromTracking(".gitignore")).toBe(false);
      expect(isExcludedFromTracking("composer.json")).toBe(false);
      expect(isExcludedFromTracking("composer.lock")).toBe(false);
      expect(isExcludedFromTracking("package.json")).toBe(false);
      expect(isExcludedFromTracking("package-lock.json")).toBe(false);
      expect(isExcludedFromTracking("vite.config.ts")).toBe(false);
      expect(isExcludedFromTracking("artisan")).toBe(false);

      // Must NOT exclude the workspace root container itself
      expect(isExcludedFromTracking("/workspace")).toBe(false);
      expect(isExcludedFromTracking("/workspace/")).toBe(false);
      expect(isExcludedFromTracking("workspace")).toBe(false);
      expect(isExcludedFromTracking("")).toBe(false);
      expect(isExcludedFromTracking("/")).toBe(false);
    });
  });

  describe("ChangesModal component rendering & compact filters", () => {
    it("creates React element with appropriate props when open", () => {
      const el = React.createElement(ChangesModal, baseProps);
      expect(el).toBeTruthy();
      expect(el.props.open).toBe(true);
      expect(el.props.changes?.added).toHaveLength(1);
      expect(el.props.changes?.modified).toHaveLength(1);
      expect(el.props.changes?.deleted).toHaveLength(1);
    });

    it("creates React element with appropriate props when closed", () => {
      const el = React.createElement(ChangesModal, { ...baseProps, open: false });
      expect(el).toBeTruthy();
      expect(el.props.open).toBe(false);
    });

    it("handles empty changes state props", () => {
      const el = React.createElement(ChangesModal, {
        ...baseProps,
        changes: { baselineReady: true, added: [], modified: [], deleted: [] }
      });
      expect(el.props.changes?.added).toHaveLength(0);
      expect(el.props.changes?.modified).toHaveLength(0);
      expect(el.props.changes?.deleted).toHaveLength(0);
    });

    it("verifies single-row compact search and filter layout in ChangesModal.tsx", () => {
      const filePath = path.resolve(__dirname, "./ChangesModal.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Header must say "Changes"
      expect(content).toContain("<ModalTitle>Changes</ModalTitle>");

      // Compact layout: search and filters in one responsive row
      expect(content).toContain("flex flex-wrap items-center gap-2.5 sm:flex-nowrap");
      expect(content).toContain("relative min-w-0 flex-1");
      expect(content).toContain("flex shrink-0 items-center gap-1.5");
      expect(content).toContain("h-[34px]");

      // Active filter styling: black background with white text
      expect(content).toContain("statusFilter === \"all\"");
      expect(content).toContain("bg-[#171717] text-white");
      expect(content).toContain("bg-[#F6F6F6] text-[#525252]");

      // Clean empty state per specification
      expect(content).toContain("No changes");
      expect(content).toContain("Your project files are up to date.");

      // Status badges
      expect(content).toContain("Added");
      expect(content).toContain("Modified");
      expect(content).toContain("Deleted");

      // Integrated diff support
      expect(content).toContain("Side by Side");
      expect(content).toContain("Inline");
      expect(content).toContain("DiffEditor");
      expect(content).toContain("← Prev");
      expect(content).toContain("Next →");
      expect(content).toContain("Revert File");

      // Exclusion filtering on changes items
      expect(content).toContain("isExcludedFromTracking");

      // Revert All confirmation
      expect(content).toContain("Revert All");
      expect(content).toContain("Revert all");
    });

    it("verifies worker-thread.ts uses centralized exclusions and prunes directories", () => {
      const workerPath = path.resolve(__dirname, "../../php/worker-thread.ts");
      const content = fs.readFileSync(workerPath, "utf-8");

      // shouldSkipBaselinePath must delegate to isExcludedFromTracking
      expect(content).toContain("isExcludedFromTracking(absPath, { includeVendor })");

      // Directory traversal pruning
      expect(content).toContain("if (abs !== WORKSPACE_ROOT && shouldSkipBaselinePath(abs, options.includeVendor)) return;");

      // Baseline deletion check safety for legacy projects
      expect(content).toContain("if (shouldSkipBaselinePath(abs, includeVendor)) continue;");

      // Revert protection: never delete/revert excluded files
      expect(content).toContain("if (shouldSkipBaselinePath(abs, includeVendor)) {");
      expect(content).toContain("if (shouldSkipBaselinePath(f, includeVendor)) continue;");
    });

    it("verifies App.tsx filters file change events and protects revert operations", () => {
      const appPath = path.resolve(__dirname, "../App.tsx");
      const content = fs.readFileSync(appPath, "utf-8");

      // App must check isExcludedFromTracking on file events
      expect(content).toContain("if (change.path && isExcludedFromTracking(change.path)) return;");

      // Revert protection in App.tsx
      expect(content).toContain("const eligiblePaths = paths.filter((p) => !isExcludedFromTracking(p));");

      // ChangesModal rendered with onFetchDiff
      expect(content).toContain("onFetchDiff=");
      expect(content).toContain("api.getDiffTexts(p)");
      expect(content).not.toContain("<DiffModal");
    });
  });
});
