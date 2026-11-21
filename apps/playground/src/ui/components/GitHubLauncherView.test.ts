import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  GitHubLauncherView,
  formatReadableProjectName,
  formatElapsedTimer,
  type GitHubLauncherStage,
  type GitHubLauncherViewProps,
} from "./GitHubLauncherView";

describe("GitHubLauncherView UX Refinements", () => {
  const default6Stages: GitHubLauncherStage[] = [
    { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
    { id: "import_files", label: "Import files", status: "completed" },
    { id: "dependencies", label: "Install dependencies", status: "running" },
    { id: "configure", label: "Configure application", status: "pending" },
    { id: "assets", label: "Build assets", status: "pending" },
    { id: "preview", label: "Start preview", status: "pending" },
  ];

  describe("formatReadableProjectName", () => {
    it("formats raw repo or slug into clean readable project name", () => {
      expect(formatReadableProjectName(undefined, "gymie")).toBe("Gymie");
      expect(formatReadableProjectName("Gymie", "gymie")).toBe("Gymie");
      expect(formatReadableProjectName(undefined, "laravel-starter")).toBe("Laravel Starter");
      expect(formatReadableProjectName(undefined, "my_custom_project")).toBe("My Custom Project");
      expect(formatReadableProjectName(undefined, "lubusIN/gymie")).toBe("Gymie");
    });
  });

  describe("formatElapsedTimer", () => {
    it("formats timer strictly as 'Elapsed MM:SS'", () => {
      expect(formatElapsedTimer(0)).toBe("Elapsed 00:00");
      expect(formatElapsedTimer(11)).toBe("Elapsed 00:11");
      expect(formatElapsedTimer(65)).toBe("Elapsed 01:05");
      expect(formatElapsedTimer(600)).toBe("Elapsed 10:00");
    });
  });

  describe("First-Time Setup Layout", () => {
    it("renders restored original visual hierarchy, spacing, and checklist", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        projectName: "gymie",
        refName: "3.x",
        commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
        targetPath: "/login",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Installing Composer packages...",
        progressPct: null,
        logs: ["Composer: Installing dependencies..."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Heading: "Getting Gymie ready"
      expect(html).toContain("Getting Gymie ready");
      // Repository and branch below heading
      expect(html).toContain("lubusIN/gymie");
      expect(html).toContain("3.x");

      // Original informative setup box
      expect(html).toContain("The first setup may take a few minutes.");
      expect(html).toContain("Your project will be saved in this browser.");
      expect(html).toContain("rounded-lg bg-zinc-50 border border-zinc-100 px-4 py-2.5");

      // Progress operation and timer
      expect(html).toContain("Installing Composer packages...");
      expect(html).toContain("Elapsed 00:00");

      // Original card sizing & padding (580px wide with p-6 sm:p-8)
      expect(html).toContain("max-w-[580px]");
      expect(html).toContain("p-6 sm:p-8");

      // Six-stage checklist rendered
      expect(html).toContain("Download project");
      expect(html).toContain("Import files");
      expect(html).toContain("Install dependencies");
      expect(html).toContain("Configure application");
      expect(html).toContain("Build assets");
      expect(html).toContain("Start preview");

      // Technical details collapsed
      expect(html).toContain("Technical details");
    });

    it("fixes inconsistent statuses: completed steps do not show 'Analyzing...'", () => {
      const stagesWithStaleDetail: GitHubLauncherStage[] = [
        { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
        { id: "import_files", label: "Import files", status: "completed", detail: "Analyzing..." },
        { id: "dependencies", label: "Install dependencies", status: "running" },
        { id: "configure", label: "Configure application", status: "pending" },
        { id: "assets", label: "Build assets", status: "pending" },
        { id: "preview", label: "Start preview", status: "pending" },
      ];

      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: stagesWithStaleDetail,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Stale "Analyzing..." detail must NOT be rendered on completed step
      expect(html).not.toContain("Analyzing...");
      // Legitimate detail like "5.4 MB" on completed download remains visible
      expect(html).toContain("5.4 MB");
    });

    it("never shows a fake progress percentage when progress is indeterminate", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Running database migrations...",
        progressPct: null,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // No percentage strings like 45% or 0%
      expect(html).not.toMatch(/\b\d+%\b/);
      // Indeterminate pulse line is used
      expect(html).toContain("animate-pulse");
    });

    it("displays actual measurable percentage when progress is available", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: false,
        stages: default6Stages,
        currentStepMessage: "Downloading repository archive...",
        progressPct: 73,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain("73%");
      expect(html).toContain('style="width:73%"');
    });

    it("handles setup errors with short understandable message and action buttons", () => {
      const props: GitHubLauncherViewProps = {
        owner: "unknown",
        repo: "non-existent",
        isReturningVisit: false,
        stages: [{ id: "download", label: "Download project", status: "failed" }],
        error: 'Repository "unknown/non-existent" was not found or is private.',
        logs: ["404 Not Found"],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      expect(html).toContain("Setup failed");
      expect(html).toContain('Repository &quot;unknown/non-existent&quot; was not found or is private.');
      expect(html).toContain("Retry Setup");
      expect(html).toContain("Open Playground");
    });
  });

  describe("Cached Project Restoration Layout", () => {
    it("renders separate compact layout without checklist or duplicate timers", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        projectName: "gymie",
        refName: "3.x",
        commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
        targetPath: "/login",
        isReturningVisit: true,
        stages: default6Stages,
        currentStepMessage: "Restoring your saved project...",
        progressPct: null,
        logs: ["Snapshot restored successfully."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

      // Heading: "Opening Gymie"
      expect(html).toContain("Opening Gymie");
      expect(html).not.toContain("Getting Gymie ready");

      // Repository and branch below heading
      expect(html).toContain("lubusIN/gymie");
      expect(html).toContain("3.x");

      // Compact card sizing: max-w-[460px] p-6 sm:p-7 (smaller than installation screen)
      expect(html).toContain("max-w-[460px]");
      expect(html).toContain("p-6 sm:p-7");

      // One status message
      expect(html).toContain("Restoring your saved project...");

      // One elapsed timer
      expect(html).toContain("Elapsed 00:00");

      // One progress indicator
      expect(html).toContain("animate-pulse");

      // Collapsible technical details present
      expect(html).toContain("Technical details");

      // NO checklist! (neither 6-step checklist nor 2-step checklist)
      expect(html).not.toContain('<ol class="space-y-2');
      expect(html).not.toContain("Download project");
      expect(html).not.toContain("Install dependencies");
      expect(html).not.toContain("Restore project");
      expect(html).not.toContain("Start preview");

      // NO large introductory box or highlighted progress card
      expect(html).not.toContain("The first setup may take a few minutes.");
    });

    it("displays measurable progress on cached restoration when progressPct is provided", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: true,
        stages: default6Stages,
        progressPct: 85,
        logs: [],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain('style="width:85%"');
    });

    it("handles cached restoration errors gracefully", () => {
      const props: GitHubLauncherViewProps = {
        owner: "lubusIN",
        repo: "gymie",
        isReturningVisit: true,
        stages: default6Stages,
        error: "Snapshot storage corrupted or expired.",
        logs: ["Error: IndexedDB transaction failed."],
        onRetry: vi.fn(),
        onBackToPlayground: vi.fn(),
      };

      const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
      expect(html).toContain("Restoration issue");
      expect(html).toContain("Snapshot storage corrupted or expired.");
      expect(html).toContain("Retry");
      expect(html).toContain("Open Playground");
    });
  });
});
