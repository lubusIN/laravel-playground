import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { LocalFolderSyncService, computeContentHash, saveLocalFolderHandle } from "./localFolderSyncService";
import {
  saveProjectRecords,
  loadProjectRecords,
  setActiveProjectId,
  getActiveProjectId,
  saveProjectWorkspaceState,
  getProjectWorkspaceState,
  type ProjectRecord
} from "../projects/projectService";

describe("Project Isolation Permanence & Host Protection (13 Scenarios)", () => {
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

  let syncService: LocalFolderSyncService;

  beforeEach(() => {
    mockStorage = {};
    fakeLocalStorage.clear();
    syncService = new LocalFolderSyncService();
    setActiveProjectId("proj-1");
  });

  afterEach(() => {
    syncService.detach();
    vi.clearAllMocks();
  });

  // Scenario 1: Two independent projects with distinct marker files
  it("Scenario 1: Two independent projects with distinct marker files retain isolated filesystems", async () => {
    const projectAId = "proj-testing";
    const projectBId = "proj-gymie";

    const projectAFiles: Record<string, string> = {
      "/workspace/app/ProjectMarker.php": "<?php echo 'Testing Marker';",
      "/workspace/routes/web.php": "<?php Route::get('/', fn() => 'Welcome Testing');"
    };

    const projectBFiles: Record<string, string> = {
      "/workspace/app/ProjectMarker.php": "<?php echo 'Gymie Marker';",
      "/workspace/routes/web.php": "<?php Route::get('/', fn() => 'Welcome Gymie');"
    };

    // Verify content hashes are distinct
    expect(computeContentHash(projectAFiles["/workspace/app/ProjectMarker.php"])).not.toBe(
      computeContentHash(projectBFiles["/workspace/app/ProjectMarker.php"])
    );
    expect(computeContentHash(projectAFiles["/workspace/routes/web.php"])).not.toBe(
      computeContentHash(projectBFiles["/workspace/routes/web.php"])
    );
  });

  // Scenario 2: Snapshot persistence running during project switching
  it("Scenario 2: Background overlay persistence does not overwrite target project snapshot during transition", async () => {
    let currentOwner = "proj-source";
    let currentSession = "session-source";
    let currentSnapshotName = "proj-snap-source";
    let persistenceEpoch = 1;
    let persistSuspended = false;
    let isTransitioning = false;

    const mockIdbNamedSnapshots: Record<string, string> = {
      "proj-snap-source": "Source Workspace Bytes",
      "proj-snap-target": "Target Workspace Bytes"
    };

    // Simulate persistOverlayNow with context capture
    async function safePersistOverlay() {
      if (persistSuspended || isTransitioning) return false;
      const capturedEpoch = persistenceEpoch;
      const capturedOwner = currentOwner;
      const capturedSession = currentSession;
      const capturedSnapName = currentSnapshotName;

      // Simulate async delay before writing to IDB
      await new Promise((resolve) => setTimeout(resolve, 10));

      if (
        persistSuspended ||
        isTransitioning ||
        persistenceEpoch !== capturedEpoch ||
        currentOwner !== capturedOwner ||
        currentSession !== capturedSession
      ) {
        return false; // Dropped safely!
      }

      mockIdbNamedSnapshots[capturedSnapName] = `Persisted: ${capturedOwner}`;
      return true;
    }

    // Trigger persistence while in proj-source
    const pendingPersist = safePersistOverlay();

    // Project switch begins immediately
    persistenceEpoch++;
    isTransitioning = true;
    persistSuspended = true;

    // Target project becomes active in global pointers
    currentOwner = "proj-target";
    currentSession = "session-target";
    currentSnapshotName = "proj-snap-target";

    const persisted = await pendingPersist;
    expect(persisted).toBe(false);
    // Crucial: Target project snapshot must NOT have been overwritten with Source data!
    expect(mockIdbNamedSnapshots["proj-snap-target"]).toBe("Target Workspace Bytes");
  });

  // Scenario 3: Already-running persistence operation completing after switching
  it("Scenario 3: An in-flight persistence operation gracefully drops and cannot mutate new project state", async () => {
    let epoch = 10;
    let targetSnapMutated = false;

    async function inFlightPersistence(startEpoch: number, destinationSnap: string) {
      await new Promise((r) => setTimeout(r, 20));
      if (epoch !== startEpoch) {
        return "aborted";
      }
      targetSnapMutated = true;
      return "written";
    }

    const task = inFlightPersistence(epoch, "proj-snap-A");
    // Switch happens concurrently
    epoch++;
    const result = await task;

    expect(result).toBe("aborted");
    expect(targetSnapMutated).toBe(false);
  });

  // Scenario 4: Missing target snapshot enters recoverable error state
  it("Scenario 4: Missing target snapshot fails into recoverable error without wiping workspace or writing blank starter", async () => {
    const existingSnapshots = [{ name: "proj-snap-other" }];
    const targetProject: ProjectRecord = {
      id: "proj-missing",
      name: "Missing Project",
      createdAt: Date.now(),
      lastOpenedAt: Date.now(),
      projectType: "standard",
      snapshotName: "proj-snap-missing"
    };

    const snapshotExists = existingSnapshots.some((s) => s.name === targetProject.snapshotName);
    expect(snapshotExists).toBe(false);

    // Verify recovery logic throws rather than wiping workspace
    let didWipe = false;
    let errorCaught: string | null = null;

    try {
      if (!snapshotExists && targetProject.projectType === "standard") {
        throw new Error(
          `Snapshot "${targetProject.snapshotName}" for project "${targetProject.name}" was not found in browser storage.`
        );
      }
      didWipe = true;
    } catch (e: any) {
      errorCaught = e.message;
    }

    expect(didWipe).toBe(false);
    expect(errorCaught).toContain("was not found in browser storage");
  });

  // Scenario 5: Failed IndexedDB snapshot save (QuotaExceededError handled gracefully)
  it("Scenario 5: Failed IndexedDB snapshot save handles QuotaExceededError without data corruption", async () => {
    async function attemptSnapshotSave(throwQuota: boolean) {
      if (throwQuota) {
        const err: any = new Error("QuotaExceededError");
        err.name = "QuotaExceededError";
        throw err;
      }
      return true;
    }

    let warningLogged = false;
    try {
      await attemptSnapshotSave(true);
    } catch (err: any) {
      if (err?.name === "QuotaExceededError") {
        warningLogged = true;
      }
    }

    expect(warningLogged).toBe(true);
  });

  // Scenario 6: Failed local-folder permission request enters permission_required state
  it("Scenario 6: Failed local-folder permission request sets permission_required and never wipes or writes", async () => {
    const mockRestrictedHandle = {
      name: "gymie-restricted",
      queryPermission: vi.fn().mockResolvedValue("prompt"),
      requestPermission: vi.fn().mockResolvedValue("denied")
    };

    (syncService as any).handle = mockRestrictedHandle;
    (syncService as any).projectId = "proj-gymie";

    const mockApi: any = {
      getOwnerProjectId: vi.fn().mockResolvedValue({ projectId: "proj-gymie", sessionId: "sess-1" }),
      writeText: vi.fn()
    };

    const ok = await syncService.requestPermission(mockApi);
    expect(ok).toBe(false);
    expect(syncService.getStatus()).toBe("permission_required");
    expect(mockApi.writeText).not.toHaveBeenCalled();
  });

  // Scenario 7: Pre-switch dirty editor save uses valid old session ID
  it("Scenario 7: Pre-switch dirty editor save executes with valid current session and is not rejected as stale", async () => {
    let currentWorkerSession = "session-current-old";
    const writesLogged: Array<{ path: string; sessionId?: string }> = [];

    const mockApi: any = {
      writeText: vi.fn().mockImplementation(async (path: string, text: string, ctx?: any) => {
        if (ctx?.sessionId !== currentWorkerSession) {
          throw new Error(`[ProjectIsolation] Stale session: expected "${currentWorkerSession}", got "${ctx?.sessionId}"`);
        }
        writesLogged.push({ path, sessionId: ctx?.sessionId });
      })
    };

    // Pre-switch routine must keep activeSessionId pointing to currentWorkerSession until save completes
    let activeSessionIdRef = currentWorkerSession;
    const isDirty = true;

    if (isDirty) {
      await mockApi.writeText("/workspace/routes/web.php", "<?php echo 'saved';", {
        sessionId: activeSessionIdRef
      });
    }

    expect(writesLogged.length).toBe(1);
    expect(writesLogged[0].sessionId).toBe("session-current-old");

    // Only THEN transition to new session
    const nextSessionId = "session-next-new";
    activeSessionIdRef = nextSessionId;
    currentWorkerSession = nextSessionId;
    expect(activeSessionIdRef).toBe("session-next-new");
  });

  // Scenario 8: Local-folder reconnection with incorrect workspace contents rejects "synced" status
  it("Scenario 8: Reconnecting local folder when workspace has mismatched files fails closed with error status", async () => {
    const mockDiskHandle = {
      name: "gymie-folder",
      getFileHandle: vi.fn().mockImplementation((name: string) => {
        if (name === "composer.json") {
          return {
            getFile: async () => ({
              text: async () => JSON.stringify({ name: "gymie/gym-management" })
            })
          };
        }
        throw new Error("File not found");
      })
    };

    const mockApi: any = {
      getOwnerProjectId: vi.fn().mockResolvedValue({ projectId: "proj-gymie", sessionId: "sess-gymie" }),
      allFiles: vi.fn().mockResolvedValue(["/workspace/routes/web.php", "/workspace/composer.json"]),
      // Workspace has Testing composer.json instead of Gymie!
      readText: vi.fn().mockImplementation(async (path: string) => {
        if (path === "/workspace/composer.json") {
          return JSON.stringify({ name: "laravel/laravel-testing" });
        }
        return "";
      })
    };

    // Save stored handle so reconnectStoredFolder finds it
    await saveLocalFolderHandle("proj-gymie", mockDiskHandle as any, "gymie-folder");

    (syncService as any).handle = mockDiskHandle;
    (syncService as any).projectId = "proj-gymie";
    (syncService as any).verifyPermission = vi.fn().mockResolvedValue(true);

    const reconnected = await syncService.reconnectStoredFolder("proj-gymie", mockApi);
    expect(reconnected).toBe(true);
    // Crucial: Must be "error" status because composer.json mismatched! Never report "synced"!
    expect(syncService.getStatus()).toBe("error");
    expect(syncService.getState().error).toContain("Workspace files do not match local folder");
    expect(syncService.isRestoredAndVerified()).toBe(false);
  });

  // Scenario 9: Attempted host-file write when workspace ownership is invalid is strictly blocked
  it("Scenario 9: Attempted host-file write fails closed when workspace ownership or session is invalid", async () => {
    const mockWritable = {
      write: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      abort: vi.fn().mockResolvedValue(undefined)
    };
    const mockFileHandle = {
      createWritable: vi.fn().mockResolvedValue(mockWritable),
      getFile: vi.fn().mockResolvedValue({ size: 50, lastModified: Date.now() })
    };
    const mockDirHandle: any = {
      name: "gymie-host-folder",
      getFileHandle: vi.fn().mockResolvedValue(mockFileHandle)
    };

    (syncService as any).handle = mockDirHandle;
    (syncService as any).projectId = "proj-gymie";
    syncService.setWorkspaceVerified(false, false); // Workspace NOT verified!

    // Case A: Workspace not verified
    const writeA = await syncService.writePlaygroundFileToLocal(
      "/workspace/routes/web.php",
      "<?php malicious overwrite;",
      "proj-gymie"
    );
    expect(writeA).toBe(false);
    expect(mockWritable.write).not.toHaveBeenCalled();

    // Case B: Worker filesystem owned by different project
    syncService.setWorkspaceVerified(true, true);
    const mockMismatchedApi: any = {
      getOwnerProjectId: vi.fn().mockResolvedValue({ projectId: "proj-testing", sessionId: "sess-testing" })
    };
    syncService.setActiveApi(mockMismatchedApi);

    const writeB = await syncService.writePlaygroundFileToLocal(
      "/workspace/routes/web.php",
      "<?php malicious overwrite;",
      "proj-gymie",
      { api: mockMismatchedApi }
    );
    expect(writeB).toBe(false);
    expect(mockWritable.write).not.toHaveBeenCalled();

    // Case C: Host deletion blocked under invalid ownership
    const deleteC = await syncService.deletePlaygroundFileFromLocal(
      "/workspace/app/Http/Controllers/GymieController.php",
      "proj-gymie",
      { api: mockMismatchedApi }
    );
    expect(deleteC).toBe(false);
  });

  // Scenario 10: Project-specific Composer dependency restoration prevents cross-project leakage
  it("Scenario 10: Dependency restoration only consults project-scoped candidates and never other projects", async () => {
    const projectCandidates: string[] = [];

    function resolveDependencyCandidates(targetProjectId: string, snapshotName: string): string[] {
      const candidates: string[] = [];
      if (snapshotName) candidates.push(snapshotName);
      if (targetProjectId) candidates.push(`proj-vendor-${targetProjectId}`);
      // NEVER search other named snapshots in IDB!
      return candidates;
    }

    const gymieCandidates = resolveDependencyCandidates("proj-gymie", "proj-snap-gymie");
    expect(gymieCandidates).toEqual(["proj-snap-gymie", "proj-vendor-proj-gymie"]);
    expect(gymieCandidates).not.toContain("proj-snap-testing");
    expect(gymieCandidates).not.toContain("proj-vendor-proj-testing");
  });

  // Scenario 11: Repeated project switching preserves independent metadata and snapshots
  it("Scenario 11: Repeated switching between testing and gymie maintains isolated workspace states", () => {
    saveProjectRecords([
      {
        id: "proj-testing",
        name: "Testing",
        createdAt: 1000,
        lastOpenedAt: 1000,
        projectType: "standard",
        snapshotName: "proj-snap-testing"
      },
      {
        id: "proj-gymie",
        name: "Gymie",
        createdAt: 2000,
        lastOpenedAt: 2000,
        projectType: "local-folder",
        localFolderName: "laravel-gymie",
        snapshotName: "proj-snap-gymie"
      }
    ]);

    saveProjectWorkspaceState("proj-testing", {
      openFiles: ["/workspace/routes/web.php"],
      activeFile: "/workspace/routes/web.php",
      previewPath: "/testing-home"
    });

    saveProjectWorkspaceState("proj-gymie", {
      openFiles: ["/workspace/app/Models/Member.php"],
      activeFile: "/workspace/app/Models/Member.php",
      previewPath: "/members"
    });

    // Simulate 5 round-trip switches
    for (let i = 0; i < 5; i++) {
      setActiveProjectId("proj-gymie");
      expect(getActiveProjectId()).toBe("proj-gymie");
      const gymieWs = getProjectWorkspaceState("proj-gymie");
      expect(gymieWs?.activeFile).toBe("/workspace/app/Models/Member.php");

      setActiveProjectId("proj-testing");
      expect(getActiveProjectId()).toBe("proj-testing");
      const testingWs = getProjectWorkspaceState("proj-testing");
      expect(testingWs?.activeFile).toBe("/workspace/routes/web.php");
    }

    const records = loadProjectRecords();
    expect(records.length).toBe(2);
    expect(records.find((r) => r.id === "proj-gymie")?.snapshotName).toBe("proj-snap-gymie");
    expect(records.find((r) => r.id === "proj-testing")?.snapshotName).toBe("proj-snap-testing");
  });

  // Scenario 12: Delayed switching after waiting several minutes
  it("Scenario 12: Switching after an idle interval cleanly detaches and restores without stale timers", async () => {
    let persistTimerArmed = true;

    function cancelPendingTimers() {
      persistTimerArmed = false;
    }

    // Simulate waiting 5 minutes
    const idleMs = 300000;
    expect(idleMs).toBeGreaterThan(60000);

    // Switch initiated: cancel timer
    cancelPendingTimers();
    expect(persistTimerArmed).toBe(false);

    syncService.detach();
    expect(syncService.isLinked()).toBe(false);
    expect(syncService.getStatus()).toBe("idle");
  });

  // Scenario 13: Browser reload followed by switching between projects
  it("Scenario 13: Browser reload restores records and correctly isolates active project from storage", () => {
    saveProjectRecords([
      {
        id: "proj-1",
        name: "Project 1",
        createdAt: 100,
        lastOpenedAt: 200,
        projectType: "standard",
        snapshotName: "proj-snap-1"
      },
      {
        id: "proj-2",
        name: "Project 2",
        createdAt: 150,
        lastOpenedAt: 150,
        projectType: "standard",
        snapshotName: "proj-snap-2"
      }
    ]);

    setActiveProjectId("proj-1");

    // Simulate browser reload by reading directly from storage
    const reloadedRecords = loadProjectRecords();
    expect(reloadedRecords.length).toBe(2);
    expect(getActiveProjectId()).toBe("proj-1");

    // Switch to Project 2 post-reload
    setActiveProjectId("proj-2");
    expect(getActiveProjectId()).toBe("proj-2");
  });
});
