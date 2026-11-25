import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import {
  WorkspaceInitScreen,
  getWorkspaceInitHeading,
  getProjectSubtitle,
  getWorkspaceInitStages,
  computeProgressState,
  parseFileProgress,
  type WorkspaceInitScreenProps,
  type LogEntryItem
} from "./WorkspaceInitScreen";

describe("WorkspaceInitScreen component & helpers", () => {
  const mockLogs: LogEntryItem[] = [
    { ts: new Date().toISOString(), level: "info", message: "Starting PHP runtime" },
    { ts: new Date().toISOString(), level: "info", message: "Installing files… (5400/6025)" }
  ];

  const baseProps: WorkspaceInitScreenProps = {
    projectName: "Testing",
    actionType: "continue",
    bootStatus: {
      phase: "restoring-overlay",
      message: "Installing files… (5400/6025)",
      progress: 0.9
    },
    logs: mockLogs,
    error: null,
    onRetry: vi.fn(),
    onBackToWelcome: vi.fn()
  };

  describe("pure helpers", () => {
    it("returns correct headings for each action type", () => {
      expect(getWorkspaceInitHeading("continue")).toBe("Opening your workspace");
      expect(getWorkspaceInitHeading("new")).toBe("Creating your project");
      expect(getWorkspaceInitHeading("import")).toBe("Setting up your project");
      expect(getWorkspaceInitHeading("switch")).toBe("Switching project");
    });

    it("formats project subtitle with name and operation type", () => {
      expect(getProjectSubtitle("Testing", "continue")).toBe("Testing · Saved project");
      expect(getProjectSubtitle("My App", "new")).toBe("My App · New project");
      expect(getProjectSubtitle("Demo", "import")).toBe("Demo · Imported project");
      expect(getProjectSubtitle("Gymie", "switch")).toBe("Gymie · Switching project");
      expect(getProjectSubtitle("", "continue")).toBe("Laravel · Saved project");
    });

    it("parses file progress from raw messages correctly", () => {
      expect(parseFileProgress("Installing files… (5400/6025)")).toBe("5,400 of 6,025 files");
      expect(parseFileProgress("Installing files… (100/1000)")).toBe("100 of 1,000 files");
      expect(parseFileProgress("Booting PHP…")).toBeNull();
    });

    describe("computeProgressState", () => {
      it("computes accurate percentage and supporting detail from file counts", () => {
        const state = computeProgressState("continue", {
          phase: "restoring-overlay",
          message: "Installing files… (5400/6025)",
          progress: 0.896
        });

        expect(state.label).toBe("Restoring project files");
        expect(state.pct).toBe(90);
        expect(state.supportingDetail).toBe("5,400 of 6,025 files");
      });

      it("does not display 100% until the phase actually completes (ready)", () => {
        const state = computeProgressState("new", {
          phase: "installing-rootfs",
          message: "Installing files… (6025/6025)",
          progress: 1
        });

        // Work is still in progress until ready; capped at 99%
        expect(state.pct).toBe(99);

        const readyState = computeProgressState("new", {
          phase: "ready",
          message: "Ready",
          progress: 1
        });
        expect(readyState.pct).toBe(100);
        expect(readyState.label).toBe("Start preview");
      });

      it("handles indeterminate phases without fake percentages", () => {
        const state = computeProgressState("continue", {
          phase: "booting-runtime",
          message: "Booting PHP…",
          progress: null
        });

        expect(state.pct).toBeNull();
        expect(state.supportingDetail).toBeNull();
        expect(state.label).toBe("Initializing runtime");
      });
    });

    describe("getWorkspaceInitStages", () => {
      it("returns concise, relevant stages for saved project (continue)", () => {
        const stages = getWorkspaceInitStages("continue", "restoring-overlay");
        const labels = stages.map((s) => s.label);
        expect(labels).toEqual([
          "Initialize runtime",
          "Restore project",
          "Start preview"
        ]);
        expect(stages[0].status).toBe("completed");
        expect(stages[1].status).toBe("running");
        expect(stages[2].status).toBe("pending");
      });

      it("returns concise, relevant stages for new project", () => {
        const stages = getWorkspaceInitStages("new", "installing-rootfs");
        const labels = stages.map((s) => s.label);
        expect(labels).toEqual([
          "Initialize runtime",
          "Prepare Laravel files",
          "Start preview"
        ]);
        expect(stages[0].status).toBe("completed");
        expect(stages[1].status).toBe("running");
        expect(stages[2].status).toBe("pending");
      });

      it("returns concise, relevant stages for imported project", () => {
        const stages = getWorkspaceInitStages("import", "booting-runtime");
        const labels = stages.map((s) => s.label);
        expect(labels).toEqual([
          "Initialize runtime",
          "Extract project",
          "Start preview"
        ]);
        expect(stages[0].status).toBe("running");
        expect(stages[1].status).toBe("pending");
      });

      it("returns sequential 6 stages for switching project", () => {
        const stages = getWorkspaceInitStages("switch", "booting-runtime");
        const labels = stages.map((s) => s.label);
        expect(labels).toEqual([
          "Load project metadata",
          "Initialize or prepare PHP runtime when required",
          "Restore project files and database",
          "Restore project-specific dependencies and frontend assets when required",
          "Prepare Editor and Preview",
          "Open workspace"
        ]);
        expect(stages[0].status).toBe("running");
        expect(stages[1].status).toBe("pending");
      });

      it("marks failed stage correctly when error occurs", () => {
        const stages = getWorkspaceInitStages("continue", "booting-runtime", "Memory allocation failed");
        expect(stages[0].status).toBe("failed");
      });
    });
  });

  describe("component element creation & props", () => {
    it("creates element with expected props", () => {
      const el = React.createElement(WorkspaceInitScreen, baseProps);
      expect(el.props.projectName).toBe("Testing");
      expect(el.props.actionType).toBe("continue");
      expect(el.props.bootStatus?.progress).toBe(0.9);
      expect(el.props.logs?.length).toBe(2);
    });

    it("handles different action types ('new', 'continue', 'import')", () => {
      const actions: Array<WorkspaceInitScreenProps["actionType"]> = ["new", "continue", "import"];
      for (const act of actions) {
        const el = React.createElement(WorkspaceInitScreen, { ...baseProps, actionType: act });
        expect(el.props.actionType).toBe(act);
      }
    });

    it("passes error and recovery action callbacks (onRetry, onBackToWelcome)", () => {
      const onRetry = vi.fn();
      const onBack = vi.fn();

      const el = React.createElement(WorkspaceInitScreen, {
        ...baseProps,
        error: "Failed to allocate memory",
        onRetry,
        onBackToWelcome: onBack
      });

      expect(el.props.error).toBe("Failed to allocate memory");
      expect(el.props.onRetry).toBe(onRetry);
      expect(el.props.onBackToWelcome).toBe(onBack);
    });
  });

  describe("visual design system and structure", () => {
    it("source file follows left-aligned layout, monochrome + red accent theme, and monospace logs", () => {
      const filePath = path.resolve(__dirname, "WorkspaceInitScreen.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Verify left-aligned container
      expect(content).toContain("items-start text-left");
      expect(content).toContain("max-w-[460px]");

      // Verify branding and titles
      expect(content).toContain("PlaygroundBrand");
      expect(content).toContain("Opening your workspace");
      expect(content).toContain("Creating your project");
      expect(content).toContain("Setting up your project");
      expect(content).toContain("View setup details");
      expect(content).toContain("Back to Welcome Screen");

      // Verify brand accent token
      expect(content).toContain("var(--brand-primary)");

      // Verify monospace for logs
      expect(content).toContain("font-mono");

      // Verify no outer card border around setup stages
      expect(content).not.toContain("border-[#DADDE2] bg-white p-4");

      // Verify no blue accents
      expect(content).not.toMatch(/text-blue-\d+/);
      expect(content).not.toMatch(/bg-blue-\d+/);
      expect(content).not.toMatch(/border-blue-\d+/);
    });
  });
});
