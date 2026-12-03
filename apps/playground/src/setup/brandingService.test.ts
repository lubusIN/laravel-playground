import { describe, it, expect, vi, afterEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { zipSync } from "fflate";
import {
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_DOCUMENT_TITLE,
  DEFAULT_FAVICON_HREF,
  DEFAULT_PLAYGROUND_BRANDING,
  MAX_SVG_ASSET_BYTES,
  resolveAccentPalette,
  resolveBranding,
  resolveBrandingFromWorkspace,
  resolveBrandingFromZip,
  resolveRemoteGitHubBranding,
  sanitizeAndEncodeBrandingAsset,
  sanitizeSvgAssetBytes,
} from "./brandingService";
import { injectBuildTimeBrandingHtml } from "./buildTimeBranding";
import type { DeploymentConfig } from "./deploymentConfig";
import { validatePlaygroundConfig } from "./playgroundConfig";
import { isExcludedFromTracking } from "../php/trackingExclusions";
import { BrandingProvider } from "../ui/branding/BrandingContext";
import { GitHubLauncherView } from "../ui/components/GitHubLauncherView";
import { Header } from "../ui/components/Header";
import { ProjectDropdown } from "../ui/components/ProjectDropdown";
import { SiteSettingsModal } from "../ui/components/SiteSettingsModal";
import { PreviewErrorCard } from "../ui/components/PreviewErrorCard";

describe("Playground Project Directory & Custom Branding", () => {
  const standardDeployment: DeploymentConfig = { mode: "standard" };
  const dedicatedGymieDeployment: DeploymentConfig = {
    mode: "dedicated",
    repository: { owner: "lubusIN", repo: "gymie", fullName: "lubusin/gymie" },
    ref: "testing/features",
  };

  const validSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#157573"/></svg>';
  const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

  describe("Asset Security & SVG Sanitization", () => {
    it("sanitizes clean SVG assets into base64 data URLs", () => {
      const res = sanitizeSvgAssetBytes(new TextEncoder().encode(validSvg), "_playground/assets/logo.svg");
      expect(res.valid).toBe(true);
      expect(res.dataUrl).toMatch(/^data:image\/svg\+xml;base64,/);
    });

    it("rejects malicious SVGs containing scripts, event handlers, foreignObject, DTDs, or external URLs", () => {
      const maliciousPayloads = [
        '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><rect width="10" height="10"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><body><iframe src="https://evil.com"/></body></foreignObject></svg>',
        '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://evil.com/tracker.png"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(https://evil.com/a.css);</style><rect width="5" height="5"/></svg>',
        '<svg xmlns="http://www.w3.org/2000/svg"><a href="javascript:alert(1)"><circle r="5"/></a></svg>',
      ];

      for (const payload of maliciousPayloads) {
        const res = sanitizeSvgAssetBytes(new TextEncoder().encode(payload), "malicious.svg");
        expect(res.valid).toBe(false);
        expect(res.dataUrl).toBeUndefined();
      }
    });

    it("rejects oversized SVG assets and mismatched binary signatures", () => {
      const hugeSvg = new TextEncoder().encode(
        `<svg xmlns="http://www.w3.org/2000/svg">${"a".repeat(MAX_SVG_ASSET_BYTES + 100)}</svg>`
      );
      expect(sanitizeSvgAssetBytes(hugeSvg, "huge.svg").valid).toBe(false);

      // Text claiming to be a PNG
      const fakePng = sanitizeAndEncodeBrandingAsset(
        "_playground/assets/logo.png",
        new TextEncoder().encode("<svg></svg>")
      );
      expect(fakePng.valid).toBe(false);

      // Valid PNG passes signature verification
      const realPng = sanitizeAndEncodeBrandingAsset("_playground/assets/logo.png", validPng);
      expect(realPng.valid).toBe(true);
      expect(realPng.dataUrl).toMatch(/^data:image\/png;base64,/);
    });

    it("rejects unsafe branding asset paths (traversal, external URLs, outside _playground/)", () => {
      const badConfig = validatePlaygroundConfig(
        {
          version: 1,
          branding: {
            logo: "../public/logo.svg",
            logoDark: "https://evil.com/logo.svg",
            favicon: "/etc/passwd",
            website: "javascript:alert(1)",
          },
        },
        { configDir: "_playground" }
      );
      expect(badConfig.valid).toBe(false);
      expect(badConfig.errors.length).toBeGreaterThanOrEqual(4);

      const dotPlaygroundRejected = validatePlaygroundConfig(
        {
          version: 1,
          branding: {
            logo: ".playground/assets/logo.svg",
          },
        },
        { configDir: "" }
      );
      expect(dotPlaygroundRejected.valid).toBe(false);
    });

    it("validates primary color syntax and contrast against light surfaces and foreground text", () => {
      const teal = resolveAccentPalette("#157573");
      expect(teal.primaryColor).toBe("#157573");
      expect(teal.primaryForeground).toBe("#ffffff");
      expect(teal.warning).toBeUndefined();

      const invalidHex = resolveAccentPalette("rgb(255,0,0)");
      expect(invalidHex.primaryColor).toBe(DEFAULT_BRAND_PRIMARY);
      expect(invalidHex.warning).toContain("invalid primary color");

      const lowContrast = resolveAccentPalette("#ffffff");
      expect(lowContrast.primaryColor).toBe(DEFAULT_BRAND_PRIMARY);
      expect(lowContrast.warning).toContain("low-contrast primary color");
    });
  });

  describe("Standard vs Dedicated Mode Branding Permissions", () => {
    const sampleConfig = validatePlaygroundConfig(
      {
        version: 1,
        name: "Gymie",
        description: "Open-source fitness management",
        branding: {
          title: "Try Gymie",
          logo: "assets/logo.svg",
          logoDark: "assets/logo-dark.svg",
          favicon: "assets/favicon.svg",
          primaryColor: "#157573",
          website: "https://gymie.in",
        },
      },
      { configDir: "_playground" }
    ).config!;

    it("preserves Playground identity, favicon, title, and accent color in standard mode while exposing project logo & name", async () => {
      const resolved = await resolveBranding({
        deploymentConfig: standardDeployment,
        config: sampleConfig,
        sourceFile: "_playground/config.json",
        configDir: "_playground",
        repoFullName: "lubusIN/gymie",
        commitSha: "commit123",
        loadAssetBytes: async () => new TextEncoder().encode(validSvg),
      });

      expect(resolved.source).toBe("project");
      expect(resolved.appName).toBe("Try Gymie");
      expect(resolved.documentTitle).toBe(DEFAULT_DOCUMENT_TITLE);
      expect(resolved.faviconHref).toBe(DEFAULT_FAVICON_HREF);
      expect(resolved.primaryColor).toBe(DEFAULT_BRAND_PRIMARY);
      expect(resolved.isCustomShellBranded).toBe(false);
      expect(resolved.showPoweredBy).toBe(false);
      expect(resolved.assets.logo).toMatch(/^data:image\/svg\+xml;base64,/);
    });

    it("applies full product branding cleanly only when running dedicated mode for the configured repository", async () => {
      const resolvedDedicated = await resolveBranding({
        deploymentConfig: dedicatedGymieDeployment,
        config: sampleConfig,
        sourceFile: "_playground/config.json",
        configDir: "_playground",
        repoFullName: "lubusIN/gymie",
        commitSha: "commit123",
        loadAssetBytes: async () => new TextEncoder().encode(validSvg),
      });

      expect(resolvedDedicated.source).toBe("dedicated");
      expect(resolvedDedicated.appName).toBe("Try Gymie");
      expect(resolvedDedicated.documentTitle).toBe("Try Gymie");
      expect(resolvedDedicated.primaryColor).toBe("#157573");
      expect(resolvedDedicated.primaryForeground).toBe("#ffffff");
      expect(resolvedDedicated.faviconHref).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(resolvedDedicated.website).toBe("https://gymie.in/");
      expect(resolvedDedicated.isCustomShellBranded).toBe(true);
      expect(resolvedDedicated.showPoweredBy).toBe(true);

      // Unrelated repository must NOT gain full dedicated shell branding even under dedicated config
      const unrelated = await resolveBranding({
        deploymentConfig: dedicatedGymieDeployment,
        config: sampleConfig,
        sourceFile: "_playground/config.json",
        configDir: "_playground",
        repoFullName: "other/repo",
        commitSha: "commit123",
        loadAssetBytes: async () => new TextEncoder().encode(validSvg),
      });
      expect(unrelated.isCustomShellBranded).toBe(false);
      expect(unrelated.primaryColor).toBe(DEFAULT_BRAND_PRIMARY);
      expect(unrelated.faviconHref).toBe(DEFAULT_FAVICON_HREF);
    });

    it("falls back safely when assets are missing or malicious without failing app launch", async () => {
      const maliciousSvg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
      const resolved = await resolveBranding({
        deploymentConfig: dedicatedGymieDeployment,
        config: sampleConfig,
        sourceFile: "_playground/config.json",
        configDir: "_playground",
        repoFullName: "lubusIN/gymie",
        commitSha: "commit123",
        loadAssetBytes: async (p) => {
          if (p.endsWith("logo.svg")) return new TextEncoder().encode(maliciousSvg);
          return null; // missing dark logo & favicon
        },
      });

      expect(resolved.isCustomShellBranded).toBe(true);
      expect(resolved.assets.logo).toBeUndefined();
      expect(resolved.assets.favicon).toBeUndefined();
      expect(resolved.faviconHref).toBe(DEFAULT_FAVICON_HREF);
      expect(resolved.warnings.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe("ZIP, Workspace & Remote Commit-Pinned Branding Resolution", () => {
    const originalFetch = globalThis.fetch;
    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it("resolves _playground/config.json and assets from a ZIP import", async () => {
      const zip = zipSync({
        "gymie-main/_playground/config.json": new TextEncoder().encode(
          JSON.stringify({
            version: 1,
            name: "Gymie",
            branding: {
              title: "Try Gymie",
              logo: "assets/logo.svg",
              primaryColor: "#157573",
            },
          })
        ),
        "gymie-main/_playground/assets/logo.svg": new TextEncoder().encode(validSvg),
      });

      const resolved = await resolveBrandingFromZip({
        zipBuffer: zip,
        deploymentConfig: standardDeployment,
        projectId: "proj-zip-1",
      });

      expect(resolved.appName).toBe("Try Gymie");
      expect(resolved.assets.logo).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(resolved.isCustomShellBranded).toBe(false);
    });

    it("resolves _playground/config.json and assets from local /workspace filesystem", async () => {
      const mockApi: any = {
        readText: vi.fn(async (p: string) => {
          if (p === "/workspace/_playground/config.json") {
            return JSON.stringify({
              version: 1,
              name: "Local Branded App",
              branding: { logo: "assets/logo.svg", website: "https://example.org" },
            });
          }
          throw new Error("ENOENT");
        }),
        readBinary: vi.fn(async (p: string) => {
          if (p === "/workspace/_playground/assets/logo.svg") {
            return new TextEncoder().encode(validSvg);
          }
          throw new Error("ENOENT");
        }),
      };

      const resolved = await resolveBrandingFromWorkspace({
        api: mockApi,
        deploymentConfig: standardDeployment,
        projectId: "proj-local-1",
      });

      expect(resolved.appName).toBe("Local Branded App");
      expect(resolved.website).toBe("https://example.org/");
      expect(resolved.assets.logo).toMatch(/^data:image\/svg\+xml;base64,/);
    });

    it("fetches remote _playground/config.json and branding assets from the exact resolved commit SHA", async () => {
      const fetchedUrls: string[] = [];
      globalThis.fetch = vi.fn(async (url: string) => {
        fetchedUrls.push(url);
        if (url.includes("/deadbeef1234/_playground/config.json")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                version: 1,
                name: "Gymie",
                description: "Open-source fitness management",
                branding: {
                  title: "Try Gymie",
                  logo: "assets/logo.svg",
                  favicon: "assets/favicon.svg",
                  primaryColor: "#157573",
                  website: "https://gymie.in",
                },
              }),
          } as any;
        }
        if (url.includes("/deadbeef1234/_playground/assets/")) {
          return {
            ok: true,
            status: 200,
            arrayBuffer: async () => new TextEncoder().encode(validSvg).buffer,
          } as any;
        }
        return { ok: false, status: 404 } as any;
      }) as any;

      const resolved = await resolveRemoteGitHubBranding({
        owner: "lubusIN",
        repo: "gymie",
        commitSha: "deadbeef1234",
        ref: "testing/features",
        deploymentConfig: dedicatedGymieDeployment,
      });

      expect(resolved.isCustomShellBranded).toBe(true);
      expect(resolved.appName).toBe("Try Gymie");
      expect(resolved.primaryColor).toBe("#157573");
      expect(resolved.assets.logo).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(resolved.assets.favicon).toMatch(/^data:image\/svg\+xml;base64,/);
      expect(fetchedUrls.every((u) => u.includes("deadbeef1234"))).toBe(true);
    });

    it("preserves _playground/ directory in tracking exclusions", () => {
      expect(isExcludedFromTracking("_playground/config.json")).toBe(false);
      expect(isExcludedFromTracking("_playground/assets/logo.svg")).toBe(false);
      expect(isExcludedFromTracking("/workspace/_playground/assets/favicon.svg")).toBe(false);
      expect(isExcludedFromTracking(".playground_bootstrapped")).toBe(true);
    });
  });

  describe("UI Integration, Neutral Loading, Isolation & Build-Time HTML", () => {
    it("renders neutral loading state when dedicated branding is still resolving (no Playground logo flash)", () => {
      const html = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: DEFAULT_PLAYGROUND_BRANDING,
          resolving: true,
          children: React.createElement(GitHubLauncherView, {
            owner: "lubusIN",
            repo: "gymie",
            dedicatedMode: true,
            brandingResolving: true,
            stages: [{ id: "download", label: "Download project", status: "running" }],
            logs: [],
            onRetry: vi.fn(),
            onBackToPlayground: vi.fn(),
          }),
        })
      );

      expect(html).toContain('data-branding-state="resolving"');
      expect(html).not.toContain(">Playground</span>");
      expect(html).toContain("Powered by Playground for Laravel");
    });

    it("renders dedicated product branding via isolated <img> tags without injecting raw SVG DOM", () => {
      const svgData = `data:image/svg+xml;base64,${Buffer.from(validSvg).toString("base64")}`;
      const branded = {
        ...DEFAULT_PLAYGROUND_BRANDING,
        source: "dedicated" as const,
        appName: "Try Gymie",
        documentTitle: "Try Gymie",
        description: "Open-source fitness management",
        primaryColor: "#157573",
        primaryForeground: "#ffffff",
        website: "https://gymie.in/",
        assets: { logo: svgData, favicon: svgData },
        faviconHref: svgData,
        isCustomShellBranded: true,
        showPoweredBy: true,
        sourceFile: "_playground/config.json",
      };

      const launcherHtml = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: branded,
          children: React.createElement(GitHubLauncherView, {
            owner: "lubusIN",
            repo: "gymie",
            dedicatedMode: true,
            isReturningVisit: true,
            stages: [{ id: "restore_project", label: "Restore project", status: "running" }],
            logs: [],
            onRetry: vi.fn(),
            onBackToPlayground: vi.fn(),
          }),
        })
      );
      expect(launcherHtml).toContain('<img src="data:image/svg+xml;base64,');
      expect(launcherHtml).not.toContain("<circle");
      expect(launcherHtml).toContain("Try Gymie");
      expect(launcherHtml).toContain('href="https://gymie.in/"');
      expect(launcherHtml).toContain("Powered by Playground for Laravel");

      const headerHtml = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: branded,
          children: React.createElement(Header, {
            projectName: "Try Gymie",
            features: {
              createProject: false,
              importProject: false,
              switchProject: false,
              duplicateProject: false,
              renameProject: false,
              deleteProject: false,
              localFolderSync: false,
              badgeGenerator: false,
              arbitraryRepositories: false,
              snapshots: false,
              packages: true,
              apiTester: true,
              terminal: true,
              database: true,
              logs: true,
              artisanCommands: true,
              changesAndDiff: true,
              codeEditor: true,
              splitView: true,
              exportProject: true,
              configSettings: true,
            },
            filesOpen: true,
            onToggleSidebar: vi.fn(),
            onOpenSearch: vi.fn(),
            onOpenSnapshots: vi.fn(),
            onRenameProject: vi.fn(),
            onDuplicateProject: vi.fn(),
            onDeleteProject: vi.fn(),
            saveStatus: "saved",
            dirty: false,
            onSave: vi.fn(),
            changesCount: 0,
            onOpenChanges: vi.fn(),
            buildState: "idle",
            onBuildAssets: vi.fn(),
          }),
        })
      );
      expect(headerHtml).toContain('data-testid="dedicated-project-title"');
      expect(headerHtml).toContain("<img ");
      expect(headerHtml).not.toContain(">Try Gymie</span>");
      expect(headerHtml).not.toContain("Powered by Playground for Laravel");
      expect(headerHtml).not.toContain("border-l border-[#E5E7EB]");

      // Fallback when no custom logo is available: displays application name
      const fallbackHeaderHtml = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: {
            ...branded,
            assets: {},
          },
          children: React.createElement(Header, {
            projectName: "Try Gymie",
            features: {
              createProject: false,
              importProject: false,
              switchProject: false,
              duplicateProject: false,
              renameProject: false,
              deleteProject: false,
              localFolderSync: false,
              badgeGenerator: false,
              arbitraryRepositories: false,
              snapshots: false,
              packages: true,
              apiTester: true,
              terminal: true,
              database: true,
              logs: true,
              artisanCommands: true,
              changesAndDiff: true,
              codeEditor: true,
              splitView: true,
              exportProject: true,
              configSettings: true,
            },
            filesOpen: true,
            onToggleSidebar: vi.fn(),
            onOpenSearch: vi.fn(),
            onOpenSnapshots: vi.fn(),
            onRenameProject: vi.fn(),
            onDuplicateProject: vi.fn(),
            onDeleteProject: vi.fn(),
            saveStatus: "saved",
            dirty: false,
            onSave: vi.fn(),
            changesCount: 0,
            onOpenChanges: vi.fn(),
            buildState: "idle",
            onBuildAssets: vi.fn(),
          }),
        })
      );
      expect(fallbackHeaderHtml).toContain('data-testid="dedicated-project-title"');
      expect(fallbackHeaderHtml).toContain(">Try Gymie</span>");
      expect(fallbackHeaderHtml).not.toContain("Powered by Playground for Laravel");

      const settingsHtml = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: branded,
          children: React.createElement(SiteSettingsModal, {
            open: true,
            status: null,
            phpPlatform: null,
            swControlled: true,
            swStale: false,
            swActiveByPing: true,
            onClose: vi.fn(),
            onOpenComposer: vi.fn(),
            onOpenCompanion: vi.fn(),
            onClearData: vi.fn(),
          }),
        })
      );
      expect(settingsHtml).toContain("Runtime Info");
      expect(settingsHtml).not.toContain("_playground/config.json");
      expect(settingsHtml).not.toContain("Open-source fitness management");
      expect(settingsHtml).not.toContain("Powered by Playground for Laravel");
      expect(settingsHtml).not.toContain("Composer Packages");

      const errHtml = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: branded,
          children: React.createElement(PreviewErrorCard, { errorText: "Example Error" }),
        })
      );
      expect(errHtml).toContain("Powered by Playground for Laravel");
    });

    it("displays project logo in standard mode ProjectDropdown without hiding Playground identity", () => {
      const svgData = `data:image/svg+xml;base64,${Buffer.from(validSvg).toString("base64")}`;
      const html = renderToStaticMarkup(
        React.createElement(BrandingProvider, {
          branding: {
            ...DEFAULT_PLAYGROUND_BRANDING,
            source: "project",
            appName: "Acme Laravel",
            assets: { logo: svgData },
          },
          children: React.createElement(ProjectDropdown, {
            projectName: "Acme Laravel",
            onOpenSnapshots: vi.fn(),
            onRenameProject: vi.fn(),
            onDuplicateProject: vi.fn(),
            onDeleteProject: vi.fn(),
          }),
        })
      );
      expect(html).toContain("Acme Laravel");
      expect(html).toContain('<img src="data:image/svg+xml;base64,');
    });

    it("injects sanitized pre-JS HTML metadata for build-time dedicated resolution", () => {
      const baseHtml = `<!doctype html><html><head><meta name="theme-color" content="#171717" /><title>Playground for Laravel</title><link rel="icon" type="image/svg+xml" href="/favicon.svg" /></head><body></body></html>`;
      const out = injectBuildTimeBrandingHtml(baseHtml, {
        ...DEFAULT_PLAYGROUND_BRANDING,
        source: "dedicated",
        appName: "Try Gymie",
        documentTitle: "Try Gymie <Demo>",
        primaryColor: "#157573",
        assets: { favicon: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
        faviconHref: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
        isCustomShellBranded: true,
        showPoweredBy: true,
        repoFullName: "lubusIN/gymie",
      });

      expect(out).toContain("<title>Try Gymie &lt;Demo&gt;</title>");
      expect(out).toContain('<meta name="theme-color" content="#157573" />');
      expect(out).toContain('<link rel="icon" href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" />');
      expect(out).toContain('<script id="playground-build-branding" type="application/json">');
    });
  });
});
