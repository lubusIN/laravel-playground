import { describe, it, expect, beforeEach } from "vitest";
import {
  parseFilePath,
  matchFuzzy,
  getHighlightedSegments,
  rankFileMatches,
  getRecentFiles,
  addRecentFile,
  clearRecentFiles
} from "./searchUtils";

describe("searchUtils", () => {
  describe("parseFilePath", () => {
    it("parses workspace files correctly", () => {
      const res = parseFilePath("/workspace/app/Http/Controllers/UserController.php");
      expect(res.filename).toBe("UserController.php");
      expect(res.dir).toBe("app/Http/Controllers/");
      expect(res.relativePath).toBe("app/Http/Controllers/UserController.php");
    });

    it("parses root files correctly", () => {
      const res = parseFilePath("/workspace/.env");
      expect(res.filename).toBe(".env");
      expect(res.dir).toBe("");
      expect(res.relativePath).toBe(".env");
    });
  });

  describe("matchFuzzy", () => {
    it("matches exact substring sequentially", () => {
      const res = matchFuzzy("UserController.php", "User");
      expect(res.matched).toBe(true);
      expect(res.indices).toEqual([0, 1, 2, 3]);
    });

    it("matches camelCase initials", () => {
      const res = matchFuzzy("UserController.php", "UC");
      expect(res.matched).toBe(true);
      expect(res.indices).toEqual([0, 4]);
    });

    it("returns false when characters are not in order", () => {
      const res = matchFuzzy("UserController.php", "xyz");
      expect(res.matched).toBe(false);
      expect(res.indices).toEqual([]);
    });
  });

  describe("getHighlightedSegments", () => {
    it("breaks string into highlighted and non-highlighted segments", () => {
      const segments = getHighlightedSegments("web.php", [0, 1, 2]);
      expect(segments).toEqual([
        { text: "web", highlight: true },
        { text: ".php", highlight: false }
      ]);
    });

    it("handles non-consecutive indices", () => {
      const segments = getHighlightedSegments("UserController", [0, 4]);
      expect(segments).toEqual([
        { text: "U", highlight: true },
        { text: "ser", highlight: false },
        { text: "C", highlight: true },
        { text: "ontroller", highlight: false }
      ]);
    });
  });

  describe("rankFileMatches", () => {
    const files = [
      "/workspace/routes/web.php",
      "/workspace/app/Http/Controllers/WebController.php",
      "/workspace/app/Http/Controllers/UserController.php",
      "/workspace/resources/views/welcome.blade.php",
      "/workspace/routes/api.php",
      "/workspace/routes/console.php",
      "/workspace/app/Models/User.php",
      "/workspace/config/app.php"
    ];

    it("prioritizes exact filename match (Tier 1) over partial matches", () => {
      const results = rankFileMatches(files, "web.php");
      expect(results[0]?.filename).toBe("web.php");
      expect(results[0]?.tier).toBe(1);
    });

    it("ranks filename prefix (Tier 2) over contains (Tier 3) and path matches (Tier 5)", () => {
      // "user" matches "User.php" (Tier 1/2) and "UserController.php" (Tier 2)
      const results = rankFileMatches(files, "user");
      expect(results[0]?.filename).toBe("User.php");
      expect(results[1]?.filename).toBe("UserController.php");
      expect(results[0]?.tier).toBe(1); // "user" === base of "User.php"
      expect(results[1]?.tier).toBe(2);
    });

    it("ranks path match in Tier 5 when filename doesn't match", () => {
      const results = rankFileMatches(files, "config");
      // "config/app.php" matches on directory path
      const match = results.find((r) => r.path === "/workspace/config/app.php");
      expect(match).toBeDefined();
      expect(match?.tier).toBe(5);
    });
  });

  describe("Recent files storage", () => {
    let mockStore: Record<string, string> = {};

    beforeEach(() => {
      mockStore = {};
      (globalThis as any).localStorage = {
        getItem: (k: string) => mockStore[k] ?? null,
        setItem: (k: string, v: string) => {
          mockStore[k] = v;
        },
        removeItem: (k: string) => {
          delete mockStore[k];
        },
        clear: () => {
          mockStore = {};
        }
      };
      clearRecentFiles("gymie");
    });

    it("adds, retrieves, and clears recent files per project", () => {
      const project = "gymie";
      expect(getRecentFiles(project)).toEqual([]);

      addRecentFile(project, "/workspace/routes/web.php");
      addRecentFile(project, "/workspace/app/Models/User.php");

      expect(getRecentFiles(project)).toEqual([
        "/workspace/app/Models/User.php",
        "/workspace/routes/web.php"
      ]);

      // Adding existing file brings it to the front
      addRecentFile(project, "/workspace/routes/web.php");
      expect(getRecentFiles(project)).toEqual([
        "/workspace/routes/web.php",
        "/workspace/app/Models/User.php"
      ]);

      clearRecentFiles(project);
      expect(getRecentFiles(project)).toEqual([]);
    });
  });
});
