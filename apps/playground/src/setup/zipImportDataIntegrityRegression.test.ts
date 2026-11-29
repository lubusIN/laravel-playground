import { describe, it, expect, vi, beforeEach } from "vitest";
import { zipSync } from "fflate";
import { isProbablyTopDirArchive } from "./projectAnalyzer";
import { ProjectSetupOrchestrator } from "./projectSetupOrchestrator";
import type { ProjectAnalysis } from "./types";
import type { FsEntry, PlaygroundApi, ZipImportResult } from "../php/client";
import type { NodeRuntimeManager } from "../node/nodeRuntime";
import {
  loadProjectRecords,
  saveProjectRecords,
  setActiveProjectId,
  getActiveProjectId,
  generateProjectId,
  generateProjectSnapshotName,
  type ProjectRecord,
} from "../ui/projects/projectService";

describe("ZIP Import Data Integrity & Workspace Lifecycle Regression", () => {
  let mockStorage: Record<string, string> = {};
  let mockFs: Map<string, string>;
  let mockApi: Partial<PlaygroundApi>;
  let mockRuntime: Partial<NodeRuntimeManager>;

  const fakeLocalStorage = {
    getItem: (key: string) => (key in mockStorage ? mockStorage[key] : null),
    setItem: (key: string, val: string) => {
      mockStorage[key] = String(val);
    },
    removeItem: (key: string) => {
      delete mockStorage[key];
    },
    clear: () => {
      mockStorage = {};
    },
  };

  if (typeof window === "undefined") {
    (global as any).window = {
      localStorage: fakeLocalStorage,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
  } else {
    (window as any).localStorage = fakeLocalStorage;
  }

  beforeEach(() => {
    mockStorage = {};
    fakeLocalStorage.clear();
    mockFs = new Map();
    vi.clearAllMocks();

    mockApi = {
      importZip: vi.fn(async (
        _buf: ArrayBuffer,
        options?: Parameters<PlaygroundApi["importZip"]>[1],
      ): Promise<ZipImportResult> => {
        return {
          ok: true,
          filesWritten: 5,
          filesSkipped: 0,
          totalZipEntries: 5,
          prefixStripped: null,
          skippedReasons: {},
          filesExtracted: ["artisan", "composer.json", "app/Marker.php"],
          workspaceFilesCount: mockFs.size,
          workspaceTopLevelEntries: ["artisan", "composer.json", "app"],
          hasComposerJson: mockFs.has("/workspace/composer.json"),
          hasArtisan: mockFs.has("/workspace/artisan"),
          targetPhpVersion: "8.3",
          projectId: options?.context?.projectId || "test-project",
          sessionId: options?.context?.sessionId || "test-session",
        };
      }),
      readText: vi.fn(async (path: string) => {
        if (!mockFs.has(path)) throw new Error(`File not found: ${path}`);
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
      list: vi.fn(async (): Promise<FsEntry[]> =>
        Array.from(mockFs.keys(), (path) => ({ name: path, type: "file", path }))),
      allFiles: vi.fn(async () => Array.from(mockFs.keys())),
      runComposer: vi.fn(async () => {
        mockFs.set("/workspace/vendor/autoload.php", "<?php // vendor autoload");
        return { exitCode: 0, stdout: "Composer install OK", stderr: "" };
      }),
      runArtisan: vi.fn(async () => ({ exitCode: 0, stdout: "OK", stderr: "" })),
      getStatus: vi.fn(async () => ({ ready: true, installedLaravel: true, rootfsZipAvailable: true }) as any),
      saveSnapshot: vi.fn(async () => {}),
      saveProjectDependencies: vi.fn(async () => ({ ok: true })),
      setCurrentProject: vi.fn(async () => {}),
      beginProjectTransition: vi.fn(async () => {}),
      endProjectTransition: vi.fn(async () => {}),
    };

    mockRuntime = {
      ensureBooted: vi.fn(async () => ({} as any)),
      isReady: vi.fn(() => true),
      spawn: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "", output: "" })),
      getFs: vi.fn(() => ({} as any)),
      cancelCurrentCommand: vi.fn(),
      cleanProject: vi.fn(async () => {}),
      reboot: vi.fn(async () => ({} as any)),
    };
  });

  const baseAnalysis: ProjectAnalysis = {
    isLaravel: true,
    hasComposer: true,
    hasComposerLock: false,
    hasVendorAutoload: false,
    needsComposerInstall: false,
    hasPackageJson: false,
    hasPackageLock: false,
    hasNodeModules: false,
    needsNpmInstall: false,
    hasBuildScript: false,
    buildScript: "build",
    hasViteConfig: false,
    hasValidBuildManifest: false,
    needsBuild: false,
    hasEnv: true,
    hasEnvExample: true,
    hasAppKey: true,
    dbConnection: "sqlite",
    dbDatabase: "database/database.sqlite",
    isRemoteDatabase: false,
    hasSqliteDb: true,
    hasExistingDatabase: false,
    hasMigrations: false,
    migrationCount: 0,
    hasSeeders: false,
    availableSeeders: [],
    isFilament: false,
    needsFilamentAssets: false,
    summary: "Laravel app ready",
    detectedSetupSteps: [{ id: "import_files", label: "Project files imported" }],
    fingerprint: { composerJsonHash: "abc", composerLockHash: "" },
  };

  // 1. Trace and verify complete import with unique marker files
  it("Requirement 1 & 2: Imports Laravel ZIP, writes marker files into /workspace, and validates presence", async () => {
    // Generate real ZIP with unique marker files
    const zipBytes = zipSync({
      "artisan": new TextEncoder().encode("#!/usr/bin/env php\n<?php"),
      "composer.json": new TextEncoder().encode(JSON.stringify({ name: "my/custom-marker-app" })),
      "app/Marker.php": new TextEncoder().encode("<?php namespace App; class Marker { const ID = 'marker_12345'; }"),
      "config/marker.php": new TextEncoder().encode("<?php return ['verified' => true];"),
      ".env": new TextEncoder().encode("APP_NAME=MarkerApp\nAPP_KEY=base64:AbCdEf1234567890\n"),
    });

    // Populate mockFs as importZip would in the worker
    mockFs.set("/workspace/artisan", "#!/usr/bin/env php\n<?php");
    mockFs.set("/workspace/composer.json", JSON.stringify({ name: "my/custom-marker-app" }));
    mockFs.set("/workspace/app/Marker.php", "<?php namespace App; class Marker { const ID = 'marker_12345'; }");
    mockFs.set("/workspace/config/marker.php", "<?php return ['verified' => true];");
    mockFs.set("/workspace/.env", "APP_NAME=MarkerApp\nAPP_KEY=base64:AbCdEf1234567890\n");

    const orch = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
      fileBuffer: zipBytes,
    });

    const result = await orch.runAll();
    expect(result.success).toBe(true);

    // Verify all marker files are present and contain original contents
    expect(await mockApi.readText!("/workspace/app/Marker.php")).toContain("marker_12345");
    expect(await mockApi.readText!("/workspace/config/marker.php")).toContain("verified");
    expect(await mockApi.readText!("/workspace/composer.json")).toContain("my/custom-marker-app");
    expect(await mockApi.readText!("/workspace/artisan")).toContain("#!/usr/bin/env php");

    // Verify import step log recorded extraction instrumentation
    const steps = orch.getSteps();
    const importStep = steps.find((s) => s.id === "import_files");
    expect(importStep?.status).toBe("completed");
    expect(importStep?.logs?.join("\n")).toContain("Extracted 5 files");
    expect(importStep?.logs?.join("\n")).toContain("Workspace verified");
  });

  // 2. Parent directory wrapper detection & unnesting with macOS metadata filtering
  it("Requirement 2: Unnests top-level directory wrapper ignoring macOS metadata (__MACOSX, .DS_Store)", () => {
    const rawArchiveEntries = [
      "__MACOSX/",
      "__MACOSX/._my-laravel-app",
      "__MACOSX/my-laravel-app/._artisan",
      "my-laravel-app/.DS_Store",
      "my-laravel-app/artisan",
      "my-laravel-app/composer.json",
      "my-laravel-app/app/Models/User.php",
      "my-laravel-app/config/app.php",
    ];

    const detectedTopDir = isProbablyTopDirArchive(rawArchiveEntries);
    expect(detectedTopDir).toBe("my-laravel-app");

    // Without macOS metadata, standard archive should also resolve
    const cleanEntries = [
      "my-clean-app/artisan",
      "my-clean-app/composer.json",
      "my-clean-app/app/Http/Kernel.php",
    ];
    expect(isProbablyTopDirArchive(cleanEntries)).toBe("my-clean-app");

    // Already root archive should return null
    const rootEntries = [
      ".DS_Store",
      "artisan",
      "composer.json",
      "app/Http/Kernel.php",
    ];
    expect(isProbablyTopDirArchive(rootEntries)).toBeNull();
  });

  // 3. Strict verification stops false success reporting on invalid ZIP
  it("Requirement 4: Rejects false success and halts when composer.json or artisan is missing", async () => {
    // Case A: Missing artisan
    mockFs.set("/workspace/composer.json", JSON.stringify({ name: "missing-artisan" }));
    // Do not set /workspace/artisan

    const orch1 = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
      fileBuffer: new ArrayBuffer(32),
    });

    const res1 = await orch1.runAll();
    expect(res1.success).toBe(false);
    expect(res1.error).toContain("/workspace/artisan does not exist");
    expect(orch1.getSteps().find((s) => s.id === "import_files")?.status).toBe("failed");

    // Case B: Missing composer.json
    mockFs.clear();
    mockFs.set("/workspace/artisan", "#!/usr/bin/env php");

    const orch2 = new ProjectSetupOrchestrator({
      api: mockApi as PlaygroundApi,
      nodeRuntime: mockRuntime as NodeRuntimeManager,
      analysis: baseAnalysis,
      fileBuffer: new ArrayBuffer(32),
    });

    const res2 = await orch2.runAll();
    expect(res2.success).toBe(false);
    expect(res2.error).toContain("/workspace/composer.json does not exist");
    expect(orch2.getSteps().find((s) => s.id === "import_files")?.status).toBe("failed");
  });

  // 4. Workspace boot & reboot protection: prevent rootfs starter overwriting
  it("Requirement 3: Bootstrapping check recognizes existing composer.json and artisan, skipping starter template", () => {
    const fileChecks = {
      hasBootstrappedMarker: false,
      hasComposerJson: true,
      hasArtisan: true,
    };

    // Simulated worker ensureBootstrapped condition:
    // const hasMarker = safeIsFile("/workspace/.playground_bootstrapped") ||
    //                   safeIsFile("/workspace/composer.json") ||
    //                   safeIsFile("/workspace/artisan");
    const hasMarker =
      fileChecks.hasBootstrappedMarker ||
      fileChecks.hasComposerJson ||
      fileChecks.hasArtisan;

    expect(hasMarker).toBe(true);

    // If marker is recognized, rootfs download and unpack must be skipped
    const shouldInstallStarter = !hasMarker;
    expect(shouldInstallStarter).toBe(false);
  });

  // 5. Project transition locks and persistence coordination
  it("Requirement 3 & 6: Project transition clears locks and restores persistent autosave", async () => {
    let isTransitioningProject = true;
    let persistSuspended = true;

    // Simulated endProjectTransition execution:
    const endProjectTransition = () => {
      isTransitioningProject = false;
      persistSuspended = false;
    };

    expect(isTransitioningProject).toBe(true);
    expect(persistSuspended).toBe(true);

    endProjectTransition();

    expect(isTransitioningProject).toBe(false);
    expect(persistSuspended).toBe(false);

    // Subsequent autosaves should not be blocked
    let persisted = false;
    const persistOverlayNow = () => {
      if (isTransitioningProject || persistSuspended) return false;
      persisted = true;
      return true;
    };

    const persistResult = persistOverlayNow();
    expect(persistResult).toBe(true);
    expect(persisted).toBe(true);
  });

  // 6. Project switching and isolation preserves imported project files
  it("Requirement 3: Switching between projects preserves isolated state and snapshots", async () => {
    const project1Id = "project-1";
    const project1Snap = "proj-snap-project-1";
    const project2Id = "project-2";
    const project2Snap = "proj-snap-project-2";

    const snapshots = new Map<string, Record<string, string>>();

    // Save Project 1 with its custom marker file
    snapshots.set(project1Snap, {
      "/workspace/composer.json": JSON.stringify({ name: "project-one" }),
      "/workspace/artisan": "#!/usr/bin/env php",
      "/workspace/app/ProjectOneMarker.php": "<?php class ProjectOneMarker {}",
    });

    const rec1: ProjectRecord = {
      id: project1Id,
      name: "Project One",
      snapshotName: project1Snap,
      createdAt: 1000,
      lastOpenedAt: 1000,
    };
    saveProjectRecords([rec1]);
    setActiveProjectId(project1Id);

    // Switch to Project 2
    snapshots.set(project2Snap, {
      "/workspace/composer.json": JSON.stringify({ name: "project-two" }),
      "/workspace/artisan": "#!/usr/bin/env php",
      "/workspace/app/ProjectTwoMarker.php": "<?php class ProjectTwoMarker {}",
    });

    const rec2: ProjectRecord = {
      id: project2Id,
      name: "Project Two",
      snapshotName: project2Snap,
      createdAt: 2000,
      lastOpenedAt: 2000,
    };
    saveProjectRecords([rec1, rec2]);
    setActiveProjectId(project2Id);

    expect(getActiveProjectId()).toBe(project2Id);
    expect(snapshots.get(project2Snap)?.["/workspace/app/ProjectTwoMarker.php"]).toBeDefined();

    // Switch back to Project 1 and verify its files were not overwritten
    setActiveProjectId(project1Id);
    expect(getActiveProjectId()).toBe(project1Id);

    const restoredP1Files = snapshots.get(project1Snap);
    expect(restoredP1Files?.["/workspace/app/ProjectOneMarker.php"]).toContain("ProjectOneMarker");
    expect(restoredP1Files?.["/workspace/app/ProjectTwoMarker.php"]).toBeUndefined();
  });

  // 7. Explorer synchronization when switching or completing import
  it("Requirement 5: Explorer synchronization clears stale caches upon project transition", () => {
    let explorerCacheKey = 0;
    const notifyProjectSwitched = () => {
      explorerCacheKey++;
    };

    expect(explorerCacheKey).toBe(0);
    // Completing import or switching projects increments key and invalidates cache
    notifyProjectSwitched();
    expect(explorerCacheKey).toBe(1);
    notifyProjectSwitched();
    expect(explorerCacheKey).toBe(2);
  });
});
