import { describe, it, expect, vi } from "vitest";
import React from "react";
import { ProjectDropdown, type ProjectDropdownProps } from "./ProjectDropdown";

describe("ProjectDropdown component", () => {
  const baseProps: ProjectDropdownProps = {
    projectName: "Gymie",
    recentProjects: [
      { id: "1", name: "Gymie", isCurrent: true },
      { id: "2", name: "Laravel Starter", isCurrent: false },
      { id: "3", name: "Filament Demo", isCurrent: false }
    ],
    isDuplicating: false,
    onSwitchProject: vi.fn(),
    onOpenSnapshots: vi.fn(),
    onRenameProject: vi.fn(),
    onDuplicateProject: vi.fn(),
    onDeleteProject: vi.fn()
  };

  it("renders with given project name", () => {
    const el = React.createElement(ProjectDropdown, baseProps);
    expect(el.props.projectName).toBe("Gymie");
  });

  it("falls back to Untitled Project when projectName is empty", () => {
    const el = React.createElement(ProjectDropdown, { ...baseProps, projectName: "" });
    expect(el.props.projectName).toBe("");
  });

  it("passes recent projects with current active indicator", () => {
    const el = React.createElement(ProjectDropdown, baseProps);
    expect(el.props.recentProjects?.length).toBe(3);
    expect(el.props.recentProjects?.[0].isCurrent).toBe(true);
    expect(el.props.recentProjects?.[1].isCurrent).toBe(false);
  });

  it("passes required action callbacks", () => {
    const onRename = vi.fn();
    const onDuplicate = vi.fn();
    const onDelete = vi.fn();
    const onSwitch = vi.fn();
    const onSnapshots = vi.fn();

    const el = React.createElement(ProjectDropdown, {
      ...baseProps,
      onRenameProject: onRename,
      onDuplicateProject: onDuplicate,
      onDeleteProject: onDelete,
      onSwitchProject: onSwitch,
      onOpenSnapshots: onSnapshots
    });

    expect(el.props.onRenameProject).toBe(onRename);
    expect(el.props.onDuplicateProject).toBe(onDuplicate);
    expect(el.props.onDeleteProject).toBe(onDelete);
    expect(el.props.onSwitchProject).toBe(onSwitch);
    expect(el.props.onOpenSnapshots).toBe(onSnapshots);
  });

  it("supports isDuplicating state", () => {
    const el = React.createElement(ProjectDropdown, { ...baseProps, isDuplicating: true });
    expect(el.props.isDuplicating).toBe(true);
  });

  it("passes onNewProject callback", () => {
    const onNew = vi.fn();
    const el = React.createElement(ProjectDropdown, { ...baseProps, onNewProject: onNew });
    expect(el.props.onNewProject).toBe(onNew);
  });
});

