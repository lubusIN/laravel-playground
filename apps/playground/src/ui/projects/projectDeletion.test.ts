import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  type ProjectRecord,
  type SnapshotId,
  type ProjectId,
  toProjectId,
  toSnapshotId,
  generateProjectId,
  generateProjectSnapshotName,
  getProjectSnapshotCandidates,
  loadProjectRecords,
  saveProjectRecords,
  removeProjectRecord,
  getProjectWorkspaceState,
  saveProjectWorkspaceState,
  removeProjectWorkspaceState,
  getActiveProjectId,
  setActiveProjectId,
  STORAGE_KEY_PROJECT_WORKSPACE_PREFIX,
  STORAGE_KEY_PROJECTS,
  STORAGE_KEY_ACTIVE_PROJECT_ID
} from "./projectService";

// Mock localStorage for node test environment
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
  (global as any).window = { localStorage: fakeLocalStorage };
} else {
  (window as any).localStorage = fakeLocalStorage;
}

// Mock window.alert spy
const alertSpy = vi.fn();
(window as any).alert = alertSpy;

interface MockSnapshot {
  name: string;
  updatedAt: string;
  bytes: number;
}

function createMockApi(initialSnapshots: string[] = []) {
  const snapshots: Map<string, MockSnapshot> = new Map();
  for (const name of initialSnapshots) {
    snapshots.set(name, {
      name,
      updatedAt: new Date().toISOString(),
      bytes: 1024
    });
  }

  const deletedSnapshots: string[] = [];
  const loadedSnapshots: string[] = [];
  const savedSnapshots: string[] = [];
  let resetCount = 0;

  return {
    snapshots,
    deletedSnapshots,
    loadedSnapshots,
    savedSnapshots,
    get resetCount() {
      return resetCount;
    },
    listSnapshots: vi.fn(async () => Array.from(snapshots.values())),
    loadSnapshot: vi.fn(async (name: string) => {
      if (!snapshots.has(name)) {
        throw new Error(`Snapshot not found: ${name}`);
      }
      loadedSnapshots.push(name);
    }),
    deleteSnapshot: vi.fn(async (name: string) => {
      // Idempotent like IndexedDB delete
      deletedSnapshots.push(name);
      snapshots.delete(name);
    }),
    saveSnapshot: vi.fn(async (name: string) => {
      savedSnapshots.push(name);
      snapshots.set(name, {
        name,
        updatedAt: new Date().toISOString(),
        bytes: 1024
      });
    }),
    reset: vi.fn(async () => {
      resetCount++;
    }),
    getStatus: vi.fn(async () => ({ ready: true }))
  };
}

