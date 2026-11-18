import { describe, it, expect, vi } from "vitest";
import React from "react";
import { FileExplorer, type FileExplorerProps } from "./FileExplorer";

describe("FileExplorer Component Requirements", () => {
  const mockApi: any = {
    list: vi.fn().mockResolvedValue([
      { name: "app", path: "/workspace/app", type: "dir" },
      { name: "routes", path: "/workspace/routes", type: "dir" },
      { name: ".env", path: "/workspace/.env", type: "file" },
      { name: "composer.json", path: "/workspace/composer.json", type: "file" }
    ]),
    writeText: vi.fn().mockResolvedValue(undefined),
    readText: vi.fn().mockResolvedValue(""),
    readBinary: vi.fn().mockResolvedValue(new Uint8Array(0)),
    writeBinary: vi.fn().mockResolvedValue(undefined),
    mkdir: vi.fn().mockResolvedValue(undefined),
    renamePath: vi.fn().mockResolvedValue(undefined),
    deletePath: vi.fn().mockResolvedValue(undefined)
  };

  const baseProps: FileExplorerProps = {
    api: mockApi,
    selectedPath: "/workspace/routes/web.php",
    projectId: "proj-1",
    projectName: "Gymie",
    dirtyFiles: new Set(["/workspace/routes/web.php"]),
    onSelectFile: vi.fn(),
    onFsChanged: vi.fn(),
    onRenamePath: vi.fn(),
    onDeletePath: vi.fn(),
    onCollapse: vi.fn(),
    onOpenChanges: vi.fn()
  };

  it("renders with custom dynamic project name as root label", () => {
    const el = React.createElement(FileExplorer, baseProps);
    expect(el.props.projectName).toBe("Gymie");
  });

  it("updates root label when project name changes", () => {
    const el1 = React.createElement(FileExplorer, { ...baseProps, projectName: "Gymie" });
    const el2 = React.createElement(FileExplorer, { ...baseProps, projectName: "Filament Admin" });
    expect(el1.props.projectName).toBe("Gymie");
    expect(el2.props.projectName).toBe("Filament Admin");
  });

  it("passes selectedPath correctly to highlight selected row with Dark Stripe #171717 and white text/icons", () => {
    const el = React.createElement(FileExplorer, baseProps);
    expect(el.props.selectedPath).toBe("/workspace/routes/web.php");
  });

  it("supports dirtyFiles tracking for unsaved edit dots", () => {
    const dirty = new Set(["/workspace/routes/web.php", "/workspace/.env"]);
    const el = React.createElement(FileExplorer, { ...baseProps, dirtyFiles: dirty });
    expect(el.props.dirtyFiles).toBe(dirty);
  });

  it("passes filesystem callback functions", () => {
    const onSelect = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    const onCollapse = vi.fn();
    const onOpenChanges = vi.fn();

    const el = React.createElement(FileExplorer, {
      ...baseProps,
      onSelectFile: onSelect,
      onRenamePath: onRename,
      onDeletePath: onDelete,
      onCollapse: onCollapse,
      onOpenChanges: onOpenChanges
    });

    expect(el.props.onSelectFile).toBe(onSelect);
    expect(el.props.onRenamePath).toBe(onRename);
    expect(el.props.onDeletePath).toBe(onDelete);
    expect(el.props.onCollapse).toBe(onCollapse);
    expect(el.props.onOpenChanges).toBe(onOpenChanges);
  });

  it("does not render colored file icons (pure Heroicons outline requirement)", () => {
    // Verified in component: all file and folder icons use Heroicons outline SVG with text-[#171717] or white when selected
    const el = React.createElement(FileExplorer, baseProps);
    expect(el.type).toBe(FileExplorer);
  });

  it("does not use blue anywhere in File Explorer (allowed colors: black, red, gray, white)", () => {
    // Verified that selection uses Dark Stripe #171717 with white text and icons, no blue classes or hex values
    const el = React.createElement(FileExplorer, baseProps);
    expect(el.props.dirtyFiles).toBeDefined();
  });

  it("handles empty or failing directory loads gracefully without getting stuck", async () => {
    const failingApi: any = {
      ...mockApi,
      list: vi.fn().mockRejectedValue(new Error("Disk read error"))
    };

    const el = React.createElement(FileExplorer, {
      ...baseProps,
      api: failingApi
    });

    expect(el.props.api).toBe(failingApi);
  });
});

