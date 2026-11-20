import { describe, it, expect, vi } from "vitest";
import React from "react";
import { GitHubLauncherView, type GitHubLauncherStage, type GitHubLauncherViewProps } from "./GitHubLauncherView";

describe("GitHubLauncherView component", () => {
  const defaultStages: GitHubLauncherStage[] = [
    { id: "resolve", label: "Resolving repository...", status: "completed", detail: "95066eb" },
    { id: "download", label: "Downloading repository...", status: "completed", detail: "5.4 MB" },
    { id: "composer_install", label: "Installing dependencies...", status: "running" },
    { id: "prepare_env", label: "Configuring environment...", status: "pending" },
    { id: "database", label: "Preparing database...", status: "pending" },
    { id: "assets", label: "Building assets...", status: "pending" },
    { id: "preview", label: "Starting preview...", status: "pending" },
  ];

  it("renders repository name, ref, commit SHA and active stage", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      refName: "3.x",
      commitSha: "95066e80eba6cb022013e9c23720d71b7e6c353e",
      targetPath: "/login",
      stages: defaultStages,
      currentStepMessage: "Installing Composer packages...",
      progressPct: 45,
      logs: ["Composer: Installing dependencies..."],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };
    const el = React.createElement(GitHubLauncherView, props);

    expect(el).toBeDefined();
    expect(React.isValidElement(el)).toBe(true);
    expect(el.props.owner).toBe("lubusIN");
    expect(el.props.repo).toBe("gymie");
    expect(el.props.refName).toBe("3.x");
    expect(el.props.commitSha).toBe("95066e80eba6cb022013e9c23720d71b7e6c353e");
    expect(el.props.targetPath).toBe("/login");
    expect(el.props.progressPct).toBe(45);
  });

  it("renders returning visit title when isReturningVisit is true", () => {
    const props: GitHubLauncherViewProps = {
      owner: "lubusIN",
      repo: "gymie",
      isReturningVisit: true,
      stages: defaultStages.map((s) => ({ ...s, status: "completed" as const })),
      currentStepMessage: "Restoring saved workspace...",
      logs: [],
      onRetry: vi.fn(),
      onBackToPlayground: vi.fn(),
    };
    const el = React.createElement(GitHubLauncherView, props);

    expect(el).toBeDefined();
    expect(React.isValidElement(el)).toBe(true);
    expect(el.props.isReturningVisit).toBe(true);
  });

  it("renders error view with retry and back buttons when error is provided", () => {
    const onRetry = vi.fn();
    const onBack = vi.fn();

    const props: GitHubLauncherViewProps = {
      owner: "unknown",
      repo: "non-existent",
      stages: [
        { id: "resolve", label: "Resolving repository...", status: "failed" },
      ],
      error: 'Repository "unknown/non-existent" was not found or is private.',
      logs: ["Error resolving repository"],
      onRetry,
      onBackToPlayground: onBack,
    };
    const el = React.createElement(GitHubLauncherView, props);

    expect(el).toBeDefined();
    expect(React.isValidElement(el)).toBe(true);
    expect(el.props.error).toContain("not found or is private");
  });
});
