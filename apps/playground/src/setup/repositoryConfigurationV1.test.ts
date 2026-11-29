import { describe, it, expect, vi } from "vitest";
import { ProjectSetupOrchestrator } from "./projectSetupOrchestrator";
import { buildSetupStepDefinitions } from "./projectAnalyzer";
import {
  areFingerprintsEqual,
  isSetupStateCurrent,
} from "./setupPersistence";
import {
  checkGitHubRepoUpdateAvailable,
} from "./githubLauncherService";
import { computePlaygroundConfigHash, type PlaygroundConfigV1 } from "./playgroundConfig";
import type { PersistedSetupState, ProjectAnalysis, SetupStep } from "./types";

describe("Repository Configuration V1 (playground.json) Integration Suite", () => {
  const baseAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: true,
    hasVendorAutoload: true,
    needsComposerInstall: false,
    hasPackageJson: true,
    hasPackageLock: true,
    hasNodeModules: true,
    needsNpmInstall: false,
    hasBuildScript: true,
    buildScript: "build",
    hasViteConfig: true,
    hasValidBuildManifest: true,
    needsBuild: false,
    hasEnv: true,
    hasEnvExample: true,
    hasAppKey: true,
    dbConnection: "sqlite",
    dbDatabase: "/workspace/database/database.sqlite",
    isRemoteDatabase: false,
    hasSqliteDb: true,
    sqliteDbSize: 4096,
    hasExistingDatabase: true,
    hasMigrations: true,
    migrationCount: 5,
    hasSeeders: true,
    availableSeeders: ["DatabaseSeeder"],
    isFilament: true,
    needsFilamentAssets: false,
    summary: "Laravel Filament Project",
    detectedSetupSteps: [],
    fingerprint: {
      composerJsonHash: "abc",
      composerLockHash: "def",
      playgroundConfigHash: "cfg-123",
      commitSha: "commit-aaa",
    },
  };

  describe("Stage 3: Ordered Setup Execution Engine", () => {
    it("maps playground.json setup.steps into ordered step definitions", () => {
      const config: PlaygroundConfigV1 = {
        version: 1,
        name: "Test App",
        setup: {
          steps: [
            { type: "composer-install" },
            { type: "composer-script", script: "setup-demo", args: ["--ansi"] },
            { type: "artisan", command: "migrate" },
            { type: "artisan", command: "db:seed", args: ["--class=DemoSeeder"] },
            { type: "npm-install" },
            { type: "npm-build" },
            { type: "storage-link" },
          ],
        },
      };

      const steps = buildSetupStepDefinitions({
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        isFilament: false,
        isLaravel: true,
        playgroundConfig: config,
      });

      const stepIds = steps.map((s) => s.id);
      expect(stepIds).toEqual([
        "import_files",
        "composer_install",
        "prepare_env",
        "composer_script_1",
        "artisan_2",
        "artisan_3",
        "npm_install",
        "frontend_build",
        "storage_link_6",
        "prepare_preview",
      ]);

      expect(steps[1].label).toBe("Install Composer dependencies");
      expect(steps[3].label).toBe("Run composer setup-demo");
      expect(steps[4].label).toBe("Run php artisan migrate");
      expect(steps[5].label).toBe("Run php artisan db:seed");
      expect(steps[8].label).toBe("Create storage symlink");
    });

    it("executes composer-script, artisan commands, and storage-link in order", async () => {
      const executedCommands: string[] = [];
      const mockApi: any = {
        getStatus: vi.fn().mockResolvedValue({ installedLaravel: true }),
        getPreviewUrl: vi.fn().mockResolvedValue("http://localhost/"),
        getPhpPlatform: vi.fn().mockResolvedValue({ version: "8.4.17", extensions: ["pdo_sqlite", "intl"] }),
        readText: vi.fn().mockImplementation((path) => {
          if (path === "/workspace/.env") return Promise.resolve("APP_KEY=base64:existingkey1234567890\n");
          return Promise.reject(new Error("File not found"));
        }),
        writeText: vi.fn().mockResolvedValue(undefined),
        mkdir: vi.fn().mockResolvedValue(undefined),
        runComposer: vi.fn().mockImplementation((args) => {
          executedCommands.push(`composer ${args.join(" ")}`);
          return Promise.resolve({ exitCode: 0, stdout: "Composer script executed successfully\n", stderr: "" });
        }),
        runArtisan: vi.fn().mockImplementation((args) => {
          executedCommands.push(`artisan ${args.join(" ")}`);
          return Promise.resolve({ exitCode: 0, stdout: "Artisan command executed successfully\n", stderr: "" });
        }),
        request: vi.fn().mockResolvedValue({ httpStatusCode: 200, headers: {} }),
      };

      const mockNode: any = {
        cleanProject: vi.fn().mockResolvedValue(undefined),
        spawn: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
      };

      const config: PlaygroundConfigV1 = {
        version: 1,
        setup: {
          steps: [
            { type: "composer-script", script: "setup-demo" },
            { type: "artisan", command: "migrate" },
            { type: "storage-link" },
          ],
        },
      };

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        playgroundConfig: config,
        detectedSetupSteps: buildSetupStepDefinitions({
          needsComposerInstall: false,
          needsNpmInstall: false,
          needsBuild: false,
          isFilament: false,
          isLaravel: true,
          playgroundConfig: config,
        }),
      };

      const orchestrator = new ProjectSetupOrchestrator({
        api: mockApi,
        nodeRuntime: mockNode,
        analysis,
      });

      const res = await orchestrator.runAll();
      expect(res.success).toBe(true);

      expect(executedCommands).toContain("composer run-script setup-demo");
      expect(executedCommands).toContain("artisan migrate --no-interaction");
      expect(executedCommands).toContain("artisan storage:link");
    });

    it("halts execution when a configured step fails and marks dependent steps pending", async () => {
      const mockApi: any = {
        getStatus: vi.fn().mockResolvedValue({ installedLaravel: true }),
        getPreviewUrl: vi.fn().mockResolvedValue("http://localhost/"),
        readText: vi.fn().mockImplementation((path) => {
          if (path === "/workspace/.env") return Promise.resolve("APP_KEY=base64:existingkey1234567890\n");
          return Promise.reject(new Error("File not found"));
        }),
        writeText: vi.fn().mockResolvedValue(undefined),
        mkdir: vi.fn().mockResolvedValue(undefined),
        runComposer: vi.fn().mockImplementation((args) => {
          if (args.includes("fail-script")) {
            return Promise.resolve({ exitCode: 1, stdout: "", stderr: "Script failed with error" });
          }
          return Promise.resolve({ exitCode: 0, stdout: "ok", stderr: "" });
        }),
        runArtisan: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "ok", stderr: "" }),
        request: vi.fn().mockResolvedValue({ httpStatusCode: 200, headers: {} }),
      };

      const mockNode: any = {
        cleanProject: vi.fn().mockResolvedValue(undefined),
        spawn: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
      };

      const config: PlaygroundConfigV1 = {
        version: 1,
        setup: {
          steps: [
            { type: "composer-script", script: "fail-script" },
            { type: "artisan", command: "should-not-run" },
          ],
        },
      };

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        playgroundConfig: config,
        detectedSetupSteps: buildSetupStepDefinitions({
          needsComposerInstall: false,
          needsNpmInstall: false,
          needsBuild: false,
          isFilament: false,
          isLaravel: true,
          playgroundConfig: config,
        }),
      };

      const orchestrator = new ProjectSetupOrchestrator({
        api: mockApi,
        nodeRuntime: mockNode,
        analysis,
      });

      const res = await orchestrator.runAll();
      expect(res.success).toBe(false);
      expect(res.error).toContain("fail-script");

      const steps = orchestrator.getSteps();
      const failStep = steps.find((s) => s.id === "composer_script_0");
      const dependentStep = steps.find((s) => s.id === "artisan_1");

      expect(failStep?.status).toBe("failed");
      expect(dependentStep?.status).toBe("pending");
      expect(mockApi.runArtisan).not.toHaveBeenCalled();
    });
  });

  describe("Stage 4: Auto-Login & Preview Integration", () => {
    it("executes automated session login and primes cookie header in preview smoke test", async () => {
      let capturedRequestHeaders: any = null;
      let executedPhpCode = "";

      const mockApi: any = {
        getStatus: vi.fn().mockResolvedValue({ installedLaravel: true }),
        getPreviewUrl: vi.fn().mockResolvedValue("http://localhost/"),
        readText: vi.fn().mockResolvedValue("APP_KEY=base64:existingkey1234567890\n"),
        writeText: vi.fn().mockResolvedValue(undefined),
        mkdir: vi.fn().mockResolvedValue(undefined),
        setSessionCookie: vi.fn().mockResolvedValue(undefined),
        runPhp: vi.fn().mockImplementation((args) => {
          executedPhpCode = args[1] || "";
          return Promise.resolve({
            exitCode: 0,
            stdout: JSON.stringify({
              success: true,
              cookieName: "laravel_session",
              sessionId: "sess_abc123456789",
              cookieValue: "enc_session_val_xyz123",
              userId: 1,
              email: "test@example.com",
            }),
            stderr: "",
          });
        }),
        request: vi.fn().mockImplementation((req) => {
          capturedRequestHeaders = req.headers;
          return Promise.resolve({ httpStatusCode: 200, headers: {} });
        }),
      };

      const mockNode: any = {
        cleanProject: vi.fn().mockResolvedValue(undefined),
        spawn: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
      };

      const config: PlaygroundConfigV1 = {
        version: 1,
        login: {
          enabled: true,
          strategy: "session",
          guard: "web",
          user: {
            email: "test@example.com",
          },
        },
        preview: {
          path: "/admin",
          view: "preview",
        },
      };

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        playgroundConfig: config,
        detectedSetupSteps: [
          { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
        ],
      };

      const orchestrator = new ProjectSetupOrchestrator({
        api: mockApi,
        nodeRuntime: mockNode,
        analysis,
      });

      const res = await orchestrator.runAll();
      expect(res.success).toBe(true);

      // Verify PHP authentication snippet executed with configured parameters
      expect(executedPhpCode).toContain("$guard = 'web'");
      expect(executedPhpCode).toContain("$email = 'test@example.com'");
      expect(executedPhpCode).toContain("$guardInstance->setUser($user)");
      expect(executedPhpCode).toContain("$guardInstance->login($user)");
      expect(executedPhpCode).toContain("CookieValuePrefix");
      expect(executedPhpCode).toContain("encrypter");

      // Verify session cookie was set in runtime cookie store and passed in smoke test
      expect(mockApi.setSessionCookie).toHaveBeenCalledWith("laravel_session", "enc_session_val_xyz123");
      expect(capturedRequestHeaders).toBeDefined();
      expect(capturedRequestHeaders["cookie"]).toBe("laravel_session=enc_session_val_xyz123");
    });

    it("logs a non-fatal warning when configured auto-login user is not found in database", async () => {
      const mockApi: any = {
        getStatus: vi.fn().mockResolvedValue({ installedLaravel: true }),
        getPreviewUrl: vi.fn().mockResolvedValue("http://localhost/"),
        readText: vi.fn().mockResolvedValue("APP_KEY=base64:existingkey1234567890\n"),
        writeText: vi.fn().mockResolvedValue(undefined),
        mkdir: vi.fn().mockResolvedValue(undefined),
        runPhp: vi.fn().mockResolvedValue({
          exitCode: 0,
          stdout: JSON.stringify({
            success: false,
            error: "User not found with email: missing@example.com",
          }),
          stderr: "",
        }),
        request: vi.fn().mockResolvedValue({ httpStatusCode: 200, headers: {} }),
      };

      const mockNode: any = {
        cleanProject: vi.fn().mockResolvedValue(undefined),
        spawn: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
      };

      const config: PlaygroundConfigV1 = {
        version: 1,
        login: {
          enabled: true,
          strategy: "session",
          guard: "web",
          user: {
            email: "missing@example.com",
          },
        },
      };

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        playgroundConfig: config,
        detectedSetupSteps: [
          { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
        ],
      };

      const orchestrator = new ProjectSetupOrchestrator({
        api: mockApi,
        nodeRuntime: mockNode,
        analysis,
      });

      const res = await orchestrator.runAll();
      // Auto-login failure for missing user should be non-fatal so preview is still accessible
      expect(res.success).toBe(true);

      const previewStep = orchestrator.getSteps().find((s) => s.id === "prepare_preview");
      expect(previewStep?.logs).toEqual(expect.arrayContaining([
        expect.stringContaining("User not found with email: missing@example.com"),
      ]));
    });
  });

  describe("Stage 5: Snapshot Compatibility & Fast Restoration", () => {
    it("considers setup state current when fingerprint and playgroundConfigHash match", () => {
      const configHash = computePlaygroundConfigHash({
        version: 1,
        runtime: { php: "8.4" },
      });

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        fingerprint: {
          composerJsonHash: "hash-c",
          composerLockHash: "hash-l",
          packageJsonHash: "hash-p",
          packageLockHash: "hash-pl",
          manifestHash: "hash-m",
          migrationsHash: "hash-mig",
          seedersHash: "hash-seed",
          playgroundConfigHash: configHash,
        },
      };

      const persistedState: PersistedSetupState = {
        version: 1,
        updatedAt: new Date().toISOString(),
        fingerprint: { ...analysis.fingerprint },
        completedStepIds: ["import_files", "composer_install", "prepare_preview"],
        isLaravel: true,
        isFilament: true,
        playgroundConfigHash: configHash,
      };

      expect(isSetupStateCurrent(persistedState, analysis)).toBe(true);
      expect(areFingerprintsEqual(persistedState.fingerprint, analysis.fingerprint)).toBe(true);
    });

    it("invalidates setup state when playgroundConfigHash differs between repository and snapshot", () => {
      const oldConfigHash = computePlaygroundConfigHash({
        version: 1,
        runtime: { php: "8.3" },
      });

      const newConfigHash = computePlaygroundConfigHash({
        version: 1,
        runtime: { php: "8.4" },
      });

      const analysis: ProjectAnalysis = {
        ...baseAnalysis,
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        fingerprint: {
          composerJsonHash: "hash-c",
          composerLockHash: "hash-l",
          playgroundConfigHash: newConfigHash,
        },
      };

      const persistedState: PersistedSetupState = {
        version: 1,
        updatedAt: new Date().toISOString(),
        fingerprint: {
          composerJsonHash: "hash-c",
          composerLockHash: "hash-l",
          playgroundConfigHash: oldConfigHash,
        },
        completedStepIds: ["import_files", "composer_install", "prepare_preview"],
        isLaravel: true,
        isFilament: true,
        playgroundConfigHash: oldConfigHash,
      };

      expect(isSetupStateCurrent(persistedState, analysis)).toBe(false);
      expect(areFingerprintsEqual(persistedState.fingerprint, analysis.fingerprint)).toBe(false);
    });
  });

  describe("Stage 6: GitHub Update Detection", () => {
    it("detects when remote commit SHA differs from existing saved project snapshot", () => {
      const existingRecord: any = {
        id: "gh_punitverma_laravel-gymie_abc123",
        name: "punitverma/laravel-gymie",
        gitHubRepo: {
          owner: "punitverma",
          repo: "laravel-gymie",
          ref: "main",
          commitSha: "1111111111111111111111111111111111111111",
        },
      };

      const latestResolution = {
        owner: "punitverma",
        repo: "laravel-gymie",
        ref: "main",
        commitSha: "2222222222222222222222222222222222222222",
        defaultBranch: "main",
      };

      const check = checkGitHubRepoUpdateAvailable({
        existingRecord,
        latestResolution,
      });

      expect(check.hasUpdate).toBe(true);
      expect(check.currentCommitSha).toBe("1111111111111111111111111111111111111111");
      expect(check.latestCommitSha).toBe("2222222222222222222222222222222222222222");
    });

    it("detects when playground configuration hash has changed even if commitSha matches", () => {
      const existingRecord: any = {
        id: "gh_punitverma_laravel-gymie_abc123",
        name: "punitverma/laravel-gymie",
        gitHubRepo: {
          owner: "punitverma",
          repo: "laravel-gymie",
          ref: "main",
          commitSha: "1111111111111111111111111111111111111111",
        },
      };

      const latestResolution = {
        owner: "punitverma",
        repo: "laravel-gymie",
        ref: "main",
        commitSha: "1111111111111111111111111111111111111111",
        defaultBranch: "main",
      };

      const check = checkGitHubRepoUpdateAvailable({
        existingRecord,
        latestResolution,
        existingConfigHash: "cfg-old-123",
        latestConfigHash: "cfg-new-456",
      });

      expect(check.hasUpdate).toBe(true);
      expect(check.configChanged).toBe(true);
    });

    it("returns hasUpdate false when commit and configuration hash are identical", () => {
      const existingRecord: any = {
        id: "gh_punitverma_laravel-gymie_abc123",
        name: "punitverma/laravel-gymie",
        gitHubRepo: {
          owner: "punitverma",
          repo: "laravel-gymie",
          ref: "main",
          commitSha: "1111111111111111111111111111111111111111",
        },
      };

      const latestResolution = {
        owner: "punitverma",
        repo: "laravel-gymie",
        ref: "main",
        commitSha: "1111111111111111111111111111111111111111",
        defaultBranch: "main",
      };

      const check = checkGitHubRepoUpdateAvailable({
        existingRecord,
        latestResolution,
        existingConfigHash: "cfg-same-123",
        latestConfigHash: "cfg-same-123",
      });

      expect(check.hasUpdate).toBe(false);
      expect(check.configChanged).toBe(false);
    });
  });
});
