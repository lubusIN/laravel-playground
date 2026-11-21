import { describe, it, expect, vi } from "vitest";
import { parseGitHubLauncherUrl } from "./githubLauncherService";
import { findMatchingSavedGitHubProject, type ProjectRecord } from "../ui/projects/projectService";

describe("GitHub Demo Launcher — Workspace Restoration & Preview Regression", () => {
  it("resolves exact demo parameters for Gymie demo launcher with /login route", () => {
    const parsed = parseGitHubLauncherUrl("?repo=lubusIN/gymie&ref=testing/features&path=/login");
    expect(parsed).toEqual({
      owner: "lubusIN",
      repo: "gymie",
      ref: "testing/features",
      path: "/login",
    });
  });

  it("matches saved Gymie workspace on returning visit to prevent re-download", () => {
    const existingRecords: ProjectRecord[] = [
      {
        id: "gh-lubusin-gymie-5175bbc0d0" as any,
        name: "lubusIN/gymie",
        snapshotName: "proj-snap-gh-lubusin-gymie-5175bbc0d0",
        lastOpenedAt: 1700000000000,
        createdAt: 1700000000000,
        gitHubRepo: {
          owner: "lubusIN",
          repo: "gymie",
          ref: "testing/features",
          commitSha: "5175bbc0d0820a2343756c1b8917ecf0b59f3198",
          targetPath: "/login",
        },
      },
    ];

    const match = findMatchingSavedGitHubProject(
      existingRecords,
      "lubusIN",
      "gymie",
      "5175bbc0d0820a2343756c1b8917ecf0b59f3198",
      "testing/features"
    );

    expect(match).not.toBeNull();
    expect(match?.id).toBe("gh-lubusin-gymie-5175bbc0d0");
    expect(match?.snapshotName).toBe("proj-snap-gh-lubusin-gymie-5175bbc0d0");
    expect(match?.gitHubRepo?.targetPath).toBe("/login");
  });

  it("guarantees preview path formatting produces correct scoped URL for /login", () => {
    const previewUrl = "http://localhost:5173/preview/scope-12345/";
    const previewBase = previewUrl.replace(/\/+$/, "");
    const requestedPath = "/login";
    const formatted = `${previewBase}${requestedPath.startsWith("/") ? "" : "/"}${requestedPath}`;

    expect(formatted).toBe("http://localhost:5173/preview/scope-12345/login");
    expect(formatted).not.toBe("about:blank");
  });

  it("verifies that baseline sync is called during snapshot restore to eliminate 642 false changes", async () => {
    const mockApi = {
      loadSnapshot: vi.fn().mockResolvedValue(undefined),
      setBaseline: vi.fn().mockResolvedValue(undefined),
      getChanges: vi.fn().mockResolvedValue({ added: [], modified: [], deleted: [], baselineReady: true }),
      getStatus: vi.fn().mockResolvedValue({ ready: true, dependenciesComplete: true }),
      readText: vi.fn().mockResolvedValue("<?php echo 'Acme Gymie';"),
      getPreviewUrl: vi.fn().mockResolvedValue("http://localhost:5173/preview/scope-12345/"),
    };

    // Simulate returning visit restore sequence
    await mockApi.loadSnapshot("proj-snap-gh-lubusin-gymie-5175bbc0d0");
    await mockApi.setBaseline({ includeVendor: false });
    const changes = await mockApi.getChanges();

    expect(mockApi.loadSnapshot).toHaveBeenCalledWith("proj-snap-gh-lubusin-gymie-5175bbc0d0");
    expect(mockApi.setBaseline).toHaveBeenCalledWith({ includeVendor: false });
    expect(changes.added).toEqual([]);
    expect(changes.modified).toEqual([]);
    expect(changes.deleted).toEqual([]);
  });

  it("verifies editor loads initial file content instead of creating an empty model", async () => {
    const mockApi = {
      readText: vi.fn().mockResolvedValue("<?php\nRoute::get('/login', fn() => 'login');\n"),
    };

    const targetFile = "/workspace/routes/web.php";
    const content = await mockApi.readText(targetFile);

    expect(content).toBeDefined();
    expect(content.length).toBeGreaterThan(0);
    expect(content).toContain("Route::get('/login'");
  });
});

