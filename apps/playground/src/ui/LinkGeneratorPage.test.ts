import { describe, it, expect, afterEach } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { LinkGeneratorPage } from "./LinkGeneratorPage";
import {
  isLinkGeneratorRoute,
  generatePlaygroundLink,
  getBadgeAssetPath,
  getBadgeUrl,
  generateBadgeMarkdown,
  generateBadgeHtml,
} from "../setup/linkGeneratorService";

describe("LinkGeneratorPage and Route Resolution", () => {
  describe("isLinkGeneratorRoute", () => {
    it("matches /link-generator pathname", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/link-generator",
          search: "",
          hash: "",
        })
      ).toBe(true);
    });

    it("matches /link-generator/ with trailing slash", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/link-generator/",
          search: "",
          hash: "",
        })
      ).toBe(true);
    });

    it("matches ?page=link-generator query parameter", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/",
          search: "?page=link-generator",
          hash: "",
        })
      ).toBe(true);
    });

    it("matches #/link-generator hash", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/",
          search: "",
          hash: "#/link-generator",
        })
      ).toBe(true);
    });

    it("matches #link-generator hash without slash", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/",
          search: "",
          hash: "#link-generator",
        })
      ).toBe(true);
    });

    it("returns false for standard workspace root URL", () => {
      expect(
        isLinkGeneratorRoute({
          pathname: "/",
          search: "?repo=laravel/laravel",
          hash: "",
        })
      ).toBe(false);
    });
  });

  describe("LinkGeneratorPage Element Creation", () => {
    it("creates React element without error", () => {
      const el = React.createElement(LinkGeneratorPage);
      expect(el).toBeDefined();
      expect(el.type).toBe(LinkGeneratorPage);
    });
  });

  describe("Public SVG Badge Assets", () => {
    const publicBadgesDir = path.resolve(__dirname, "../../public/badges");

    it("serves try-in-playground.svg with brand blue, runway/slide mark and text", () => {
      const svgPath = path.join(publicBadgesDir, "try-in-playground.svg");
      expect(fs.existsSync(svgPath)).toBe(true);
      const content = fs.readFileSync(svgPath, "utf-8");
      expect(content).toContain('fill="#0052FF"');
      expect(content).toContain("Try in Playground");
      expect(content).toContain("M7 34 H12 C18 34 19 15 31 15 H40");
      expect(content).toContain("M29 34 H40");
    });

    it("serves try-in-playground-dark.svg with dark background and runway/slide mark", () => {
      const svgPath = path.join(publicBadgesDir, "try-in-playground-dark.svg");
      expect(fs.existsSync(svgPath)).toBe(true);
      const content = fs.readFileSync(svgPath, "utf-8");
      expect(content).toContain('fill="#18181B"');
      expect(content).toContain("Try in Playground");
      expect(content).toContain("M7 34 H12 C18 34 19 15 31 15 H40");
      expect(content).toContain("M29 34 H40");
    });

    it("serves try-in-playground-light.svg with white background and blue runway/slide mark", () => {
      const svgPath = path.join(publicBadgesDir, "try-in-playground-light.svg");
      expect(fs.existsSync(svgPath)).toBe(true);
      const content = fs.readFileSync(svgPath, "utf-8");
      expect(content).toContain('fill="#FFFFFF"');
      expect(content).toContain('stroke="#0052FF"');
      expect(content).toContain("Try in Playground");
      expect(content).toContain("M7 34 H12 C18 34 19 15 31 15 H40");
      expect(content).toContain("M29 34 H40");
    });
  });

  describe("Source Code & Non-PHP-WASM Isolation Verification", () => {
    it("ensures LinkGeneratorPage follows the refined two-column layout and does NOT trigger PHP-WASM", () => {
      const pageFile = path.resolve(__dirname, "LinkGeneratorPage.tsx");
      const content = fs.readFileSync(pageFile, "utf-8");

      // Verify minimal heading, description and container alignment
      expect(content).toContain("Create a Playground badge");
      expect(content).toContain("Add a live demo of your Laravel project to your README or website.");
      expect(content).toContain("max-w-[1040px]");

      // Verify removed SaaS wizard elements
      expect(content).not.toContain("Standalone Developer Tool");
      expect(content).not.toContain("Official README Badge");
      expect(content).not.toContain("approved Runway / Slide mark");

      // Verify left column grouped headings and controls
      expect(content).toContain("Repository");
      expect(content).toContain("Launch settings");
      expect(content).toContain("GitHub repository");
      expect(content).toContain("Branch, tag or commit");
      expect(content).toContain("Starting route");
      expect(content).not.toContain("Workspace view");
      expect(content).toContain('sourceFile || "playground.json"');
      expect(content).toContain("detected");

      // Verify right column bordered container, heading, controls and outputs
      expect(content).toContain("Your badge");
      expect(content).toContain("Download SVG");
      expect(content).toContain("Blue");
      expect(content).toContain("Dark");
      expect(content).toContain("Light");
      expect(content).toContain("Markdown");
      expect(content).toContain("HTML");
      expect(content).toContain("URL");
      expect(content).toContain("Open in Playground");
      expect(content).toContain("Copied!");

      // Verify 45:55 desktop column ratio
      expect(content).toContain("lg:w-[45%]");
      expect(content).toContain("lg:w-[55%]");

      // Verify no workspace initialization, no PHP-WASM, no Monaco
      expect(content).not.toContain("getPlaygroundApi");
      expect(content).not.toContain("nodeRuntime");
      expect(content).not.toContain("initMonacoEnvironment");
      expect(content).not.toContain("loadProjectRecords");
    });

    it("ensures main.tsx routes to LinkGeneratorPage without mounting App", () => {
      const mainFile = path.resolve(__dirname, "../main.tsx");
      const content = fs.readFileSync(mainFile, "utf-8");

      expect(content).toContain("isLinkGeneratorRoute()");
      expect(content).toContain("<LinkGeneratorPage />");
      expect(content).toContain("<App checkpointRecovery={checkpointRecovery} />");
      expect(content).toMatch(/isGenerator\s*\?\s*<LinkGeneratorPage \/>\s*:\s*<App\b/);
    });
  });

  describe("Real-world Gymie Link & Badge Integration", () => {
    it("generates expected minimal link and snippets for punitverma/gymie", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        ref: "main",
        defaultBranch: "main",
        path: "/dashboard",
        defaultPath: "/dashboard",
        view: "split",
        defaultView: "split",
      });

      // All defaults match Gymie's playground.json: parameters should be completely minimized
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie");

      const badgeUrl = getBadgeUrl("brand", "https://playground.laravel.com");
      expect(badgeUrl).toBe("https://playground.laravel.com/badges/try-in-playground.svg");

      const md = generateBadgeMarkdown(link, badgeUrl);
      expect(md).toBe(
        "[![Try in Playground](https://playground.laravel.com/badges/try-in-playground.svg)](https://playground.laravel.com/?repo=punitverma%2Fgymie)"
      );

      const html = generateBadgeHtml(link, badgeUrl);
      expect(html).toContain(
        '<a href="https://playground.laravel.com/?repo=punitverma%2Fgymie" target="_blank" rel="noopener noreferrer">'
      );
      expect(html).toContain(
        '<img src="https://playground.laravel.com/badges/try-in-playground.svg" alt="Try in Playground" />'
      );
    });

    it("includes custom overrides when user specifies non-default route or view for Gymie", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        ref: "v1.2.0",
        defaultBranch: "main",
        path: "/admin/members",
        defaultPath: "/dashboard",
        view: "editor",
        defaultView: "split",
      });

      expect(link).toBe(
        "https://playground.laravel.com/?repo=punitverma%2Fgymie&ref=v1.2.0&path=%2Fadmin%2Fmembers&view=editor"
      );
    });

    it("generates link without view parameter by default, respecting repository configured view", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        ref: "v1.2.0",
        defaultBranch: "main",
        path: "/admin/members",
        defaultPath: "/dashboard",
      });

      expect(link).toBe(
        "https://playground.laravel.com/?repo=punitverma%2Fgymie&ref=v1.2.0&path=%2Fadmin%2Fmembers"
      );
      expect(link).not.toContain("view=");
    });
  });
});
