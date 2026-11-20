import { describe, it, expect, vi } from "vitest";
import { ProjectSetupOrchestrator } from "./projectSetupOrchestrator";
import type { SetupStep } from "./types";
import { diagnoseComposerError } from "../ui/composer/composer-output-parser";

describe("Composer Import & ext-intl Support Regression Suite", () => {
  it("executes composer install during import without using --ignore-platform-req=ext-intl", async () => {
    let capturedComposerArgs: string[] = [];
    let switchedPhpVersion: string | null = null;

    const mockApi = {
      setPhpVersion: vi.fn(async (ver: string) => {
        switchedPhpVersion = ver;
        return { ok: true, version: ver };
      }),
      runComposer: vi.fn(async (args: string[]) => {
        capturedComposerArgs = args;
        // Verify that --ignore-platform-req is NEVER used
        expect(args.some((a) => a.includes("--ignore-platform-req"))).toBe(false);
        return { exitCode: 0, stdout: "Installing filament/filament (v5.0.0)\nPackage operations: 1 install\n", stderr: "" };
      }),
      readText: vi.fn(async (path: string) => {
        if (path === "/workspace/vendor/autoload.php") {
          return "<?php // Autoload mock";
        }
        return "";
      }),
      writeText: vi.fn(async () => {}),
      resetComposerLock: vi.fn(async () => {}),
    };

    const orchestrator = new ProjectSetupOrchestrator({
      api: mockApi as any,
      analysis: {
        isLaravel: true,
        hasComposer: true,
        hasComposerLock: true,
        hasVendorAutoload: false,
        needsComposerInstall: true,
        hasPackageJson: false,
        hasPackageLock: false,
        hasNodeModules: false,
        needsNpmInstall: false,
        hasBuildScript: false,
        buildScript: null,
        hasViteConfig: false,
        hasValidBuildManifest: false,
        needsBuild: false,
        isFilament: true,
        hasMigrations: false,
        hasSeeders: false,
        fingerprint: {} as any,
        summary: "Filament project requiring Composer install",
        detectedSetupSteps: [
          { id: "composer_install", label: "Install Composer dependencies", description: "", required: true }
        ],
        targetPhpVersion: "8.4",
        phpCompatibility: {
          compatible: true,
          runtimeVersion: "8.4.17",
          targetRuntimeVersion: "8.4",
          rootPhpRequirement: "^8.4",
          rootRequiresNewerPhp: false,
          rootSatisfied: true,
          platformOverride: null,
          incompatiblePackages: [],
          missingExtensions: [],
          canInstallCompatible: false,
          summary: "Compatible",
        },
      },
    });

    const step = orchestrator.getSteps().find((s) => s.id === "composer_install");
    expect(step).toBeDefined();

    const res = await orchestrator.executeStep("composer_install");
    expect(res.success).toBe(true);
    expect(step!.status).toBe("completed");
    expect(switchedPhpVersion).toBe("8.4");
    expect(mockApi.runComposer).toHaveBeenCalledTimes(1);
    expect(capturedComposerArgs).toContain("install");
    expect(capturedComposerArgs).toContain("--no-interaction");
    // Explicit assertion: Must NOT use --ignore-platform-req
    expect(capturedComposerArgs.every((a) => !a.includes("--ignore-platform-req"))).toBe(true);
  });

  it("diagnoses ext-intl requirement from Composer output into a concise failure summary", () => {
    const rawError = `
Loading composer repositories with package information
Updating dependencies
Your requirements could not be resolved to an installable set of packages.

  Problem 1
    - filament/support v5.8.4 requires ext-intl * -> it is missing from your system. Install or enable PHP's intl extension.
    - filament/filament v5.0.0 requires filament/support self.version -> satisfiable by filament/support[v5.8.4].
    - Root composer.json requires filament/filament ^5.0 -> satisfiable by filament/filament[v5.0.0].

To enable extensions, verify your php.ini or runtime configuration.
`;

    const diagnosis = diagnoseComposerError(rawError, "", 2);

    expect(diagnosis.type).toBe("missing_extension");
    expect(diagnosis.missingExtension).toBe("intl");
    expect(diagnosis.title).toBe("Missing PHP Extension: ext-intl");
    expect(diagnosis.description).toContain("intl");
    // Verify concise title does not contain the 10-line raw output
    expect(diagnosis.title.split("\n").length).toBe(1);
  });

  it("switches PHP runtime to targetPhpVersion during composer install step", async () => {
    const switchedVersions: string[] = [];
    const mockApi = {
      setPhpVersion: vi.fn(async (ver: string) => {
        switchedVersions.push(ver);
        return { ok: true, version: ver };
      }),
      runComposer: vi.fn(async () => ({ exitCode: 0, stdout: "Success", stderr: "" })),
      readText: vi.fn(async (path: string) => {
        if (path === "/workspace/vendor/autoload.php") return "<?php";
        return "";
      }),
    };

    const orchestrator = new ProjectSetupOrchestrator({
      api: mockApi as any,
      analysis: {
        isLaravel: true,
        hasComposer: true,
        hasComposerLock: true,
        hasVendorAutoload: false,
        needsComposerInstall: true,
        hasPackageJson: false,
        hasPackageLock: false,
        hasNodeModules: false,
        needsNpmInstall: false,
        hasBuildScript: false,
        buildScript: null,
        hasViteConfig: false,
        hasValidBuildManifest: false,
        needsBuild: false,
        isFilament: true,
        hasMigrations: false,
        hasSeeders: false,
        fingerprint: {} as any,
        summary: "",
        detectedSetupSteps: [
          { id: "composer_install", label: "Install Composer dependencies", description: "", required: true }
        ],
        targetPhpVersion: "8.4",
      },
    });

    const step = orchestrator.getSteps().find((s) => s.id === "composer_install");
    expect(step).toBeDefined();

    const res = await orchestrator.executeStep("composer_install");
    expect(res.success).toBe(true);
    expect(switchedVersions).toEqual(["8.4"]);
    expect(step!.status).toBe("completed");
  });
});
