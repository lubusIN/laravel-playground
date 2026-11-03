import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  loadProjectRecords,
  saveProjectRecords,
  getActiveProjectId,
  setActiveProjectId,
  getProjectWorkspaceState,
  saveProjectWorkspaceState,
  removeProjectRecord,
  STORAGE_KEY_PROJECTS,
  STORAGE_KEY_ACTIVE_PROJECT_ID,
  type ProjectRecord
} from "./projects/projectService";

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

// Emulate startup routing decision helper matching App.tsx initial state calculation
function determineStartupState(): {
  appScreen: "welcome" | "initializing" | "workspace";
  targetProject: ProjectRecord | null;
  workspaceState: { openFiles: string[]; activeFile: string; previewPath: string } | null;
} {
  const records = loadProjectRecords();
  if (records.length === 0) {
    return {
      appScreen: "welcome",
      targetProject: null,
      workspaceState: null
    };
  }

  const activeId = getActiveProjectId();
  const targetProject =
    (activeId ? records.find((p) => p.id === activeId) : null) ||
    [...records].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0] ||
    null;

  if (!targetProject) {
    return {
      appScreen: "welcome",
      targetProject: null,
      workspaceState: null
    };
  }

  const ws = getProjectWorkspaceState(targetProject.id);

  return {
    appScreen: "initializing",
    targetProject,
    workspaceState: ws
  };
}

describe("Startup Routing & Refresh State Machine", () => {
  beforeEach(() => {
    fakeLocalStorage.clear();
  });

  describe("Scenario A: First-time user (no saved projects)", () => {
    it("defaults directly to welcome screen and does not restore any project", () => {
      const startup = determineStartupState();
      expect(startup.appScreen).toBe("welcome");
      expect(startup.targetProject).toBeNull();
      expect(startup.workspaceState).toBeNull();
    });
  });

  describe("Scenario B: Existing user (1 saved project)", () => {
    it("boots directly to initializing/restoring screen without welcome screen flash", () => {
      const savedProjects: ProjectRecord[] = [
        {
          id: "proj-gymie",
          name: "Gymie",
          lastOpenedAt: 1000,
          createdAt: 1000,
          snapshotName: "proj-snap-proj-gymie"
        }
      ];
      saveProjectRecords(savedProjects);
      setActiveProjectId("proj-gymie");

      saveProjectWorkspaceState("proj-gymie", {
        openFiles: ["/workspace/routes/web.php", "/workspace/app/Models/User.php"],
        activeFile: "/workspace/app/Models/User.php",
        previewPath: "/dashboard"
      });

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("initializing");
      expect(startup.targetProject?.id).toBe("proj-gymie");
      expect(startup.targetProject?.name).toBe("Gymie");
      expect(startup.workspaceState?.openFiles).toEqual([
        "/workspace/routes/web.php",
        "/workspace/app/Models/User.php"
      ]);
      expect(startup.workspaceState?.activeFile).toBe("/workspace/app/Models/User.php");
      expect(startup.workspaceState?.previewPath).toBe("/dashboard");
    });
  });

  describe("Scenario C: Multiple saved projects", () => {
    it("reopens the last successfully active project and preserves other projects", () => {
      const savedProjects: ProjectRecord[] = [
        {
          id: "proj-1",
          name: "Gymie",
          lastOpenedAt: 500,
          createdAt: 100,
          snapshotName: "snap-1"
        },
        {
          id: "proj-2",
          name: "Filament Admin",
          lastOpenedAt: 900,
          createdAt: 200,
          snapshotName: "snap-2"
        },
        {
          id: "proj-3",
          name: "API Service",
          lastOpenedAt: 300,
          createdAt: 300,
          snapshotName: "snap-3"
        }
      ];
      saveProjectRecords(savedProjects);
      // User last activated proj-2
      setActiveProjectId("proj-2");

      saveProjectWorkspaceState("proj-2", {
        openFiles: ["/workspace/routes/api.php"],
        activeFile: "/workspace/routes/api.php",
        previewPath: "/api/status"
      });

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("initializing");
      expect(startup.targetProject?.id).toBe("proj-2");
      expect(startup.targetProject?.name).toBe("Filament Admin");
      expect(startup.workspaceState?.previewPath).toBe("/api/status");

      // Verify all other projects are preserved in storage
      const allProjects = loadProjectRecords();
      expect(allProjects.length).toBe(3);
      expect(allProjects.map((p) => p.name)).toEqual(["Gymie", "Filament Admin", "API Service"]);
    });

    it("restores newest project if active project ID is unset", () => {
      const savedProjects: ProjectRecord[] = [
        { id: "proj-1", name: "Gymie", lastOpenedAt: 500, createdAt: 100 },
        { id: "proj-2", name: "Newest Active", lastOpenedAt: 1200, createdAt: 200 }
      ];
      saveProjectRecords(savedProjects);
      // No active ID explicitly stored

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("initializing");
      expect(startup.targetProject?.id).toBe("proj-2");
      expect(startup.targetProject?.name).toBe("Newest Active");
    });
  });

  describe("Scenario D: Invalid or deleted last-active project", () => {
    it("safely falls back to the latest valid saved project if remembered project is missing", () => {
      const savedProjects: ProjectRecord[] = [
        { id: "proj-valid", name: "Valid Project", lastOpenedAt: 800, createdAt: 100 }
      ];
      saveProjectRecords(savedProjects);
      setActiveProjectId("deleted-or-nonexistent-project");

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("initializing");
      expect(startup.targetProject?.id).toBe("proj-valid");
      expect(startup.targetProject?.name).toBe("Valid Project");
    });

    it("safely recovers to welcome screen if saved projects metadata is corrupted JSON", () => {
      fakeLocalStorage.setItem(STORAGE_KEY_PROJECTS, "INVALID_CORRUPT_JSON{[[");

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("welcome");
      expect(startup.targetProject).toBeNull();
    });

    it("safely updates active project reference when active project is deleted", () => {
      const savedProjects: ProjectRecord[] = [
        { id: "proj-a", name: "Project A", lastOpenedAt: 500, createdAt: 100 },
        { id: "proj-b", name: "Project B", lastOpenedAt: 700, createdAt: 200 }
      ];
      saveProjectRecords(savedProjects);
      setActiveProjectId("proj-a");

      const remaining = removeProjectRecord(savedProjects, "proj-a");
      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("proj-b");
      expect(getActiveProjectId()).toBe("proj-b");

      const startup = determineStartupState();
      expect(startup.appScreen).toBe("initializing");
      expect(startup.targetProject?.id).toBe("proj-b");
    });
  });
});

