import { describe, it, expect, beforeEach } from "vitest";
import {
  generateDuplicateName,
  validateProjectName,
  cloneProjectWorkspaceState,
  getRecentProjects,
  renameProject,
  syncProjectsWithSnapshots,
  getProjectWorkspaceState,
  saveProjectWorkspaceState,
  removeProjectWorkspaceState,
  removeProjectRecord,
  getActiveProjectId,
  setActiveProjectId,
  saveProjectRecords,
  loadProjectRecords,
  generateProjectId,
  generateProjectSnapshotName,
  type ProjectRecord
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

describe("projectService", () => {
  beforeEach(() => {
    fakeLocalStorage.clear();
  });

  describe("generateDuplicateName", () => {
    it("appends (Copy) to a project name", () => {
      expect(generateDuplicateName("Gymie", [])).toBe("Gymie (Copy)");
    });

    it("increments to (Copy 2) if (Copy) already exists", () => {
      expect(generateDuplicateName("Gymie", ["Gymie", "Gymie (Copy)"])).toBe("Gymie (Copy 2)");
    });

    it("increments sequentially when multiple copies exist", () => {
      expect(generateDuplicateName("Gymie (Copy)", ["Gymie", "Gymie (Copy)", "Gymie (Copy 2)"])).toBe(
        "Gymie (Copy 3)"
      );
    });

    it("handles Untitled Project fallback", () => {
      expect(generateDuplicateName("", [])).toBe("Untitled Project (Copy)");
    });
  });

  describe("renameProject", () => {
    const initialRecords: ProjectRecord[] = [
      { id: "1", name: "Gymie", lastOpenedAt: 100, createdAt: 100 },
      { id: "2", name: "Filament Demo", lastOpenedAt: 90, createdAt: 90 }
    ];

    it("renames a project and trims whitespace", () => {
      const { updatedProject, updatedRecords } = renameProject(initialRecords, "1", "  Gymie App  ");
      expect(updatedProject.name).toBe("Gymie App");
      expect(updatedRecords[0].name).toBe("Gymie App");
      expect(updatedRecords[1].name).toBe("Filament Demo");
    });

    it("throws error for empty names", () => {
      expect(() => renameProject(initialRecords, "1", "   ")).toThrow("Project name cannot be empty");
    });

    it("throws error for names exceeding 60 characters", () => {
      const longName = "A".repeat(61);
      expect(() => renameProject(initialRecords, "1", longName)).toThrow("60 characters or less");
    });

    it("throws error if project id is not found", () => {
      expect(() => renameProject(initialRecords, "nonexistent", "New Name")).toThrow("Project not found");
    });
  });

  describe("getRecentProjects", () => {
    it("returns up to limit sorted by lastOpenedAt descending with active indication", () => {
      const records: ProjectRecord[] = [
        { id: "1", name: "Old Project", lastOpenedAt: 100, createdAt: 100 },
        { id: "2", name: "Active Project", lastOpenedAt: 500, createdAt: 200 },
        { id: "3", name: "Recent Project", lastOpenedAt: 400, createdAt: 300 },
        { id: "4", name: "Another Project", lastOpenedAt: 300, createdAt: 250 },
        { id: "5", name: "Fifth Project", lastOpenedAt: 200, createdAt: 150 },
        { id: "6", name: "Sixth Project", lastOpenedAt: 50, createdAt: 50 }
      ];

      const recent = getRecentProjects(records, "2", 5);
      expect(recent.length).toBe(5);
      expect(recent[0].id).toBe("2");
      expect(recent[0].isCurrent).toBe(true);
      expect(recent[1].id).toBe("3");
      expect(recent[1].isCurrent).toBe(false);
      expect(recent[4].id).toBe("1");
    });
  });

  describe("syncProjectsWithSnapshots", () => {
    it("synchronizes with snapshots and active workspace name", () => {
      const snapshots = [
        { name: "Gymie Snapshot", updatedAt: "2026-10-30T10:00:00Z", bytes: 1024 },
        { name: "Starter Kit", updatedAt: "2026-10-29T10:00:00Z", bytes: 2048 }
      ];

      const { projects, activeProject } = syncProjectsWithSnapshots([], snapshots, "Gymie Snapshot");
      expect(projects.length).toBe(2);
      expect(activeProject.name).toBe("Gymie Snapshot");
      expect(activeProject.snapshotName).toBe("Gymie Snapshot");
    });
  });

  describe("workspace state persistence", () => {
    it("saves and loads project workspace state", () => {
      expect(getProjectWorkspaceState("proj-1")).toBeNull();

      const state = {
        openFiles: ["/workspace/routes/web.php", "/workspace/resources/views/welcome.blade.php"],
        activeFile: "/workspace/resources/views/welcome.blade.php",
        previewPath: "/api/user"
      };

      saveProjectWorkspaceState("proj-1", state);

      const loaded = getProjectWorkspaceState("proj-1");
      expect(loaded).toEqual(state);
    });

    it("removes workspace state when project is removed", () => {
      saveProjectWorkspaceState("proj-1", {
        openFiles: ["/workspace/routes/web.php"],
        activeFile: "/workspace/routes/web.php",
        previewPath: "/"
      });
      setActiveProjectId("proj-1");

      const records: ProjectRecord[] = [
        { id: "proj-1", name: "Gymie", lastOpenedAt: 100, createdAt: 100 },
        { id: "proj-2", name: "Filament", lastOpenedAt: 90, createdAt: 90 }
      ];

      const remaining = removeProjectRecord(records, "proj-1");
      expect(remaining.length).toBe(1);
      expect(remaining[0].id).toBe("proj-2");
      expect(getProjectWorkspaceState("proj-1")).toBeNull();
      expect(getActiveProjectId()).toBe("proj-2");
    });

    it("clones workspace state from one project to another", () => {
      const state = {
        openFiles: ["/workspace/routes/web.php", "/workspace/app/Models/User.php"],
        activeFile: "/workspace/app/Models/User.php",
        previewPath: "/dashboard"
      };
      saveProjectWorkspaceState("proj-src", state);
      cloneProjectWorkspaceState("proj-src", "proj-dest");

      const cloned = getProjectWorkspaceState("proj-dest");
      expect(cloned).toEqual(state);
    });
  });

  describe("validateProjectName", () => {
    it("returns error for empty or whitespace-only name", () => {
      expect(validateProjectName("")).toBe("Project name cannot be empty.");
      expect(validateProjectName("   ")).toBe("Project name cannot be empty.");
    });

    it("returns error for names exceeding 60 characters", () => {
      const longName = "a".repeat(61);
      expect(validateProjectName(longName)).toBe("Project name must be 60 characters or less.");
    });

    it("returns error for names with illegal characters", () => {
      expect(validateProjectName("Project/One")).toBe('Project name cannot contain / \\ : * ? " < > |');
      expect(validateProjectName("Project:Demo")).toBe('Project name cannot contain / \\ : * ? " < > |');
      expect(validateProjectName("Project?Test")).toBe('Project name cannot contain / \\ : * ? " < > |');
      expect(validateProjectName('Project"Quote')).toBe('Project name cannot contain / \\ : * ? " < > |');
    });

    it("returns null for valid project names", () => {
      expect(validateProjectName("Gymie (Copy)")).toBeNull();
      expect(validateProjectName("My Laravel 12 App")).toBeNull();
      expect(validateProjectName("project_v1.0-final")).toBeNull();
    });
  });

  describe("generateProjectId & generateProjectSnapshotName", () => {
    it("generates unique project IDs prefixed with proj-", () => {
      const id1 = generateProjectId();
      const id2 = generateProjectId();
      expect(id1).toMatch(/^proj-\d+-[a-z0-9]+$/);
      expect(id2).toMatch(/^proj-\d+-[a-z0-9]+$/);
      expect(id1).not.toBe(id2);
    });

    it("generates project snapshot name prefixed with proj-snap-", () => {
      expect(generateProjectSnapshotName("proj-123")).toBe("proj-snap-proj-123");
    });
  });

  describe("saveProjectRecords & loadProjectRecords", () => {
    it("persists records and loads them back accurately", () => {
      const records: ProjectRecord[] = [
        {
          id: "proj-101",
          name: "Invoice App",
          createdAt: 1000,
          lastOpenedAt: 1000,
          environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
        }
      ];
      saveProjectRecords(records);
      const loaded = loadProjectRecords();
      expect(loaded).toHaveLength(1);
      expect(loaded[0].id).toBe("proj-101");
      expect(loaded[0].name).toBe("Invoice App");
      expect(loaded[0].environment?.laravelVersion).toBe("12.x");
    });

    it("throws a user-friendly error on QuotaExceededError", () => {
      const originalSetItem = fakeLocalStorage.setItem;
      fakeLocalStorage.setItem = () => {
        const err = new Error("Quota exceeded");
        err.name = "QuotaExceededError";
        throw err;
      };
      try {
        expect(() => saveProjectRecords([])).toThrow(
          "Browser storage quota exceeded. Free up storage to create new projects."
        );
      } finally {
        fakeLocalStorage.setItem = originalSetItem;
      }
    });
  });
});
