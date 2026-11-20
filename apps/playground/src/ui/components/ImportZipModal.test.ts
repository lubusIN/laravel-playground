import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImportZipModal, type ImportZipModalProps } from "./ImportZipModal";
import type { ProjectAnalysis, SetupStep } from "../../setup/types";

describe("ImportZipModal Component", () => {
  const baseSteps: SetupStep[] = [
    { id: "zip_import", label: "Extract project files", status: "completed" },
    { id: "composer_install", label: "Install PHP dependencies (composer)", status: "completed" },
    { id: "env_setup", label: "Configure environment (.env)", status: "completed" },
    { id: "database_setup", label: "Initialize SQLite database", status: "completed" },
    { id: "database_migrate", label: "Run database migrations", status: "completed" },
    { id: "database_seed", label: "Run database seeders", status: "skipped" },
    { id: "npm_install", label: "Install frontend dependencies (npm)", status: "completed" },
    { id: "vite_build", label: "Build frontend assets (vite)", status: "completed" }
  ];

  const baseAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: true,
    hasVendorAutoload: true,
    needsComposerInstall: false,
    hasPackageJson: true,
    hasPackageLock: true,
    hasNodeModules: true,
    needsNpmInstall: false,
    hasBuildScript: true,
    buildScript: "build",
    hasViteConfig: true,
    hasValidBuildManifest: true,
    needsBuild: false,
    hasEnv: true,
    hasEnvExample: true,
    hasAppKey: true,
    dbConnection: "sqlite",
    dbDatabase: "database.sqlite",
    isRemoteDatabase: false,
    hasSqliteDb: true,
    hasExistingDatabase: false,
    hasMigrations: true,
    migrationCount: 5,
    hasSeeders: true,
    availableSeeders: ["DatabaseSeeder", "UserSeeder"],
    isFilament: false,
    needsFilamentAssets: false,
    summary: "Laravel project ready",
    detectedSetupSteps: [],
    fingerprint: { composerJsonHash: "h1", composerLockHash: "h2" }
  };

  const defaultProps: ImportZipModalProps = {
    open: true,
    onClose: vi.fn(),
    initialStage: "completed",
    initialAnalysis: baseAnalysis,
    initialSteps: baseSteps
  };

  it("does not render when open is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(ImportZipModal, {
        ...defaultProps,
        open: false
      })
    );
    expect(html).toBe("");
  });

  describe("Modal Shell and Typography", () => {
    it("preserves modal title and eliminates unnecessary header divider line", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, defaultProps)
      );

      // Modal Title
      expect(html).toContain("Import Laravel Project");

      // Shell styling: rounded-2xl (16px), white bg, no border-b on header
      expect(html).toContain("rounded-2xl");
      expect(html).toContain("bg-white");

      // Verify header container has no border-b
      expect(html).not.toMatch(/px-6 pt-6 pb-2 border-b/);
    });
  });

  describe("Compact Success Summary (Stage: completed)", () => {
    it("renders compact success summary with green check icon and verified description", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, defaultProps)
      );

      // Heading: 16px / 600 / near-black
      expect(html).toContain("Your project is ready!");
      expect(html).toContain("text-[16px]");
      expect(html).toContain("font-semibold");
      expect(html).toContain("text-[#171717]");

      // Green circular check icon: 36px (w-9 h-9)
      expect(html).toContain("h-9 w-9");
      expect(html).toContain("rounded-full bg-emerald-100 text-emerald-600");

      // Verified summary for composer + migrations complete
      expect(html).toContain("Files imported, dependencies installed, and setup completed successfully.");

      // No large full-width green panel
      expect(html).not.toContain("bg-emerald-50/80 p-4 text-emerald-900");
    });

    it("verifies description when only composer completed", () => {
      const partialSteps: SetupStep[] = [
        { id: "zip_import", label: "Extract files", status: "completed" },
        { id: "composer_install", label: "Install dependencies", status: "completed" },
        { id: "database_migrate", label: "Run migrations", status: "skipped" }
      ];

      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialSteps: partialSteps
        })
      );

      expect(html).toContain("Files imported and dependencies installed successfully.");
    });
  });

  describe("Collapsed Setup Details Disclosure", () => {
    it("collapses completed steps into a single line showing verified step count", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, defaultProps)
      );

      // In baseSteps, 7 steps are completed and 1 is skipped
      expect(html).toContain("7 setup steps completed");
      expect(html).toContain("View details");

      // Step checklist details should be collapsed by default
      expect(html).not.toContain("Extract project files");
      expect(html).not.toContain("Install PHP dependencies (composer)");
    });
  });

  describe("Optional Database Seeders Card", () => {
    it("renders separate compact seeder card when project has seeders", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, defaultProps)
      );

      expect(html).toContain("Load sample data");
      expect(html).toContain("Optional database seeders");

      // Neutral outline button with standard 8px radius (rounded-lg) and 13px font
      expect(html).toContain("Run Seeders");
      expect(html).toContain("rounded-lg border border-[#E5E7EB]");
      expect(html).toContain("text-[13px]");

      // Available seeders class list is hidden by default, with toggle available
      expect(html).toContain("View available seeders (2)");
      expect(html).not.toContain("Select seeder class:");
    });

    it("displays 'Sample data loaded' and 'Seed Again' when database seeder has completed", () => {
      const seededSteps: SetupStep[] = baseSteps.map((s) =>
        s.id === "database_seed" ? { ...s, status: "completed" as const } : s
      );

      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialSteps: seededSteps
        })
      );

      expect(html).toContain("Sample data loaded");
      expect(html).toContain("Optional database seeders completed successfully.");
      expect(html).toContain("Seed Again");
    });

    it("does not render seeder card when project has no seeders", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialAnalysis: {
            ...baseAnalysis,
            hasSeeders: false,
            availableSeeders: []
          }
        })
      );

      expect(html).not.toContain("Load sample data");
      expect(html).not.toContain("Run Seeders");
    });
  });

  describe("Filament Guidance Helper", () => {
    it("does not render Filament helper for non-Filament projects", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialAnalysis: {
            ...baseAnalysis,
            isFilament: false
          }
        })
      );

      expect(html).not.toContain("Filament detected");
      expect(html).not.toContain("php artisan make:filament-user");
    });

    it("renders compact contextual helper on neutral gray when Filament is detected", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialAnalysis: {
            ...baseAnalysis,
            isFilament: true
          }
        })
      );

      expect(html).toContain("Filament detected");
      expect(html).toContain("php artisan make:filament-user");
      expect(html).toContain("bg-[#F9FAFB]");
      expect(html).toContain("border-[#E5E7EB]");
    });
  });

  describe("Primary Action Button (Open Playground)", () => {
    it("renders primary button with standard Laravel red, 38px height, 8px radius, and right arrow", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, defaultProps)
      );

      expect(html).toContain("Open Playground");

      // Brand red styling, height 38px, rounded-lg (8px), font 13px / 600
      expect(html).toContain("bg-[#EF3028]");
      expect(html).toContain("hover:bg-[#DC2626]");
      expect(html).toContain("h-[38px]");
      expect(html).toContain("px-4");
      expect(html).toContain("rounded-lg");
      expect(html).toContain("text-[13px]");
      expect(html).toContain("font-semibold");

      // Replaces old green button
      expect(html).not.toContain("bg-emerald-600");
    });
  });

  describe("In-Progress and Failure States Preservation", () => {
    it("preserves running view with spinner and full steps checklist when stage is 'running'", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "running"
        })
      );

      // Running view elements
      expect(html).toContain("Setting up project…");
      expect(html).toContain("animate-spin");

      // Full steps list is fully visible in running stage
      expect(html).toContain("Extract project files");
      expect(html).toContain("Composer dependencies installed");
      expect(html).toContain("Configure environment (.env)");

      // Success view elements must not be present
      expect(html).not.toContain("Your project is ready!");
      expect(html).not.toContain("7 setup steps completed");
    });

    it("preserves failure view with retry actions and error details when stage is 'failed'", () => {
      const failedSteps: SetupStep[] = [
        ...baseSteps.slice(0, 4),
        { id: "database_migrate", label: "Run database migrations", status: "failed", error: "Migration error" }
      ];

      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "failed",
          initialSteps: failedSteps
        })
      );

      expect(html).toContain("Database migration failed");
      expect(html).toContain("Retry Migration");
      expect(html).toContain("View Logs");

      // Never show success state on failure
      expect(html).not.toContain("Your project is ready!");
    });
  });

  describe("Regression: Import & Set Up button responsiveness and isolation", () => {
    it("ensures 'Import & Set Up' button in 'select' stage is NOT disabled and has brand red styling", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "select"
        })
      );

      // Button must exist
      expect(html).toContain("Import &amp; Set Up");
      expect(html).toContain('data-testid="import-and-setup-button"');

      // Regression: Must NOT be disabled or have cursor-not-allowed
      expect(html).not.toContain('disabled="" class="rounded-lg border border-slate-200 bg-slate-100 px-5 py-2 text-xs font-semibold text-slate-400 cursor-not-allowed');
      expect(html).toContain("bg-[#ff2d20]");
      expect(html).toContain("text-white");
    });

    it("ensures 'Import & Set Up' button in 'ready' stage is enabled with testid", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "ready",
          initialFile: new File(["dummy"], "project.zip", { type: "application/zip" })
        })
      );

      expect(html).toContain("Import &amp; Set Up");
      expect(html).toContain('data-testid="import-and-setup-button"');
      expect(html).toContain("bg-[#ff2d20]");
      expect(html).toContain("text-white");
    });

    it("ensures 'Cancel Setup' button is present during 'running' stage", () => {
      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "running"
        })
      );

      expect(html).toContain('data-testid="cancel-setup-button"');
      expect(html).toContain("Cancel Setup");
    });

    it("ensures 'Open Playground' and 'Retry Step' are present during 'failed' stage", () => {
      const failedSteps: SetupStep[] = [
        ...baseSteps.slice(0, 4),
        { id: "database_migrate", label: "Run database migrations", status: "failed", error: "Migration error" }
      ];

      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "failed",
          initialSteps: failedSteps
        })
      );

      expect(html).toContain("Open Playground");
      expect(html).toContain("Retry Migration");
    });

    it("displays a concise failure summary and View Logs action when Composer install fails", () => {
      const rawComposerError = `Loading composer repositories with package information
Updating dependencies
Your requirements could not be resolved to an installable set of packages.

  Problem 1
    - filament/support v5.8.4 requires ext-intl * -> it is missing from your system. Install or enable PHP's intl extension.
    - Root composer.json requires filament/filament ^5.0 -> satisfiable by filament/filament[v5.0.0].`;

      const composerFailedSteps: SetupStep[] = [
        { id: "zip_import", label: "Extract project files", status: "completed" },
        {
          id: "composer_install",
          label: "Install PHP dependencies (composer)",
          status: "failed",
          error: rawComposerError
        }
      ];

      const html = renderToStaticMarkup(
        React.createElement(ImportZipModal, {
          ...defaultProps,
          initialStage: "failed",
          initialSteps: composerFailedSteps,
          error: rawComposerError
        })
      );

      // Verify concise failure title is displayed in banner and step list
      expect(html).toContain("Missing PHP Extension: ext-intl");
      // Verify View Logs button is rendered in the failure banner
      expect(html).toContain('data-testid="view-logs-header-button"');
      expect(html).toContain("View Logs");
      // Verify the entire multi-line Problem 1 block is NOT repeated as the header text
      expect(html).not.toContain("Setup incomplete");
    });
  });
});
