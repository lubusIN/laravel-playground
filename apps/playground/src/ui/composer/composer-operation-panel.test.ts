import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ComposerOperationPanel,
} from "./ComposerOperationPanel";
import {
  formatElapsedTime,
  type ComposerOperationState,
  diagnoseComposerError,
} from "./composer-output-parser";
import {
  ComposerPackagesModal,
  type ComposerPackage,
} from "../components/ComposerPackagesModal";
import { Header } from "../components/Header";
import { FloatingDock } from "../components/floating/FloatingDock";

describe("Composer Package Installation UI — Compact Activity Indicator", () => {
  const samplePackages: ComposerPackage[] = [
    {
      name: "laravel/framework",
      version: "v11.9.0",
      description: "The Laravel Framework.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
    {
      name: "spatie/laravel-permission",
      version: "v6.4.0",
      description: "Permission handling for Laravel.",
      direct: true,
      dev: false,
      license: ["MIT"],
    },
  ];

  it("renders a compact single-row activity indicator without 5-step timeline or embedded terminal", () => {
    const runningOp: ComposerOperationState = {
      id: "op-1",
      type: "install",
      packageName: "pestphp/pest",
      constraint: "^2.34",
      dev: true,
      status: "running",
      stage: "downloading",
      stageMessage: "Downloading pestphp/pest (2.34.0)…",
      currentAction: "Downloading pestphp/pest (2.34.0)",
      logs: [
        "$ composer require pestphp/pest:^2.34 --dev",
        "Loading composer repositories with package information",
        "Updating dependencies",
        "  - Downloading pestphp/pest (2.34.0)",
      ],
      startedAt: 1000000,
    };

    const html = renderToStaticMarkup(
      React.createElement(ComposerOperationPanel, {
        operation: runningOp,
        onDismiss: vi.fn(),
        onOpenLogs: vi.fn(),
        now: 1008000, // 8s
      })
    );

    // 1. Shows compact single row with spinner, action, package name, constraint, --dev tag
    expect(html).toContain("Installing");
    expect(html).toContain("pestphp/pest");
    expect(html).toContain("^2.34");
    expect(html).toContain("--dev");
    expect(html).toContain("8s");

    // 2. Reuses existing Playground Logs area via "Logs" button
    expect(html).toContain("Logs");

    // 3. DOES NOT contain the 5-step timeline stepper
    expect(html).not.toContain("Preparing");
    expect(html).not.toContain("Resolving");
    expect(html).not.toContain("Autoload");
    expect(html).not.toContain("w-4 sm:w-8 bg-[#E5E7EB]");

    // 4. DOES NOT embed a large terminal inside the modal
    expect(html).not.toContain("Composer Execution Log");
    expect(html).not.toContain("Copy logs");
    expect(html).not.toContain("bg-[#0d1117]");
  });

  it("automatically removes completed progress UI without redundant Done or View in Installed actions", () => {
    const completedOp: ComposerOperationState = {
      id: "op-success",
      type: "install",
      packageName: "filament/filament",
      status: "completed",
      stage: "completed",
      stageMessage: "Package installed successfully",
      logs: [],
      startedAt: 1000000,
      finishedAt: 1018000,
    };

    const html = renderToStaticMarkup(
      React.createElement(ComposerOperationPanel, {
        operation: completedOp,
        onDismiss: vi.fn(),
      })
    );

    // Completed operations automatically do not render progress UI
    expect(html).toBe("");
    expect(html).not.toContain("Done");
    expect(html).not.toContain("View in Installed");
  });

  it("shows concise error with access to logs and safe retry on failure", () => {
    const rawError = "Your requirements could not be resolved to an installable set of packages.\nProblem 1: Root composer.json requires ext-intl * -> it is missing from your system.";
    const diagnosis = diagnoseComposerError(rawError, "", 1);

    const failedOp: ComposerOperationState = {
      id: "op-fail",
      type: "install",
      packageName: "filament/filament",
      status: "failed",
      stage: "failed",
      stageMessage: diagnosis.title,
      diagnosis,
      logs: ["$ composer require filament/filament", rawError],
      startedAt: 1000000,
      finishedAt: 1005000,
    };

    const html = renderToStaticMarkup(
      React.createElement(ComposerOperationPanel, {
        operation: failedOp,
        onDismiss: vi.fn(),
        onRetry: vi.fn(),
        onOpenLogs: vi.fn(),
      })
    );

    // Concise error summary in a single row
    expect(html).toContain("Install failed:");
    expect(html).toContain("filament/filament");
    expect(html).toContain(diagnosis.title);

    // Safe Retry button and Logs button
    expect(html).toContain("Retry");
    expect(html).toContain("Logs");
    expect(html).toContain("aria-label=\"Dismiss error\"");

    // No giant terminal or full log body embedded inside the modal
    expect(html).not.toContain("Composer Execution Log");
    expect(html).not.toContain("bg-[#0d1117]");
  });

  it("handles package update and remove operations in compact indicator", () => {
    const removeOp: ComposerOperationState = {
      id: "op-rem",
      type: "remove",
      packageName: "pestphp/pest",
      status: "running",
      stage: "installing",
      stageMessage: "Removing pestphp/pest…",
      logs: [],
      startedAt: 1000000,
    };

    const htmlRemove = renderToStaticMarkup(
      React.createElement(ComposerOperationPanel, {
        operation: removeOp,
        onDismiss: vi.fn(),
        now: 1003000,
      })
    );

    expect(htmlRemove).toContain("Removing");
    expect(htmlRemove).toContain("pestphp/pest");
    expect(htmlRemove).toContain("3s");

    const updateAllOp: ComposerOperationState = {
      id: "op-upd-all",
      type: "update",
      packageName: "*",
      status: "running",
      stage: "resolving",
      stageMessage: "Resolving dependencies for all packages…",
      logs: [],
      startedAt: 1000000,
    };

    const htmlUpdateAll = renderToStaticMarkup(
      React.createElement(ComposerOperationPanel, {
        operation: updateAllOp,
        onDismiss: vi.fn(),
        now: 1005000,
      })
    );

    expect(htmlUpdateAll).toContain("Updating");
    expect(htmlUpdateAll).toContain("all packages");
  });

  it("renders brief success toast banner at the top of ComposerPackagesModal on completion", () => {
    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        open: true,
        connected: true,
        installed: samplePackages,
        searchResults: [],
        loading: false,
        busy: false,
        error: null,
        notice: "Package spatie/laravel-permission installed successfully.",
        preflight: null,
        job: null,
        activeOperation: null,
        initialTab: "installed",
        onClose: vi.fn(),
        onRefresh: vi.fn(),
        onConnect: vi.fn(),
        onSearch: vi.fn(),
        onPreflight: vi.fn(),
        onClearPreflight: vi.fn(),
        onRequire: vi.fn(),
        onUpdate: vi.fn(),
        onUpdateAll: vi.fn(),
        onRemove: vi.fn(),
        onCancelJob: vi.fn(),
        onClearNotice: vi.fn(),
      })
    );

    // Toast banner appears at top of modal
    expect(html).toContain("Package spatie/laravel-permission installed successfully.");
    expect(html).toContain("title=\"Dismiss notification\"");
  });

  it("disables conflicting operations in ComposerPackagesModal while an operation is running", () => {
    const runningOp: ComposerOperationState = {
      id: "op-conflict-test",
      type: "install",
      packageName: "spatie/laravel-backup",
      status: "running",
      stage: "installing",
      stageMessage: "Installing packages…",
      logs: [],
      startedAt: Date.now(),
    };

    const html = renderToStaticMarkup(
      React.createElement(ComposerPackagesModal, {
        open: true,
        connected: true,
        installed: samplePackages,
        searchResults: [],
        loading: false,
        busy: false,
        error: null,
        notice: null,
        preflight: null,
        job: null,
        activeOperation: runningOp,
        initialTab: "installed",
        onClose: vi.fn(),
        onRefresh: vi.fn(),
        onConnect: vi.fn(),
        onSearch: vi.fn(),
        onPreflight: vi.fn(),
        onClearPreflight: vi.fn(),
        onRequire: vi.fn(),
        onUpdate: vi.fn(),
        onUpdateAll: vi.fn(),
        onRemove: vi.fn(),
        onCancelJob: vi.fn(),
      })
    );

    // Refresh and Update All buttons must be disabled
    expect(html).toContain("<button type=\"button\" class=\"h-[38px] rounded-lg border border-[#E5E7EB] bg-white px-3.5 text-xs font-medium text-[#171717] hover:bg-[#F4F4F5] hover:border-slate-300 transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50\" disabled=\"\">");
    // Update and Remove buttons on packages must be disabled / cursor-not-allowed
    expect(html).toContain("cursor-not-allowed");
  });

  it("renders small persistent indicator in Header when Composer dialog is closed", () => {
    const runningOp: ComposerOperationState = {
      id: "op-header",
      type: "install",
      packageName: "pestphp/pest",
      status: "running",
      stage: "installing",
      stageMessage: "Installing pestphp/pest…",
      logs: [],
      startedAt: 1000000,
    };

    const htmlClosed = renderToStaticMarkup(
      React.createElement(Header, {
        projectName: "My Laravel App",
        filesOpen: true,
        onToggleSidebar: vi.fn(),
        onOpenSearch: vi.fn(),
        onOpenSnapshots: vi.fn(),
        onRenameProject: vi.fn(),
        onDuplicateProject: vi.fn(),
        onDeleteProject: vi.fn(),
        saveStatus: "saved",
        dirty: false,
        onSave: vi.fn(),
        changesCount: 0,
        onOpenChanges: vi.fn(),
        buildState: "idle",
        onBuildAssets: vi.fn(),
        activeComposerOp: runningOp,
        composerDialogOpen: false,
      })
    );

    // Persistent indicator is visible in Header with package name and spinner
    expect(htmlClosed).toContain("Installing");
    expect(htmlClosed).toContain("pestphp/pest");
    expect(htmlClosed).toContain("animate-spin");

    // When composer dialog is open, Header pill is hidden to avoid redundancy
    const htmlOpen = renderToStaticMarkup(
      React.createElement(Header, {
        projectName: "My Laravel App",
        filesOpen: true,
        onToggleSidebar: vi.fn(),
        onOpenSearch: vi.fn(),
        onOpenSnapshots: vi.fn(),
        onRenameProject: vi.fn(),
        onDuplicateProject: vi.fn(),
        onDeleteProject: vi.fn(),
        saveStatus: "saved",
        dirty: false,
        onSave: vi.fn(),
        changesCount: 0,
        onOpenChanges: vi.fn(),
        buildState: "idle",
        onBuildAssets: vi.fn(),
        activeComposerOp: runningOp,
        composerDialogOpen: true,
      })
    );

    expect(htmlOpen).not.toContain("Installing <span class=\"font-mono\">pestphp/pest");
  });

  it("shows pulsing badge on FloatingDock Packages button during active operation", () => {
    const runningOp: ComposerOperationState = {
      id: "op-dock",
      type: "install",
      packageName: "livewire/livewire",
      status: "running",
      stage: "resolving",
      stageMessage: "Resolving dependencies…",
      logs: [],
      startedAt: Date.now(),
    };

    const html = renderToStaticMarkup(
      React.createElement(FloatingDock, {
        previewPath: "/",
        setPreviewPath: vi.fn(),
        onNavigate: vi.fn(),
        onReload: vi.fn(),
        autoSaveStatus: "saved",
        dirty: false,
        onSave: vi.fn(),
        view: "code",
        onToggleLayout: vi.fn(),
        activePanel: null,
        setActivePanel: vi.fn(),
        onReset: vi.fn(),
        onDuplicate: vi.fn(),
        onOpenImport: vi.fn(),
        activeComposerOp: runningOp,
      })
    );

    expect(html).toContain("animate-ping");
    expect(html).toContain("Composer operation in progress: install livewire/livewire");
  });
});
