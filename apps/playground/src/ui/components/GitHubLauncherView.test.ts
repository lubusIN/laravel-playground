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

  it("renders readable heading 'Getting Gymie ready' while preserving repository name separately", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      projectName: "gymie",
      refName: "3.x",
      commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
      targetPath: "/login",
      stages: default6Stages,
      currentStepMessage: "Installing Composer packages...",
      progressPct: null,
      logs: ["Composer: Installing dependencies..."],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // Readable project name heading
    expect(html).toContain("Getting Gymie ready");
    // Original repository name and ref preserved separately
    expect(html).toContain("lubusIN/gymie");
    expect(html).toContain("3.x");
    // Timer displayed in Elapsed MM:SS format
    expect(html).toContain("Elapsed 00:00");
  });

  it("moves current operation and progress bar inside the active step (no duplicate progress section)", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      currentStepMessage: "Resolving and downloading Composer packages...",
      progressPct: null,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // Current operation is displayed inside the active step container
    expect(html).toContain("Resolving and downloading Composer packages...");
    // Active running step contains the spinner and active styling
    expect(html).toContain("animate-spin");
    expect(html).toContain("#EF3028");

    // The checklist contains all 6 steps
    expect(html).toContain("Download project");
    expect(html).toContain("Import files");
    expect(html).toContain("Install dependencies");
    expect(html).toContain("Configure application");
    expect(html).toContain("Build assets");
    expect(html).toContain("Start preview");
  });

  it("replaces large introductory information box with a subtle single-line message", () => {
    const firstVisitProps: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      isReturningVisit: false,
      stages: default6Stages,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const firstVisitHtml = renderToStaticMarkup(React.createElement(GitHubLauncherView, firstVisitProps));
    expect(firstVisitHtml).toContain("The first setup may take a few minutes. Your project will be saved in this browser.");
    // Should NOT have the bulky bg-zinc-50 border box wrapper for the intro
    expect(firstVisitHtml).not.toContain("rounded-lg bg-zinc-50 border border-zinc-100 px-4 py-2.5");

    const cachedVisitProps: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      isReturningVisit: true,
      stages: default6Stages,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const cachedHtml = renderToStaticMarkup(React.createElement(GitHubLauncherView, cachedVisitProps));
    expect(cachedHtml).toContain("Restoring your saved project.");
  });

  it("fixes inconsistent statuses: completed steps do not show 'Analyzing...'", () => {
    const stagesWithStaleDetail: GitHubLauncherStage[] = [
      { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
      { id: "import_files", label: "Import files", status: "completed", detail: "Analyzing..." }, // Stale running detail
      { id: "dependencies", label: "Install dependencies", status: "running" },
      { id: "configure", label: "Configure application", status: "pending" },
      { id: "assets", label: "Build assets", status: "pending" },
      { id: "preview", label: "Start preview", status: "pending" },
    ];

    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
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
      stages: default6Stages,
      currentStepMessage: "Running database migrations...",
      progressPct: null, // Indeterminate progress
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

  it("has compact padding and layout (~15-20% more compact)", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // Compact card padding: p-5 sm:p-6 instead of p-6 sm:p-8
    expect(html).toContain("p-5 sm:p-6");
    expect(html).toContain("max-w-[580px]");
    expect(html).toContain("bg-white");
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });

  it("handles errors gracefully with short understandable message and action buttons", () => {
    const props: GitHubLauncherViewProps = {
      owner: "unknown",
      repo: "non-existent",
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
