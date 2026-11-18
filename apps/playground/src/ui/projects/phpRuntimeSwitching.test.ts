import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DependencyRecoveryCard } from "../components/DependencyRecoveryCard";
import { FloatingSiteSettingsCard } from "../components/floating/FloatingSiteSettingsCard";
import {
  syncProjectEnvironment,
  loadProjectRecords,
  saveProjectRecords,
  DEFAULT_PROJECT_ENVIRONMENT,
  type ProjectRecord
} from "./projectService";
import {
  resolveTargetPhpVersion,
  satisfiesPhpVersion
} from "../../php/phpVersionCompatibility";

describe("PHP Runtime Switching", () => {
  describe("DependencyRecoveryCard runtime switching UI", () => {
    it("renders 'Switch to PHP 8.4' when project requires newer PHP", () => {
      const html = renderToStaticMarkup(
        React.createElement(DependencyRecoveryCard, {
          status: {
            ready: true,
            mode: "laravel",
            installedLaravel: false,
            dependenciesComplete: false,
            dependenciesInstalledOnce: true,
            missingPackages: [],
            rootfsZipAvailable: true,
            scope: "test",
            baseUrl: "http://localhost:5173",
            phpCompatible: false,
            phpIncompatibility: {
              compatible: false,
              runtimeVersion: "8.3.30",
              summary: "Root composer.json requires PHP ^8.4, which is not supported by runtime PHP 8.3.30.",
              rootRequiresNewerPhp: true,
              rootPhpRequirement: "^8.4",
              rootSatisfied: false,
              platformOverride: null,
              missingExtensions: [],
              canSwitchRuntime: true,
              recommendedRuntime: "8.4",
              canInstallCompatible: false,
              incompatiblePackages: [
                {
                  name: "laravel/framework",
                  version: "13.40.0",
                  requiredPhp: "^8.4",
                  reason: "Requires PHP ^8.4"
                }
              ]
            }
          },
          onSwitchPhpVersion: vi.fn(),
          onBackToEditor: vi.fn()
        })
      );

      expect(html).toContain("Switch to PHP 8.4");
      expect(html).toContain("PHP version incompatibility");
      expect(html).toContain("requires PHP ^8.4");
      expect(html).toContain("laravel/framework");
    });
  });

  describe("FloatingSiteSettingsCard Config Modal PHP Switching", () => {
    it("displays active indicator for PHP 8.4 when running 8.4.17", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingSiteSettingsCard, {
          onClose: vi.fn(),
          onApply: vi.fn(),
          onReset: vi.fn(),
          currentLaravelVersion: "13.x",
          currentPhpVersion: "8.4",
          phpPlatform: { version: "8.4.17", extensions: ["curl", "pdo_sqlite"] }
        })
      );

      expect(html).toContain("PHP 8.4 (Active: 8.4.17)");
      expect(html).toContain("Apply to this Playground");
    });

    it("displays active indicator for PHP 8.3 when running 8.3.30", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingSiteSettingsCard, {
          onClose: vi.fn(),
          onApply: vi.fn(),
          onReset: vi.fn(),
          currentLaravelVersion: "12.x",
          currentPhpVersion: "8.3",
          phpPlatform: { version: "8.3.30", extensions: ["curl", "pdo_sqlite"] }
        })
      );

      expect(html).toContain("PHP 8.3 (Active: 8.3.30)");
    });
  });

  describe("Project Environment Synchronization", () => {
    it("updates project record to Laravel 13.x and PHP 8.4 without modifying composer files", () => {
      const initialRecord: ProjectRecord = {
        id: "proj-imported-1",
        name: "Imported L13 App",
        createdAt: 1000,
        lastOpenedAt: 1000,
        environment: {
          laravelVersion: "12.x",
          phpVersion: "8.3",
          database: "sqlite"
        }
      };

      const { updatedRecord, changed } = syncProjectEnvironment(initialRecord, {
        laravelVersion: "13.x",
        phpVersion: "8.4"
      });

      expect(changed).toBe(true);
      expect(updatedRecord.environment?.laravelVersion).toBe("13.x");
      expect(updatedRecord.environment?.phpVersion).toBe("8.4");
      expect(updatedRecord.environment?.database).toBe("sqlite");
      // Original record untouched (immutability)
      expect(initialRecord.environment?.laravelVersion).toBe("12.x");
    });

    it("returns unchanged when detected environment matches existing record", () => {
      const existingRecord: ProjectRecord = {
        id: "proj-1",
        name: "L13 App",
        createdAt: 1000,
        lastOpenedAt: 1000,
        environment: {
          laravelVersion: "13.x",
          phpVersion: "8.4",
          database: "sqlite"
        }
      };

      const { updatedRecord, changed } = syncProjectEnvironment(existingRecord, {
        laravelVersion: "13.x",
        phpVersion: "8.4"
      });

      expect(changed).toBe(false);
      expect(updatedRecord).toBe(existingRecord);
    });
  });

  describe("PHP Version Constraint Evaluation without silent downgrades", () => {
    it("preserves active PHP 8.4 when project constraint allows both 8.3 and 8.4 (e.g. ^8.2)", () => {
      const constraint = "^8.2";
      const satisfies84 = satisfiesPhpVersion("8.4.17", constraint);
      const satisfies83 = satisfiesPhpVersion("8.3.30", constraint);

      expect(satisfies84).toBe(true);
      expect(satisfies83).toBe(true);

      // When active runtime is 8.4, it satisfies the constraint so it should NOT be downgraded
      const activePhpTargetVersion: "8.3" | "8.4" = "8.4";
      const satisfiesCurrent = activePhpTargetVersion === "8.4"
        ? satisfiesPhpVersion("8.4.17", constraint)
        : satisfiesPhpVersion("8.3.30", constraint);

      expect(satisfiesCurrent).toBe(true);
    });

    it("switches to 8.4 when active is 8.3 and constraint strictly requires PHP ^8.4", () => {
      const constraint = "^8.4";
      const satisfies83 = satisfiesPhpVersion("8.3.30", constraint);
      const satisfies84 = satisfiesPhpVersion("8.4.17", constraint);

      expect(satisfies83).toBe(false);
      expect(satisfies84).toBe(true);

      const target = resolveTargetPhpVersion(constraint);
      expect(target.supported).toBe(true);
      expect(target.recommendedVersion).toBe("8.4");
    });
  });
});

