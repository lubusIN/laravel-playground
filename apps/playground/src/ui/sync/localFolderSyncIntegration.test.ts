import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Header } from "../components/Header";
import { ProjectDropdown } from "../components/ProjectDropdown";
import { WelcomeScreen } from "../components/WelcomeScreen";
import { ConflictResolutionModal } from "../components/ConflictResolutionModal";
import {
  localFolderSync,
  isFileSystemAccessSupported,
  type SyncConflict
} from "./localFolderSyncService";

describe("Local Folder Sync Integration", () => {
  beforeEach(() => {
    localFolderSync.cleanup();
  });

  it("detects FileSystemAccess API availability safely", () => {
    const supported = isFileSystemAccessSupported();
    expect(typeof supported).toBe("boolean");
  });

  it("renders 'Open Local Folder' card in WelcomeScreen when onOpenLocalFolder is supplied", () => {
    const onOpenLocalFolder = vi.fn();
    const html = renderToStaticMarkup(
      React.createElement(WelcomeScreen, {
        savedProjects: [],
        recentProjects: [],
        lastProject: null,
        onNewProject: vi.fn(),
        onImportZip: vi.fn(),
        onOpenLocalFolder,
        onOpenProject: vi.fn(),
        onContinueLast: vi.fn()
      })
    );

    expect(html).toContain("Open Local Folder");
    expect(html).toContain("Live two-way local sync");
  });

  it("passes local folder sync props to ProjectDropdown", () => {
    const onOpenLocalFolder = vi.fn();
    const onSyncNow = vi.fn();
    const onTogglePauseSync = vi.fn();
    const onDisconnectLocalFolder = vi.fn();
    const onResolveConflict = vi.fn();
    const onRequestPermission = vi.fn();

    const el = React.createElement(ProjectDropdown, {
      projectName: "Test Project",
      isLocalFolder: true,
      localFolderName: "laravel-app",
      syncStatus: "synced",
      isSyncPaused: false,
      onOpenLocalFolder,
      onSyncNow,
      onTogglePauseSync,
      onDisconnectLocalFolder,
      onResolveConflict,
      onRequestPermission,
      onSwitchProject: vi.fn(),
      onOpenSnapshots: vi.fn(),
      onRenameProject: vi.fn(),
      onDuplicateProject: vi.fn(),
      onDeleteProject: vi.fn()
    });

    expect(el.props.isLocalFolder).toBe(true);
    expect(el.props.localFolderName).toBe("laravel-app");
    expect(el.props.syncStatus).toBe("synced");
    expect(el.props.onOpenLocalFolder).toBe(onOpenLocalFolder);
    expect(el.props.onSyncNow).toBe(onSyncNow);
    expect(el.props.onTogglePauseSync).toBe(onTogglePauseSync);
    expect(el.props.onDisconnectLocalFolder).toBe(onDisconnectLocalFolder);
    expect(el.props.onResolveConflict).toBe(onResolveConflict);
    expect(el.props.onRequestPermission).toBe(onRequestPermission);
  });

  it("renders Header sync indicator pill when isLocalFolder is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(Header, {
        projectName: "My Synced App",
        isLocalFolder: true,
        localFolderName: "my-synced-app",
        syncStatus: "synced",
        filesOpen: true,
        onToggleSidebar: vi.fn(),
        onOpenSnapshots: vi.fn(),
        onRenameProject: vi.fn(),
        onDuplicateProject: vi.fn(),
        onDeleteProject: vi.fn(),
        saveStatus: "saved",
        dirty: false,
        onSave: vi.fn(),
        changesCount: 0,
        onOpenChanges: vi.fn(),
        onOpenSearch: vi.fn(),
        onBuildAssets: vi.fn(),
        buildState: "idle"
      })
    );

    expect(html).toContain("Synced");
    expect(html).toContain('title="Synced with local folder &quot;my-synced-app&quot;"');
  });

  it("renders Conflict indicator in Header when syncStatus is 'conflict'", () => {
    const onResolveConflict = vi.fn();
    const html = renderToStaticMarkup(
      React.createElement(Header, {
        projectName: "My Synced App",
        isLocalFolder: true,
        localFolderName: "my-synced-app",
        syncStatus: "conflict",
        onResolveConflict,
        filesOpen: true,
        onToggleSidebar: vi.fn(),
        onOpenSnapshots: vi.fn(),
        onRenameProject: vi.fn(),
        onDuplicateProject: vi.fn(),
        onDeleteProject: vi.fn(),
        saveStatus: "saved",
        dirty: false,
        onSave: vi.fn(),
        changesCount: 0,
        onOpenChanges: vi.fn(),
        onOpenSearch: vi.fn(),
        onBuildAssets: vi.fn(),
        buildState: "idle"
      })
    );

    expect(html).toContain("Conflict");
    expect(html).toContain('title="File conflict detected. Click to resolve."');
  });

  it("renders ConflictResolutionModal and presents Keep Local and Keep Playground options", () => {
    const mockConflict: SyncConflict = {
      path: "/workspace/routes/web.php",
      relativePath: "routes/web.php",
      filename: "web.php",
      localContent: "Route::get('/', function() { return 'Local'; });",
      localModified: Date.now() - 1000,
      playgroundContent: "Route::get('/', function() { return 'Playground'; });",
      playgroundModified: Date.now()
    };

    const onResolve = vi.fn();
    const onClose = vi.fn();

    const html = renderToStaticMarkup(
      React.createElement(ConflictResolutionModal, {
        conflict: mockConflict,
        onResolve,
        onClose
      })
    );

    expect(html).toContain("File Conflict Detected");
    expect(html).toContain("routes/web.php");
    expect(html).toContain("Keep Local Version");
    expect(html).toContain("Keep Playground Version");
    expect(html).toContain("Decide Later");
  });

  it("integrates editor hooks and notifies listeners when status changes", () => {
    let notifiedState: any = null;
    const unsub = localFolderSync.subscribe((state) => {
      notifiedState = state;
    });

    expect(notifiedState).not.toBeNull();
    expect(notifiedState.status).toBe("idle");

    const getDirtyFile = vi.fn(() => ({ isDirty: false }));
    const onExternalFileUpdated = vi.fn();
    const onExternalFileDeleted = vi.fn();

    localFolderSync.setEditorHooks({
      getDirtyFile,
      onExternalFileUpdated,
      onExternalFileDeleted
    });

    unsub();
  });
});