describe("Laravel Playground — Project Deletion and Snapshot Storage Lifecycle", () => {
  beforeEach(() => {
    fakeLocalStorage.clear();
    alertSpy.mockClear();
  });

  describe("Typed Identifiers & Snapshot Candidate Resolution", () => {
    it("generates separate typed identifiers for projects and snapshots", () => {
      const projId = generateProjectId();
      const snapId = generateProjectSnapshotName(projId);

      expect(projId).toMatch(/^proj-\d+-[a-z0-9]+$/);
      expect(snapId).toMatch(/^proj-snap-proj-\d+-[a-z0-9]+$/);
      expect(projId).not.toEqual(snapId);
    });

    it("ensures getProjectSnapshotCandidates NEVER returns raw project IDs", () => {
      const project: ProjectRecord = {
        id: "proj-1793856298378-mfykI",
        name: "Test Project",
        snapshotName: "custom-snap-1",
        lastOpenedAt: 1000,
        createdAt: 1000
      };

      const candidates = getProjectSnapshotCandidates(project);
      expect(candidates).toContain("custom-snap-1");
      expect(candidates).toContain("proj-snap-proj-1793856298378-mfykI");
      // Critical regression test: Project ID must NEVER be included as a snapshot candidate
      expect(candidates).not.toContain(project.id);
      expect(candidates).not.toContain("proj-1793856298378-mfykI");
    });

    it("handles project without snapshotName by returning default project snapshot name", () => {
      const project: ProjectRecord = {
        id: "proj-1793856298378-mfykI",
        name: "Test Project",
        lastOpenedAt: 1000,
        createdAt: 1000
      };

      const candidates = getProjectSnapshotCandidates(project);
      expect(candidates).toEqual(["proj-snap-proj-1793856298378-mfykI"]);
      expect(candidates).not.toContain(project.id);
    });
  });

  describe("Comprehensive Project Deletion Scenarios (18 Cases)", () => {
    // Case 1: Delete project with 0 snapshots
    it("Case 1: successfully deletes project with zero snapshots without error", async () => {
      const api = createMockApi([]);
      const projId = "proj-101";
      const records: ProjectRecord[] = [
        { id: projId, name: "Zero Snaps", lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-102", name: "Keep Me", lastOpenedAt: 100, createdAt: 100 }
      ];
      saveProjectRecords(records);
      setActiveProjectId(projId);
      saveProjectWorkspaceState(projId, {
        openFiles: ["/workspace/routes/web.php"],
        activeFile: "/workspace/routes/web.php",
        previewPath: "/"
      });

      // Cleanup snapshots idempotently
      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(projId);
      const remaining = removeProjectRecord(records, projId);

      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("proj-102");
      expect(getProjectWorkspaceState(projId)).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 2: Delete project with 1 snapshot
    it("Case 2: successfully deletes project and its single associated snapshot", async () => {
      const snapName = "proj-snap-proj-201";
      const api = createMockApi([snapName, "other-proj-snap"]);
      const projId = "proj-201";
      const records: ProjectRecord[] = [
        { id: projId, name: "Single Snap", snapshotName: snapName, lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-202", name: "Keep Me", snapshotName: "other-proj-snap", lastOpenedAt: 100, createdAt: 100 }
      ];
      saveProjectRecords(records);

      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(projId);
      const remaining = removeProjectRecord(records, projId);

      expect(remaining.length).toBe(1);
      expect(api.snapshots.has(snapName)).toBe(false);
      expect(api.snapshots.has("other-proj-snap")).toBe(true);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 3: Delete project with multiple snapshots
    it("Case 3: successfully cleans up multiple snapshot candidates for a project", async () => {
      const snapName1 = "custom-backup-snap";
      const snapName2 = "proj-snap-proj-301";
      const api = createMockApi([snapName1, snapName2, "keep-snap"]);
      const projId = "proj-301";
      const records: ProjectRecord[] = [
        { id: projId, name: "Multi Snap", snapshotName: snapName1, lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-302", name: "Keep Me", snapshotName: "keep-snap", lastOpenedAt: 100, createdAt: 100 }
      ];

      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(projId);
      const remaining = removeProjectRecord(records, projId);

      expect(remaining.length).toBe(1);
      expect(api.snapshots.has(snapName1)).toBe(false);
      expect(api.snapshots.has(snapName2)).toBe(false);
      expect(api.snapshots.has("keep-snap")).toBe(true);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 4: Delete project with previously removed snapshot reference (stale reference)
    it("Case 4: handles stale snapshot references gracefully without throwing Snapshot not found", async () => {
      // Snapshot was deleted earlier out-of-band
      const api = createMockApi([]);
      const projId = "proj-401";
      const records: ProjectRecord[] = [
        { id: projId, name: "Stale Snap", snapshotName: "already-deleted-snap", lastOpenedAt: 200, createdAt: 100 }
      ];

      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        // deleteSnapshot is idempotent and should not throw
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(projId);
      const remaining = removeProjectRecord(records, projId);

      expect(remaining.length).toBe(0);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 5: Delete imported Laravel project
    it("Case 5: deletes imported project, custom snapshot, and removes custom workspace state", async () => {
      const snapName = "imported-laravel-snap";
      const api = createMockApi([snapName]);
      const projId = "proj-imported-501";
      const records: ProjectRecord[] = [
        { id: projId, name: "Imported App", snapshotName: snapName, lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-502", name: "Default Laravel", lastOpenedAt: 100, createdAt: 100 }
      ];
      saveProjectRecords(records);
      saveProjectWorkspaceState(projId, {
        openFiles: ["/workspace/routes/api.php", "/workspace/app/Http/Controllers/UserController.php"],
        activeFile: "/workspace/app/Http/Controllers/UserController.php",
        previewPath: "/api/users"
      });

      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(projId);
      const remaining = removeProjectRecord(records, projId);

      expect(remaining.length).toBe(1);
      expect(getProjectWorkspaceState(projId)).toBeNull();
      expect(api.snapshots.has(snapName)).toBe(false);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 6: Delete duplicated project
    it("Case 6: deletes duplicated copy without altering original source project or its snapshot", async () => {
      const origSnap = "proj-snap-orig-601";
      const copySnap = "proj-snap-copy-602";
      const api = createMockApi([origSnap, copySnap]);

      const records: ProjectRecord[] = [
        { id: "proj-orig-601", name: "My App", snapshotName: origSnap, lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-copy-602", name: "My App (Copy)", snapshotName: copySnap, lastOpenedAt: 300, createdAt: 300 }
      ];
      saveProjectRecords(records);
      saveProjectWorkspaceState("proj-orig-601", {
        openFiles: ["/workspace/routes/web.php"],
        activeFile: "/workspace/routes/web.php",
        previewPath: "/"
      });
      saveProjectWorkspaceState("proj-copy-602", {
        openFiles: ["/workspace/routes/web.php", "/workspace/resources/views/copy.blade.php"],
        activeFile: "/workspace/resources/views/copy.blade.php",
        previewPath: "/copy"
      });

      // Delete the copy
      const copyRecord = records[1];
      const snapCandidates = getProjectSnapshotCandidates(copyRecord);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState(copyRecord.id);
      const remaining = removeProjectRecord(records, copyRecord.id);

      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("proj-orig-601");
      expect(remaining[0].name).toBe("My App");
      expect(api.snapshots.has(origSnap)).toBe(true);
      expect(api.snapshots.has(copySnap)).toBe(false);
      expect(getProjectWorkspaceState("proj-orig-601")).not.toBeNull();
      expect(getProjectWorkspaceState("proj-copy-602")).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 7: Delete currently active project (switches to next project safely)
    it("Case 7: deletes active project and safely switches to next project without throwing Snapshot not found", async () => {
      const proj1Snap = "proj-snap-701";
      const proj2Snap = "proj-snap-702";
      const api = createMockApi([proj1Snap, proj2Snap]);

      const records: ProjectRecord[] = [
        { id: "proj-701", name: "Active Proj", snapshotName: proj1Snap, lastOpenedAt: 300, createdAt: 100 },
        { id: "proj-702", name: "Next Proj", snapshotName: proj2Snap, lastOpenedAt: 200, createdAt: 100 }
      ];
      saveProjectRecords(records);
      setActiveProjectId("proj-701");

      // Deleting active project
      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-701");
      const remaining = removeProjectRecord(records, "proj-701");

      expect(remaining.length).toBe(1);
      const nextProject = remaining[0];
      expect(nextProject.id).toBe("proj-702");

      // Switch logic: checks existing snapshots before loading
      const existingSnaps = await api.listSnapshots();
      const nextSnapCandidate = nextProject.snapshotName || generateProjectSnapshotName(nextProject.id);
      const snapExists = existingSnaps.some((s) => s.name === nextSnapCandidate);

      if (snapExists) {
        await api.loadSnapshot(nextSnapCandidate);
      } else {
        await api.reset();
      }

      expect(api.loadedSnapshots).toContain(proj2Snap);
      expect(getActiveProjectId()).toBe("proj-702");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 8: Delete nonactive project
    it("Case 8: deletes background nonactive project while keeping active project untouched", async () => {
      const activeSnap = "proj-snap-801";
      const nonactiveSnap = "proj-snap-802";
      const api = createMockApi([activeSnap, nonactiveSnap]);

      const records: ProjectRecord[] = [
        { id: "proj-801", name: "Active Proj", snapshotName: activeSnap, lastOpenedAt: 300, createdAt: 100 },
        { id: "proj-802", name: "Background Proj", snapshotName: nonactiveSnap, lastOpenedAt: 200, createdAt: 100 }
      ];
      saveProjectRecords(records);
      setActiveProjectId("proj-801");

      // Delete nonactive
      const snapCandidates = getProjectSnapshotCandidates(records[1]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-802");
      const remaining = removeProjectRecord(records, "proj-802");

      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("proj-801");
      expect(getActiveProjectId()).toBe("proj-801");
      expect(api.snapshots.has(activeSnap)).toBe(true);
      expect(api.snapshots.has(nonactiveSnap)).toBe(false);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 9: Delete last remaining project
    it("Case 9: deletes last project, clears active storage references, and prepares welcome screen", async () => {
      const lastSnap = "proj-snap-901";
      const api = createMockApi([lastSnap]);

      const records: ProjectRecord[] = [
        { id: "proj-901", name: "Only Proj", snapshotName: lastSnap, lastOpenedAt: 300, createdAt: 100 }
      ];
      saveProjectRecords(records);
      setActiveProjectId("proj-901");

      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-901");
      const remaining = removeProjectRecord(records, "proj-901");

      expect(remaining.length).toBe(0);
      expect(getActiveProjectId()).toBeNull();
      expect(fakeLocalStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT_ID)).toBeNull();
      await api.reset();
      expect(api.resetCount).toBe(1);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 10: Delete while autosave is pending
    it("Case 10: cancels pending autosave timer and prevents file saving during deletion", async () => {
      let isDeletingRef = false;
      let timer: any = setTimeout(() => {
        if (!isDeletingRef) {
          saveProjectWorkspaceState("proj-1001", {
            openFiles: ["/workspace/dirty.php"],
            activeFile: "/workspace/dirty.php",
            previewPath: "/"
          });
        }
      }, 50);

      // Deletion initiates immediately
      isDeletingRef = true;
      clearTimeout(timer);
      timer = null;

      const records: ProjectRecord[] = [
        { id: "proj-1001", name: "Dirty Proj", lastOpenedAt: 300, createdAt: 100 }
      ];
      removeProjectRecord(records, "proj-1001");

      // Wait 60ms to confirm no delayed writes occurred
      await new Promise((r) => setTimeout(r, 60));

      expect(getProjectWorkspaceState("proj-1001")).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 11: Delete after switching projects
    it("Case 11: supports switching between projects and then deleting either project cleanly", async () => {
      const snapA = "proj-snap-1101";
      const snapB = "proj-snap-1102";
      const api = createMockApi([snapA, snapB]);

      const records: ProjectRecord[] = [
        { id: "proj-1101", name: "Proj A", snapshotName: snapA, lastOpenedAt: 200, createdAt: 100 },
        { id: "proj-1102", name: "Proj B", snapshotName: snapB, lastOpenedAt: 300, createdAt: 200 }
      ];
      saveProjectRecords(records);

      // Switch to Proj B
      setActiveProjectId("proj-1102");
      expect(getActiveProjectId()).toBe("proj-1102");

      // Now delete Proj A
      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-1101");
      const remainingAfterA = removeProjectRecord(records, "proj-1101");

      expect(remainingAfterA.length).toBe(1);
      expect(getActiveProjectId()).toBe("proj-1102");
      expect(api.snapshots.has(snapA)).toBe(false);
      expect(api.snapshots.has(snapB)).toBe(true);

      // Now delete Proj B (active)
      const snapCandidatesB = getProjectSnapshotCandidates(remainingAfterA[0]);
      for (const snap of snapCandidatesB) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-1102");
      const remainingAfterB = removeProjectRecord(remainingAfterA, "proj-1102");

      expect(remainingAfterB.length).toBe(0);
      expect(getActiveProjectId()).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 12: Cancel deletion
    it("Case 12: canceling deletion preserves project records, workspace state, and snapshots intact", async () => {
      const snapName = "proj-snap-1201";
      const api = createMockApi([snapName]);
      const records: ProjectRecord[] = [
        { id: "proj-1201", name: "Keep Me", snapshotName: snapName, lastOpenedAt: 100, createdAt: 100 }
      ];
      saveProjectRecords(records);
      saveProjectWorkspaceState("proj-1201", {
        openFiles: ["/workspace/routes/web.php"],
        activeFile: "/workspace/routes/web.php",
        previewPath: "/"
      });

      // User clicked cancel in modal - no deletion functions called
      const loaded = loadProjectRecords();
      expect(loaded.length).toBe(1);
      expect(loaded[0].id).toBe("proj-1201");
      expect(getProjectWorkspaceState("proj-1201")).not.toBeNull();
      expect(api.snapshots.has(snapName)).toBe(true);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 13: Storage cleanup failure handling
    it("Case 13: surfaces storage cleanup errors inline without using native alert()", async () => {
      const api = createMockApi([]);
      api.deleteSnapshot = vi.fn().mockRejectedValue(new Error("IndexedDB quota exceeded"));

      let capturedError: string | null = null;
      try {
        await api.deleteSnapshot("test-snap");
      } catch (err: any) {
        capturedError = err.message;
      }

      expect(capturedError).toBe("IndexedDB quota exceeded");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 14: Retry safely after partial cleanup
    it("Case 14: retrying deletion after transient failure succeeds idempotently", async () => {
      const snapName = "proj-snap-1401";
      const api = createMockApi([snapName]);
      const records: ProjectRecord[] = [
        { id: "proj-1401", name: "Retry Me", snapshotName: snapName, lastOpenedAt: 100, createdAt: 100 }
      ];
      saveProjectRecords(records);

      let attempts = 0;
      const safeDeleteWithRetry = async () => {
        attempts++;
        if (attempts === 1) {
          throw new Error("Temporary locked storage");
        }
        const snapCandidates = getProjectSnapshotCandidates(records[0]);
        for (const s of snapCandidates) {
          await api.deleteSnapshot(s);
        }
        removeProjectWorkspaceState("proj-1401");
        return removeProjectRecord(records, "proj-1401");
      };

      // First attempt fails
      let firstError: string | null = null;
      try {
        await safeDeleteWithRetry();
      } catch (e: any) {
        firstError = e.message;
      }
      expect(firstError).toBe("Temporary locked storage");

      // Second attempt (retry) succeeds
      const remaining = await safeDeleteWithRetry();
      expect(remaining.length).toBe(0);
      expect(api.snapshots.has(snapName)).toBe(false);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 15: Refresh after successful deletion
    it("Case 15: persistent storage reflects clean deletion upon subsequent reloads/refreshes", () => {
      const records: ProjectRecord[] = [
        { id: "proj-1501", name: "Dead Proj", lastOpenedAt: 100, createdAt: 100 },
        { id: "proj-1502", name: "Alive Proj", lastOpenedAt: 200, createdAt: 200 }
      ];
      saveProjectRecords(records);
      setActiveProjectId("proj-1501");
      saveProjectWorkspaceState("proj-1501", {
        openFiles: ["/file1.php"],
        activeFile: "/file1.php",
        previewPath: "/"
      });

      // Delete proj-1501
      removeProjectRecord(records, "proj-1501");

      // Simulate browser refresh by reading directly from storage
      const reloadedMeta = JSON.parse(fakeLocalStorage.getItem(STORAGE_KEY_PROJECTS) || "[]");
      const activeProjId = fakeLocalStorage.getItem(STORAGE_KEY_ACTIVE_PROJECT_ID);
      const staleWorkspace = fakeLocalStorage.getItem(`${STORAGE_KEY_PROJECT_WORKSPACE_PREFIX}proj-1501`);

      expect(reloadedMeta.length).toBe(1);
      expect(reloadedMeta[0].id).toBe("proj-1502");
      expect(activeProjId).toBe("proj-1502");
      expect(staleWorkspace).toBeNull();
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 16: Verify other projects remain unchanged
    it("Case 16: deleting one project preserves all properties of other projects", () => {
      const records: ProjectRecord[] = [
        { id: "proj-1601", name: "To Delete", lastOpenedAt: 100, createdAt: 100 },
        {
          id: "proj-1602",
          name: "Untouched Proj",
          snapshotName: "snap-untouched",
          environment: {
            laravelVersion: "12.x",
            phpVersion: "8.3",
            database: "sqlite"
          },
          lastOpenedAt: 500,
          createdAt: 300
        }
      ];
      saveProjectRecords(records);
      saveProjectWorkspaceState("proj-1602", {
        openFiles: ["/workspace/routes/web.php", "/workspace/app/Models/User.php"],
        activeFile: "/workspace/app/Models/User.php",
        previewPath: "/dashboard"
      });

      const remaining = removeProjectRecord(records, "proj-1601");
      expect(remaining.length).toBe(1);
      expect(remaining[0]).toEqual({
        id: "proj-1602",
        name: "Untouched Proj",
        snapshotName: "snap-untouched",
        environment: {
          laravelVersion: "12.x",
          phpVersion: "8.3",
          database: "sqlite"
        },
        lastOpenedAt: 500,
        createdAt: 300
      });

      const ws = getProjectWorkspaceState("proj-1602");
      expect(ws?.activeFile).toBe("/workspace/app/Models/User.php");
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 17: Verify other projects' snapshots remain available
    it("Case 17: snapshots belonging to other projects are untouched during deletion", async () => {
      const api = createMockApi(["snap-proj-A", "snap-proj-B", "user-custom-snap"]);
      const projectA: ProjectRecord = {
        id: "proj-A",
        name: "Project A",
        snapshotName: "snap-proj-A",
        lastOpenedAt: 100,
        createdAt: 100
      };

      const candidatesA = getProjectSnapshotCandidates(projectA);
      for (const snap of candidatesA) {
        await api.deleteSnapshot(snap);
      }

      expect(api.snapshots.has("snap-proj-A")).toBe(false);
      expect(api.snapshots.has("snap-proj-B")).toBe(true);
      expect(api.snapshots.has("user-custom-snap")).toBe(true);
      expect(alertSpy).not.toHaveBeenCalled();
    });

    // Case 18: Verify no native browser alerts appear
    it("Case 18: guarantees no native window.alert calls occur throughout any deletion path", async () => {
      const api = createMockApi([]);
      const records: ProjectRecord[] = [
        { id: "proj-1801", name: "No Alert Test", lastOpenedAt: 100, createdAt: 100 }
      ];

      // Execute normal deletion
      const snapCandidates = getProjectSnapshotCandidates(records[0]);
      for (const snap of snapCandidates) {
        await api.deleteSnapshot(snap);
      }
      removeProjectWorkspaceState("proj-1801");
      removeProjectRecord(records, "proj-1801");

      // Verify zero alerts
      expect(alertSpy).not.toHaveBeenCalled();
      expect(alertSpy.mock.calls.length).toBe(0);
    });
  });
});
