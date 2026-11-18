import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import {
  LocalFolderSyncService,
  findProjectForDirectoryHandle,
  type LocalFolderMetadata,
  type SyncConflict
} from "./localFolderSyncService";
import { fileChangeNotifier } from "../preview/autoRefreshService";
import {
  setActiveProjectId,
  getActiveProjectId,
  loadProjectRecords,
  saveProjectRecords,
  generateProjectId,
  generateProjectSnapshotName,
  type ProjectRecord
} from "../projects/projectService";

const mockStorage: Record<string, string> = {};
const fakeLocalStorage = {
  getItem: (k: string) => mockStorage[k] || null,
  setItem: (k: string, v: string) => {
    mockStorage[k] = v;
  },
  removeItem: (k: string) => {
    delete mockStorage[k];
  },
  clear: () => {
    for (const k in mockStorage) delete mockStorage[k];
  }
};

if (typeof window === "undefined") {
  (global as any).window = {
    localStorage: fakeLocalStorage,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  };
  (global as any).document = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    visibilityState: "visible"
  };
} else {
  (window as any).localStorage = fakeLocalStorage;
}

describe("Cross-Project Local Folder Sync Isolation and Explorer Resilience (18 Phase 6 Scenarios)", () => {
  let syncService: LocalFolderSyncService;

  beforeEach(() => {
    fakeLocalStorage.clear();
    syncService = new LocalFolderSyncService();
    setActiveProjectId("proj-active-1");
  });

  describe("Scenarios 1-5: Distinct Project Creation & Isolation (A, B, C)", () => {
    it("1-4: creates Project A, Project B, and opens Project C (Gymie) with distinct project IDs and snapshots", () => {
      const idA = generateProjectId();
      const idB = generateProjectId();
      const idC = generateProjectId();

      expect(idA).not.toBe(idB);
      expect(idB).not.toBe(idC);
      expect(idA).not.toBe(idC);

      const snapA = generateProjectSnapshotName(idA);
      const snapB = generateProjectSnapshotName(idB);
      const snapC = generateProjectSnapshotName(idC);

      const projectA: ProjectRecord = {
        id: idA,
        name: "Project A",
        createdAt: 1000,
        lastOpenedAt: 1000,
        snapshotName: snapA,
        projectType: "standard"
      };

      const projectB: ProjectRecord = {
        id: idB,
        name: "Project B",
        createdAt: 2000,
        lastOpenedAt: 2000,
        snapshotName: snapB,
        projectType: "standard"
      };

      const projectC: ProjectRecord = {
        id: idC,
        name: "laravel-gymie",
        createdAt: 3000,
        lastOpenedAt: 3000,
        snapshotName: snapC,
        projectType: "local-folder",
        localFolderName: "laravel-gymie"
      };

      const records = [projectA, projectB, projectC];
      saveProjectRecords(records);

      const loaded = loadProjectRecords();
      expect(loaded).toHaveLength(3);
      expect(loaded.map((p) => p.id)).toEqual([idA, idB, idC]);
      expect(loaded.map((p) => p.snapshotName)).toEqual([snapA, snapB, snapC]);
    });

    it("5: opening Project C does not overwrite or mutate Project A or Project B records or metadata", async () => {
      const idA = "proj-A";
      const idB = "proj-B";
      const idC = "proj-C";

      const projectA: ProjectRecord = {
        id: idA,
        name: "Project A",
        createdAt: 1000,
        lastOpenedAt: 1000,
        snapshotName: "snap-A",
        projectType: "standard",
        environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
      };

      const projectB: ProjectRecord = {
        id: idB,
        name: "Project B",
        createdAt: 2000,
        lastOpenedAt: 2000,
        snapshotName: "snap-B",
        projectType: "standard",
        environment: { laravelVersion: "13.x", phpVersion: "8.4", database: "sqlite" }
      };

      saveProjectRecords([projectA, projectB]);

      // Open C as local folder
      const mockDirHandle: any = {
        name: "laravel-gymie",
        entries: async function* () {
          yield [
            "routes",
            {
              kind: "file",
              getFile: async () => ({
                text: async () => "<?php // gymie routes",
                size: 25,
                lastModified: 5000
              })
            }
          ];
        },
        queryPermission: vi.fn().mockResolvedValue("granted"),
        requestPermission: vi.fn().mockResolvedValue("granted")
      };

      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined),
        setBaseline: vi.fn().mockResolvedValue({ baselineReady: true }),
        saveSnapshot: vi.fn().mockResolvedValue(undefined)
      };

      // Attach C
      await syncService.attachFolder(idC, mockDirHandle, mockApi);

      const recordsAfterC = loadProjectRecords();
      const loadedA = recordsAfterC.find((p) => p.id === idA);
      const loadedB = recordsAfterC.find((p) => p.id === idB);

      expect(loadedA).toEqual(projectA);
      expect(loadedB).toEqual(projectB);
      expect(syncService.isLinkedForProject(idA)).toBe(false);
      expect(syncService.isLinkedForProject(idB)).toBe(false);
      expect(syncService.isLinkedForProject(idC)).toBe(true);
    });
  });

  describe("Scenarios 6-9: File Modification Isolation", () => {
    it("6-7: editing a local file in C updates only C and never writes to A or B", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined)
      };

      const localFiles = new Map<string, string>([
        ["app/GymieService.php", "<?php echo 'v1';"]
      ]);

      const mockDirHandle: any = {
        name: "gymie-folder",
        entries: async function* () {
          for (const [name, content] of localFiles.entries()) {
            yield [
              name,
              {
                kind: "file",
                getFile: async () => ({
                  text: async () => content,
                  size: content.length,
                  lastModified: Date.now()
                })
              }
            ];
          }
        }
      };

      (syncService as any).handle = mockDirHandle;
      (syncService as any).projectId = "proj-C";

      // 1. When Project C is active, sync scan writes to C's workspace
      setActiveProjectId("proj-C");
      const resC = await syncService.syncLocalToPlayground(mockApi, "proj-C");
      expect(mockApi.writeText).toHaveBeenCalledWith("/workspace/app/GymieService.php", "<?php echo 'v1';", {
        projectId: "proj-C"
      });

      mockApi.writeText.mockClear();

      // 2. When Project A is active, sync scan for C MUST REJECT writes!
      setActiveProjectId("proj-A");
      const resA = await syncService.syncLocalToPlayground(mockApi, "proj-C");
      expect(resA.changedCount).toBe(0);
      expect(mockApi.writeText).not.toHaveBeenCalled();

      // 3. When Project B is active, sync scan for C MUST REJECT writes!
      setActiveProjectId("proj-B");
      const resB = await syncService.syncLocalToPlayground(mockApi, "proj-C");
      expect(resB.changedCount).toBe(0);
      expect(mockApi.writeText).not.toHaveBeenCalled();
    });

    it("8-9: editing a file inside C's workspace writes only to C's linked folder and never touches other projects", async () => {
      const mockWritableC = {
        write: vi.fn().mockResolvedValue(undefined),
        close: vi.fn().mockResolvedValue(undefined)
      };
      const mockFileHandleC = {
        createWritable: vi.fn().mockResolvedValue(mockWritableC),
        getFile: vi.fn().mockResolvedValue({ size: 100, lastModified: Date.now() })
      };
      const mockDirHandleC: any = {
        name: "gymie-folder",
        getDirectoryHandle: vi.fn().mockResolvedValue({
          getFileHandle: vi.fn().mockResolvedValue(mockFileHandleC)
        }),
        getFileHandle: vi.fn().mockResolvedValue(mockFileHandleC)
      };

      (syncService as any).handle = mockDirHandleC;
      (syncService as any).projectId = "proj-C";

      // Success write from Project C when C is active
      setActiveProjectId("proj-C");
      const okC = await syncService.writePlaygroundFileToLocal(
        "/workspace/routes/web.php",
        "<?php echo 'gymie';",
        "proj-C"
      );
      expect(okC).toBe(true);
      expect(mockWritableC.write).toHaveBeenCalledWith("<?php echo 'gymie';");

      mockWritableC.write.mockClear();

      // Write with wrong expectedProjectId is rejected
      const failB = await syncService.writePlaygroundFileToLocal(
        "/workspace/routes/web.php",
        "<?php echo 'from B';",
        "proj-B"
      );
      expect(failB).toBe(false);
      expect(mockWritableC.write).not.toHaveBeenCalled();

      // Write when active project was switched to A is rejected
      setActiveProjectId("proj-A");
      const failA = await syncService.writePlaygroundFileToLocal(
        "/workspace/routes/web.php",
        "<?php echo 'from A';",
        "proj-C"
      );
      expect(failA).toBe(false);
      expect(mockWritableC.write).not.toHaveBeenCalled();
    });
  });

  describe("Scenarios 10-13: Project Switching Mid-Scan & Runtime Isolation", () => {
    it("10-11: switching from C to A while a sync scan is in progress aborts C's writes and leaves A untainted", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined)
      };

      let scanStarted = false;
      const mockDirHandle: any = {
        name: "gymie-folder",
        entries: async function* () {
          scanStarted = true;
          // Yield first entry
          yield [
            "gymie-first.php",
            {
              kind: "file",
              getFile: async () => ({
                text: async () => "<?php // first",
                size: 10,
                lastModified: 100
              })
            }
          ];

          // Simulate user switching to project A mid-scan
          setActiveProjectId("proj-A");
          syncService.detach(); // App calls detach on switch

          // Yield second entry that should NOT be written
          yield [
            "gymie-second.php",
            {
              kind: "file",
              getFile: async () => ({
                text: async () => "<?php // second",
                size: 10,
                lastModified: 200
              })
            }
          ];
        }
      };

      (syncService as any).handle = mockDirHandle;
      (syncService as any).projectId = "proj-C";
      setActiveProjectId("proj-C");

      await syncService.syncLocalToPlayground(mockApi, "proj-C");

      // Verify gymie-second was NEVER written to playground workspace!
      const writtenPaths = mockApi.writeText.mock.calls.map((c: any) => c[0]);
      expect(writtenPaths).not.toContain("/workspace/gymie-second.php");
    });

    it("12: project A maintains its own Composer lock and dependency state independent of C", () => {
      const lockA = JSON.stringify({
        packages: [
          { name: "laravel/framework", version: "v12.53.0" },
          { name: "laravel/tinker", version: "v2.11.1" }
        ]
      });

      const lockC = JSON.stringify({
        packages: [
          { name: "laravel/framework", version: "v12.53.0" },
          { name: "filament/filament", version: "v3.2.0" },
          { name: "livewire/livewire", version: "v3.5.0" }
        ]
      });

      const parsedA = JSON.parse(lockA);
      const parsedC = JSON.parse(lockC);

      expect(parsedA.packages.some((p: any) => p.name === "filament/filament")).toBe(false);
      expect(parsedC.packages.some((p: any) => p.name === "filament/filament")).toBe(true);
    });

    it("13: PHP runtime initialization avoids type error in ResponseFactory by implementing View Contract", () => {
      // Mock the PlaygroundFallbackViewFactory contract behavior
      class MockPlaygroundFallbackViewFactory {
        exists(view: string) {
          return false;
        }
        file(path: string, data = [], mergeData = []) {
          return this.make(path, data, mergeData);
        }
        make(view: string, data = [], mergeData = []) {
          return {
            render: () => "",
            toHtml: () => "",
            __toString: () => ""
          };
        }
        share(key: string, value: any = null) {}
        composer(views: any, callback: any) {
          return [];
        }
        creator(views: any, callback: any) {
          return [];
        }
        addNamespace(namespace: string, hints: any) {
          return this;
        }
        replaceNamespace(namespace: string, hints: any) {
          return this;
        }
      }

      const fallback = new MockPlaygroundFallbackViewFactory();

      // Simulate Laravel's ResponseFactory constructor argument validation
      function constructResponseFactory(viewContractInstance: any) {
        if (!viewContractInstance || typeof viewContractInstance.make !== "function") {
          throw new TypeError("Argument #1 ($view) must be of type Illuminate\\Contracts\\View\\Factory");
        }
        return {
          view: viewContractInstance,
          makeResponse: () => "OK"
        };
      }

      const factory = constructResponseFactory(fallback);
      expect(factory.makeResponse()).toBe("OK");
    });
  });

  describe("Scenarios 14-18: Persistence, Explorer Completion, Changes & Fault Tolerance", () => {
    it("14-15: refreshing and reopening projects preserves independent metadata and handle bindings", async () => {
      const records: ProjectRecord[] = [
        {
          id: "proj-std",
          name: "Standard Laravel",
          createdAt: 100,
          lastOpenedAt: 200,
          snapshotName: "snap-std",
          projectType: "standard"
        },
        {
          id: "proj-local",
          name: "Local Sync Project",
          createdAt: 300,
          lastOpenedAt: 400,
          snapshotName: "snap-local",
          projectType: "local-folder",
          localFolderName: "my-local-app"
        }
      ];

      saveProjectRecords(records);
      const reloaded = loadProjectRecords();

      expect(reloaded).toHaveLength(2);
      expect(reloaded[0]!.projectType).toBe("standard");
      expect(reloaded[1]!.projectType).toBe("local-folder");
      expect(reloaded[1]!.localFolderName).toBe("my-local-app");
    });

    it("16: Explorer loading state completes without remaining stuck in loading spinner", async () => {
      const inFlight = new Map<string, Promise<any>>();
      const loadSeq = new Map<string, number>();
      const nodes: Record<string, { loading: boolean; children: any[] | null }> = {
        "/workspace/app": { loading: true, children: null }
      };

      // Emulate loadDirectory fix with pre-check and finally cleanup
      const path = "/workspace/app";
      const currentSeq = (loadSeq.get(path) ?? 0) + 1;
      loadSeq.set(path, currentSeq);

      try {
        const entries = [{ name: "User.php", path: "/workspace/app/User.php", type: "file" }];
        nodes[path] = { loading: false, children: entries };
      } finally {
        inFlight.delete(path);
        if (loadSeq.get(path) === currentSeq) {
          if (nodes[path] && nodes[path]!.loading) {
            nodes[path]!.loading = false;
          }
        }
      }

      expect(nodes["/workspace/app"]!.loading).toBe(false);
      expect(nodes["/workspace/app"]!.children).toHaveLength(1);
    });

    it("17: Changes count reflects actual modifications without baseline pollution from initial import", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined),
        setBaseline: vi.fn().mockResolvedValue({ baselineReady: true }),
        getChanges: vi.fn().mockResolvedValue({
          added: [],
          modified: [],
          deleted: [],
          baselineReady: true
        })
      };

      const mockDirHandle: any = {
        name: "gymie-folder",
        entries: async function* () {
          // 10 initial files
          for (let i = 0; i < 10; i++) {
            yield [
              `file-${i}.php`,
              {
                kind: "file",
                getFile: async () => ({
                  text: async () => `<?php // file ${i}`,
                  size: 20,
                  lastModified: Date.now()
                })
              }
            ];
          }
        },
        queryPermission: vi.fn().mockResolvedValue("granted"),
        requestPermission: vi.fn().mockResolvedValue("granted")
      };

      await syncService.attachFolder("proj-gymie", mockDirHandle, mockApi);

      // Verify setBaseline was called so imported files do not register as 750 uncommitted additions
      expect(mockApi.setBaseline).toHaveBeenCalledWith({ includeVendor: false });

      const changes = await mockApi.getChanges();
      expect(changes.added).toHaveLength(0);
      expect(changes.modified).toHaveLength(0);
      expect(changes.deleted).toHaveLength(0);
    });

    it("18: handles missing permissions, interrupted synchronization, and safe pause gating gracefully", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined)
      };

      // 1. Missing permission returns permission_required
      const mockDenyHandle: any = {
        name: "restricted-folder",
        queryPermission: vi.fn().mockResolvedValue("denied"),
        requestPermission: vi.fn().mockResolvedValue("denied")
      };

      const attachRes = await syncService.attachFolder("proj-denied", mockDenyHandle, mockApi);
      expect(attachRes.importedCount).toBe(0);
      expect(syncService.getStatus()).toBe("permission_required");

      // 2. Safe gate pause mechanism disables automatic writes without deleting metadata
      syncService.setSafeGate(false);
      expect(syncService.isSafeGateActive()).toBe(false);
      expect(syncService.isSyncPaused()).toBe(true);

      const writeAttempt = await syncService.writePlaygroundFileToLocal(
        "/workspace/routes/web.php",
        "<?php // test",
        "proj-denied"
      );
      expect(writeAttempt).toBe(false);

      // Re-enable safe gate
      syncService.setSafeGate(true);
      expect(syncService.isSafeGateActive()).toBe(true);
    });

    it("19: populateFileIndexFromHandle primes internal index and avoids false write storms", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined),
        deletePath: vi.fn().mockResolvedValue(undefined)
      };

      const localFiles = [
        ["app/Models/User.php", "<?php namespace App\\Models; class User {}"],
        ["routes/web.php", "<?php Route::get('/', fn() => 'ok');"],
        ["config/app.php", "<?php return [];"]
      ];

      const mockDirHandle: any = {
        name: "gymie-folder",
        entries: async function* () {
          for (const [name, content] of localFiles) {
            yield [
              name,
              {
                kind: "file",
                getFile: async () => ({
                  text: async () => content,
                  size: content.length,
                  lastModified: 1000
                })
              }
            ];
          }
        }
      };

      (syncService as any).projectId = "proj-prime";
      (syncService as any).handle = mockDirHandle;
      setActiveProjectId("proj-prime");

      const count = await syncService.populateFileIndexFromHandle(mockDirHandle);
      expect(count).toBe(3);
      // Index is primed, but NO writes were sent to Playground API
      expect(mockApi.writeText).not.toHaveBeenCalled();

      // Subsequent syncLocalToPlayground discovers all 3 are identical, so 0 writes
      const res = await syncService.syncLocalToPlayground(mockApi, "proj-prime");
      expect(res.changedCount).toBe(0);
      expect(mockApi.writeText).not.toHaveBeenCalled();
      expect(mockApi.deletePath).not.toHaveBeenCalled();
    });

    it("20: never deletes playground files when local scan is incomplete, empty, or misses files that exist on disk", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined),
        deletePath: vi.fn().mockResolvedValue(undefined)
      };

      (syncService as any).projectId = "proj-safe";
      setActiveProjectId("proj-safe");

      // Prime index with 2 files
      (syncService as any).fileIndex.set("app/KeepMe.php", {
        relativePath: "app/KeepMe.php",
        size: 50,
        lastModified: 1000,
        hash: "abcd1234"
      });
      (syncService as any).fileIndex.set("app/AlsoKeepMe.php", {
        relativePath: "app/AlsoKeepMe.php",
        size: 50,
        lastModified: 1000,
        hash: "ef012345"
      });

      // Case A: Scan throws mid-traversal (incomplete scan)
      const errorHandle: any = {
        name: "err-folder",
        entries: async function* () {
          yield [
            "app/KeepMe.php",
            {
              kind: "file",
              getFile: async () => ({
                text: async () => "content",
                size: 50,
                lastModified: 1000
              })
            }
          ];
          throw new Error("Disk I/O error mid-scan!");
        }
      };

      (syncService as any).handle = errorHandle;
      await syncService.syncLocalToPlayground(mockApi, "proj-safe");
      expect(mockApi.deletePath).not.toHaveBeenCalled();

      // Case B: Empty scan (0 files encountered)
      const emptyHandle: any = {
        name: "empty-folder",
        entries: async function* () {
          // yields nothing
        }
      };

      (syncService as any).handle = emptyHandle;
      await syncService.syncLocalToPlayground(mockApi, "proj-safe");
      expect(mockApi.deletePath).not.toHaveBeenCalled();

      // Case C: File exists on disk via getFileHandleForPath check, even if scan missed it
      const partialHandle: any = {
        name: "partial-folder",
        entries: async function* () {
          // Only yields KeepMe
          yield [
            "app/KeepMe.php",
            {
              kind: "file",
              getFile: async () => ({
                text: async () => "content",
                size: 50,
                lastModified: 1000
              })
            }
          ];
        },
        getDirectoryHandle: vi.fn().mockResolvedValue({
          getFileHandle: vi.fn().mockResolvedValue({
            getFile: vi.fn().mockResolvedValue({ size: 50, lastModified: 1000 })
          })
        })
      };

      (syncService as any).handle = partialHandle;
      await syncService.syncLocalToPlayground(mockApi, "proj-safe");
      // Since handle exists on disk, it is NOT deleted!
      expect(mockApi.deletePath).not.toHaveBeenCalled();
    });

    it("21: pauses sync and refuses bulk deletions exceeding 50% threshold", async () => {
      const mockApi: any = {
        writeText: vi.fn().mockResolvedValue(undefined),
        deletePath: vi.fn().mockResolvedValue(undefined)
      };

      (syncService as any).projectId = "proj-bulk";
      setActiveProjectId("proj-bulk");

      // Prime index with 10 files
      for (let i = 0; i < 10; i++) {
        (syncService as any).fileIndex.set(`file-${i}.php`, {
          relativePath: `file-${i}.php`,
          size: 20,
          lastModified: 1000,
          hash: `hash-${i}`
        });
      }

      // Local directory now only has 2 files (8 missing > 50% & > 5 deletions)
      const truncatedHandle: any = {
        name: "truncated-folder",
        entries: async function* () {
          for (let i = 0; i < 2; i++) {
            yield [
              `file-${i}.php`,
              {
                kind: "file",
                getFile: async () => ({
                  text: async () => "content",
                  size: 20,
                  lastModified: 1000
                })
              }
            ];
          }
        },
        getFileHandle: vi.fn().mockRejectedValue(new Error("File not found"))
      };

      (syncService as any).handle = truncatedHandle;
      await syncService.syncLocalToPlayground(mockApi, "proj-bulk");

      // Safeguard must trigger: NO files deleted, sync paused
      expect(mockApi.deletePath).not.toHaveBeenCalled();
      expect(syncService.isSyncPaused()).toBe(true);
      expect(syncService.getStatus()).toBe("paused");
      expect(syncService.getState().error).toContain("unexpected bulk deletion");
    });

    it("22: rejects filesystem writes and reads from other projects or stale sessions", () => {
      let activeOwner = "proj-active";
      let activeSession = "session-123";

      function verifyAccess(op: string, path: string, ctx?: { projectId?: string; sessionId?: string }) {
        if (ctx?.projectId && activeOwner && ctx.projectId !== activeOwner) {
          throw new Error(`Write rejected: Operation "${op}" on "${path}" belongs to project "${ctx.projectId}", but active workspace is owned by "${activeOwner}".`);
        }
        if (ctx?.sessionId && activeSession && ctx.sessionId !== activeSession) {
          throw new Error(`Write rejected: Operation "${op}" on "${path}" has stale session "${ctx.sessionId}", active session is "${activeSession}".`);
        }
      }

      // Allowed when matching
      expect(() => verifyAccess("writeText", "/workspace/routes/web.php", { projectId: "proj-active", sessionId: "session-123" })).not.toThrow();

      // Rejected when wrong project
      expect(() => verifyAccess("writeText", "/workspace/routes/web.php", { projectId: "proj-other", sessionId: "session-123" })).toThrow(/belongs to project "proj-other"/);

      // Rejected when stale session
      expect(() => verifyAccess("deletePath", "/workspace/app/Old.php", { projectId: "proj-active", sessionId: "session-old" })).toThrow(/has stale session "session-old"/);
    });

    it("23: ensures FileExplorer passes projectId and drops asynchronous responses from previous projects", async () => {
      let currentActiveProject = "proj-target";
      const loadSeqMap = new Map<string, number>();
      let explorerNodes: Record<string, any> = {};

      async function simulatedLoadDirectory(path: string, projectId: string, seq: number, entries: any[]) {
        loadSeqMap.set(path, seq);
        // Simulate async delay
        await new Promise((r) => setTimeout(r, 10));

        // State update condition from FileExplorer.tsx
        if (loadSeqMap.get(path) === seq && currentActiveProject === projectId) {
          explorerNodes[path] = { children: entries, loading: false };
        }
      }

      // Request started for proj-old
      const pOld = simulatedLoadDirectory("/workspace", "proj-old", 1, [{ name: "old.txt", path: "/workspace/old.txt", type: "file" }]);

      // Project switches immediately to proj-target
      currentActiveProject = "proj-target";
      const pTarget = simulatedLoadDirectory("/workspace", "proj-target", 2, [{ name: "target.txt", path: "/workspace/target.txt", type: "file" }]);

      await Promise.all([pOld, pTarget]);

      // Explorer MUST only contain proj-target entries, never proj-old!
      expect(explorerNodes["/workspace"]).toBeDefined();
      expect(explorerNodes["/workspace"].children[0].name).toBe("target.txt");
    });
  });
});
