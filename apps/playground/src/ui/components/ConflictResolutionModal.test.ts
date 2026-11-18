import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConflictResolutionModal, type ConflictResolutionModalProps } from "./ConflictResolutionModal";
import type { SyncConflict } from "../sync/localFolderSyncService";

describe("ConflictResolutionModal Component", () => {
  const mockConflict: SyncConflict = {
    path: "/workspace/app/Http/Controllers/UserController.php",
    relativePath: "app/Http/Controllers/UserController.php",
    filename: "UserController.php",
    localContent: "<?php\n// Local change\nclass UserController extends Controller {}",
    localModified: 1730000000000,
    playgroundContent: "<?php\n// Playground change\nclass UserController extends Controller {}",
    playgroundModified: 1730000005000
  };

  const defaultProps: ConflictResolutionModalProps = {
    conflict: mockConflict,
    onResolve: vi.fn(),
    onClose: vi.fn()
  };

  it("returns null when conflict is null", () => {
    const html = renderToStaticMarkup(
      React.createElement(ConflictResolutionModal, { ...defaultProps, conflict: null })
    );
    expect(html).toBe("");
  });

  it("renders conflict modal with filename and relative path", () => {
    const html = renderToStaticMarkup(React.createElement(ConflictResolutionModal, defaultProps));

    expect(html).toContain("File Conflict Detected");
    expect(html).toContain("app/Http/Controllers/UserController.php");
    expect(html).toContain("Local Folder Version");
    expect(html).toContain("Playground Editor Version");
    expect(html).toContain("Keep Local Version");
    expect(html).toContain("Keep Playground Version");
    expect(html).toContain("Decide Later");
  });

  it("renders snippets of both local and playground versions", () => {
    const html = renderToStaticMarkup(React.createElement(ConflictResolutionModal, defaultProps));

    expect(html).toContain("// Local change");
    expect(html).toContain("// Playground change");
  });
});

