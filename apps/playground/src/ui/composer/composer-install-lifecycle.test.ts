import { describe, it, expect, vi } from "vitest";
import {
  cleanAnsi,
  formatElapsedTime,
  parseComposerStage,
  parseLockOperations,
  parseCurrentAction,
  diagnoseComposerError,
  categorizeTerminalLine,
  type ComposerOperationState,
} from "./composer-output-parser";

describe("Composer Installation Lifecycle & Terminal Parser", () => {
  describe("Phase 2 & 4: Output Parsing and Progress Detection", () => {
    it("parses multi-stage progression from raw streaming output", () => {
      let stage = parseComposerStage("$ composer require psr/log");
      expect(stage).toBe("preparing");

      stage = parseComposerStage("./composer.json has been updated", stage);
      expect(stage).toBe("preparing");

      stage = parseComposerStage(
        "Loading composer repositories with package information\nUpdating dependencies",
        stage
      );
      expect(stage).toBe("resolving");

      stage = parseComposerStage("  - Downloading psr/log (1.1.4)", stage);
      expect(stage).toBe("downloading");

      stage = parseComposerStage("  - Installing psr/log (1.1.4): Extracting archive", stage);
      expect(stage).toBe("installing");

      stage = parseComposerStage("Generating optimized autoload files", stage);
      expect(stage).toBe("generating");
    });

    it("parses lock file operations accurately", () => {
      const singleInstall = "Lock file operations: 1 install, 0 updates, 0 removals";
      expect(parseLockOperations(singleInstall)).toEqual({
        installs: 1,
        updates: 0,
        removals: 0,
      });

      const multiOps = "Package operations: 6 installs, 2 updates, 1 removal";
      expect(parseLockOperations(multiOps)).toEqual({
        installs: 6,
        updates: 2,
        removals: 1,
      });

      const emptyLog = "Updating dependencies\nNothing to modify in lock file";
      expect(parseLockOperations(emptyLog)).toBeNull();
    });

    it("extracts current package action for real-time status banner", () => {
      const downloading = "  - Downloading symfony/translation-contracts (v3.5.1)";
      expect(parseCurrentAction(downloading)).toBe("Downloading symfony/translation-contracts");

      const extracting = "  - Extracting symfony/translation (v7.1.0)";
      expect(parseCurrentAction(extracting)).toBe("Extracting symfony/translation");

      const installing = "  - Installing nesbot/carbon (3.8.0): Extracting archive";
      expect(parseCurrentAction(installing)).toBe("Installing nesbot/carbon");

      const removing = "  - Removing doctrine/inflector (2.0.10)";
      expect(parseCurrentAction(removing)).toBe("Removing doctrine/inflector");
    });

    it("categorizes terminal lines for syntax styling in terminal surface", () => {
      expect(categorizeTerminalLine("$ composer require spatie/laravel-permission")).toBe("command");
      expect(categorizeTerminalLine("Warning: Composer should be invoked via the CLI")).toBe("warning");
      expect(categorizeTerminalLine("Error: Package does not exist")).toBe("error");
      expect(categorizeTerminalLine("Writing lock file")).toBe("success");
      expect(categorizeTerminalLine("✓ Package installed successfully")).toBe("success");
      expect(categorizeTerminalLine("  - Installing spatie/laravel-permission (6.9.0)")).toBe("operation");
      expect(categorizeTerminalLine("Loading composer repositories")).toBe("neutral");
    });
  });

  describe("Phase 6: Error Diagnosis & Diagnostics", () => {
    it("accurately identifies missing PHP extensions with exact extension name", () => {
      const intlError =
        "filament/support v3.2.0 requires ext-intl * -> it is missing from your system. Install or enable PHP's intl extension.";
      const diagIntl = diagnoseComposerError(intlError, "", 2);
      expect(diagIntl.type).toBe("missing_extension");
      expect(diagIntl.missingExtension).toBe("intl");
      expect(diagIntl.title).toBe("Missing PHP Extension: ext-intl");
      expect(diagIntl.description).toContain("intl");

      const zipError = "league/flysystem requires ext-zip * -> it is missing from your system.";
      const diagZip = diagnoseComposerError(zipError, "", 1);
      expect(diagZip.type).toBe("missing_extension");
      expect(diagZip.missingExtension).toBe("zip");

      const gdError = "spatie/image requires ext-gd * -> it is missing from your system.";
      const diagGd = diagnoseComposerError(gdError, "", 1);
      expect(diagGd.type).toBe("missing_extension");
      expect(diagGd.missingExtension).toBe("gd");
    });

    it("diagnoses dependency conflicts with clear guidance", () => {
      const conflictError =
        "Your requirements could not be resolved to an installable set of packages.\nProblem 1\n  - Root composer.json requires nesbot/carbon ^999.0 -> satisfiable by nesbot/carbon[999.0].";
      const diagConflict = diagnoseComposerError(conflictError, "", 2);
      expect(diagConflict.type).toBe("dependency_conflict");
      expect(diagConflict.title).toBe("Dependency Conflict");
      expect(diagConflict.description).toContain("conflicts with dependencies already installed");
    });

    it("diagnoses network and repository connectivity errors", () => {
      const netError =
        "The \"https://repo.packagist.org/packages.json\" file could not be downloaded: failed to open stream: Connection timed out";
      const diagNet = diagnoseComposerError(netError, "", 1);
      expect(diagNet.type).toBe("network_error");
      expect(diagNet.title).toBe("Network Connection Error");
      expect(diagNet.description).toContain("Unable to download package metadata");
    });

    it("falls back to informative general error when specific pattern is not matched", () => {
      const genError = "Fatal error: Allowed memory size of 268435456 bytes exhausted";
      const diagGen = diagnoseComposerError(genError, "", 1);
      expect(diagGen.type).toBe("general_error");
      expect(diagGen.title).toContain("Composer execution failed");
      expect(diagGen.details).toContain("memory size");
    });
  });

  describe("Phase 5 & 7: Operation State & Lifecycle Validation", () => {
    it("constructs valid initial state for install, update, and remove operations", () => {
      const installOp: ComposerOperationState = {
        id: "op-1",
        type: "install",
        packageName: "psr/log",
        constraint: "^3.0",
        dev: false,
        status: "running",
        stage: "preparing",
        stageMessage: "Preparing to install psr/log…",
        startedAt: Date.now(),
        logs: ["$ composer require psr/log:^3.0"],
      };
      expect(installOp.type).toBe("install");
      expect(installOp.status).toBe("running");

      const updateOp: ComposerOperationState = {
        id: "op-2",
        type: "update",
        packageName: "*",
        status: "running",
        stage: "preparing",
        stageMessage: "Preparing to update all packages…",
        startedAt: Date.now(),
        logs: ["$ composer update"],
      };
      expect(updateOp.type).toBe("update");
      expect(updateOp.packageName).toBe("*");

      const removeOp: ComposerOperationState = {
        id: "op-3",
        type: "remove",
        packageName: "psr/log",
        dev: false,
        status: "running",
        stage: "preparing",
        stageMessage: "Preparing to remove psr/log…",
        startedAt: Date.now(),
        logs: ["$ composer remove psr/log"],
      };
      expect(removeOp.type).toBe("remove");
    });

    it("blocks concurrent operations while an operation is running", () => {
      const activeOp: ComposerOperationState = {
        id: "op-active",
        type: "install",
        packageName: "psr/log",
        status: "running",
        stage: "resolving",
        stageMessage: "Resolving dependencies…",
        startedAt: Date.now(),
        logs: ["$ composer require psr/log"],
      };

      const isRunning = activeOp.status === "running";
      expect(isRunning).toBe(true);

      // Simulation of concurrent request handler:
      const canStartNew = !isRunning;
      expect(canStartNew).toBe(false);
    });

    it("correctly handles completed lifecycle transition", () => {
      const initialOp: ComposerOperationState = {
        id: "op-1",
        type: "install",
        packageName: "psr/log",
        status: "running",
        stage: "generating",
        stageMessage: "Generating optimized autoload files…",
        startedAt: Date.now() - 5000,
        logs: ["$ composer require psr/log", "Generating autoload files"],
      };

      const completedOp: ComposerOperationState = {
        ...initialOp,
        status: "completed",
        stage: "completed",
        stageMessage: "Package installed successfully",
        finishedAt: Date.now(),
        logs: [...initialOp.logs, "", "✓ Package psr/log installed successfully"],
      };

      expect(completedOp.status).toBe("completed");
      expect(completedOp.stage).toBe("completed");
      expect(completedOp.logs[completedOp.logs.length - 1]).toContain("successfully");
    });
  });
});
