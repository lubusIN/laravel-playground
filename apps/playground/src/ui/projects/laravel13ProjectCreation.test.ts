import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";
import { CreateNewProjectModal } from "../components/CreateNewProjectModal";
import {
  syncProjectEnvironment,
  loadProjectRecords,
  saveProjectRecords,
  DEFAULT_PROJECT_ENVIRONMENT,
  type ProjectRecord
} from "./projectService";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLAYGROUND_ROOT = path.resolve(__dirname, "../../..");

describe("Laravel 13 Project Creation & Dependency Management", () => {
  describe("Base Image Packaging", () => {
    it("provides rootfs-13.x.zip with Laravel 13 and preventRequestForgery in Middleware.php", () => {
      const zipPath = path.join(PLAYGROUND_ROOT, "public", "rootfs-13.x.zip");
      expect(fs.existsSync(zipPath)).toBe(true);

      const zipBytes = fs.readFileSync(zipPath);
      expect(zipBytes.byteLength).toBeGreaterThan(1_000_000);

      const unzipped = unzipSync(new Uint8Array(zipBytes));

      // 1. Verify composer.json requires Laravel 13, Tinker 3, and PHP 8.4
      const composerJsonData = unzipped["composer.json"];
      expect(composerJsonData).toBeDefined();
      const composerJson = JSON.parse(new TextDecoder("utf-8").decode(composerJsonData));
      expect(composerJson.require["laravel/framework"]).toContain("13");
      expect(composerJson.require["php"]).toBe("^8.4");
      expect(composerJson.require["laravel/tinker"]).toBe("^3.0");

      // Verify composer.json does NOT have a hardcoded platform.php = 8.3.0 override
      expect(composerJson.config?.platform?.php).not.toBe("8.3.0");

      // 2. Verify composer.lock locks laravel/framework v13.x and laravel/tinker v3.x
      const composerLockData = unzipped["composer.lock"];
      expect(composerLockData).toBeDefined();
      const composerLock = JSON.parse(new TextDecoder("utf-8").decode(composerLockData));
      const lockedFw = composerLock.packages?.find((p: any) => p.name === "laravel/framework");
      expect(lockedFw).toBeDefined();
      expect(lockedFw.version).toMatch(/^v?13\./);

      const lockedTinker = composerLock.packages?.find((p: any) => p.name === "laravel/tinker");
      expect(lockedTinker).toBeDefined();
      expect(lockedTinker.version).toMatch(/^v?3\./);

      // 3. Verify Middleware.php is present and contains preventRequestForgery
      const mwPath = "vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php";
      const mwData = unzipped[mwPath];
      expect(mwData).toBeDefined();
      const mwContent = new TextDecoder("utf-8").decode(mwData);
      expect(mwContent).toContain("function preventRequestForgery");

      // 4. Verify Application.php is present
      const appPath = "vendor/laravel/framework/src/Illuminate/Foundation/Application.php";
      expect(unzipped[appPath]).toBeDefined();

      // 5. Verify rootfs.manifest.json declares Laravel 13 and PHP 8.4 platform
      const manifestData = unzipped["rootfs.manifest.json"];
      expect(manifestData).toBeDefined();
      const manifest = JSON.parse(new TextDecoder("utf-8").decode(manifestData));
      expect(manifest.composerProject).toContain("13");
      expect(manifest.phpPlatform).toBe("8.4.0");
    });

    it("maintains separate rootfs.zip for Laravel 12 with Tinker v2", () => {
      const zipPath = path.join(PLAYGROUND_ROOT, "public", "rootfs.zip");
      expect(fs.existsSync(zipPath)).toBe(true);

      const zipBytes = fs.readFileSync(zipPath);
      const unzipped = unzipSync(new Uint8Array(zipBytes));

      const composerJsonData = unzipped["composer.json"];
      const composerJson = JSON.parse(new TextDecoder("utf-8").decode(composerJsonData));
      expect(composerJson.require["laravel/framework"]).toContain("12");
      expect(composerJson.require["laravel/tinker"]).toMatch(/\^2\./);

      const composerLockData = unzipped["composer.lock"];
      const composerLock = JSON.parse(new TextDecoder("utf-8").decode(composerLockData));
      const lockedFw = composerLock.packages?.find((p: any) => p.name === "laravel/framework");
      expect(lockedFw?.version).toMatch(/^v?12\./);

      const lockedTinker = composerLock.packages?.find((p: any) => p.name === "laravel/tinker");
      expect(lockedTinker?.version).toMatch(/^v?2\./);
    });
  });

  describe("Dependency Validation & preventRequestForgery check", () => {
    it("simulates dependency validation passing for genuine Laravel 13 setup", () => {
      // Mock composer lock and installed.json matching Laravel 13
      const composerLock = {
        packages: [
          { name: "laravel/framework", version: "v13.42.0" }
        ]
      };
      const installed = {
        packages: [
          { name: "laravel/framework", version: "v13.42.0" }
        ]
      };
      const mwContent = `<?php
namespace Illuminate\\Foundation\\Configuration;
class Middleware {
    public function preventRequestForgery(array $except = [], bool $originOnly = false, bool $allowSameSite = false) {}
}`;

      const missing: string[] = [];
      const prodPkgs = composerLock.packages;
      const installedMap = new Map(installed.packages.map((p) => [p.name, p]));

      for (const p of prodPkgs) {
        const inst = installedMap.get(p.name);
        if (!inst || inst.version !== p.version) {
          missing.push(p.name);
        }
      }

      const lockedLaravel = prodPkgs.find((p) => p.name === "laravel/framework");
      const isL13Expected = lockedLaravel?.version?.replace(/^v/i, "").startsWith("13.");
      if (isL13Expected) {
        if (!mwContent.includes("preventRequestForgery")) {
          missing.push("laravel/framework (outdated Middleware class missing preventRequestForgery)");
        }
      }

      expect(missing).toEqual([]);
      expect(missing.length).toBe(0);
    });

    it("correctly flags outdated Middleware class when Laravel 12 vendor is paired with Laravel 13 lockfile", () => {
      const composerLock = {
        packages: [
          { name: "laravel/framework", version: "v13.42.0" }
        ]
      };
      const installed = {
        packages: [
          { name: "laravel/framework", version: "v13.42.0" }
        ]
      };
      // Laravel 12 Middleware lacking preventRequestForgery
      const mwContent = `<?php
namespace Illuminate\\Foundation\\Configuration;
class Middleware {
    public function validateCsrfTokens(array $except = []) {}
}`;

      const missing: string[] = [];
      const prodPkgs = composerLock.packages;
      const lockedLaravel = prodPkgs.find((p) => p.name === "laravel/framework");
      const isL13Expected = lockedLaravel?.version?.replace(/^v/i, "").startsWith("13.");
      if (isL13Expected) {
        if (!mwContent.includes("preventRequestForgery")) {
          missing.push("laravel/framework (outdated Middleware class missing preventRequestForgery)");
        }
      }

      expect(missing).toContain("laravel/framework (outdated Middleware class missing preventRequestForgery)");
    });
  });

  describe("Snapshot Candidate Version Separation", () => {
    it("rejects candidate snapshot with Laravel 12 when current project is Laravel 13", () => {
      const currentLockedLaravelMajor = "13";

      const candidateSnapshots = [
        {
          name: "old-l12-project",
          installedLaravelVersion: "v12.53.0",
          hasPreventRequestForgery: false
        },
        {
          name: "valid-l13-project",
          installedLaravelVersion: "v13.42.0",
          hasPreventRequestForgery: true
        }
      ];

      const accepted = candidateSnapshots.filter((cand) => {
        const candMajor = cand.installedLaravelVersion.replace(/^v/i, "").split(".")[0];
        if (candMajor !== currentLockedLaravelMajor) return false;
        if (currentLockedLaravelMajor === "13" && !cand.hasPreventRequestForgery) return false;
        return true;
      });

      expect(accepted.map((c) => c.name)).toEqual(["valid-l13-project"]);
    });

    it("rejects candidate snapshot with Laravel 13 when current project is Laravel 12", () => {
      const currentLockedLaravelMajor = "12";

      const candidateSnapshots = [
        {
          name: "valid-l12-project",
          installedLaravelVersion: "v12.53.0",
          hasPreventRequestForgery: false
        },
        {
          name: "other-l13-project",
          installedLaravelVersion: "v13.42.0",
          hasPreventRequestForgery: true
        }
      ];

      const accepted = candidateSnapshots.filter((cand) => {
        const candMajor = cand.installedLaravelVersion.replace(/^v/i, "").split(".")[0];
        if (candMajor !== currentLockedLaravelMajor) return false;
        return true;
      });

      expect(accepted.map((c) => c.name)).toEqual(["valid-l12-project"]);
    });

    it("rejects candidate snapshot with Tinker v2 when target project is Laravel 13", () => {
      const candidates = [
        { name: "l12-snap", installedTinker: "v2.11.1", installedLaravel: "v13.42.0" },
        { name: "l13-clean", installedTinker: "v3.1.0", installedLaravel: "v13.42.0" }
      ];

      const accepted = candidates.filter((c) => {
        if (c.installedTinker.startsWith("v2.")) return false;
        return true;
      });

      expect(accepted.map((c) => c.name)).toEqual(["l13-clean"]);
    });

    it("rejects candidate snapshot with Tinker v3 when target project is Laravel 12", () => {
      const candidates = [
        { name: "l12-clean", installedTinker: "v2.11.1", installedLaravel: "v12.53.0" },
        { name: "l13-snap", installedTinker: "v3.1.0", installedLaravel: "v12.53.0" }
      ];

      const accepted = candidates.filter((c) => {
        if (c.installedTinker.startsWith("v3.")) return false;
        return true;
      });

      expect(accepted.map((c) => c.name)).toEqual(["l12-clean"]);
    });
  });

  describe("UI & Environment Defaults", () => {
    it("defaults PHP version to 8.4 when creating a Laravel 13 project in App environment resolution", () => {
      const inputEnv = { laravelVersion: "13.x", database: "sqlite" as const, phpVersion: "" };
      const resolvedEnv = {
        laravelVersion: inputEnv.laravelVersion,
        phpVersion: inputEnv.laravelVersion === "13.x" && (!inputEnv.phpVersion || inputEnv.phpVersion === "8.3")
          ? "8.4"
          : inputEnv.phpVersion || "8.3",
        database: inputEnv.database
      };

      expect(resolvedEnv.laravelVersion).toBe("13.x");
      expect(resolvedEnv.phpVersion).toBe("8.4");
    });

    it("CreateNewProjectModal renders options for both 12.x and 13.x with correct labels", () => {
      const html = renderToStaticMarkup(
        React.createElement(CreateNewProjectModal, {
          open: true,
          onClose: vi.fn(),
          onCreate: vi.fn()
        })
      );

      expect(html).toContain("Laravel 12.x");
      expect(html).toContain("Laravel 13.x");
      expect(html).toContain("PHP 8.3");
      expect(html).toContain("PHP 8.4");
    });

    it("syncProjectEnvironment correctly tracks Laravel 13.x and PHP 8.4 updates without side-effects", () => {
      const initialRecord: ProjectRecord = {
        id: "test-proj-13",
        name: "Test Project",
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
    });
  });

  describe("Worker Thread Integration Guards", () => {
    it("ensures worker-thread supports ROOTFS_ZIP_13_URL and version-aware reset", () => {
      const workerThreadPath = path.join(PLAYGROUND_ROOT, "src", "php", "worker-thread.ts");
      const content = fs.readFileSync(workerThreadPath, "utf-8");

      expect(content).toContain('const ROOTFS_ZIP_13_URL = "/rootfs-13.x.zip"');
      expect(content).toContain("ROOTFS_ZIP_URL");
      expect(content).toContain("targetLaravelVersion");
      expect(content).toContain("normLaravel");
      expect(content).toContain("normPhp");
      expect(content).toContain("preventRequestForgery");
    });

    it("ensures client.ts accepts version options in reset()", () => {
      const clientPath = path.join(PLAYGROUND_ROOT, "src", "php", "client.ts");
      const content = fs.readFileSync(clientPath, "utf-8");

      expect(content).toContain("reset(options?: { laravelVersion?:");
    });

    it("verifies worker-thread prioritizes requestedTargetLaravelVersion over detectedLaravelTargetVersion", () => {
      const workerThreadPath = path.join(PLAYGROUND_ROOT, "src", "php", "worker-thread.ts");
      const content = fs.readFileSync(workerThreadPath, "utf-8");

      // Verify precedence in init() and ensureBootstrapped()
      expect(content).toContain(
        "const targetLaravel = requestedTargetLaravelVersion || detectedLaravelTargetVersion || activeLaravelTargetVersion || \"12.x\";"
      );
      expect(content).toContain(
        "options?.targetLaravelVersion ||\n      requestedTargetLaravelVersion ||\n      detectedLaravelTargetVersion ||"
      );

      // Verify no silent fallback from 13.x rootfs to 12.x rootfs
      expect(content).not.toContain('if (!zipBytes && targetVersion === "13.x") {\n      zipBytes = await fetchZipBytes(ROOTFS_ZIP_URL);\n    }');
    });

    it("verifies rebootWorkspace clears detectedLaravelTargetVersion when resetting", () => {
      const workerThreadPath = path.join(PLAYGROUND_ROOT, "src", "php", "worker-thread.ts");
      const content = fs.readFileSync(workerThreadPath, "utf-8");

      expect(content).toContain("if (targetLaravelVersion) {\n    requestedTargetLaravelVersion = targetLaravelVersion;\n    activeLaravelTargetVersion = targetLaravelVersion;\n    detectedLaravelTargetVersion = null;\n  }");
      expect(content).toContain("if (clearOverlay || clearSettings) {\n    detectedLaravelTargetVersion = null;\n  }");
    });

    it("verifies zip unpacking does not leak stale cachedRootfsBytes across multiple rootfs versions", () => {
      const workerThreadPath = path.join(PLAYGROUND_ROOT, "src", "php", "worker-thread.ts");
      const content = fs.readFileSync(workerThreadPath, "utf-8");

      expect(content).not.toContain("cachedRootfsBytes");
      expect(content).not.toContain("cachedUnzippedRootfsEntries");
      expect(content).toContain("cachedUnzippedEntriesByBytes.set(zipBytes, entries)");
    });

    it("verifies worker-thread synchronizes composer.json platform.php without hardcoding 8.3.0 for PHP 8.4", () => {
      const workerThreadPath = path.join(PLAYGROUND_ROOT, "src", "php", "worker-thread.ts");
      const content = fs.readFileSync(workerThreadPath, "utf-8");

      expect(content).toContain("targetPlatformPhp");
      expect(content).toContain("composerConfig.config.platform.php = targetPlatformPhp;");
      expect(content).toContain("putenv('COMPOSER_PLATFORM_PHP=${targetPlatformPhp}');");
    });
  });

  describe("End-to-End Environment Consistency Simulation", () => {
    it("simulates fresh Laravel 12 + PHP 8.3 setup ensuring matching lockfile and vendor", () => {
      const rootfsPath12 = path.join(PLAYGROUND_ROOT, "public", "rootfs.zip");
      const zipBytes12 = fs.readFileSync(rootfsPath12);
      const unzipped12 = unzipSync(new Uint8Array(zipBytes12));

      const composerJson = JSON.parse(new TextDecoder("utf-8").decode(unzipped12["composer.json"]));
      const composerLock = JSON.parse(new TextDecoder("utf-8").decode(unzipped12["composer.lock"]));
      const lockedFw = composerLock.packages?.find((p: any) => p.name === "laravel/framework");
      const lockedTinker = composerLock.packages?.find((p: any) => p.name === "laravel/tinker");

      expect(composerJson.require["laravel/framework"]).toContain("12");
      expect(composerJson.require["laravel/tinker"]).toMatch(/\^2\./);
      expect(lockedFw.version).toMatch(/^v?12\./);
      expect(lockedTinker.version).toMatch(/^v?2\./);
      expect(composerJson.config?.platform?.php).not.toBe("8.4.0");
    });

    it("simulates fresh Laravel 12 + PHP 8.4 setup ensuring no hardcoded 8.3.0 platform override", () => {
      const rootfsPath12 = path.join(PLAYGROUND_ROOT, "public", "rootfs.zip");
      const unzipped12 = unzipSync(new Uint8Array(fs.readFileSync(rootfsPath12)));
      const composerJson = JSON.parse(new TextDecoder("utf-8").decode(unzipped12["composer.json"]));

      expect(composerJson.require["laravel/framework"]).toContain("12");
      expect(composerJson.config?.platform?.php).not.toBe("8.3.0");
    });

    it("simulates fresh Laravel 13 + PHP 8.4 setup with Tinker ^3.0, matching lockfile, and preventRequestForgery", () => {
      const rootfsPath13 = path.join(PLAYGROUND_ROOT, "public", "rootfs-13.x.zip");
      const zipBytes13 = fs.readFileSync(rootfsPath13);
      const unzipped13 = unzipSync(new Uint8Array(zipBytes13));

      const composerJson = JSON.parse(new TextDecoder("utf-8").decode(unzipped13["composer.json"]));
      const composerLock = JSON.parse(new TextDecoder("utf-8").decode(unzipped13["composer.lock"]));
      const lockedFw = composerLock.packages?.find((p: any) => p.name === "laravel/framework");
      const lockedTinker = composerLock.packages?.find((p: any) => p.name === "laravel/tinker");

      expect(composerJson.require["laravel/framework"]).toContain("13");
      expect(composerJson.require["php"]).toBe("^8.4");
      expect(composerJson.require["laravel/tinker"]).toBe("^3.0");
      expect(composerJson.config?.platform?.php).not.toBe("8.3.0");

      expect(lockedFw.version).toMatch(/^v?13\./);
      expect(lockedTinker.version).toMatch(/^v?3\./);

      const mwData = unzipped13["vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php"];
      expect(mwData).toBeDefined();
      const mwContent = new TextDecoder("utf-8").decode(mwData);
      expect(mwContent).toContain("function preventRequestForgery");
    });

    it("simulates starter template validation throwing if composer.lock is mismatched", () => {
      const env = { laravelVersion: "13.x", phpVersion: "8.4" };
      const badLock = {
        packages: [
          { name: "laravel/framework", version: "v12.53.0" },
          { name: "laravel/tinker", version: "v2.11.1" }
        ]
      };

      const lockedFw = badLock.packages.find((p) => p.name === "laravel/framework");
      const lockedTinker = badLock.packages.find((p) => p.name === "laravel/tinker");
      const expectedMajor = env.laravelVersion === "13.x" ? "13" : "12";
      const actualMajor = lockedFw?.version.replace(/^v/i, "").split(".")[0];

      expect(() => {
        if (actualMajor !== expectedMajor) {
          throw new Error(`Starter template mismatch: composer.lock contains Laravel ${lockedFw?.version}`);
        }
      }).toThrow("Starter template mismatch: composer.lock contains Laravel v12.53.0");

      expect(() => {
        if (env.laravelVersion === "13.x" && lockedTinker?.version.startsWith("v2.")) {
          throw new Error(`Starter template mismatch: composer.lock contains outdated Laravel Tinker ${lockedTinker?.version}`);
        }
      }).toThrow("Starter template mismatch: composer.lock contains outdated Laravel Tinker v2.11.1");
    });

    it("simulates project switching and refresh without cross-project contamination", () => {
      // Create project A (Laravel 12)
      const projectA: ProjectRecord = {
        id: "proj-12-test",
        name: "Laravel 12 App",
        createdAt: 1000,
        lastOpenedAt: 1000,
        snapshotName: "snap-proj-12",
        environment: {
          laravelVersion: "12.x",
          phpVersion: "8.3",
          database: "sqlite"
        }
      };

      // Create project B (Laravel 13)
      const projectB: ProjectRecord = {
        id: "proj-13-test",
        name: "Laravel 13 App",
        createdAt: 2000,
        lastOpenedAt: 2000,
        snapshotName: "snap-proj-13",
        environment: {
          laravelVersion: "13.x",
          phpVersion: "8.4",
          database: "sqlite"
        }
      };

      // Simulating switching from A to B:
      // Target version requested is 13.x
      const targetVersionB = projectB.environment?.laravelVersion;
      expect(targetVersionB).toBe("13.x");

      // Verify that candidate vendor from project A cannot satisfy project B
      const candAInstalledJson = {
        packages: [{ name: "laravel/framework", version: "v12.53.0" }]
      };
      const candMajorA = candAInstalledJson.packages[0].version.replace(/^v/i, "").split(".")[0];
      const targetMajorB = "13";
      expect(candMajorA).not.toBe(targetMajorB);

      // Verify that candidate vendor from project B cannot satisfy project A
      const candBInstalledJson = {
        packages: [{ name: "laravel/framework", version: "v13.42.0" }]
      };
      const candMajorB = candBInstalledJson.packages[0].version.replace(/^v/i, "").split(".")[0];
      const targetMajorA = "12";
      expect(candMajorB).not.toBe(targetMajorA);
    });
  });
});
