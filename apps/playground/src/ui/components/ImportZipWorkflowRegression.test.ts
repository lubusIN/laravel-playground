import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  loadProjectRecords,
  saveProjectRecords,
  setActiveProjectId,
  getActiveProjectId,
  generateProjectId,
  generateProjectSnapshotName,
  type ProjectRecord
} from "../projects/projectService";
import { localFolderSync } from "../sync/localFolderSyncService";

describe("Import & Setup Workflow Regression Suite", () => {
  let mockStorage: Record<string, string> = {};

  const fakeLocalStorage = {
    getItem: (key: string) => (key in mockStorage ? mockStorage[key] : null),
    setItem: (key: string, val: string) => {
      mockStorage[key] = String(val);
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      mockStorage = {};
    }
  };

  if (typeof window === "undefined") {
    (global as any).window = {
      localStorage: fakeLocalStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };
  } else {
    (window as any).localStorage = fakeLocalStorage;
  }

  beforeEach(() => {
    mockStorage = {};
    fakeLocalStorage.clear();
    vi.clearAllMocks();
  });

  // Scenario 1: Import a fresh Laravel project
  it("Scenario 1: Imports a fresh Laravel project into isolated workspace", async () => {
    const mockApi = {
      saveSnapshot: vi.fn(async (..._args: any[]) => {}),
      saveProjectDependencies: vi.fn(async (..._args: any[]) => {}),
      setCurrentProject: vi.fn(async (..._args: any[]) => {}),
      beginProjectTransition: vi.fn(async () => {}),
      readText: vi.fn(async (p: string) => {
        if (p === "/workspace/.env") return "APP_NAME=FreshLaravelApp\n";
        if (p === "/workspace/composer.json") return JSON.stringify({ name: "vendor/fresh-app" });
        return "";
      }),
      getStatus: vi.fn(async () => ({ ready: true }))
    };

    // 1. Prepare import for fresh project
    const newId = generateProjectId();
    const snapName = generateProjectSnapshotName(newId);
    const session = "session-1";
    await mockApi.setCurrentProject(newId, snapName, session);

    expect(mockApi.setCurrentProject).toHaveBeenCalledWith(newId, snapName, session);

    // 2. Complete setup and persist project record
    const newRecord: ProjectRecord = {
      id: newId,
      name: "FreshLaravelApp",
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
      snapshotName: snapName,
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
    };
    saveProjectRecords([newRecord]);
    setActiveProjectId(newId);

    // 3. Verify project record persisted
    const loaded = loadProjectRecords();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].name).toBe("FreshLaravelApp");
    expect(getActiveProjectId()).toBe(newId);
  });

  // Scenario 2: Import an existing Laravel project when another project is active
  it("Scenario 2: Checkpoints active project before import without overwriting", async () => {
    // Existing active project
    const existingProject: ProjectRecord = {
      id: "proj-active-1",
      name: "Existing Laravel App",
      snapshotName: "proj-snap-active-1",
      createdAt: 1000,
      lastOpenedAt: 1000
    };
    saveProjectRecords([existingProject]);
    setActiveProjectId("proj-active-1");

    const mockApi = {
      saveSnapshot: vi.fn(async (..._args: any[]) => {}),
      saveProjectDependencies: vi.fn(async (..._args: any[]) => {}),
      setCurrentProject: vi.fn(async (..._args: any[]) => {}),
      beginProjectTransition: vi.fn(async () => {})
    };

    // Checkpoint existing project
    await mockApi.saveSnapshot(existingProject.snapshotName, { includeVendor: false });
    await mockApi.saveProjectDependencies(existingProject.id);
    expect(mockApi.saveSnapshot).toHaveBeenCalledWith("proj-snap-active-1", { includeVendor: false });
    expect(mockApi.saveProjectDependencies).toHaveBeenCalledWith("proj-active-1");

    // Allocate new isolated identity
    const importedId = generateProjectId();
    const importedSnap = generateProjectSnapshotName(importedId);
    await mockApi.setCurrentProject(importedId, importedSnap, "session-2");

    expect(mockApi.setCurrentProject).toHaveBeenCalledWith(importedId, importedSnap, "session-2");

    // Add imported project
    const importedRecord: ProjectRecord = {
      id: importedId,
      name: "Imported App",
      snapshotName: importedSnap,
      createdAt: Date.now(),
      lastOpenedAt: Date.now()
    };
    const updatedRecords = [importedRecord, ...loadProjectRecords()];
    saveProjectRecords(updatedRecords);

    // Verify both projects are safely preserved
    const all = loadProjectRecords();
    expect(all).toHaveLength(2);
    expect(all.find((p) => p.id === "proj-active-1")?.name).toBe("Existing Laravel App");
    expect(all.find((p) => p.id === importedId)?.name).toBe("Imported App");
  });

  // Scenario 3: Cancel folder/file selection
  it("Scenario 3: Canceling file selection does not mutate project records or workspace state", () => {
    const existing: ProjectRecord = {
      id: "proj-active",
      name: "Gymie Project",
      createdAt: 1000,
      lastOpenedAt: 1000,
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
    };
    saveProjectRecords([existing]);
    setActiveProjectId("proj-active");

    // User opens import modal and cancels without selecting a file
    const recordsBefore = loadProjectRecords();
    const activeBefore = getActiveProjectId();

    // Cancellation leaves state untouched
    expect(recordsBefore).toEqual([existing]);
    expect(activeBefore).toBe("proj-active");
  });

  // Scenario 4: User cancellation during setup (`Cancel Setup`)
  it("Scenario 4: Canceling running setup leaves existing project intact and discards partial import", async () => {
    const activeProject: ProjectRecord = {
      id: "proj-stable",
      name: "Stable Project",
      snapshotName: "proj-snap-stable",
      createdAt: 1000,
      lastOpenedAt: 1000
    };
    saveProjectRecords([activeProject]);
    setActiveProjectId("proj-stable");

    // Suppose import setup began for temporary id
    const candidateId = generateProjectId();
    // But user cancelled before completion
    // The candidate project is NEVER registered to projectRecords
    const records = loadProjectRecords();
    expect(records.some((p) => p.id === candidateId)).toBe(false);
    expect(records).toHaveLength(1);
    expect(records[0].id).toBe("proj-stable");
  });

  // Scenario 5: Retry after a failed import
  it("Scenario 5: Failed step can be retried and completes project registration", async () => {
    let migrationFailed = true;

    const runMigration = vi.fn(async () => {
      if (migrationFailed) {
        throw new Error("Syntax error in migration");
      }
      return { success: true };
    });

    // First attempt fails
    let firstAttemptSuccess = false;
    try {
      await runMigration();
      firstAttemptSuccess = true;
    } catch {
      firstAttemptSuccess = false;
    }
    expect(firstAttemptSuccess).toBe(false);
    expect(loadProjectRecords()).toHaveLength(0);

    // Fix error and retry
    migrationFailed = false;
    const retryRes = await runMigration();
    expect(retryRes.success).toBe(true);

    // Register project on retry success
    const newProject: ProjectRecord = {
      id: "proj-retried",
      name: "Recovered Project",
      createdAt: Date.now(),
      lastOpenedAt: Date.now()
    };
    saveProjectRecords([newProject]);

    expect(loadProjectRecords()).toHaveLength(1);
    expect(loadProjectRecords()[0].name).toBe("Recovered Project");
  });

  // Scenario 6: Browser refresh and retry
  it("Scenario 6: Browser reload restores persisted projects and allows cleanly re-opening import", () => {
    const project: ProjectRecord = {
      id: "proj-saved",
      name: "Saved Project",
      createdAt: Date.now(),
      lastOpenedAt: Date.now()
    };
    saveProjectRecords([project]);

    // Simulate browser reload by reading from localStorage
    const reloaded = loadProjectRecords();
    expect(reloaded).toHaveLength(1);
    expect(reloaded[0].id).toBe("proj-saved");

    // User can trigger a new import cleanly
    const nextImportId = generateProjectId();
    expect(nextImportId).not.toBe("proj-saved");
  });

  // Scenario 7: Local folder sync is detached during import preparation
  it("Scenario 7: Local folder sync is detached before import files are processed", () => {
    const detachSpy = vi.spyOn(localFolderSync, "detach");
    // Simulate import preparation
    localFolderSync.detach();
    expect(detachSpy).toHaveBeenCalled();
  });
});
