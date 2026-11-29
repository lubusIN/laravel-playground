import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProjectSetupOrchestrator } from "./projectSetupOrchestrator";
import type { PlaygroundApi } from "../php/client";
import type { NodeRuntimeManager } from "../node/nodeRuntime";
import type { ProjectAnalysis } from "./types";
import { parseLaravelError } from "../ui/errorInspector/errorParser";

describe("Post-Import Smoke Test & Preview HTTP 500 Regression", () => {
  let mockFs: Map<string, string>;
  let mockApi: Partial<PlaygroundApi>;
  let mockRuntime: Partial<NodeRuntimeManager>;

  const baseAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: true,
    hasVendorAutoload: true,
    hasPackageJson: false,
    hasPackageLock: false,
    hasNodeModules: false,
    hasBuildScript: false,
    buildScript: null,
    hasViteConfig: false,
    hasValidBuildManifest: false,
    needsComposerInstall: false,
    needsNpmInstall: false,
    needsBuild: false,
    hasEnv: false,
    hasEnvExample: true,
    hasAppKey: false,
    hasMigrations: false,
    migrationCount: 0,
    hasSeeders: false,
    availableSeeders: [],
    hasExistingDatabase: true,
    hasSqliteDb: true,
    isRemoteDatabase: false,
    dbConnection: "sqlite",
    dbDatabase: "database/database.sqlite",
    isFilament: false,
    needsFilamentAssets: false,
    summary: "Ready project",
    detectedSetupSteps: [
      { id: "prepare_env", label: "Configure environment", description: "", required: true },
      { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
    ],
    fingerprint: { composerJsonHash: "c:1", packageJsonHash: "p:1", migrationsHash: "m:1" },
  };

  beforeEach(() => {
    mockFs = new Map<string, string>();
    mockFs.set(
      "/workspace/.env.example",
      [
        "APP_NAME=Laravel",
        "APP_ENV=local",
        "APP_KEY=base64:TestKey1234567890TestKey1234567890TestKey12=",
        "DB_CONNECTION=mysql",
        "DB_DATABASE=gymie",
        "SESSION_DRIVER=database",
        "CACHE_STORE=database",
        "QUEUE_CONNECTION=database",
      ].join("\n")
    );

    mockApi = {
      readText: vi.fn(async (path: string) => {
        if (!mockFs.has(path)) throw new Error(`File not found: ${path}`);
        return mockFs.get(path)!;
      }),
      writeText: vi.fn(async (path: string, content: string) => {
        mockFs.set(path, content);
      }),
      mkdir: vi.fn(async (path: string) => {
        mockFs.set(`${path}/.dir`, "");
      }),
      runArtisan: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" })),
      getStatus: vi.fn(async () => ({
        ready: true,
        installedLaravel: true,
        rootfsZipAvailable: true,
      }) as any),
      getPreviewUrl: vi.fn(async () => "http://localhost:5173/preview/test-scope/"),
      request: vi.fn(async () => ({
        httpStatusCode: 200,
        headers: {},
        bytes: new Uint8Array(),
      })),
      saveSetupState: vi.fn(async () => { }),
      getSetupState: vi.fn(async () => null),
    };

    mockRuntime = {
      getFs: vi.fn(() => ({} as any)),
      cancelCurrentCommand: vi.fn(),
    };
  });

  it("Requirement 4 & 6: stepPrepareEnv overrides SESSION_DRIVER=file, CACHE_STORE=file, and creates framework storage dirs", async () => {
    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
    });

    const res = await orch.runAll();
    expect(res.success).toBe(true);

    const env = mockFs.get("/workspace/.env") || "";
    expect(env).toContain("SESSION_DRIVER=file");
    expect(env).toContain("CACHE_STORE=file");
    expect(env).toContain("QUEUE_CONNECTION=sync");
    expect(env).not.toContain("SESSION_DRIVER=database");

    // Verify storage directories were initialized
    expect(mockApi.mkdir).toHaveBeenCalledWith("/workspace/storage/framework/sessions");
    expect(mockApi.mkdir).toHaveBeenCalledWith("/workspace/storage/framework/views");
    expect(mockApi.mkdir).toHaveBeenCalledWith("/workspace/storage/framework/cache/data");
    expect(mockApi.mkdir).toHaveBeenCalledWith("/workspace/storage/logs");
    expect(mockApi.mkdir).toHaveBeenCalledWith("/workspace/bootstrap/cache");
  });

  it("Requirement 7: stepPreparePreview executes HTTP smoke test and fails when preview route returns HTTP 500", async () => {
    const errorHtml = `<!DOCTYPE html><html><head><title>Internal Server Error</title></head>
      <body>
        <h1>SQLSTATE[HY000]: General error: 1 no such table: sessions</h1>
        <p>in /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php:857</p>
        <pre>#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(813)
#1 /workspace/vendor/laravel/framework/src/Illuminate/Session/Middleware/StartSession.php(63)
#2 /workspace/app/Http/Middleware/SetAppLocale.php(51): Illuminate\\Pipeline\\Pipeline->then()</pre>
      </body></html>`;

    (mockApi.request as any) = vi.fn(async () => ({
      httpStatusCode: 500,
      headers: { "content-type": ["text/html; charset=UTF-8"] },
      bytes: new TextEncoder().encode(errorHtml),
    }));

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
    });

    const res = await orch.runAll();
    expect(res.success).toBe(false);
    expect(res.error).toContain("Post-import HTTP smoke test failed");
    expect(res.error).toContain("HTTP 500");

    const steps = orch.getSteps();
    const previewStep = steps.find((s) => s.id === "prepare_preview");
    expect(previewStep?.status).toBe("failed");
    expect(previewStep?.error).toContain("Post-import HTTP smoke test failed (HTTP 500)");
  });

  it("Requirement 7: stepPreparePreview follows redirects and validates redirect target route (e.g. /login)", async () => {
    (mockApi.request as any) = vi.fn(async (req: { url: string }) => {
      if (req.url === "http://localhost:5173/preview/test-scope/") {
        return {
          httpStatusCode: 302,
          headers: { location: ["http://localhost:5173/preview/test-scope/login"] },
          bytes: new Uint8Array(),
        };
      }
      if (req.url === "http://localhost:5173/preview/test-scope/login") {
        return {
          httpStatusCode: 200,
          headers: { "content-type": ["text/html"] },
          bytes: new TextEncoder().encode("<html>Login Page</html>"),
        };
      }
      return { httpStatusCode: 404, headers: {}, bytes: new Uint8Array() };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
    });

    const res = await orch.runAll();
    expect(res.success).toBe(true);

    const steps = orch.getSteps();
    const previewStep = steps.find((s) => s.id === "prepare_preview");
    expect(previewStep?.status).toBe("completed");
    expect(previewStep?.logs).toContain("Smoke test HTTP 302 redirected to http://localhost:5173/preview/test-scope/login, verifying target...");
    expect(previewStep?.logs).toContain("Smoke test redirect target responded with HTTP 200 (OK).");
  });

  it("Requirement 7: stepPreparePreview fails if redirect target route returns HTTP 500", async () => {
    (mockApi.request as any) = vi.fn(async (req: { url: string }) => {
      if (req.url.endsWith("/test-scope/")) {
        return {
          httpStatusCode: 302,
          headers: { location: ["/preview/test-scope/login"] },
          bytes: new Uint8Array(),
        };
      }
      // Target /login fails with 500
      return {
        httpStatusCode: 500,
        headers: { "content-type": ["text/html"] },
        bytes: new TextEncoder().encode("<html><h1>Internal Server Error</h1></html>"),
      };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
    });

    const res = await orch.runAll();
    expect(res.success).toBe(false);
    expect(res.error).toContain("Post-import HTTP smoke test failed on redirect target (HTTP 500)");
  });

  it("Requirement 1 & 5: parseLaravelError strips HTML and extracts exact SQL error and stack frame", () => {
    const errorHtml = `<!DOCTYPE html><html><head><title>Internal Server Error</title><style>body { color: red; }</style></head>
      <body>
        <div>SQLSTATE[HY000]: General error: 1 no such table: sessions (Connection: sqlite, Database: /workspace/database/database.sqlite, SQL: select * from "sessions" where "id" = 'xyz')</div>
        <pre>
#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(813): runQueryCallback()
#1 /workspace/vendor/laravel/framework/src/Illuminate/Session/Middleware/StartSession.php(63): handle()
#2 /workspace/app/Http/Middleware/SetAppLocale.php(51): Illuminate\\Pipeline\\Pipeline->then()
#3 /workspace/vendor/filament/filament/src/Http/Middleware/SetUpPanel.php(19): handle()
        </pre>
      </body></html>`;

    const parsed = parseLaravelError(errorHtml);
    expect(parsed.errorType).toBe("Database query exception");
    expect(parsed.message).toContain("SQLSTATE[HY000]: General error: 1 no such table: sessions");
    // Does not include <style> or HTML tags
    expect(parsed.message).not.toContain("<style>");
    expect(parsed.message).not.toContain("</div>");

    // Identifies SetAppLocale.php as the initiating application frame on line 51
    expect(parsed.sourceFile).toBe("app/Http/Middleware/SetAppLocale.php");
    expect(parsed.sourceLine).toBe(51);
    expect(parsed.canOpenInEditor).toBe(true);
  });
});

