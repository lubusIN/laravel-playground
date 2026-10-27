import { describe, it, expect } from "vitest";
import {
  cleanAnsi,
  formatElapsedTime,
  parseComposerStage,
  parseLockOperations,
  parseCurrentAction,
  diagnoseComposerError,
  categorizeTerminalLine,
} from "./composer-output-parser";

describe("Composer Output Parser", () => {
  it("cleans ANSI escape sequences", () => {
    const raw = "\x1B[32mLoading composer repositories\x1B[39m\n\x1B[31mError!\x1B[39m\r\n";
    expect(cleanAnsi(raw)).toBe("Loading composer repositories\nError!\n");
  });

  it("formats elapsed time correctly", () => {
    const start = 1000;
    expect(formatElapsedTime(start, 5000)).toBe("4s");
    expect(formatElapsedTime(start, 65000)).toBe("1m 04s");
    expect(formatElapsedTime(start, 125000)).toBe("2m 04s");
  });

  it("detects logical stages from real Composer log chunks", () => {
    expect(parseComposerStage("./composer.json has been updated")).toBe("preparing");
    expect(parseComposerStage("Updating dependencies\nLoading composer repositories")).toBe("resolving");
    expect(parseComposerStage("  - Downloading symfony/clock (v3.4.0)")).toBe("downloading");
    expect(parseComposerStage("  - Installing symfony/clock (v3.4.0): Extracting archive")).toBe("installing");
    expect(parseComposerStage("Generating optimized autoload files\nPackage discovery completed")).toBe("generating");
  });

  it("parses lock file operations count", () => {
    const log = "Lock file operations: 6 installs, 1 update, 0 removals\nPackage operations: 6 installs, 1 update, 0 removals";
    const ops = parseLockOperations(log);
    expect(ops).toEqual({ installs: 6, updates: 1, removals: 0 });
  });

  it("parses the current package action", () => {
    const log = "  - Downloading symfony/translation (v7.1.0)\n  - Installing symfony/clock (v7.1.0)";
    expect(parseCurrentAction(log)).toBe("Installing symfony/clock");
  });

  it("diagnoses missing PHP extension errors", () => {
    const err = "filament/support v5.10.3 requires ext-intl * -> it is missing from your system.";
    const diag = diagnoseComposerError(err, "");
    expect(diag.type).toBe("missing_extension");
    expect(diag.missingExtension).toBe("intl");
    expect(diag.title).toContain("ext-intl");
  });

  it("diagnoses dependency conflicts", () => {
    const err = "Your requirements could not be resolved to an installable set of packages.\nProblem 1 - Root composer.json requires nesbot/carbon ^1.0";
    const diag = diagnoseComposerError(err, "");
    expect(diag.type).toBe("dependency_conflict");
    expect(diag.title).toBe("Dependency Conflict");
  });

  it("diagnoses network errors", () => {
    const err = "Failed to download symfony/clock from dist: Could not resolve host";
    const diag = diagnoseComposerError(err, "");
    expect(diag.type).toBe("network_error");
    expect(diag.title).toBe("Network Connection Error");
  });

  it("categorizes terminal lines for syntax styling", () => {
    expect(categorizeTerminalLine("$ composer require nesbot/carbon")).toBe("command");
    expect(categorizeTerminalLine("Warning: Composer should be invoked via CLI")).toBe("warning");
    expect(categorizeTerminalLine("Error: Package not found")).toBe("error");
    expect(categorizeTerminalLine("✓ Package installed successfully")).toBe("success");
    expect(categorizeTerminalLine("  - Installing nesbot/carbon (v3.8.0)")).toBe("operation");
    expect(categorizeTerminalLine("Loading composer repositories")).toBe("neutral");
  });

  it("maintains stage monotonicity and does not regress backward", () => {
    // If we've reached 'installing', seeing 'Updating dependencies' shouldn't revert back to 'resolving'
    expect(parseComposerStage("Updating dependencies", "installing")).toBe("installing");
    expect(parseComposerStage("Generating optimized autoload files", "installing")).toBe("generating");
  });

  it("identifies various missing PHP extensions correctly", () => {
    const extZipErr = "league/flysystem requires ext-zip * -> it is missing from your system.";
    const diagZip = diagnoseComposerError(extZipErr, "");
    expect(diagZip.type).toBe("missing_extension");
    expect(diagZip.missingExtension).toBe("zip");

    const extGdErr = "intervention/image requires ext-gd * -> it is missing from your system.";
    const diagGd = diagnoseComposerError(extGdErr, "");
    expect(diagGd.type).toBe("missing_extension");
    expect(diagGd.missingExtension).toBe("gd");
  });

  it("handles empty or malformed input safely", () => {
    expect(cleanAnsi("")).toBe("");
    expect(formatElapsedTime(Date.now(), Date.now())).toBe("0s");
    expect(parseComposerStage("")).toBe("preparing");
    expect(parseLockOperations("")).toBeNull();
    expect(parseCurrentAction("")).toBeNull();
  });
});
