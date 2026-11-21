import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  GitHubLauncherView,
  type GitHubLauncherStage,
  type GitHubLauncherViewProps,
} from "./GitHubLauncherView";

describe("GitHubLauncherView component", () => {
  const default6Stages: GitHubLauncherStage[] = [
    { id: "download", label: "Download project", status: "completed", detail: "5.4 MB" },
    { id: "import_files", label: "Import files", status: "completed" },
    { id: "dependencies", label: "Install dependencies", status: "running" },
    { id: "configure", label: "Configure application", status: "pending" },
    { id: "assets", label: "Build assets", status: "pending" },
    { id: "preview", label: "Start preview", status: "pending" },
  ];

  it("renders heading 'Getting {projectName} ready' and repo/branch in header", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      projectName: "Gymie",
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

    // Heading format
    expect(html).toContain("Getting Gymie ready");
    // Repo and branch in header
    expect(html).toContain("lubusIN/gymie");
    expect(html).toContain("3.x");

    // Commit SHA and target path must NOT be in the main header; they reside in technical details
    expect(html).toContain("Technical details");
  });

  it("renders first-visit setup information", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      currentStepMessage: "Downloading repository archive...",
      progressPct: null,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
      isReturningVisit: false,
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
    expect(html).toContain("The first setup may take a few minutes.");
    expect(html).toContain("Your project will be saved in this browser.");
  });

  it("renders cached returning-visit setup information and simplified restoration screen", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      isReturningVisit: true,
      stages: [
        { id: "restore_project", label: "Restore project", status: "running", detail: "Snapshot" },
        { id: "preview", label: "Start preview", status: "pending" },
      ],
      currentStepMessage: "Restoring saved workspace...",
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // Cached visit information
    expect(html).toContain("Restoring your saved project.");
    // Simplified restoration stages
    expect(html).toContain("Restore project");
    expect(html).toContain("Start preview");

    // Installation steps should NOT be displayed as running
    expect(html).not.toContain("Install dependencies");
    expect(html).not.toContain("Configure application");
  });

  it("renders all 6 progress stages supporting pending, running, completed, skipped", () => {
    const stagesWithSkipped: GitHubLauncherStage[] = [
      { id: "download", label: "Download project", status: "completed", detail: "1.2 MB" },
      { id: "import_files", label: "Import files", status: "completed" },
      { id: "dependencies", label: "Install dependencies", status: "completed" },
      { id: "configure", label: "Configure application", status: "completed" },
      { id: "assets", label: "Build assets", status: "skipped" },
      { id: "preview", label: "Start preview", status: "running" },
    ];

    const props: GitHubLauncherViewProps = {
      owner: "laravel",
      repo: "laravel",
      stages: stagesWithSkipped,
      currentStepMessage: "Starting preview...",
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    expect(html).toContain("Download project");
    expect(html).toContain("Import files");
    expect(html).toContain("Install dependencies");
    expect(html).toContain("Configure application");
    expect(html).toContain("Build assets");
    expect(html).toContain("Start preview");
    expect(html).toContain("Skipped");
  });

  it("highlights only the active running stage and displays elapsed time", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      currentStepMessage: "Running database migrations...",
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // Active stage (Install dependencies) has running highlight
    expect(html).toContain("Running database migrations...");
    expect(html).toContain("animate-spin");
    expect(html).toContain("#EF3028");
  });

  it("never displays invented percentages when progress is not measurable", () => {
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

    // Must NOT contain any invented percentage symbol in the progress bar
    expect(html).not.toMatch(/\b\d+%\b/);
  });

  it("displays actual progress percentage when measurable", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      currentStepMessage: "Downloading repository archive...",
      progressPct: 68,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));
    expect(html).toContain("68%");
    expect(html).toContain('style="width:68%"');
  });

  it("exposes technical details and error UI on failure", () => {
    const onRetry = vi.fn();
    const onBack = vi.fn();

    const props: GitHubLauncherViewProps = {
      owner: "unknown",
      repo: "non-existent",
      commitSha: "a1b2c3d4e5f6",
      targetPath: "/admin",
      stages: [
        { id: "download", label: "Download project", status: "failed" },
      ],
      error: 'Repository "unknown/non-existent" was not found or is private.',
      logs: ["404 Not Found from GitHub API"],
      onRetry,
      onBackToPlayground: onBack,
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    expect(html).toContain("Setup failed");
    expect(html).toContain('Repository &quot;unknown/non-existent&quot; was not found or is private.');
    expect(html).toContain("Retry Setup");
    expect(html).toContain("Open Playground");
    // Technical details toggle button
    expect(html).toContain("Technical details");
  });

  it("adheres to visual requirements: white background, max-w-[580px], red accent, accessible status", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      stages: default6Stages,
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };

    const html = renderToStaticMarkup(React.createElement(GitHubLauncherView, props));

    // White background
    expect(html).toContain("bg-white");
    // Card approximately 580px wide
    expect(html).toContain("max-w-[580px]");
    // Red accent
    expect(html).toContain("#EF3028");
    // Accessible live status announcement
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-live="polite"');
  });
});
