import { describe, it, expect, vi, beforeEach } from "vitest";
import { ProjectSetupOrchestrator } from "./projectSetupOrchestrator";
import type { ProjectAnalysis } from "./types";
import type { FsEntry, PlaygroundApi, ZipImportResult } from "../php/client";
import type { NodeRuntimeManager } from "../node/nodeRuntime";

describe("ProjectSetupOrchestrator", () => {
  let mockApi: Partial<PlaygroundApi>;
  let mockRuntime: Partial<NodeRuntimeManager>;
  let mockFs: Map<string, string>;
  let savedState: any = null;

  beforeEach(() => {
    mockFs = new Map();
    savedState = null;

    mockFs.set("/workspace/.env.example", "APP_NAME=Laravel\nAPP_KEY=\nDB_CONNECTION=sqlite\n");
    mockFs.set("/workspace/composer.json", JSON.stringify({ name: "my/laravel-app" }));
    mockFs.set("/workspace/artisan", "#!/usr/bin/env php\n<?php\n");

    mockApi = {
      importZip: vi.fn(async (): Promise<ZipImportResult> => ({
        ok: true,
        totalZipEntries: mockFs.size,
        filesWritten: mockFs.size,
        filesSkipped: 0,
        skippedReasons: {},
        filesExtracted: [...mockFs.keys()],
        workspaceFilesCount: mockFs.size,
        workspaceTopLevelEntries: ["artisan", "composer.json"],
        hasComposerJson: true,
        hasArtisan: true,
        prefixStripped: null,
        targetPhpVersion: "8.3",
        projectId: "test-project",
        sessionId: "test-session",
      })),
      readText: vi.fn(async (path: string) => {
        if (!mockFs.has(path)) throw new Error(`Not found: ${path}`);
        return mockFs.get(path)!;
      }),
      writeText: vi.fn(async (path: string, text: string) => {
        mockFs.set(path, text);
      }),
      readBinary: vi.fn(async (path: string) => {
        if (!mockFs.has(path)) return null;
        return new TextEncoder().encode(mockFs.get(path)!);
      }),
      writeBinary: vi.fn(async (path: string, bytes: Uint8Array) => {
        mockFs.set(path, new TextDecoder().decode(bytes));
      }),
      mkdir: vi.fn(async () => {}),
      runComposer: vi.fn(async () => {
        mockFs.set("/workspace/vendor/autoload.php", "<?php // autoload");
        return { exitCode: 0, stdout: "Composer installed", stderr: "" };
      }),
      runArtisan: vi.fn(async (args: string[]) => {
        if (args.includes("key:generate")) {
          mockFs.set("/workspace/.env", "APP_NAME=Laravel\nAPP_KEY=base64:GeneratedKey1234567890\nDB_CONNECTION=sqlite\n");
        }
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrating: 2024_01_01_create_users_table\nMigrated: 2024_01_01_create_users_table", stderr: "" };
        }
        if (args.includes("db:seed")) {
          return { exitCode: 0, stdout: "Database seeding completed successfully.", stderr: "" };
        }
        return { exitCode: 0, stdout: "Artisan command OK", stderr: "" };
      }),
      sqliteListTables: vi.fn(async () => ["migrations", "users", "sessions"]),
      getPreviewUrl: vi.fn(async () => "http://localhost/"),
      request: vi.fn(async () => ({
        httpStatusCode: 200,
        headers: {},
        bytes: new Uint8Array(),
      })),
      getStatus: vi.fn(async () => ({
        ready: true,
        installedLaravel: true,
        rootfsZipAvailable: true,
      }) as any),
      saveSetupState: vi.fn(async (state: any) => {
        savedState = state;
      }),
      getSetupState: vi.fn(async () => savedState),
      allFiles: vi.fn(async () => Array.from(mockFs.keys())),
      list: vi.fn(async (): Promise<FsEntry[]> =>
        Array.from(mockFs.keys(), (path) => ({ name: path, type: "file", path }))),
    };

    const mockNodeFs = {
      mkdir: vi.fn(async () => {}),
      writeFile: vi.fn(async () => {}),
      readFile: vi.fn(async () => '{"name":"@rollup/wasm-node"}'),
      exists: vi.fn(async () => true),
      readdir: vi.fn(async () => ["package.json", "dist"]),
      rm: vi.fn(async () => {}),
      unlink: vi.fn(async () => {}),
    };

    mockRuntime = {
      runProjectOperation: async (operation) => operation(),
      ensureBooted: vi.fn(async () => ({ fs: mockNodeFs } as any)),
      isReady: vi.fn(() => true),
      spawn: vi.fn(async (cmd: string, args: string[]) => {
        return { exitCode: 0, stdout: "npm install OK", stderr: "", output: "" };
      }),
      getFs: vi.fn(() => mockNodeFs as any),
      cancelCurrentCommand: vi.fn(() => {}),
      cleanProject: vi.fn(async () => {}),
      reboot: vi.fn(async () => ({ fs: mockNodeFs } as any)),
    };
  });

  const baseAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: false,
    hasVendorAutoload: false,
    needsComposerInstall: true,
    hasPackageJson: true,
    hasPackageLock: false,
    hasNodeModules: false,
    needsNpmInstall: true,
    hasBuildScript: true,
    buildScript: "build",
    hasViteConfig: true,
    hasValidBuildManifest: false,
    needsBuild: true,
    hasEnv: false,
    hasEnvExample: true,
    hasAppKey: false,
    dbConnection: "sqlite",
    dbDatabase: "database/database.sqlite",
    isRemoteDatabase: false,
    hasSqliteDb: false,
    hasExistingDatabase: false,
    hasMigrations: true,
    migrationCount: 1,
    hasSeeders: true,
    availableSeeders: ["DatabaseSeeder"],
    isFilament: false,
    needsFilamentAssets: false,
    summary: "Standard setup needed",
    detectedSetupSteps: [
      { id: "import_files", label: "Import project files", description: "", required: true },
      { id: "composer_install", label: "Install Composer dependencies", description: "", required: true },
      { id: "prepare_env", label: "Configure environment", description: "", required: true },
      { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
      { id: "database_migrate", label: "Run database migrations", description: "", required: true },
      { id: "npm_install", label: "Install npm dependencies", description: "", required: true },
      { id: "frontend_build", label: "Build frontend assets", description: "", required: true },
      { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
    ],
    fingerprint: { composerJsonHash: "c:1", packageJsonHash: "p:1", migrationsHash: "m:1" },
  };

  it("initializes steps with correct labels and pending statuses", () => {
    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
      fileBuffer: new ArrayBuffer(16),
    });

    const steps = orch.getSteps();
    expect(steps.length).toBe(8);
    expect(steps[0].id).toBe("import_files");
    expect(steps[0].status).toBe("pending");
    expect(steps[1].id).toBe("composer_install");
    expect(steps[2].id).toBe("prepare_env");
    expect(steps[3].id).toBe("database_setup");
    expect(steps[4].id).toBe("database_migrate");
    expect(steps[5].id).toBe("npm_install");
    expect(steps[6].id).toBe("frontend_build");
    expect(steps[7].id).toBe("prepare_preview");
  });

  it("skips import_files if no fileBuffer is provided (workspace setup mode)", () => {
    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
    });

    const steps = orch.getSteps();
    expect(steps[0].id).toBe("import_files");
    expect(steps[0].status).toBe("skipped");
  });

  it("executes all steps sequentially and completes successfully", async () => {
    const stepChanges: string[][] = [];

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: { ...baseAnalysis, needsBuild: false }, // test without build for unit test speed
      fileBuffer: new ArrayBuffer(32),
      onStepChange: (steps) => {
        stepChanges.push(steps.map((s) => `${s.id}:${s.status}`));
      },
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);

    // Verify import called
    expect(mockApi.importZip).toHaveBeenCalledTimes(1);

    // Verify Composer install called
    expect(mockApi.runComposer).toHaveBeenCalledTimes(1);

    // Verify env configured (copied .env.example, generated key)
    expect(mockFs.has("/workspace/.env")).toBe(true);
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["key:generate", "--force"]);

    // Verify SQLite database created
    expect(mockFs.has("/workspace/database/database.sqlite")).toBe(true);

    // Verify migrate:status and migrate were called without --force
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["migrate:status"]);
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["migrate", "--no-interaction"]);

    // Verify npm install called
    expect(mockRuntime.spawn).toHaveBeenCalledWith(
      "npm",
      ["install"],
      expect.objectContaining({ cwd: "/project" })
    );

    // Verify setup state persisted
    expect(savedState).not.toBeNull();
    expect(savedState.completedStepIds).toContain("database_migrate");
  });

  it("creates a database snapshot before migrating existing database and restores it on migration failure", async () => {
    // Put existing database with data into mockFs
    const originalDbContent = "ORIGINAL_SQLITE_DATABASE_BYTES_V1";
    mockFs.set("/workspace/database/database.sqlite", originalDbContent);

    // Configure migrate:status to report pending migrations
    (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
      if (args.includes("migrate:status")) {
        return {
          exitCode: 0,
          stdout: "0001_01_01_create_users_table [Ran]\n2024_01_01_faulty_migration [Pending]",
          stderr: "",
        };
      }
      if (args.includes("migrate")) {
        // Corrupt file during migration and fail
        mockFs.set("/workspace/database/database.sqlite", "CORRUPTED_FAILED_MIGRATION_STATE");
        return {
          exitCode: 1,
          stdout: "Migrating: 2024_01_01_faulty_migration",
          stderr: "SQLSTATE[HY000]: General error: 1 table users already exists",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: {
        ...baseAnalysis,
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        hasExistingDatabase: true,
        detectedSetupSteps: [
          { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
          { id: "database_migrate", label: "Run database migrations", description: "", required: true },
          { id: "prepare_preview", label: "Prepare preview", description: "", required: true },
        ],
      },
    });

    const result = await orch.runAll();
    expect(result.success).toBe(false);
    expect(result.error).toContain("table users already exists");

    // Verify snapshot was created at database/.database.sqlite.bak
    expect(mockFs.has("/workspace/database/.database.sqlite.bak")).toBe(true);
    expect(mockFs.get("/workspace/database/.database.sqlite.bak")).toBe(originalDbContent);

    // Verify original database file was restored from backup after failure
    expect(mockFs.get("/workspace/database/database.sqlite")).toBe(originalDbContent);

    // Verify database_migrate step failed
    const migrateStep = orch.getSteps().find((s) => s.id === "database_migrate");
    expect(migrateStep?.status).toBe("failed");
    expect(migrateStep?.databaseSnapshotCreated).toBe(true);
  });

  it("skips migrations when migrate:status shows database is already up to date", async () => {
    mockFs.set("/workspace/database/database.sqlite", "VALID_DB");

    (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
      if (args.includes("migrate:status")) {
        return {
          exitCode: 0,
          stdout: `
+------+-------------------------------------------------------+-------+
| Ran? | Migration                                             | Batch |
+------+-------------------------------------------------------+-------+
| Yes  | 2014_10_12_000000_create_users_table                  | 1     |
| Yes  | 2014_10_12_100000_create_password_resets_table        | 1     |
+------+-------------------------------------------------------+-------+
          `,
          stderr: "",
        };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: {
        ...baseAnalysis,
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        detectedSetupSteps: [
          { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
          { id: "database_migrate", label: "Run database migrations", description: "", required: true },
        ],
      },
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);

    // migrate --no-interaction should NOT be called because 0 are pending
    expect(mockApi.runArtisan).not.toHaveBeenCalledWith(["migrate", "--no-interaction"]);

    const migrateStep = orch.getSteps().find((s) => s.id === "database_migrate");
    expect(migrateStep?.status).toBe("completed");
    expect(migrateStep?.logs?.some((l) => l.includes("already up to date"))).toBe(true);
  });

  it("safely skips SQLite database setup and automated migrations for remote database projects", async () => {
    const remoteAnalysis: ProjectAnalysis = {
      ...baseAnalysis,
      dbConnection: "mysql",
      dbDatabase: "production_db",
      isRemoteDatabase: true,
      needsComposerInstall: false,
      needsNpmInstall: false,
      needsBuild: false,
      detectedSetupSteps: [
        { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
        { id: "database_migrate", label: "Run database migrations", description: "", required: true },
      ],
    };

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: remoteAnalysis,
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);

    const steps = orch.getSteps();
    const dbSetup = steps.find((s) => s.id === "database_setup");
    const dbMigrate = steps.find((s) => s.id === "database_migrate");

    expect(dbSetup?.status).toBe("skipped");
    expect(dbSetup?.logs?.some((l) => l.includes("Remote database connection 'mysql' detected"))).toBe(true);

    expect(dbMigrate?.status).toBe("skipped");
    expect(dbMigrate?.logs?.some((l) => l.includes("Automated migrations skipped"))).toBe(true);

    // SQLite file should not be created
    expect(mockFs.has("/workspace/database/database.sqlite")).toBe(false);
    expect(mockApi.runArtisan).not.toHaveBeenCalledWith(["migrate", "--no-interaction"]);
  });

  it("switches remote database to SQLite and runs migrations when useSqliteForRemote is approved by user", async () => {
    mockFs.set("/workspace/.env", "APP_NAME=Laravel\nAPP_KEY=base64:Key12345678901234567890\nDB_CONNECTION=mysql\nDB_DATABASE=remote_db\n");

    const remoteAnalysis: ProjectAnalysis = {
      ...baseAnalysis,
      dbConnection: "mysql",
      dbDatabase: "remote_db",
      isRemoteDatabase: true,
      hasMigrations: true,
      migrationCount: 1,
      needsComposerInstall: false,
      needsNpmInstall: false,
      needsBuild: false,
      detectedSetupSteps: [
        { id: "prepare_env", label: "Configure environment", description: "", required: true },
        { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
        { id: "database_migrate", label: "Run database migrations", description: "", required: true },
      ],
    };

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: remoteAnalysis,
      useSqliteForRemote: true,
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);

    // .env should have been updated to sqlite
    expect(mockFs.get("/workspace/.env")).toContain("DB_CONNECTION=sqlite");
    expect(mockFs.get("/workspace/.env")).toContain("DB_DATABASE=/workspace/database/database.sqlite");

    // SQLite file should be created
    expect(mockFs.has("/workspace/database/database.sqlite")).toBe(true);

    // Migrations should have been executed
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["migrate", "--no-interaction"]);

    const steps = orch.getSteps();
    expect(steps.find((s) => s.id === "database_setup")?.status).toBe("completed");
    expect(steps.find((s) => s.id === "database_migrate")?.status).toBe("completed");
  });

  it("allows running optional seeders separately without automatic seeding during setup", async () => {
    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: {
        ...baseAnalysis,
        needsComposerInstall: false,
        needsNpmInstall: false,
        needsBuild: false,
        detectedSetupSteps: [
          { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
          { id: "database_migrate", label: "Run database migrations", description: "", required: true },
        ],
      },
    });

    // Run main setup
    const result = await orch.runAll();
    expect(result.success).toBe(true);

    // db:seed should NOT have been run automatically during runAll
    expect(mockApi.runArtisan).not.toHaveBeenCalledWith(["db:seed", "--no-interaction"]);

    // Explicit user action to run seeders
    const seedResult = await orch.runSeeders();
    expect(seedResult.exitCode).toBe(0);
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["db:seed", "--no-interaction"]);
  });

  it("stops execution and records error when a step fails", async () => {
    (mockApi.runComposer as any) = vi.fn(async () => ({
      exitCode: 1,
      stdout: "",
      stderr: "Fatal: memory allocation failed in Composer",
    }));

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
      fileBuffer: new ArrayBuffer(16),
    });

    const result = await orch.runAll();
    expect(result.success).toBe(false);
    expect(result.error).toContain("Fatal: memory allocation failed");

    const steps = orch.getSteps();
    expect(steps.find((s) => s.id === "import_files")?.status).toBe("completed");
    expect(steps.find((s) => s.id === "composer_install")?.status).toBe("failed");
    expect(steps.find((s) => s.id === "prepare_env")?.status).toBe("pending");
  });

  it("supports retrying a failed step without re-importing project files", async () => {
    let composerCalls = 0;
    (mockApi.runComposer as any) = vi.fn(async () => {
      composerCalls++;
      if (composerCalls === 1) {
        return { exitCode: 1, stdout: "", stderr: "Network timeout downloading packages" };
      }
      mockFs.set("/workspace/vendor/autoload.php", "<?php // ok");
      return { exitCode: 0, stdout: "Success", stderr: "" };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: { ...baseAnalysis, needsBuild: false },
      fileBuffer: new ArrayBuffer(16),
    });

    // 1. First run fails at composer_install
    const firstRun = await orch.runAll();
    expect(firstRun.success).toBe(false);
    expect(orch.getSteps().find((s) => s.id === "composer_install")?.status).toBe("failed");
    expect(mockApi.importZip).toHaveBeenCalledTimes(1);

    // 2. Retry step
    const retryResult = await orch.retryStep("composer_install");
    expect(retryResult.success).toBe(true);

    // importZip should NOT have been called a second time
    expect(mockApi.importZip).toHaveBeenCalledTimes(1);
    expect(composerCalls).toBe(2);

    // All steps should now be completed
    const finalSteps = orch.getSteps();
    expect(finalSteps.every((s) => s.status === "completed" || s.status === "skipped")).toBe(true);
  });

  it("publishes Filament assets when Filament is detected", async () => {
    const filamentAnalysis: ProjectAnalysis = {
      ...baseAnalysis,
      isFilament: true,
      needsComposerInstall: false,
      needsNpmInstall: false,
      needsBuild: false,
      detectedSetupSteps: [
        { id: "import_files", label: "Import project files", description: "", required: true },
        { id: "filament_assets", label: "Publish Filament assets", description: "", required: false },
        { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
      ],
    };

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: filamentAnalysis,
      fileBuffer: new ArrayBuffer(16),
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);
    expect(mockApi.runArtisan).toHaveBeenCalledWith(["filament:assets"]);
  });

  it("recovers from ENODATA or TAR_BAD_ARCHIVE during npm install by rebooting runtime and retrying", async () => {
    let npmAttempts = 0;
    (mockRuntime.spawn as any) = vi.fn(async (cmd: string, args: string[]) => {
      if (cmd === "npm" && args.includes("install")) {
        npmAttempts++;
        if (npmAttempts === 1) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "npm warn tar TAR_BAD_ARCHIVE: Unrecognized archive format\nnpm error code ENODATA\nnpm error Cache input stream was empty",
            output: "npm warn tar TAR_BAD_ARCHIVE\nnpm error code ENODATA",
          };
        }
        return { exitCode: 0, stdout: "npm install OK", stderr: "", output: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "" };
    });

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: { ...baseAnalysis, needsBuild: false },
      fileBuffer: new ArrayBuffer(16),
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);
    expect(mockRuntime.reboot).toHaveBeenCalledTimes(1);
    expect(npmAttempts).toBe(2);
    expect(orch.getSteps().find((s) => s.id === "npm_install")?.status).toBe("completed");
  });

  describe("Database Seeding Integration", () => {
    const seederAnalysis: ProjectAnalysis = {
      ...baseAnalysis,
      needsComposerInstall: false,
      needsNpmInstall: false,
      needsBuild: false,
      hasSeeders: true,
      availableSeeders: ["DatabaseSeeder", "RoleSeeder"],
      detectedSetupSteps: [
        { id: "database_setup", label: "Prepare SQLite database", description: "", required: true },
        { id: "database_migrate", label: "Run database migrations", description: "", required: true },
        { id: "database_seed", label: "Run database seeders", description: "", required: false },
        { id: "prepare_preview", label: "Prepare Laravel preview", description: "", required: true },
      ],
      fingerprint: { ...baseAnalysis.fingerprint, seedersHash: "seeders:123" },
    };

    it("runs DatabaseSeeder by default after migrations when database_seed step is present", async () => {
      const calls: string[] = [];
      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        calls.push(args[0]);
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated successfully", stderr: "" };
        }
        if (args.includes("db:seed")) {
          return { exitCode: 0, stdout: "Database seeding completed successfully.", stderr: "" };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);

      // Verify db:seed was executed after migrate
      const migrateIndex = calls.indexOf("migrate");
      const seedIndex = calls.indexOf("db:seed");
      expect(migrateIndex).toBeGreaterThan(-1);
      expect(seedIndex).toBeGreaterThan(migrateIndex);

      expect(mockApi.runArtisan).toHaveBeenCalledWith(["db:seed", "--no-interaction"]);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("completed");
      expect(seedStep?.seederExecuted).toBe(true);

      // Verify seeder execution metadata was persisted
      expect(savedState).toBeDefined();
      expect(savedState?.seederExecution?.seederClass).toBe("DatabaseSeeder");
      expect(savedState?.seederExecution?.status).toBe("completed");
      expect(savedState?.seederExecution?.seedersHash).toBe("seeders:123");
    });

    it("supports executing a specific seeder class like RoleSeeder", async () => {
      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
        selectedSeeder: "RoleSeeder",
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);
      expect(mockApi.runArtisan).toHaveBeenCalledWith(["db:seed", "--no-interaction", "--class=RoleSeeder"]);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.seederClass).toBe("RoleSeeder");
      expect(savedState?.seederExecution?.seederClass).toBe("RoleSeeder");
    });

    it("skips database_seed step when runSeeders is false", async () => {
      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: false,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);
      expect(mockApi.runArtisan).not.toHaveBeenCalledWith(expect.arrayContaining(["db:seed"]));

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("skipped");
    });

    it("skips database_seed for remote databases to protect remote credentials", async () => {
      const remoteAnalysis: ProjectAnalysis = {
        ...seederAnalysis,
        isRemoteDatabase: true,
        dbConnection: "mysql",
      };

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: remoteAnalysis,
        runSeeders: true,
        useSqliteForRemote: false,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);
      expect(mockApi.runArtisan).not.toHaveBeenCalledWith(expect.arrayContaining(["db:seed"]));
      expect(orch.getSteps().find((s) => s.id === "database_seed")?.status).toBe("skipped");
    });

    it("creates a pre-seeding snapshot and can restore it on rollback", async () => {
      // Simulate existing database content
      mockFs.set("/workspace/database/database.sqlite", "ORIGINAL_DB_STATE");

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);

      // Verify backup was created
      expect(mockFs.has("/workspace/database/.database.sqlite.seed.bak")).toBe(true);

      // Simulate modified database
      mockFs.set("/workspace/database/database.sqlite", "MUTATED_BY_SEEDER");

      // Rollback from snapshot
      const restored = await orch.restoreSeedSnapshot();
      expect(restored).toBe(true);
      expect(mockFs.get("/workspace/database/database.sqlite")).toBe("ORIGINAL_DB_STATE");
    });

    it("detects PHP memory exhaustion during seeding and supports memory limit override on retry", async () => {
      let seedAttempts = 0;
      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          if (seedAttempts === 1) {
            return {
              exitCode: 255,
              stdout: "Seeding LargeDatasetSeeder...",
              stderr: "PHP Fatal error: Allowed memory size of 134217728 bytes exhausted (tried to allocate 20480 bytes)",
            };
          }
          return { exitCode: 0, stdout: "Database seeding completed successfully.", stderr: "" };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      (mockApi as any).setMemoryLimit = vi.fn(async () => ({ success: true, memoryLimit: "512M" }));

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      // First run should fail at seeding
      const res1 = await orch.runAll();
      expect(res1.success).toBe(false);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("failed");
      expect(seedStep?.seederMemoryExhausted).toBe(true);

      // User sets higher memory limit for retry
      orch.setSeederMemoryLimit("512M");

      // Retry step
      const res2 = await orch.retryStep("database_seed");
      expect(res2.success).toBe(true);
      expect((mockApi as any).setMemoryLimit).toHaveBeenCalledWith("512M");
      expect(seedAttempts).toBe(2);
      expect(seedStep?.status).toBe("completed");
    });

    it("allows skipping a failed seeder step and continues subsequent steps", async () => {
      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          return {
            exitCode: 1,
            stdout: "",
            stderr: "SQLSTATE[23000]: Integrity constraint violation: 19 UNIQUE constraint failed",
          };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const res1 = await orch.runAll();
      expect(res1.success).toBe(false);

      // User chooses to skip seeding
      const skipRes = await orch.skipStep("database_seed");
      expect(skipRes.success).toBe(true);

      const steps = orch.getSteps();
      expect(steps.find((s) => s.id === "database_seed")?.status).toBe("skipped");
      expect(steps.find((s) => s.id === "prepare_preview")?.status).toBe("completed");
    });
  });

  describe("Automatic PHP Memory Management", () => {
    const seederAnalysis: ProjectAnalysis = {
      ...baseAnalysis,
      needsComposerInstall: false,
      needsNpmInstall: false,
      needsBuild: false,
      hasMigrations: true,
      hasSeeders: true,
      availableSeeders: ["DatabaseSeeder"],
      detectedSetupSteps: [
        { id: "database_setup", label: "Prepare SQLite Database" },
        { id: "database_migrate", label: "Run Database Migrations" },
        { id: "database_seed", label: "Run Database Seeders" },
      ],
    };

    it("automatically recovers from package insufficient memory limit check by restoring snapshot and retrying with 512M", async () => {
      let seedAttempts = 0;
      let snapshotRestored = false;

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          if (seedAttempts === 1) {
            return {
              exitCode: 1,
              stdout: "",
              stderr: "Insufficient memory limit detected!\nCurrent: 256M, Recommended: 512M\n\nTo fix this, run:\nphp -d memory_limit=512M artisan db:seed",
            };
          }
          expect(args).toContain("-d");
          expect(args).toContain("memory_limit=512M");
          return { exitCode: 0, stdout: "Database seeding completed successfully.", stderr: "" };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const originalWriteBinary = mockApi.writeBinary;
      (mockApi.writeBinary as any) = vi.fn(async (path: string, bytes: Uint8Array) => {
        if (path === "/workspace/database/database.sqlite") {
          snapshotRestored = true;
        }
        return originalWriteBinary!(path, bytes);
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);
      expect(seedAttempts).toBe(2);
      expect(snapshotRestored).toBe(true);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("completed");
      expect(seedStep?.effectiveMemoryLimit).toBe("512M");
      expect(seedStep?.memoryRetryCount).toBe(1);

      expect(mockApi.saveSetupState).toHaveBeenCalled();
      expect(savedState?.memoryRequirements?.["database_seed"]).toBe("512M");
    });

    it("pre-emptively applies known 512M memory requirement on the first attempt without failing at 256M", async () => {
      let seedAttempts = 0;
      let executedArgs: string[] = [];

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          executedArgs = [...args];
          return { exitCode: 0, stdout: "WorldSeeder completed successfully.", stderr: "" };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: {
          ...seederAnalysis,
          availableSeeders: ["WorldSeeder"],
        },
        selectedSeeder: "WorldSeeder",
        runSeeders: true,
        memoryRequirements: {
          "seeder:WorldSeeder": "512M",
        },
      });

      const result = await orch.runAll();
      expect(result.success).toBe(true);
      expect(seedAttempts).toBe(1);
      expect(executedArgs).toContain("-d");
      expect(executedArgs).toContain("memory_limit=512M");
      expect(executedArgs).toContain("--class=WorldSeeder");
    });

    it("does not retry when WebAssembly / browser runtime memory is exceeded (wasm_oom)", async () => {
      let seedAttempts = 0;

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          return {
            exitCode: 1,
            stdout: "",
            stderr: "RuntimeError: abort(OOM). Build with -sASSERTIONS for more info. Cannot enlarge memory arrays. Either (1) compile with -sINITIAL_MEMORY=X with larger value, or (2) compile with -sALLOW_MEMORY_GROWTH",
          };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(false);
      expect(seedAttempts).toBe(1);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("failed");
      expect(seedStep?.wasmCapacityExceeded).toBe(true);
      expect(seedStep?.diagnostic?.type).toBe("wasm_oom");
    });

    it("does not retry on unrelated application or SQL errors", async () => {
      let seedAttempts = 0;

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          return {
            exitCode: 1,
            stdout: "",
            stderr: "SQLSTATE[HY000]: General error: table already exists",
          };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(false);
      expect(seedAttempts).toBe(1);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("failed");
      expect(seedStep?.diagnostic?.type).toBe("none");
      expect(seedStep?.memoryLimitTooLow).toBe(false);
      expect(seedStep?.seederMemoryExhausted).toBe(false);
    });

    it("halts and prevents retry if database snapshot restoration fails", async () => {
      let seedAttempts = 0;

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Allowed memory size of 268435456 bytes exhausted",
          };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      vi.spyOn(orch, "restoreSeedSnapshot").mockResolvedValue(false);

      const result = await orch.runAll();
      expect(result.success).toBe(false);
      expect(seedAttempts).toBe(1);
      expect(result.error).toContain("could not be safely restored");
    });

    it("enforces a maximum of one automatic retry and does not loop infinitely", async () => {
      let seedAttempts = 0;

      (mockApi.runArtisan as any) = vi.fn(async (args: string[]) => {
        if (args.includes("migrate:status")) {
          return { exitCode: 0, stdout: "Migration table not found.", stderr: "" };
        }
        if (args.includes("migrate")) {
          return { exitCode: 0, stdout: "Migrated", stderr: "" };
        }
        if (args.includes("db:seed")) {
          seedAttempts++;
          return {
            exitCode: 1,
            stdout: "",
            stderr: "Allowed memory size of 536870912 bytes exhausted",
          };
        }
        return { exitCode: 0, stdout: "OK", stderr: "" };
      });

      const orch = new ProjectSetupOrchestrator({
        api: mockApi as PlaygroundApi,
        nodeRuntime: mockRuntime as NodeRuntimeManager,
        analysis: seederAnalysis,
        runSeeders: true,
      });

      const result = await orch.runAll();
      expect(result.success).toBe(false);
      expect(seedAttempts).toBe(2);

      const seedStep = orch.getSteps().find((s) => s.id === "database_seed");
      expect(seedStep?.status).toBe("failed");
      expect(seedStep?.seederMemoryExhausted).toBe(true);
    });
  });
});
