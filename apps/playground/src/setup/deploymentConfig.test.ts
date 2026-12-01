import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  validateDeploymentConfig,
  allowsTrustedLocalPreview,
  matchesTrustedPreviewRevision,
  isDedicatedDeployment,
  getDeploymentFeatures,
  isRepositoryAllowedInDeployment,
  assertRepositoryAllowedInDeployment,
  resolveDeploymentLauncherParams,
  type DeploymentConfig,
} from "./deploymentConfig";
import {
  parseGitHubLauncherUrl,
  resolveGitHubRepoAndCommit,
  downloadGitHubArchive,
} from "./githubLauncherService";
// @ts-expect-error JS Cloudflare Function
import { evaluateProxyTargetPolicy, handleProxyRequest } from "../../../../functions/__composer_proxy__.js";
import { Header } from "../ui/components/Header";
import { FloatingDock } from "../ui/components/floating/FloatingDock";
import { GitHubLauncherView } from "../ui/components/GitHubLauncherView";

describe("Dedicated Playground Deployment Configuration & Enforcement", () => {
  describe("validateDeploymentConfig", () => {
    it("defaults to standard mode when no deployment environment variables are set", () => {
      const res = validateDeploymentConfig({});
      expect(res.valid).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.config).toEqual({ mode: "standard" });
      expect(isDedicatedDeployment(res.config)).toBe(false);
    });

    it("accepts explicit standard mode", () => {
      const res = validateDeploymentConfig({ VITE_PLAYGROUND_MODE: "standard" });
      expect(res.valid).toBe(true);
      expect(res.config.mode).toBe("standard");
    });

    it("allows local preview trust for the Vite worker and preserves the pinned dedicated build diagnostic", () => {
      const standard = validateDeploymentConfig({});
      expect(allowsTrustedLocalPreview(standard, "localhost", true)).toBe(true);
      expect(allowsTrustedLocalPreview(standard, "127.0.0.1", true)).toBe(true);
      expect(allowsTrustedLocalPreview(standard, "[::1]", true)).toBe(true);
      expect(allowsTrustedLocalPreview(standard, "localhost", false)).toBe(false);
      expect(allowsTrustedLocalPreview(standard, "localhost.example.test", true)).toBe(false);
      expect(allowsTrustedLocalPreview(standard, "192.168.1.2", true)).toBe(false);

      const dedicated = {
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
      };
      const unpinned = validateDeploymentConfig({ ...dedicated, VITE_PLAYGROUND_REF: "testing/features" });
      expect(allowsTrustedLocalPreview(unpinned, "localhost", false)).toBe(false);
      const pinned = validateDeploymentConfig({ ...dedicated, VITE_PLAYGROUND_REF: "a".repeat(40) });
      expect(allowsTrustedLocalPreview(pinned, "localhost", false)).toBe(true);
      expect(allowsTrustedLocalPreview(pinned, "gymie-playground.lubus.in", true)).toBe(false);
      expect(allowsTrustedLocalPreview({ ...pinned, valid: false }, "localhost", true)).toBe(false);
    });

    it("only accepts hosted trust on a dedicated deployment with a full pin and exact HTTPS origin", () => {
      const commitSha = "41901d0aa47dc9fb66558a131e612ff86b0ce177";
      const env = {
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_REF: commitSha,
        VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN: "https://gymie-playground.lubus.in",
      };
      const { config, valid } = validateDeploymentConfig(env);
      expect(valid).toBe(true);
      expect(config.trustedPreviewOrigin).toBe(env.VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN);
      const revision = { owner: "lubusIN", repo: "gymie", commitSha };
      expect(matchesTrustedPreviewRevision(config, revision)).toBe(true);
      expect(matchesTrustedPreviewRevision(config, { ...revision, owner: "another" })).toBe(false);
      expect(matchesTrustedPreviewRevision(config, { ...revision, repo: "another" })).toBe(false);
      expect(matchesTrustedPreviewRevision(config, { ...revision, commitSha: commitSha.slice(0, 10) })).toBe(false);
      expect(matchesTrustedPreviewRevision(config, { ...revision, commitSha: "f".repeat(40) })).toBe(false);
      expect(validateDeploymentConfig({ ...env, VITE_PLAYGROUND_REF: "testing/features" }).valid).toBe(false);
      expect(validateDeploymentConfig({ ...env, VITE_PLAYGROUND_MODE: "standard" }).config.trustedPreviewOrigin).toBeUndefined();
      for (const origin of ["http://example.com", "https://example.com/", "https://*.example.com", "https://user@example.com", "https://example.com?ref=main"]) {
        expect(validateDeploymentConfig({ ...env, VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN: origin }).valid).toBe(false);
      }
    });

    it("supports opt-in VITE_PLAYGROUND_RELEASE_TRACKING=latest while keeping pinned default", () => {
      const commitSha = "a".repeat(40);
      const pinned = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_REF: commitSha,
        VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN: "https://gymie-playground.lubus.in",
      });
      expect(pinned.valid).toBe(true);
      expect(pinned.config.releaseTracking).toBeUndefined();

      const latest = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_RELEASE_TRACKING: "latest",
        VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN: "https://gymie-playground.lubus.in",
      });
      expect(latest.valid).toBe(true);
      expect(latest.config.releaseTracking).toBe("latest");
      expect(matchesTrustedPreviewRevision(latest.config, {
        owner: "lubusIN", repo: "gymie", commitSha, verifiedReleaseKey: `playground-${commitSha}-12`,
      })).toBe(true);
      expect(matchesTrustedPreviewRevision(latest.config, { owner: "lubusIN", repo: "gymie", commitSha })).toBe(false);
      expect(matchesTrustedPreviewRevision(latest.config, {
        owner: "lubusIN", repo: "gymie", commitSha, verifiedReleaseKey: `playground-${"f".repeat(40)}-12`,
      })).toBe(false);
      expect(matchesTrustedPreviewRevision(latest.config, { owner: "lubusIN", repo: "gymie", commitSha: "main" })).toBe(false);
      expect(matchesTrustedPreviewRevision(latest.config, {
        owner: "other", repo: "gymie", commitSha, verifiedReleaseKey: `playground-${commitSha}-12`,
      })).toBe(false);

      const invalid = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_RELEASE_TRACKING: "rolling",
      });
      expect(invalid.valid).toBe(false);
    });

    it("rejects invalid VITE_PLAYGROUND_MODE values", () => {
      const res = validateDeploymentConfig({ VITE_PLAYGROUND_MODE: "custom" });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("VITE_PLAYGROUND_MODE");
    });

    it("requires VITE_PLAYGROUND_REPOSITORY in dedicated mode", () => {
      const res = validateDeploymentConfig({ VITE_PLAYGROUND_MODE: "dedicated" });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toContain("VITE_PLAYGROUND_REPOSITORY");
    });

    it("rejects malformed VITE_PLAYGROUND_REPOSITORY values", () => {
      for (const bad of ["gymie", "https://github.com/lubusIN/gymie", "a/b/c", "bad@owner/repo"]) {
        const res = validateDeploymentConfig({
          VITE_PLAYGROUND_MODE: "dedicated",
          VITE_PLAYGROUND_REPOSITORY: bad,
        });
        expect(res.valid).toBe(false);
      }
    });

    it("rejects invalid VITE_PLAYGROUND_REF values", () => {
      for (const badRef of ["../main", "/main", "main/", "bad ref"]) {
        const res = validateDeploymentConfig({
          VITE_PLAYGROUND_MODE: "dedicated",
          VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
          VITE_PLAYGROUND_REF: badRef,
        });
        expect(res.valid).toBe(false);
        expect(res.errors[0]).toContain("VITE_PLAYGROUND_REF");
      }
    });

    it("accepts valid dedicated configuration with optional ref", () => {
      const res = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_REF: "testing/features",
      });
      expect(res.valid).toBe(true);
      expect(res.config).toEqual({
        mode: "dedicated",
        repository: {
          owner: "lubusIN",
          repo: "gymie",
          fullName: "lubusIN/gymie",
        },
        ref: "testing/features",
      });
      expect(isDedicatedDeployment(res.config)).toBe(true);
    });
  });

  describe("Launcher URL & Repository Restriction Enforcement", () => {
    const dedicatedConfig: DeploymentConfig = {
      mode: "dedicated",
      repository: {
        owner: "lubusIN",
        repo: "gymie",
        fullName: "lubusIN/gymie",
      },
      ref: "testing/features",
    };

    it("ignores URL ?repo and ?ref overrides in dedicated mode", () => {
      const params = resolveDeploymentLauncherParams(
        "?repo=laravel/laravel&ref=11.x&path=/members&view=editor",
        parseGitHubLauncherUrl,
        dedicatedConfig
      );
      expect(params).toEqual({
        owner: "lubusIN",
        repo: "gymie",
        ref: "testing/features",
        path: "/members",
        view: "editor",
      });
    });

    it("launches configured repository with empty search query in dedicated mode", () => {
      const params = resolveDeploymentLauncherParams("", parseGitHubLauncherUrl, dedicatedConfig);
      expect(params).toEqual({
        owner: "lubusIN",
        repo: "gymie",
        ref: "testing/features",
        path: undefined,
        view: undefined,
      });
    });

    it("blocks unrelated repositories in resolveGitHubRepoAndCommit and downloadGitHubArchive", async () => {
      expect(isRepositoryAllowedInDeployment("lubusIN", "gymie", dedicatedConfig)).toBe(true);
      expect(isRepositoryAllowedInDeployment("LUBUSIN", "GYMIE", dedicatedConfig)).toBe(true);
      expect(isRepositoryAllowedInDeployment("laravel", "laravel", dedicatedConfig)).toBe(false);

      expect(() =>
        assertRepositoryAllowedInDeployment("laravel", "laravel", dedicatedConfig)
      ).toThrow(/not permitted in dedicated mode/i);

      await expect(
        resolveGitHubRepoAndCommit("laravel", "laravel", "main", "/__composer_proxy__", dedicatedConfig)
      ).rejects.toThrow(/not permitted in dedicated mode/i);

      await expect(
        downloadGitHubArchive("laravel", "laravel", "main", "/__composer_proxy__", undefined, dedicatedConfig)
      ).rejects.toThrow(/not permitted in dedicated mode/i);
    });
  });

  describe("Proxy Endpoint Enforcement", () => {
    const env = {
      VITE_PLAYGROUND_MODE: "dedicated",
      VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
    };

    it("permits Packagist and dedicated repository URLs in dedicated mode", () => {
      const policyCfg = { mode: "dedicated", repository: "lubusIN/gymie" };

      expect(
        evaluateProxyTargetPolicy(new URL("https://repo.packagist.org/p2/laravel/framework.json"), policyCfg).allowed
      ).toBe(true);
      expect(
        evaluateProxyTargetPolicy(new URL("https://api.github.com/repos/lubusIN/gymie"), policyCfg).allowed
      ).toBe(true);
      expect(
        evaluateProxyTargetPolicy(new URL("https://api.github.com/repos/lubusIN/gymie/commits/testing/features"), policyCfg).allowed
      ).toBe(true);
      expect(
        evaluateProxyTargetPolicy(new URL("https://api.github.com/repos/lubusIN/gymie/zipball/testing/features"), policyCfg).allowed
      ).toBe(true);
      expect(
        evaluateProxyTargetPolicy(
          new URL("https://raw.githubusercontent.com/lubusIN/gymie/testing/features/playground.json"),
          policyCfg
        ).allowed
      ).toBe(true);
      // Composer dist zipball pinned to 40-char SHA for dependency installation
      expect(
        evaluateProxyTargetPolicy(
          new URL("https://api.github.com/repos/filamentphp/filament/zipball/1ff51f53985275f5bd37e9277cf810d391e7c3ca"),
          policyCfg
        ).allowed
      ).toBe(true);
    });

    it("blocks unrelated repository metadata, commits, branches, and raw files in dedicated mode", async () => {
      const blockedUrls = [
        "https://api.github.com/repos/laravel/laravel",
        "https://api.github.com/repos/laravel/laravel/commits/main",
        "https://api.github.com/repos/laravel/laravel/zipball/main",
        "https://api.github.com/repos/laravel/laravel/contents/playground.json",
        "https://raw.githubusercontent.com/laravel/laravel/main/playground.json",
        "https://codeload.github.com/laravel/laravel/zip/refs/heads/main",
        "https://github.com/laravel/laravel/archive/refs/heads/main.zip",
      ];

      for (const target of blockedUrls) {
        const res = await handleProxyRequest(
          new Request(`https://demo.gymie.in/__composer_proxy__?url=${encodeURIComponent(target)}`),
          env
        );
        expect(res.status).toBe(403);
      }
    });

    it("reports dedicated mode in proxy health response", async () => {
      const res = await handleProxyRequest(
        new Request("https://demo.gymie.in/__composer_proxy__"),
        env
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.status).toBe("healthy");
      expect(body.mode).toBe("dedicated");
      expect(body.repository).toBe("lubusin/gymie");
    });
  });

  describe("Dedicated Mode Feature Flags & UI Controls", () => {
    const dedicatedConfig: DeploymentConfig = {
      mode: "dedicated",
      repository: { owner: "lubusIN", repo: "gymie", fullName: "lubusin/gymie" },
      ref: "testing/features",
    };

    it("enables all developer tools while restricting project management in dedicated mode", () => {
      const standardFeatures = getDeploymentFeatures({ mode: "standard" });
      expect(Object.values(standardFeatures).every(Boolean)).toBe(true);

      const dedicatedFeatures = getDeploymentFeatures(dedicatedConfig);
      // Restricted project management & repository controls
      expect(dedicatedFeatures.createProject).toBe(false);
      expect(dedicatedFeatures.importProject).toBe(false);
      expect(dedicatedFeatures.switchProject).toBe(false);
      expect(dedicatedFeatures.duplicateProject).toBe(false);
      expect(dedicatedFeatures.renameProject).toBe(false);
      expect(dedicatedFeatures.deleteProject).toBe(false);
      expect(dedicatedFeatures.localFolderSync).toBe(false);
      expect(dedicatedFeatures.badgeGenerator).toBe(false);
      expect(dedicatedFeatures.arbitraryRepositories).toBe(false);
      expect(dedicatedFeatures.snapshots).toBe(false);

      // Restored development tools
      expect(dedicatedFeatures.packages).toBe(true);
      expect(dedicatedFeatures.apiTester).toBe(true);
      expect(dedicatedFeatures.terminal).toBe(true);
      expect(dedicatedFeatures.database).toBe(true);
      expect(dedicatedFeatures.logs).toBe(true);
      expect(dedicatedFeatures.artisanCommands).toBe(true);
      expect(dedicatedFeatures.changesAndDiff).toBe(true);
      expect(dedicatedFeatures.codeEditor).toBe(true);
      expect(dedicatedFeatures.splitView).toBe(true);
      expect(dedicatedFeatures.exportProject).toBe(true);
      expect(dedicatedFeatures.configSettings).toBe(true);
    });

    it("hides ProjectDropdown while preserving Changes, Save, Build Assets, and Search in Header", () => {
      const html = renderToStaticMarkup(
        React.createElement(Header, {
          projectName: "Gymie",
          features: getDeploymentFeatures(dedicatedConfig),
          filesOpen: true,
          onToggleSidebar: vi.fn(),
          onOpenSearch: vi.fn(),
          recentProjects: [{ id: "1", name: "Other Project", isCurrent: false }],
          onOpenSnapshots: vi.fn(),
          onRenameProject: vi.fn(),
          onDuplicateProject: vi.fn(),
          onDeleteProject: vi.fn(),
          saveStatus: "saved",
          dirty: false,
          onSave: vi.fn(),
          changesCount: 2,
          onOpenChanges: vi.fn(),
          buildState: "idle",
          onBuildAssets: vi.fn(),
        })
      );

      expect(html).toContain('data-testid="dedicated-project-title"');
      expect(html).toContain("Gymie");
      expect(html).not.toContain("Project options &amp; recent projects");
      expect(html).not.toContain("Other Project");
      expect(html).toContain(">Changes</span>");
      expect(html).toContain(">Build Assets</span>");
      expect(html).toContain("Search files...");
      expect(html).toContain(">Saved</span>");
    });

    it("restores Packages, API Tester, Export, Config, Database, Terminal, Logs, and Editor while hiding New & Snapshots in FloatingDock", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingDock, {
          features: getDeploymentFeatures(dedicatedConfig),
          previewPath: "/dashboard",
          onNavigate: vi.fn(),
          onReload: vi.fn(),
          autoSaveStatus: "saved",
          dirty: false,
          onSave: vi.fn(),
          view: "preview",
          onToggleLayout: vi.fn(),
          activePanel: null,
          setActivePanel: vi.fn(),
          onReset: vi.fn(),
          onDuplicate: vi.fn(),
          onOpenImport: vi.fn(),
        })
      );

      // Uses standard expanded toolbar behavior (same FloatingDock component)
      expect(html).toContain('aria-label="Minimize toolbar actions"');
      expect(html).toContain('title="Open Code Editor"');
      expect(html).toContain(">Editor</span>");
      expect(html).toContain(">Database</span>");
      expect(html).toContain(">Terminal</span>");
      expect(html).toContain(">Logs</span>");
      expect(html).toContain(">Tools</span>");
      expect(html).toContain(">Config</span>");
      expect(html).toContain(">Packages</span>");
      expect(html).toContain(">API Tester</span>");
      expect(html).toContain(">Export</span>");

      // Project creation & snapshots remain restricted
      expect(html).not.toContain(">New</span>");
      expect(html).not.toContain(">Snapshots</span>");
    });

    it("hides Open Playground button in GitHubLauncherView error state in dedicated mode", () => {
      const html = renderToStaticMarkup(
        React.createElement(GitHubLauncherView, {
          owner: "lubusIN",
          repo: "gymie",
          projectName: "Gymie",
          dedicatedMode: true,
          isReturningVisit: false,
          stages: [{ id: "download", label: "Download project", status: "failed" }],
          error: "Network error",
          logs: [],
          onRetry: vi.fn(),
          onBackToPlayground: vi.fn(),
        })
      );

      expect(html).toContain("Retry Setup");
      expect(html).not.toContain("Open Playground");
    });

    it("parses dedicated deployment networking approval env variables", () => {
      const publicApproved = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_NETWORKING_MODE: "public",
      });
      expect(publicApproved.valid).toBe(true);
      expect(publicApproved.config.networking).toEqual({
        mode: "public",
        approved: true,
        allowedOrigins: [],
        allowWriteMethods: false,
      });

      const restrictedInvalid = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_NETWORKING_MODE: "restricted",
      });
      expect(restrictedInvalid.valid).toBe(false);

      const shortEnvPublic = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_NETWORK_MODE: "public",
      });
      expect(shortEnvPublic.valid).toBe(true);
      expect(shortEnvPublic.config.networking).toEqual({
        mode: "public",
        approved: true,
        allowedOrigins: [],
        allowWriteMethods: false,
      });

      const shortEnvRestricted = validateDeploymentConfig({
        VITE_PLAYGROUND_MODE: "dedicated",
        VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
        VITE_PLAYGROUND_NETWORK_MODE: "restricted",
        VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS: "https://ui-avatars.com",
      });
      expect(shortEnvRestricted.valid).toBe(true);
      expect(shortEnvRestricted.config.networking?.allowedOrigins).toEqual(["https://ui-avatars.com"]);
    });
  });
});

