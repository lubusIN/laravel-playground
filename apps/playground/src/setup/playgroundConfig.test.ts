import { describe, it, expect, vi } from "vitest";
import { zipSync } from "fflate";
import {
  validatePlaygroundConfig,
  discoverPlaygroundConfigFromZip,
  discoverPlaygroundConfigFromWorkspace,
  convertLegacyPlaygroundConfig,
  computePlaygroundConfigHash,
  type PlaygroundConfigV1,
} from "./playgroundConfig";

describe("Playground Configuration V1 (playground.json) Schema & Validation", () => {
  it("successfully validates a complete canonical PlaygroundConfigV1 object", () => {
    const raw = {
      version: 1,
      name: "Example Application",
      description: "Application description",
      runtime: {
        php: "8.4",
        extensions: ["intl", "pdo_sqlite"],
      },
      environment: {
        APP_ENV: "local",
        DB_CONNECTION: "sqlite",
        MAIL_MAILER: "log",
        QUEUE_CONNECTION: "sync",
      },
      setup: {
        steps: [
          { type: "composer-install" },
          { type: "composer-script", script: "setup-demo" },
          { type: "npm-install" },
          { type: "npm-build" },
        ],
      },
      login: {
        enabled: true,
        strategy: "session",
        guard: "web",
        user: {
          email: "demo@example.com",
        },
      },
      preview: {
        path: "/dashboard",
        view: "preview",
      },
    };

    const res = validatePlaygroundConfig(raw);
    expect(res.valid).toBe(true);
    expect(res.errors).toHaveLength(0);
    expect(res.config).toBeDefined();
    expect(res.config?.version).toBe(1);
    expect(res.config?.runtime?.php).toBe("8.4");
    expect(res.config?.runtime?.extensions).toEqual(["intl", "pdo_sqlite"]);
    expect(res.config?.setup?.steps).toHaveLength(4);
    expect(res.config?.login?.strategy).toBe("session");
    expect(res.config?.preview?.path).toBe("/dashboard");
    expect(res.config?.preview?.view).toBe("preview");
  });

  it("requires version field and rejects missing or unsupported versions", () => {
    // Missing version
    const resNoVer = validatePlaygroundConfig({ name: "App" });
    expect(resNoVer.valid).toBe(false);
    expect(resNoVer.errors[0]).toContain('Missing required field: "version"');

    // Unsupported version 2
    const resVer2 = validatePlaygroundConfig({ version: 2 });
    expect(resVer2.valid).toBe(false);
    expect(resVer2.errors[0]).toContain('Unsupported configuration version "2"');

    // Non-numeric version
    const resVerStr = validatePlaygroundConfig({ version: "1" as any });
    expect(resVerStr.valid).toBe(false);
    expect(resVerStr.errors[0]).toContain('Unsupported configuration version');
  });

  it("validates runtime PHP version (strictly 8.3 or 8.4) and extension names", () => {
    // Valid 8.3
    const res83 = validatePlaygroundConfig({ version: 1, runtime: { php: "8.3" } });
    expect(res83.valid).toBe(true);
    expect(res83.config?.runtime?.php).toBe("8.3");

    // Invalid 8.2
    const res82 = validatePlaygroundConfig({ version: 1, runtime: { php: "8.2" as any } });
    expect(res82.valid).toBe(false);
    expect(res82.errors[0]).toContain('Unsupported PHP version "8.2"');

    // Invalid extension with illegal characters
    const resBadExt = validatePlaygroundConfig({
      version: 1,
      runtime: { extensions: ["intl", "pdo-sqlite; rm -rf /"] },
    });
    expect(resBadExt.valid).toBe(false);
    expect(resBadExt.errors[0]).toContain('Invalid extension name');
  });

  it("validates environment variables and rejects invalid identifiers or injection attempts", () => {
    const raw = {
      version: 1,
      environment: {
        SAFE_KEY: "value",
        NUMERIC_VAL: 1234,
        BOOL_VAL: true,
        "INVALID-KEY-DASH": "bad",
        BAD_NEWLINE: "line1\nline2",
      },
    };

    const res = validatePlaygroundConfig(raw);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes("INVALID-KEY-DASH"))).toBe(true);
    expect(res.errors.some((e) => e.includes("BAD_NEWLINE"))).toBe(true);
  });

  it("validates setup steps: accepts all supported operations and rejects unsupported or dangerous types", () => {
    const validRaw = {
      version: 1,
      setup: {
        steps: [
          { type: "composer-install" },
          { type: "composer-script", script: "setup-demo", args: ["--force"] },
          { type: "artisan", command: "migrate", args: ["--seed"] },
          { type: "npm-install" },
          { type: "npm-build", script: "build:prod" },
          { type: "storage-link" },
        ],
      },
    };

    const res = validatePlaygroundConfig(validRaw);
    expect(res.valid).toBe(true);
    expect(res.config?.setup?.steps).toHaveLength(6);

    // Unsupported step type
    const invalidStep = {
      version: 1,
      setup: {
        steps: [{ type: "shell", command: "cat /etc/passwd" }],
      },
    };
    const resInvalid = validatePlaygroundConfig(invalidStep);
    expect(resInvalid.valid).toBe(false);
    expect(resInvalid.errors[0]).toContain('Unsupported setup step type "shell"');
  });

  it("validates login configurations: session strategy with email and route strategy with path", () => {
    // Valid session
    const resSession = validatePlaygroundConfig({
      version: 1,
      login: {
        strategy: "session",
        guard: "web",
        user: { email: "admin@example.com" },
      },
    });
    expect(resSession.valid).toBe(true);
    expect(resSession.config?.login?.strategy).toBe("session");

    // Invalid session missing email
    const resSessionNoEmail = validatePlaygroundConfig({
      version: 1,
      login: { strategy: "session", user: { email: "not-an-email" } },
    });
    expect(resSessionNoEmail.valid).toBe(false);
    expect(resSessionNoEmail.errors[0]).toContain('requires a valid "user.email"');

    // Valid route
    const resRoute = validatePlaygroundConfig({
      version: 1,
      login: { strategy: "route", path: "/demo/auto-login" },
    });
    expect(resRoute.valid).toBe(true);
    expect((resRoute.config?.login as any)?.path).toBe("/demo/auto-login");

    // Invalid route with external URL or javascript:
    const resBadRoute = validatePlaygroundConfig({
      version: 1,
      login: { strategy: "route", path: "https://evil.com/login" },
    });
    expect(resBadRoute.valid).toBe(false);
    expect(resBadRoute.errors[0]).toContain("contains an external or dangerous URL scheme");
  });

  it("validates preview configuration with path and layout view", () => {
    const res = validatePlaygroundConfig({
      version: 1,
      preview: {
        path: "admin/dashboard", // should be normalized to /admin/dashboard
        view: "split",
      },
    });
    expect(res.valid).toBe(true);
    expect(res.config?.preview?.path).toBe("/admin/dashboard");
    expect(res.config?.preview?.view).toBe("split");

    // Unsupported view
    const resBadView = validatePlaygroundConfig({
      version: 1,
      preview: { view: "floating" as any },
    });
    expect(resBadView.valid).toBe(false);
    expect(resBadView.errors[0]).toContain('Unsupported preview view "floating"');
  });

  it("discovers playground.json from a repository ZIP buffer", () => {
    const validJson = JSON.stringify({
      version: 1,
      name: "Zip Demo",
      runtime: { php: "8.4" },
    });

    const archive = zipSync({
      "my-repo-main/composer.json": new TextEncoder().encode("{}"),
      "my-repo-main/playground.json": new TextEncoder().encode(validJson),
    });

    const discovered = discoverPlaygroundConfigFromZip(archive);
    expect(discovered.config).toBeDefined();
    expect(discovered.config?.name).toBe("Zip Demo");
    expect(discovered.sourceFile).toBe("playground.json");
    expect(discovered.error).toBeUndefined();
  });

  it("reports descriptive errors when playground.json in a ZIP is malformed or invalid", () => {
    const malformedArchive = zipSync({
      "playground.json": new TextEncoder().encode("{ version: 1, trailing comma: }"),
    });

    const res = discoverPlaygroundConfigFromZip(malformedArchive);
    expect(res.config).toBeNull();
    expect(res.error).toContain('Malformed JSON in "playground.json"');
  });

  it("falls back to legacy .laravel-playground.json when playground.json is not present", () => {
    const legacyArchive = zipSync({
      ".laravel-playground.json": new TextEncoder().encode(
        JSON.stringify({
          php: "8.3",
          entryRoute: "/app",
          database: { migrate: true, seed: true, seeder: "DemoSeeder" },
        })
      ),
    });

    const res = discoverPlaygroundConfigFromZip(legacyArchive);
    expect(res.config).toBeDefined();
    expect(res.isLegacy).toBe(true);
    expect(res.config?.runtime?.php).toBe("8.3");
    expect(res.config?.preview?.path).toBe("/app");
    expect(res.config?.setup?.steps).toHaveLength(3); // composer-install, migrate, seed
  });

  it("discovers playground.json from active workspace filesystem", async () => {
    const mockApi: any = {
      readText: vi.fn().mockImplementation((p: string) => {
        if (p === "/workspace/playground.json") {
          return Promise.resolve(
            JSON.stringify({
              version: 1,
              name: "Workspace App",
              runtime: { php: "8.4" },
            })
          );
        }
        return Promise.reject(new Error("File not found"));
      }),
    };

    const res = await discoverPlaygroundConfigFromWorkspace(mockApi);
    expect(res.config).toBeDefined();
    expect(res.config?.name).toBe("Workspace App");
    expect(res.sourceFile).toBe("playground.json");
  });

  it("computes deterministic content hashes for configuration objects", () => {
    const cfgA: PlaygroundConfigV1 = {
      version: 1,
      name: "App",
      runtime: { php: "8.4", extensions: ["intl", "pdo_sqlite"] },
      environment: { B: "2", A: "1" },
    };

    const cfgB: PlaygroundConfigV1 = {
      version: 1,
      name: "App",
      environment: { A: "1", B: "2" }, // Key order reversed
      runtime: { extensions: ["intl", "pdo_sqlite"], php: "8.4" },
    };

    const hashA = computePlaygroundConfigHash(cfgA);
    const hashB = computePlaygroundConfigHash(cfgB);

    expect(hashA).toBe(hashB);
    expect(hashA).toMatch(/^cfg-[0-9a-f]{16}$/);

    // Different config yields different hash
    const cfgC: PlaygroundConfigV1 = { ...cfgA, name: "Different App" };
    expect(computePlaygroundConfigHash(cfgC)).not.toBe(hashA);
  });

  it("prioritizes _playground/config.json over playground.json in ZIP archives without merging", () => {
    const archive = zipSync({
      "repo-main/_playground/config.json": new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          name: "From Underscore Playground",
          branding: { title: "Try Custom", logo: "assets/logo.svg", primaryColor: "#157573" },
        })
      ),
      "repo-main/playground.json": new TextEncoder().encode(
        JSON.stringify({
          version: 1,
          name: "From Root Playground",
          preview: { path: "/legacy-route" },
        })
      ),
    });

    const res = discoverPlaygroundConfigFromZip(archive);
    expect(res.sourceFile).toBe("_playground/config.json");
    expect(res.configDir).toBe("_playground");
    expect(res.config?.name).toBe("From Underscore Playground");
    expect(res.config?.branding?.logo).toBe("_playground/assets/logo.svg");
    // Must NOT merge preview.path from root playground.json
    expect(res.config?.preview?.path).toBeUndefined();
  });

  it("does not recognize deprecated .playground/config.json directory convention", () => {
    const archive = zipSync({
      "repo-main/.playground/config.json": new TextEncoder().encode(
        JSON.stringify({ version: 1, name: "Should Not Load" })
      ),
      "repo-main/playground.json": new TextEncoder().encode(
        JSON.stringify({ version: 1, name: "Root Config" })
      ),
    });

    const res = discoverPlaygroundConfigFromZip(archive);
    expect(res.sourceFile).toBe("playground.json");
    expect(res.config?.name).toBe("Root Config");

    const onlyDotArchive = zipSync({
      "repo-main/.playground/config.json": new TextEncoder().encode(
        JSON.stringify({ version: 1, name: "Should Not Load" })
      ),
    });
    const dotRes = discoverPlaygroundConfigFromZip(onlyDotArchive);
    expect(dotRes.sourceFile).toBeNull();
    expect(dotRes.config).toBeNull();
  });

  it("reports validation error on invalid _playground/config.json rather than falling back to playground.json", () => {
    const archive = zipSync({
      "repo-main/_playground/config.json": new TextEncoder().encode("{ invalid json "),
      "repo-main/playground.json": new TextEncoder().encode(
        JSON.stringify({ version: 1, name: "Valid Root Fallback" })
      ),
    });

    const res = discoverPlaygroundConfigFromZip(archive);
    expect(res.config).toBeNull();
    expect(res.sourceFile).toBe("_playground/config.json");
    expect(res.error).toContain('Malformed JSON in "_playground/config.json"');
  });

  it("prioritizes _playground/config.json in workspace filesystem without falling back when invalid", async () => {
    const mockValidApi: any = {
      readText: vi.fn(async (p: string) => {
        if (p === "/workspace/_playground/config.json") {
          return JSON.stringify({
            version: 1,
            name: "Preferred Workspace App",
            branding: { logo: "assets/logo.svg" },
          });
        }
        if (p === "/workspace/playground.json") {
          return JSON.stringify({ version: 1, name: "Root App" });
        }
        throw new Error("ENOENT");
      }),
    };

    const validRes = await discoverPlaygroundConfigFromWorkspace(mockValidApi);
    expect(validRes.sourceFile).toBe("_playground/config.json");
    expect(validRes.config?.name).toBe("Preferred Workspace App");
    expect(validRes.config?.branding?.logo).toBe("_playground/assets/logo.svg");

    const mockInvalidPreferredApi: any = {
      readText: vi.fn(async (p: string) => {
        if (p === "/workspace/_playground/config.json") {
          return JSON.stringify({ version: 99, name: "Bad Version" });
        }
        if (p === "/workspace/playground.json") {
          return JSON.stringify({ version: 1, name: "Valid Root App" });
        }
        throw new Error("ENOENT");
      }),
    };

    const invalidRes = await discoverPlaygroundConfigFromWorkspace(mockInvalidPreferredApi);
    expect(invalidRes.config).toBeNull();
    expect(invalidRes.sourceFile).toBe("_playground/config.json");
    expect(invalidRes.error).toContain('Unsupported configuration version "99"');
  });

  it("parses valid networking section (disabled, public, restricted) and rejects invalid modes or private origins", () => {
    const pub = validatePlaygroundConfig({
      version: 1,
      networking: { mode: "public", allowWriteMethods: false },
    });
    expect(pub.config?.networking).toEqual({
      mode: "public",
      allowWriteMethods: false,
    });

    const restricted = validatePlaygroundConfig({
      version: 1,
      networking: {
        mode: "restricted",
        allowedOrigins: ["https://api.example.com", "https://*.cdn.example.org"],
      },
    });
    expect(restricted.config?.networking?.mode).toBe("restricted");
    expect(restricted.config?.networking?.allowedOrigins).toEqual([
      "https://api.example.com",
      "https://*.cdn.example.org",
    ]);

    const withPathInvalid = validatePlaygroundConfig({
      version: 1,
      networking: {
        mode: "restricted",
        allowedOrigins: ["https://api.example.com/v1"],
      },
    });
    expect(withPathInvalid.valid).toBe(false);

    const missingOrigins = validatePlaygroundConfig({
      version: 1,
      networking: { mode: "restricted" },
    });
    expect(missingOrigins.valid).toBe(false);
    expect(missingOrigins.errors.join("\n")).toContain("allowedOrigins");

    const invalidOrigin = validatePlaygroundConfig({
      version: 1,
      networking: { mode: "restricted", allowedOrigins: ["http://127.0.0.1"] },
    });
    expect(invalidOrigin.valid).toBe(false);
    expect(invalidOrigin.errors.join("\n")).toContain("networking.allowedOrigins");

    const canonicalNetworkKey = validatePlaygroundConfig({
      version: 1,
      network: { mode: "public" },
    });
    expect(canonicalNetworkKey.valid).toBe(true);
    expect(canonicalNetworkKey.config?.networking).toEqual({ mode: "public" });

    const bothKeysRejected = validatePlaygroundConfig({
      version: 1,
      network: { mode: "public" },
      networking: { mode: "disabled" },
    });
    expect(bothKeysRejected.valid).toBe(false);
  });

  it("validates prebuilt.sanitizeSql safe relative paths", () => {
    const ok = validatePlaygroundConfig({
      version: 1,
      prebuilt: { sanitizeSql: "sanitize.sql" },
    });
    expect(ok.valid).toBe(true);
    expect(ok.config?.prebuilt).toEqual({ sanitizeSql: "sanitize.sql" });

    const traversal = validatePlaygroundConfig({
      version: 1,
      prebuilt: { sanitizeSql: "../escape.sql" },
    });
    expect(traversal.valid).toBe(false);

    const absolute = validatePlaygroundConfig({
      version: 1,
      prebuilt: { sanitizeSql: "/tmp/sanitize.sql" },
    });
    expect(absolute.valid).toBe(false);
  });
});
