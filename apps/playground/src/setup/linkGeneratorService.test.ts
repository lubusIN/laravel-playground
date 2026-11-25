import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  parseRepositoryInput,
  generatePlaygroundLink,
  getBadgeAssetPath,
  getBadgeUrl,
  generateBadgeMarkdown,
  generateBadgeHtml,
  escapeHtml,
  fetchRemotePlaygroundConfig,
  verifyGitHubRepository,
} from "./linkGeneratorService";

describe("linkGeneratorService", () => {
  describe("parseRepositoryInput", () => {
    it("parses owner/repo shorthand", () => {
      const res = parseRepositoryInput("laravel/laravel");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("laravel");
      expect(res.repo).toBe("laravel");
      expect(res.ref).toBeUndefined();
    });

    it("parses owner/repo@ref shorthand", () => {
      const res = parseRepositoryInput("laravel/laravel@11.x");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("laravel");
      expect(res.repo).toBe("laravel");
      expect(res.ref).toBe("11.x");
    });

    it("parses full GitHub https URL", () => {
      const res = parseRepositoryInput("https://github.com/punitverma/gymie");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("punitverma");
      expect(res.repo).toBe("gymie");
      expect(res.ref).toBeUndefined();
    });

    it("strips .git suffix and trailing slashes", () => {
      const res = parseRepositoryInput("https://github.com/punitverma/gymie.git///");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("punitverma");
      expect(res.repo).toBe("gymie");
    });

    it("parses GitHub tree URL with single-level branch", () => {
      const res = parseRepositoryInput("https://github.com/laravel/framework/tree/11.x");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("laravel");
      expect(res.repo).toBe("framework");
      expect(res.ref).toBe("11.x");
    });

    it("parses GitHub tree URL with slashes in branch name", () => {
      const res = parseRepositoryInput("https://github.com/acme/project/tree/feature/auth-v2/fix");
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("acme");
      expect(res.repo).toBe("project");
      expect(res.ref).toBe("feature/auth-v2/fix");
    });

    it("parses GitHub commit URL", () => {
      const res = parseRepositoryInput(
        "https://github.com/laravel/laravel/commit/4a8c7ff8b132890479b4be104b289c894562098b"
      );
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("laravel");
      expect(res.repo).toBe("laravel");
      expect(res.ref).toBe("4a8c7ff8b132890479b4be104b289c894562098b");
    });

    it("parses GitHub releases tag URL", () => {
      const res = parseRepositoryInput(
        "https://github.com/laravel/framework/releases/tag/v11.0.0"
      );
      expect(res.valid).toBe(true);
      expect(res.owner).toBe("laravel");
      expect(res.repo).toBe("framework");
      expect(res.ref).toBe("v11.0.0");
    });

    it("allows refOverride to take precedence", () => {
      const res = parseRepositoryInput(
        "https://github.com/laravel/laravel/tree/main",
        "feature/testing"
      );
      expect(res.valid).toBe(true);
      expect(res.ref).toBe("feature/testing");
    });

    it("rejects non-GitHub domains", () => {
      const res = parseRepositoryInput("https://gitlab.com/owner/repo");
      expect(res.valid).toBe(false);
      expect(res.error).toContain("Only public GitHub repositories");
    });

    it("rejects path traversal attempts in ref", () => {
      const res = parseRepositoryInput("owner/repo@../../etc/passwd");
      expect(res.valid).toBe(false);
      expect(res.error).toContain("Invalid branch, tag, or commit");
    });

    it("rejects invalid characters in repo or owner", () => {
      const res = parseRepositoryInput("bad owner/bad repo!");
      expect(res.valid).toBe(false);
    });

    it("rejects empty input", () => {
      const res = parseRepositoryInput("   ");
      expect(res.valid).toBe(false);
    });
  });

  describe("generatePlaygroundLink parameter minimization", () => {
    it("generates minimal URL for simple owner/repo on default branch with root preview", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "laravel",
        repo: "laravel",
        ref: "main",
        defaultBranch: "main",
        path: "/",
        view: "preview",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=laravel%2Flaravel");
    });

    it("omits ref when ref matches defaultBranch case-insensitively", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        ref: "Main",
        defaultBranch: "main",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie");
    });

    it("includes ref when differing from default branch", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        ref: "1.x",
        defaultBranch: "main",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie&ref=1.x");
    });

    it("omits path when it matches playground.json defaultPath", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        path: "/dashboard",
        defaultPath: "/dashboard",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie");
    });

    it("includes path when user overrides or differs from defaultPath", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        path: "/admin/members",
        defaultPath: "/dashboard",
      });
      expect(link).toBe(
        "https://playground.laravel.com/?repo=punitverma%2Fgymie&path=%2Fadmin%2Fmembers"
      );
    });

    it("omits view when it matches playground.json defaultView", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        view: "split",
        defaultView: "split",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie");
    });

    it("includes view when user overrides defaultView", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "punitverma",
        repo: "gymie",
        view: "editor",
        defaultView: "split",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=punitverma%2Fgymie&view=editor");
    });

    it("sanitizes dangerous JavaScript or data path schemes", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com",
        owner: "acme",
        repo: "test",
        path: "javascript:alert(1)",
      });
      // Dangerous scheme gets replaced with "/" and omitted as root default
      expect(link).toBe("https://playground.laravel.com/?repo=acme%2Ftest");
    });

    it("normalizes base URL trailing slashes", () => {
      const link = generatePlaygroundLink({
        baseUrl: "https://playground.laravel.com///",
        owner: "laravel",
        repo: "laravel",
      });
      expect(link).toBe("https://playground.laravel.com/?repo=laravel%2Flaravel");
    });
  });

  describe("badge generation & output formatting", () => {
    it("returns correct asset paths and badge URLs", () => {
      expect(getBadgeAssetPath("brand")).toBe("/badges/try-in-playground.svg");
      expect(getBadgeAssetPath("dark")).toBe("/badges/try-in-playground-dark.svg");
      expect(getBadgeAssetPath("light")).toBe("/badges/try-in-playground-light.svg");

      const url = getBadgeUrl("brand", "https://playground.laravel.com");
      expect(url).toBe("https://playground.laravel.com/badges/try-in-playground.svg");
    });

    it("generates markdown snippet", () => {
      const linkUrl = "https://playground.laravel.com/?repo=punitverma%2Fgymie";
      const badgeUrl = "https://playground.laravel.com/badges/try-in-playground.svg";
      const md = generateBadgeMarkdown(linkUrl, badgeUrl);
      expect(md).toBe(`[![Try in Playground](${badgeUrl})](${linkUrl})`);
    });

    it("generates HTML snippet with escaped attributes", () => {
      const linkUrl = "https://playground.laravel.com/?repo=punitverma%2Fgymie&ref=1.x";
      const badgeUrl = "https://playground.laravel.com/badges/try-in-playground.svg";
      const html = generateBadgeHtml(linkUrl, badgeUrl);
      expect(html).toContain(
        'href="https://playground.laravel.com/?repo=punitverma%2Fgymie&amp;ref=1.x"'
      );
      expect(html).toContain('target="_blank"');
      expect(html).toContain('rel="noopener noreferrer"');
      expect(html).toContain('alt="Try in Playground"');
    });

    it("escapes malicious attribute injections in escapeHtml", () => {
      const unsafe = 'test" onmouseover="alert(1)" <script>';
      const safe = escapeHtml(unsafe);
      expect(safe).not.toContain('"');
      expect(safe).not.toContain("<");
      expect(safe).not.toContain(">");
      expect(safe).toBe("test&quot; onmouseover=&quot;alert(1)&quot; &lt;script&gt;");
    });
  });

  describe("remote configuration & verification", () => {
    const originalFetch = globalThis.fetch;

    afterEach(() => {
      globalThis.fetch = originalFetch;
    });

    it("successfully detects and validates remote playground.json", async () => {
      const mockConfig = {
        version: 1,
        name: "Gymie",
        runtime: { php: "8.4", extensions: ["intl", "pdo_sqlite"] },
        preview: { path: "/dashboard", view: "split" },
        login: { enabled: true, strategy: "session", user: { email: "admin@example.com" } },
      };

      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("playground.json")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockConfig),
          };
        }
        return { ok: false, status: 404 };
      });

      const res = await fetchRemotePlaygroundConfig("punitverma", "gymie", "abc1234");
      expect(res.found).toBe(true);
      expect(res.valid).toBe(true);
      expect(res.sourceFile).toBe("playground.json");
      expect(res.config?.name).toBe("Gymie");
      expect(res.config?.preview?.path).toBe("/dashboard");
      expect(res.config?.preview?.view).toBe("split");
    });

    it("prefers .playground/config.json over root playground.json and rejects invalid preferred config without falling back", async () => {
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes(".playground/config.json")) {
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                version: 1,
                name: "Gymie",
                branding: { title: "Try Gymie", logo: "assets/logo.svg", primaryColor: "#157573" },
              }),
          };
        }
        if (url.includes("/playground.json")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ version: 1, name: "Root Config" }),
          };
        }
        return { ok: false, status: 404 };
      });

      const res = await fetchRemotePlaygroundConfig("lubusIN", "gymie", "abc1234");
      expect(res.found).toBe(true);
      expect(res.valid).toBe(true);
      expect(res.sourceFile).toBe(".playground/config.json");
      expect(res.config?.branding?.logo).toBe(".playground/assets/logo.svg");

      // When .playground/config.json exists and is invalid, must report error without falling back to playground.json
      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes(".playground/config.json")) {
          return { ok: true, status: 200, text: async () => "{ malformed" };
        }
        if (url.includes("/playground.json")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({ version: 1, name: "Valid Root" }),
          };
        }
        return { ok: false, status: 404 };
      });

      const badRes = await fetchRemotePlaygroundConfig("lubusIN", "gymie", "abc1234");
      expect(badRes.found).toBe(true);
      expect(badRes.valid).toBe(false);
      expect(badRes.sourceFile).toBe(".playground/config.json");
    });

    it("detects fallback .laravel-playground.json when playground.json is not found", async () => {
      const mockConfig = {
        version: 1,
        name: "Fallback Project",
      };

      globalThis.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes("playground.json") && !url.includes(".laravel-playground.json")) {
          return { ok: false, status: 404 };
        }
        if (url.includes(".laravel-playground.json")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify(mockConfig),
          };
        }
        return { ok: false, status: 404 };
      });

      const res = await fetchRemotePlaygroundConfig("punitverma", "gymie", "abc1234");
      expect(res.found).toBe(true);
      expect(res.valid).toBe(true);
      expect(res.sourceFile).toBe(".laravel-playground.json");
    });

    it("reports found: false when neither config file exists", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
      });

      const res = await fetchRemotePlaygroundConfig("laravel", "laravel", "abc1234");
      expect(res.found).toBe(false);
      expect(res.config).toBeUndefined();
    });

    it("handles rate limit response gracefully during repository verification", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
        statusText: "rate limit exceeded",
      });

      const res = await verifyGitHubRepository("laravel", "laravel");
      expect(res.status).toBe("rate_limited");
      expect(res.message).toContain("rate limit exceeded");
    });

    it("handles 404 repo not found gracefully", async () => {
      globalThis.fetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        statusText: "Not Found",
      });

      const res = await verifyGitHubRepository("nonexistent", "secret-repo");
      expect(res.status).toBe("not_found");
      expect(res.message).toContain("not found or is private");
    });
  });
});
