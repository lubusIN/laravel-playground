import { describe, it, expect, vi } from "vitest";
import {
  escapeRegex,
  buildSearchRegex,
  detectLineEnding,
  normalizeLineEndings,
  findMatchesInText,
  formatSearchMatches,
  groupMatchesByFile,
  replaceOneInText,
  replaceAllInText,
  calculateReplaceAllPlan,
  applyReplaceAllPlan,
  applyUndoOperation
} from "./searchReplaceService";

describe("searchReplaceService", () => {
  describe("Regex helpers", () => {
    it("escapes regex special characters", () => {
      expect(escapeRegex("User::find($id)")).toBe("User::find\\(\\$id\\)");
      expect(escapeRegex("foo.bar*baz?")).toBe("foo\\.bar\\*baz\\?");
    });

    it("builds valid search regex with case sensitivity and whole word options", () => {
      const r1 = buildSearchRegex("User", { caseSensitive: false, wholeWord: false });
      expect(r1).not.toBeNull();
      expect("user".match(r1!)).toBeTruthy();

      const r2 = buildSearchRegex("User", { caseSensitive: true, wholeWord: false });
      expect(r2).not.toBeNull();
      expect("user".match(r2!)).toBeNull();
      expect("User".match(r2!)).toBeTruthy();

      const r3 = buildSearchRegex("User", { wholeWord: true });
      expect(r3).not.toBeNull();
      expect("UserController".match(r3!)).toBeNull();
      expect("use App\\Models\\User;".match(r3!)).toBeTruthy();
    });

    it("handles regular expressions mode", () => {
      const regex = buildSearchRegex("User\\d+", { isRegex: true });
      expect(regex).not.toBeNull();
      expect("User123".match(regex!)).toBeTruthy();
      expect("UserABC".match(regex!)).toBeNull();
    });

    it("gracefully returns null for invalid regex syntax", () => {
      const invalid = buildSearchRegex("[unclosed-bracket", { isRegex: true });
      expect(invalid).toBeNull();
    });
  });

  describe("Line endings preservation", () => {
    it("detects CRLF vs LF line endings", () => {
      expect(detectLineEnding("line1\r\nline2")).toBe("\r\n");
      expect(detectLineEnding("line1\nline2")).toBe("\n");
    });

    it("normalizes replacement line endings", () => {
      expect(normalizeLineEndings("foo\nbar", "\r\n")).toBe("foo\r\nbar");
      expect(normalizeLineEndings("foo\r\nbar", "\n")).toBe("foo\nbar");
    });
  });

  describe("findMatchesInText", () => {
    const phpCode = `<?php
namespace App\\Http\\Controllers;

use App\\Models\\User;
use Illuminate\\Http\\Request;

class UserController extends Controller
{
    public function index()
    {
        return User::all();
    }
}`;

    it("finds case-insensitive occurrences with exact line and column locations", () => {
      const matches = findMatchesInText("/workspace/app/Http/Controllers/UserController.php", phpCode, "user", {
        caseSensitive: false
      });

      expect(matches.length).toBe(3); // User, UserController, User::all()
      expect(matches[0].line).toBe(4);
      expect(matches[0].column).toBe(16);
      expect(matches[0].matchText).toBe("User");
      expect(matches[0].previewBefore).toBe("use App\\Models\\");
      expect(matches[0].previewAfter).toBe(";");

      expect(matches[1].line).toBe(7);
      expect(matches[1].column).toBe(7);
      expect(matches[1].matchText).toBe("User");

      expect(matches[2].line).toBe(11);
      expect(matches[2].column).toBe(16);
      expect(matches[2].matchText).toBe("User");
    });

    it("respects whole word boundary option", () => {
      const matches = findMatchesInText("/workspace/app/Http/Controllers/UserController.php", phpCode, "User", {
        wholeWord: true
      });

      expect(matches.length).toBe(2); // Only User, not UserController
      expect(matches[0].line).toBe(4);
      expect(matches[1].line).toBe(11);
    });
  });

  describe("groupMatchesByFile", () => {
    it("groups individual matches under their respective file headers", () => {
      const rawMatches = [
        {
          id: "1",
          path: "/workspace/routes/web.php",
          relativePath: "routes/web.php",
          filename: "web.php",
          dir: "routes/",
          line: 10,
          column: 5,
          matchLength: 4,
          matchText: "User",
          lineText: "Route::get('/users', [UserController::class, 'index']);",
          previewBefore: "",
          previewMatch: "User",
          previewAfter: ""
        },
        {
          id: "2",
          path: "/workspace/app/Models/User.php",
          relativePath: "app/Models/User.php",
          filename: "User.php",
          dir: "app/Models/",
          line: 5,
          column: 7,
          matchLength: 4,
          matchText: "User",
          lineText: "class User extends Authenticatable",
          previewBefore: "",
          previewMatch: "User",
          previewAfter: ""
        },
        {
          id: "3",
          path: "/workspace/routes/web.php",
          relativePath: "routes/web.php",
          filename: "web.php",
          dir: "routes/",
          line: 25,
          column: 12,
          matchLength: 4,
          matchText: "User",
          lineText: "Route::post('/users', [UserController::class, 'store']);",
          previewBefore: "",
          previewMatch: "User",
          previewAfter: ""
        }
      ];

      const groups = groupMatchesByFile(rawMatches);
      expect(groups.length).toBe(2);

      const webGroup = groups.find((g) => g.filename === "web.php");
      expect(webGroup).toBeDefined();
      expect(webGroup?.matches.length).toBe(2);

      const userGroup = groups.find((g) => g.filename === "User.php");
      expect(userGroup).toBeDefined();
      expect(userGroup?.matches.length).toBe(1);
    });
  });

  describe("replaceOneInText", () => {
    const content = `line 1: Customer
line 2: Customer
line 3: Customer`;

    it("replaces only the targeted occurrence without affecting other lines", () => {
      const match = { line: 2, column: 9, matchLength: 8, matchText: "Customer" };
      const result = replaceOneInText(content, match, "Client");

      expect(result).toBe(`line 1: Customer
line 2: Client
line 3: Customer`);
    });

    it("preserves CRLF line endings when replacing", () => {
      const crlfContent = "line 1: Customer\r\nline 2: Customer\r\nline 3: Customer";
      const match = { line: 2, column: 9, matchLength: 8, matchText: "Customer" };
      const result = replaceOneInText(crlfContent, match, "Client\nUpdated");

      expect(result).toBe("line 1: Customer\r\nline 2: Client\r\nUpdated\r\nline 3: Customer");
      expect(result).toContain("\r\n");
    });
  });

  describe("replaceAllInText", () => {
    it("replaces all occurrences matching criteria", () => {
      const text = "The user queried User table in UserController";
      const { newText, count } = replaceAllInText(text, "user", "account", {
        caseSensitive: false,
        wholeWord: true
      });

      expect(count).toBe(2); // "user" and "User", not "UserController"
      expect(newText).toBe("The account queried account table in UserController");
    });
  });

  describe("Batch Replace All & Undo Workflow", () => {
    it("calculates plan, applies changes, and allows full undo", async () => {
      const fileStore: Record<string, string> = {
        "/workspace/routes/web.php": "Route::get('/users', [UserController::class, 'index']);",
        "/workspace/app/Models/User.php": "class User extends Model {}"
      };

      const mockApi: any = {
        readText: vi.fn(async (path: string) => fileStore[path] || ""),
        writeText: vi.fn(async (path: string, content: string) => {
          fileStore[path] = content;
        })
      };

      const groups = [
        {
          path: "/workspace/routes/web.php",
          relativePath: "routes/web.php",
          filename: "web.php",
          dir: "routes/",
          matches: []
        },
        {
          path: "/workspace/app/Models/User.php",
          relativePath: "app/Models/User.php",
          filename: "User.php",
          dir: "app/Models/",
          matches: []
        }
      ];

      // 1. Calculate plan
      const plan = await calculateReplaceAllPlan(mockApi, groups, "User", "Account", { wholeWord: false });
      expect(plan.fileCount).toBe(2);
      expect(plan.totalMatches).toBe(3);
      expect(plan.proposedReplacements.get("/workspace/routes/web.php")).toContain("AccountController");

      // 2. Apply plan
      const undoOp = await applyReplaceAllPlan(mockApi, plan);
      expect(undoOp.fileCount).toBe(2);
      expect(fileStore["/workspace/routes/web.php"]).toContain("AccountController");
      expect(fileStore["/workspace/app/Models/User.php"]).toBe("class Account extends Model {}");

      // 3. Undo operation
      await applyUndoOperation(mockApi, undoOp);
      expect(fileStore["/workspace/routes/web.php"]).toContain("UserController");
      expect(fileStore["/workspace/app/Models/User.php"]).toBe("class User extends Model {}");
    });
  });
});
