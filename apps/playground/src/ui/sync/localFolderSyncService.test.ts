import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  computeContentHash,
  toRelativePath,
  toWorkspacePath,
  shouldExcludePath,
  inspectLocalLaravelFolder,
  LocalFolderSyncService
} from "./localFolderSyncService";

describe("localFolderSyncService unit tests", () => {
  it("computes fast consistent content hashes", () => {
    const hash1 = computeContentHash("Hello Laravel World");
    const hash2 = computeContentHash("Hello Laravel World");
    const hash3 = computeContentHash("Hello Laravel World 2");

    expect(hash1).toBe(hash2);
    expect(hash1).not.toBe(hash3);
    expect(typeof hash1).toBe("string");
    expect(hash1.length).toBe(8);
  });

  it("normalizes paths correctly", () => {
    expect(toRelativePath("/workspace/app/Models/User.php")).toBe("app/Models/User.php");
    expect(toRelativePath("routes/web.php")).toBe("routes/web.php");
    expect(toWorkspacePath("app/Models/User.php")).toBe("/workspace/app/Models/User.php");
  });

  it("correctly identifies excluded directories and files", () => {
    // Directories that must be excluded
    expect(shouldExcludePath(".git", true)).toBe(true);
    expect(shouldExcludePath(".git/objects", false)).toBe(true);
    expect(shouldExcludePath("node_modules", true)).toBe(true);
    expect(shouldExcludePath("node_modules/vite/package.json", false)).toBe(true);
    expect(shouldExcludePath("vendor", true)).toBe(true);
    expect(shouldExcludePath("vendor/laravel/framework", true)).toBe(true);
    expect(shouldExcludePath("public/build", true)).toBe(true);
    expect(shouldExcludePath("storage/logs/laravel.log", false)).toBe(true);

    // Files that must be excluded
    expect(shouldExcludePath(".DS_Store", false)).toBe(true);
    expect(shouldExcludePath("app/.DS_Store", false)).toBe(true);
    expect(shouldExcludePath("archive.zip", false)).toBe(true);
    expect(shouldExcludePath("database.sqlite.gz", false)).toBe(true);

    // Valid Laravel files that must NOT be excluded
    expect(shouldExcludePath("app/Http/Controllers/Controller.php", false)).toBe(false);
    expect(shouldExcludePath("routes/web.php", false)).toBe(false);
    expect(shouldExcludePath("resources/views/welcome.blade.php", false)).toBe(false);
    expect(shouldExcludePath("composer.json", false)).toBe(false);
    expect(shouldExcludePath(".env", false)).toBe(false);
    expect(shouldExcludePath("artisan", false)).toBe(false);
  });

  it("inspects a local Laravel directory and detects artisan and composer.json", async () => {
    const mockHandle = {
      name: "my-gym-app",
      entries: async function* () {
        yield [
          "artisan",
          {
            kind: "file",
            name: "artisan",
            getFile: async () => ({
              text: async () => "#!/usr/bin/env php\n<?php"
            })
          }
        ];
        yield [
          "composer.json",
          {
            kind: "file",
            name: "composer.json",
            getFile: async () => ({
              text: async () => JSON.stringify({ name: "gymie/laravel-gym" })
            })
          }
        ];
        yield [
          ".env",
          {
            kind: "file",
            name: ".env",
            getFile: async () => ({
              text: async () => 'APP_NAME="Gymie Pro"\nAPP_ENV=local'
            })
          }
        ];
        yield [
          "app",
          {
            kind: "directory",
            name: "app"
          }
        ];
      }
    };

    const res = await inspectLocalLaravelFolder(mockHandle as any);
    expect(res.isLaravel).toBe(true);
    expect(res.hasArtisan).toBe(true);
    expect(res.hasComposerJson).toBe(true);
    expect(res.hasAppDir).toBe(true);
    expect(res.discoveredName).toBe("Gymie Pro");
  });

  it("detects non-laravel folders properly", async () => {
    const mockHandle = {
      name: "random-folder",
      entries: async function* () {
        yield [
          "notes.txt",
          {
            kind: "file",
            name: "notes.txt",
            getFile: async () => ({ text: async () => "hello" })
          }
        ];
      }
    };

    const res = await inspectLocalLaravelFolder(mockHandle as any);
    expect(res.isLaravel).toBe(false);
    expect(res.hasArtisan).toBe(false);
    expect(res.hasComposerJson).toBe(false);
  });

  it("tracks sync status transitions and pause/resume", () => {
    const service = new LocalFolderSyncService();
    expect(service.getStatus()).toBe("idle");

    const stateListener = vi.fn();
    const unsub = service.subscribe(stateListener);
    expect(stateListener).toHaveBeenCalledWith(
      expect.objectContaining({ status: "idle", isPaused: false })
    );

    const paused = service.togglePause();
    expect(paused).toBe(true);
    expect(service.getStatus()).toBe("paused");

    const resumed = service.togglePause();
    expect(resumed).toBe(false);
    expect(service.getStatus()).toBe("synced");

    unsub();
  });

  it("handles conflict detection when an editor buffer is dirty", async () => {
    const service = new LocalFolderSyncService();

    // Setup mock handle
    let mockFileContent = "Original server content";
    const mockHandle = {
      name: "test-app",
      queryPermission: async () => "granted",
      requestPermission: async () => "granted",
      entries: async function* () {
        yield [
          "routes",
          {
            kind: "directory",
            entries: async function* () {
              yield [
                "web.php",
                {
                  kind: "file",
                  getFile: async () => ({
                    size: mockFileContent.length,
                    lastModified: 1000,
                    text: async () => mockFileContent
                  })
                }
              ];
            }
          }
        ];
      },
      getDirectoryHandle: async () => ({
        entries: async function* () {
          yield [
            "web.php",
            {
              kind: "file",
              getFile: async () => ({
                size: mockFileContent.length,
                lastModified: 1000,
                text: async () => mockFileContent
              })
            }
          ];
        }
      })
    };

    const mockApi: any = {
      writeText: vi.fn(),
      deletePath: vi.fn()
    };

    // Attach folder
    await service.attachFolder("proj-1", mockHandle as any, mockApi, { skipInitialImport: true });
    expect(service.getStatus()).toBe("synced");

    // Hook dirty file in editor
    service.setEditorHooks({
      getDirtyFile: (p) => {
        if (p === "/workspace/routes/web.php") {
          return { isDirty: true, text: "Playground unsaved changes" };
        }
        return { isDirty: false };
      },
      onExternalFileUpdated: vi.fn(),
      onExternalFileDeleted: vi.fn()
    });

    // Simulate external change in local file
    mockFileContent = "External desktop editor change";

    // Run syncLocalToPlayground
    const syncRes = await service.syncLocalToPlayground(mockApi);
    expect(syncRes.conflictCount).toBe(1);
    expect(service.getStatus()).toBe("conflict");
    expect(service.getState().conflicts.length).toBe(1);
    expect(service.getState().conflicts[0].path).toBe("/workspace/routes/web.php");

    // Resolve conflict by choosing 'local'
    await service.resolveConflict("/workspace/routes/web.php", "local", mockApi);
    expect(service.getState().conflicts.length).toBe(0);
    expect(service.getStatus()).toBe("synced");
    expect(mockApi.writeText).toHaveBeenCalledWith("/workspace/routes/web.php", "External desktop editor change", {
      projectId: "proj-1"
    });
  });
});
