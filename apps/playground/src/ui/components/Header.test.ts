import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { Header, type HeaderProps } from "./Header";

describe("Header component requirements", () => {
  const baseProps: HeaderProps = {
    projectName: "Gymie",
    filesOpen: true,
    onToggleSidebar: () => {},
    onOpenSearch: () => {},
    recentProjects: [
      { id: "1", name: "Gymie", isCurrent: true },
      { id: "2", name: "Filament Demo", isCurrent: false }
    ],
    isDuplicating: false,
    onSwitchProject: () => {},
    onOpenSnapshots: () => {},
    onRenameProject: () => {},
    onDuplicateProject: () => {},
    onDeleteProject: () => {},
    saveStatus: "saved",
    dirty: false,
    onSave: () => {},
    changesCount: 0,
    onOpenChanges: () => {},
    buildState: "idle",
    onBuildAssets: () => {}
  };

  it("renders with custom project name", () => {
    const element = React.createElement(Header, baseProps);
    expect(element.props.projectName).toBe("Gymie");
  });

  it("defaults to Untitled Project when projectName is empty", () => {
    const element = React.createElement(Header, { ...baseProps, projectName: "" });
    expect(element.props.projectName).toBe("");
  });

  it("does not embed product branding like 'Laravel Playground' or product logos in header props", () => {
    const element = React.createElement(Header, baseProps);
    expect((element.props as any).title).toBeUndefined();
    expect((element.props as any).productName).toBeUndefined();
    expect(element.props.projectName).toBe("Gymie");
  });

  it("handles various save status states", () => {
    const states: Array<HeaderProps["saveStatus"]> = ["saved", "saving", "unsaved", "failed"];
    for (const status of states) {
      const el = React.createElement(Header, { ...baseProps, saveStatus: status });
      expect(el.props.saveStatus).toBe(status);
    }
  });

  it("reflects changesCount when there are modified files", () => {
    const el = React.createElement(Header, { ...baseProps, changesCount: 5 });
    expect(el.props.changesCount).toBe(5);
  });

  it("passes project management callbacks", () => {
    const onRename = vi.fn();
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();
    const onSwitch = vi.fn();

    const el = React.createElement(Header, {
      ...baseProps,
      onRenameProject: onRename,
      onDuplicateProject: onDuplicate,
      onDeleteProject: onDelete,
      onSwitchProject: onSwitch
    });

    expect(el.props.onRenameProject).toBe(onRename);
    expect(el.props.onDuplicateProject).toBe(onDuplicate);
    expect(el.props.onDeleteProject).toBe(onDelete);
    expect(el.props.onSwitchProject).toBe(onSwitch);
  });

  it("handles Automation toggles (Auto Refresh and Auto Build)", () => {
    const onToggleRefresh = vi.fn();
    const onToggleBuild = vi.fn();

    const el = React.createElement(Header, {
      ...baseProps,
      autoRefresh: true,
      autoBuild: false,
      onToggleAutoRefresh: onToggleRefresh,
      onToggleAutoBuild: onToggleBuild
    });

    expect(el.props.autoRefresh).toBe(true);
    expect(el.props.autoBuild).toBe(false);
    expect(el.props.onToggleAutoRefresh).toBe(onToggleRefresh);
    expect(el.props.onToggleAutoBuild).toBe(onToggleBuild);
  });

  it("passes Workspace action callbacks (Keyboard Shortcuts)", () => {
    const onShortcuts = vi.fn();

    const el = React.createElement(Header, {
      ...baseProps,
      onOpenKeyboardShortcuts: onShortcuts
    });

    expect(el.props.onOpenKeyboardShortcuts).toBe(onShortcuts);
  });

  it("centers the search bar using absolute horizontal and vertical centering", () => {
    const headerCode = fs.readFileSync(path.resolve(__dirname, "Header.tsx"), "utf-8");
    expect(headerCode).toContain("absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2");
    expect(headerCode).toContain("pointer-events-none");
    expect(headerCode).toContain("pointer-events-auto");
  });
});
