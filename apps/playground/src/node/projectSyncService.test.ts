import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  ProjectSyncService,
  preparePackageLockForVivari,
  cleanPackageLockFromVivari,
  preparePackageJsonForVivari,
  cleanPackageJsonFromVivari,
  ensureTailwindOxideShim,
  ensureLightningCssCompatibility,
  ensureViteCompatibilityShim,
  TAILWIND_OXIDE_JS_SCANNER,
  globToRegex,
  extractFrontendReferences,
  resolveReferencePath,
} from "./projectSyncService";
import { inspectRollupStage, verifyRollupInstallation, isStaleNativePackage } from "./rollupDiagnostics";
import type { PlaygroundApi } from "../php/client";
import type { NodeRuntimeManager } from "./nodeRuntime";

describe("ProjectSyncService", () => {
  let mockApi: Partial<PlaygroundApi>;
  let mockRuntime: Partial<NodeRuntimeManager>;
  let mockVfs: Map<string, any>;
  let mockPhpFs: Map<string, any>;

  beforeEach(() => {
    mockVfs = new Map();
    mockPhpFs = new Map();

    mockPhpFs.set("/workspace/package.json", JSON.stringify({ name: "laravel-app" }));
    mockPhpFs.set("/workspace/vite.config.js", "export default {}");
    mockPhpFs.set("/workspace/resources/css/app.css", "body { color: red; }");
    mockPhpFs.set("/workspace/resources/js/app.js", "console.log('app');");

    mockApi = {
      readText: vi.fn(async (path: string) => {
        if (!mockPhpFs.has(path)) throw new Error(`File not found: ${path}`);
        return mockPhpFs.get(path);
      }),
      readBinary: vi.fn(async (path: string) => {
        if (!mockPhpFs.has(path)) return null;
        return new TextEncoder().encode(mockPhpFs.get(path));
      }),
      writeText: vi.fn(async (path: string, text: string) => {
        mockPhpFs.set(path, text);
      }),
      writeBinary: vi.fn(async (path: string, bytes: Uint8Array) => {
        mockPhpFs.set(path, new TextDecoder().decode(bytes));
      }),
      allFiles: vi.fn(async () =>
        Array.from(mockPhpFs.keys()).filter((k) => !k.startsWith("/workspace/vendor"))
      ),
      mkdir: vi.fn(async () => {}),
      deletePath: vi.fn(async (path: string) => {
        mockPhpFs.delete(path);
      }),
    };

    const fs = {
      mkdir: vi.fn(async () => {}),
      writeFile: vi.fn(async (path: string, content: any) => {
        mockVfs.set(path, content);
      }),
      readFile: vi.fn(async (path: string) => {
        if (!mockVfs.has(path)) throw new Error(`VFS not found: ${path}`);
        return mockVfs.get(path);
      }),
      exists: vi.fn(async (path: string) => {
        if (mockVfs.has(path)) return true;
        const prefix = path.endsWith("/") ? path : path + "/";
        return Array.from(mockVfs.keys()).some((k) => k.startsWith(prefix));
      }),
      readdir: vi.fn(async (path: string) => {
        const prefix = path.endsWith("/") ? path : path + "/";
        const keys = Array.from(mockVfs.keys())
          .filter((k) => k.startsWith(prefix))
          .map((k) => k.slice(prefix.length).split("/")[0]);
        return Array.from(new Set(keys));
      }),
      rm: vi.fn(async (path: string, options?: any) => {
        mockVfs.delete(path);
        if (options?.recursive !== false) {
          const prefix = path.endsWith("/") ? path : path + "/";
          for (const key of Array.from(mockVfs.keys())) {
            if (key.startsWith(prefix)) {
              mockVfs.delete(key);
            }
          }
        }
      }),
      unlink: vi.fn(async (path: string) => {
        mockVfs.delete(path);
      }),
    };

    mockRuntime = {
      runProjectOperation: async (operation) => operation(),
      ensureBooted: vi.fn(async () => ({ fs } as any)),
      getFs: vi.fn(() => fs as any),
      spawn: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "", output: "" })),
      reboot: vi.fn(async () => ({ fs } as any)),
    };
  });

  it("syncToNode copies config files and resources excluding .git", async () => {
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    expect(mockVfs.has("/project/package.json")).toBe(true);
    expect(mockVfs.has("/project/vite.config.js")).toBe(true);
    expect(mockVfs.has("/project/resources/css/app.css")).toBe(true);
    expect(mockVfs.has("/project/resources/js/app.js")).toBe(true);
    // .git file must be excluded
    expect(mockVfs.has("/project/resources/.git/HEAD")).toBe(false);
  });

  it("removes confirmed deleted sources across sync services sharing a warm filesystem", async () => {
    const sync = () => new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager).syncToNode();
    await sync();
    mockVfs.set("/project/public/build/manifest.json", "{}");
    mockVfs.set("/project/node_modules/vite/package.json", "{}");
    mockPhpFs.delete("/workspace/resources/js/app.js");
    // An incomplete inventory can omit a file that is still present.
    vi.mocked(mockApi.allFiles!).mockResolvedValueOnce([]);

    await sync();

    expect(mockVfs.has("/project/resources/js/app.js")).toBe(false);
    expect(mockVfs.has("/project/resources/css/app.css")).toBe(true);
    expect(mockVfs.has("/project/public/build/manifest.json")).toBe(true);
    expect(mockVfs.has("/project/node_modules/vite/package.json")).toBe(true);
  });

  it("syncFromNode throws if manifest.json does not exist", async () => {
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await expect(service.syncFromNode()).rejects.toThrow("No manifest.json generated by build");
  });

  it("syncFromNode throws if manifest references non-existent asset files", async () => {
    const manifest = {
      "resources/css/app.css": { file: "assets/app-123.css" },
    };
    mockVfs.set("/project/public/build/manifest.json", JSON.stringify(manifest));

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await expect(service.syncFromNode()).rejects.toThrow(
      "Manifest entry 'resources/css/app.css' references file 'assets/app-123.css' which does not exist"
    );
  });

  it("keeps the previous manifest when a referenced stylesheet was not published", async () => {
    const manifestPath = "/workspace/public/build/manifest.json";
    mockPhpFs.set(manifestPath, "previous manifest");
    mockPhpFs.set("/workspace/public/build/assets/app.js", "previous asset");
    mockVfs.set("/project/public/build/manifest.json", JSON.stringify({
      "resources/js/app.js": { file: "assets/app.js", css: ["assets/missing.css"] },
    }));
    mockVfs.set("/project/public/build/assets/app.js", new TextEncoder().encode("console.log(1);"));
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    await expect(service.syncFromNode()).rejects.toThrow("assets/missing.css");
    expect(mockPhpFs.get(manifestPath)).toBe("previous manifest");
    expect(mockPhpFs.get("/workspace/public/build/assets/app.js")).toBe("previous asset");
  });

  it("restores the previous assets and both manifests when a manifest write fails", async () => {
    const build = "/workspace/public/build";
    mockPhpFs.set(build + "/assets/app.js", "previous asset");
    mockPhpFs.set(build + "/manifest.json", "previous manifest");
    mockPhpFs.set(build + "/.vite/manifest.json", "previous manifest");
    mockVfs.set("/project/public/build/manifest.json", JSON.stringify({ app: { file: "assets/app.js" } }));
    mockVfs.set("/project/public/build/assets/app.js", new TextEncoder().encode("new asset"));
    mockApi.persistOverlayNow = vi.fn().mockResolvedValue({ status: "persisted" });
    vi.mocked(mockApi.writeText!).mockImplementationOnce(async (path, text) => { mockPhpFs.set(path, text); })
      .mockRejectedValueOnce(new Error("manifest write failed"));
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    await expect(service.syncFromNode()).rejects.toThrow("manifest write failed");
    expect(mockPhpFs.get(build + "/assets/app.js")).toBe("previous asset");
    expect(mockPhpFs.get(build + "/manifest.json")).toBe("previous manifest");
    expect(mockPhpFs.get(build + "/.vite/manifest.json")).toBe("previous manifest");
    expect(mockApi.persistOverlayNow).toHaveBeenCalledOnce();
  });

  it("publishes an empty referenced output from the build", async () => {
    const manifest = { app: { file: "assets/empty.js" } };
    mockVfs.set("/project/public/build/manifest.json", JSON.stringify(manifest));
    mockVfs.set("/project/public/build/assets/empty.js", new Uint8Array(0));
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    await expect(service.syncFromNode()).resolves.toMatchObject({ manifest, copiedAssets: ["empty.js"] });
    expect(mockPhpFs.get("/workspace/public/build/assets/empty.js")).toBe("");
  });

  it("returns the manifest published in a custom build directory", async () => {
    const manifest = { app: { file: "assets/app.js" } };
    mockVfs.set("/project/public/custom/.vite/manifest.json", JSON.stringify(manifest));
    mockVfs.set("/project/public/custom/assets/app.js", new TextEncoder().encode("new asset"));
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    const result = await service.build();
    expect(result.success).toBe(true);
    expect(result.manifest).toEqual(manifest);
  });

  it("syncFromNode copies manifest and assets to PHP-WASM and removes hot file", async () => {
    const manifest = {
      "resources/css/app.css": { file: "assets/app-123.css" },
      "resources/js/app.js": { file: "assets/app-456.js" },
    };
    mockVfs.set("/project/public/build/manifest.json", JSON.stringify(manifest));
    mockVfs.set("/project/public/build/assets/app-123.css", new TextEncoder().encode(".btn { color: blue; }"));
    mockVfs.set("/project/public/build/assets/app-456.js", new TextEncoder().encode("console.log(1);"));
    mockPhpFs.set("/workspace/public/hot", "http://localhost:5173");

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    const result = await service.syncFromNode();

    expect(result.manifestCopied).toBe(true);
    expect(result.copiedAssets).toContain("app-123.css");
    expect(result.copiedAssets).toContain("app-456.js");

    // Check PHP-WASM received manifest and assets
    expect(mockPhpFs.has("/workspace/public/build/manifest.json")).toBe(true);
    expect(mockPhpFs.has("/workspace/public/build/assets/app-123.css")).toBe(true);
    expect(mockPhpFs.has("/workspace/public/build/assets/app-456.js")).toBe(true);

    // /workspace/public/hot must have been removed
    expect(mockPhpFs.has("/workspace/public/hot")).toBe(false);
  });

  it("build runs npm install if node_modules missing and executes build", async () => {
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    // Setup mock manifest
    const manifest = {
      "resources/js/app.js": { file: "assets/app.js" },
    };
    (mockRuntime.spawn as any).mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === "npm" && args[0] === "install") {
        mockVfs.set("/project/node_modules", true);
        mockVfs.set("/project/node_modules/rollup", true);
        mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
        mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "export function parseAst() {}");
        return { exitCode: 0, stdout: "", stderr: "", output: "added 1 package" };
      }
      if (cmd === "node" && args[1]?.includes("require.resolve")) {
        return { exitCode: 0, stdout: "/project/node_modules/rollup/dist/parseAst.js\n", stderr: "", output: "" };
      }
      if (cmd === "npm" && args[0] === "run" && args[1] === "build") {
        mockVfs.set("/project/public/build/manifest.json", JSON.stringify(manifest));
        mockVfs.set("/project/public/build/assets/app.js", new Uint8Array([1, 2, 3]));
        return { exitCode: 0, stdout: "", stderr: "", output: "built in 50ms" };
      }
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });

    const result = await service.build();
    expect(result.success).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(mockRuntime.spawn).toHaveBeenCalledWith("npm", ["install"], expect.anything());
    expect(mockRuntime.spawn).toHaveBeenCalledWith("npm", ["run", "build"], expect.anything());
  });

  it("build returns failure if npm run build exits with non-zero code", async () => {
    mockVfs.set("/project/node_modules", true); // Already installed
    mockVfs.set("/project/node_modules/vite", true);
    (mockRuntime.spawn as any).mockImplementation(async (command: string, args: string[]) => {
      if (command === "npm" && args[0] === "run") {
        return { exitCode: 1, stdout: "", stderr: "Rollup error", output: "Build failed" };
      }
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "export function parseAst() {}");

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    const result = await service.build();

    expect(result.success).toBe(false);
    expect(result.exitCode).toBe(1);
    expect(result.error).toContain("Build failed with exit code 1");
  });

  it("launches version commands without synchronizing project files or installing packages", async () => {
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    for (const command of ["node", "npm", "npx"]) await service.runCommand(command, ["--version"]);
    expect(mockRuntime.spawn).toHaveBeenCalledTimes(3);
    expect(mockRuntime.spawn).toHaveBeenCalledWith("npm", ["--version"], { cwd: "/" });
    expect(mockApi.readText).not.toHaveBeenCalled();
  });

  it("includes a directly requested Node script outside the frontend roots", async () => {
    mockPhpFs.delete("/workspace/package.json");
    mockPhpFs.set("/workspace/tools/check.mjs", "import './report.mjs';");
    mockPhpFs.set("/workspace/tools/report.mjs", "console.log('report');");
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    await service.runCommand("node", ["--trace-warnings", "tools/check.mjs"]);

    expect(mockVfs.has("/project/tools/check.mjs")).toBe(true);
    expect(mockVfs.has("/project/tools/report.mjs")).toBe(true);
    expect(mockRuntime.spawn).toHaveBeenCalledTimes(1);
    expect(mockRuntime.spawn).toHaveBeenCalledWith("node", ["--trace-warnings", "tools/check.mjs"], { cwd: "/project" });
  });

  it("retries checkpoint persistence after an install has already updated package.json", async () => {
    mockApi.persistOverlayNow = vi.fn()
      .mockResolvedValueOnce({ status: "failed", error: "quota" })
      .mockResolvedValueOnce({ status: "persisted" });
    vi.mocked(mockRuntime.spawn!).mockImplementation(async () => {
      const pkg = JSON.parse(mockVfs.get("/project/package.json"));
      pkg.dependencies = { dayjs: "^1.0.0" };
      mockVfs.set("/project/package.json", JSON.stringify(pkg));
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });
    const run = () => new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager)
      .runCommand("npm", ["install", "dayjs"]);

    await expect(run()).rejects.toThrow("Could not save package changes");
    await expect(run()).resolves.toMatchObject({ exitCode: 0 });
    expect(mockApi.persistOverlayNow).toHaveBeenCalledTimes(2);
  });

  it("does not reuse a partial installation as the complete dependency tree", async () => {
    vi.mocked(mockRuntime.spawn!).mockImplementation(async () => {
      mockVfs.set("/project/node_modules", true);
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    await expect(service.runCommand("npm", ["install", "--package-lock-only"])).rejects.toThrow("Lockfile-only");
    await service.runCommand("npm", ["install", "--omit=dev"]);
    await service.runCommand("npm", ["run", "test"]);
    expect(vi.mocked(mockRuntime.spawn!).mock.calls.filter(([, args]) => args?.[0] === "install").map(([, args]) => args))
      .toEqual([["install", "--omit=dev"], ["install"]]);
  });

  it("reuses installed dependencies across commands and refreshes them for an authored lockfile change", async () => {
    const lockPath = "/workspace/package-lock.json";
    mockPhpFs.set(lockPath, JSON.stringify({ name: "laravel-app", lockfileVersion: 3 }));
    (mockRuntime.spawn as any).mockImplementation(async (command: string, args: string[]) => {
      if (command === "npm" && args[0] === "install") mockVfs.set("/project/node_modules", true);
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });
    const run = () => new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager)
      .runCommand("npm", ["run", "test"]);
    const installs = () => vi.mocked(mockRuntime.spawn!).mock.calls.filter(([, args]) => args?.[0] === "install");

    await run();
    await run();
    expect(installs()).toHaveLength(1);
    const editedLock = JSON.stringify({ name: "laravel-app", lockfileVersion: 3, packages: {} });
    mockPhpFs.set(lockPath, editedLock);
    await run();
    expect(installs()).toHaveLength(2);
    expect(mockPhpFs.get(lockPath)).toBe(editedLock);
  });

  it("preparePackageLockForVivari transforms native toolchains to WASM and strips integrity/optionalDependencies", () => {
    const rawLock = JSON.stringify({
      name: "laravel-app",
      lockfileVersion: 3,
      packages: {
        "": { name: "laravel-app" },
        "node_modules/rollup": {
          version: "4.58.0",
          resolved: "https://registry.npmjs.org/rollup/-/rollup-4.58.0.tgz",
          integrity: "sha512-native-sha",
          optionalDependencies: {
            "@rollup/rollup-darwin-arm64": "4.58.0",
          },
        },
        "node_modules/@rollup/rollup-darwin-arm64": {
          version: "4.58.0",
          resolved: "https://registry.npmjs.org/@rollup/rollup-darwin-arm64/-/rollup-darwin-arm64-4.58.0.tgz",
        },
        "node_modules/esbuild": {
          version: "0.25.0",
          resolved: "https://registry.npmjs.org/esbuild/-/esbuild-0.25.0.tgz",
          integrity: "sha512-esbuild-sha",
        },
      },
      dependencies: {
        rollup: {
          version: "4.58.0",
          resolved: "https://registry.npmjs.org/rollup/-/rollup-4.58.0.tgz",
          integrity: "sha512-native-sha",
        },
      },
    });

    const adapted = preparePackageLockForVivari(rawLock);
    const parsed = JSON.parse(adapted);

    expect(parsed.packages["node_modules/rollup"].resolved).toBe(
      "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.58.0.tgz"
    );
    expect(parsed.packages["node_modules/rollup"].integrity).toBeUndefined();
    expect(parsed.packages["node_modules/rollup"].optionalDependencies).toBeUndefined();
    expect(parsed.packages["node_modules/@rollup/rollup-darwin-arm64"]).toBeUndefined();

    expect(parsed.packages["node_modules/esbuild"].resolved).toBe(
      "https://registry.npmjs.org/esbuild-wasm/-/esbuild-wasm-0.25.0.tgz"
    );
    expect(parsed.packages["node_modules/esbuild"].integrity).toBeUndefined();

    expect(parsed.dependencies.rollup.resolved).toBe(
      "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.58.0.tgz"
    );
    expect(parsed.dependencies.rollup.integrity).toBeUndefined();
  });

  it("preparePackageJsonForVivari adds WASM overrides and cleanPackageJsonFromVivari strips them cleanly", () => {
    const originalPkg = JSON.stringify({
      name: "laravel-app",
      devDependencies: {
        vite: "^7.0.7",
      },
    }, null, 2);

    const adapted = preparePackageJsonForVivari(originalPkg);
    const parsedAdapted = JSON.parse(adapted);
    expect(parsedAdapted.overrides.rollup).toBe("npm:@rollup/wasm-node@*");
    expect(parsedAdapted.overrides.esbuild).toBe("npm:esbuild-wasm@*");
    expect(parsedAdapted.overrides.lightningcss).toBe("npm:lightningcss-wasm@*");

    const cleaned = cleanPackageJsonFromVivari(adapted);
    const parsedCleaned = JSON.parse(cleaned);
    expect(parsedCleaned.overrides).toBeUndefined();
    expect(parsedCleaned.name).toBe("laravel-app");
    expect(parsedCleaned.devDependencies.vite).toBe("^7.0.7");
  });

  it("syncToNode adapts package.json with WASM overrides in VFS without altering workspace package.json", async () => {
    const originalPkg = JSON.stringify({
      name: "fresh-laravel",
      devDependencies: { vite: "^7.0.7" },
    });
    mockPhpFs.set("/workspace/package.json", originalPkg);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    // Check Vivari VFS received adapted package.json
    const vivariPkg = JSON.parse(mockVfs.get("/project/package.json"));
    expect(vivariPkg.overrides?.rollup).toBe("npm:@rollup/wasm-node@*");

    // Check PHP-WASM workspace package.json remains clean
    expect(mockPhpFs.get("/workspace/package.json")).toBe(originalPkg);
  });

  it("syncToNode adapts package-lock.json for Vivari without modifying workspace lockfile", async () => {
    const originalLock = JSON.stringify({
      packages: {
        "node_modules/rollup": {
          version: "4.58.0",
          resolved: "https://registry.npmjs.org/rollup/-/rollup-4.58.0.tgz",
          integrity: "sha512-native-sha",
        },
      },
    });
    mockPhpFs.set("/workspace/package-lock.json", originalLock);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    // Check Vivari VFS received adapted lockfile
    const vivariLock = JSON.parse(mockVfs.get("/project/package-lock.json"));
    expect(vivariLock.packages["node_modules/rollup"].resolved).toBe(
      "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.58.0.tgz"
    );
    expect(vivariLock.packages["node_modules/rollup"].integrity).toBeUndefined();

    // Check PHP-WASM workspace lockfile remains untouched
    expect(mockPhpFs.get("/workspace/package-lock.json")).toBe(originalLock);
  });

  it("syncToNode removes stale native rollup from /project/node_modules if isInstall is true", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/dist/native.js", "native binary loader");
    mockVfs.set(
      "/project/node_modules/rollup/package.json",
      JSON.stringify({ name: "rollup" })
    );

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode({ isInstall: true });

    // Stale native rollup must have been deleted before install
    expect(mockVfs.has("/project/node_modules/rollup")).toBe(false);
  });

  it("syncToNode removes stale /project/package-lock.json if workspace has no lockfile and isInstall is true", async () => {
    mockVfs.set("/project/package-lock.json", JSON.stringify({ name: "stale-lock" }));
    // /workspace/package-lock.json is absent in mockPhpFs

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode({ isInstall: true });

    expect(mockVfs.has("/project/package-lock.json")).toBe(false);
  });

  it("syncToNode preserves /var/cache/vv-fetch to prevent corrupting kernel fetchCache, while purging stale npm cache", async () => {
    mockVfs.set("/var/cache/vv-fetch/1-rollup-tarball", true);
    mockVfs.set("/var/cache/vv-fetch/2-axios-tarball", true);
    mockVfs.set("/home/user/.cache/npm/content-v2/native-pkg", true);
    mockVfs.set("/project/node_modules/@rollup/rollup-linux-x64-gnu/bin", true);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode({ isInstall: true });

    // /var/cache/vv-fetch entries MUST be preserved so kernel.fetchCache does not dangle
    expect(mockVfs.has("/var/cache/vv-fetch/1-rollup-tarball")).toBe(true);
    expect(mockVfs.has("/var/cache/vv-fetch/2-axios-tarball")).toBe(true);
    expect(mockVfs.has("/home/user/.cache/npm/content-v2/native-pkg")).toBe(false);
    expect(mockVfs.has("/project/node_modules/@rollup/rollup-linux-x64-gnu/bin")).toBe(false);
  });

  it("preparePackageJsonForVivari strips platform-specific native binaries", () => {
    const raw = JSON.stringify({
      dependencies: {
        vite: "^7.0.7",
      },
      optionalDependencies: {
        "@rollup/rollup-linux-x64-gnu": "4.9.5",
        "@tailwindcss/oxide-linux-x64-gnu": "^4.0.1",
        "lightningcss-linux-x64-gnu": "^1.29.1",
        fsevents: "~2.3.2",
      },
    });

    const adapted = JSON.parse(preparePackageJsonForVivari(raw));
    expect(adapted.overrides.rollup).toBe("npm:@rollup/wasm-node@*");
    expect(adapted.optionalDependencies["@rollup/rollup-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.optionalDependencies["@tailwindcss/oxide-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.optionalDependencies["lightningcss-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.optionalDependencies.fsevents).toBe("~2.3.2");
  });

  it("preparePackageLockForVivari strips platform-specific native binaries from packages and deps", () => {
    const raw = JSON.stringify({
      packages: {
        "": {
          optionalDependencies: {
            "@rollup/rollup-linux-x64-gnu": "4.9.5",
            fsevents: "~2.3.2",
          },
        },
        "node_modules/rollup": {
          version: "4.34.8",
          resolved: "https://registry.npmjs.org/rollup/-/rollup-4.34.8.tgz",
          optionalDependencies: {
            "@rollup/rollup-linux-x64-gnu": "4.34.8",
          },
        },
        "node_modules/@rollup/rollup-linux-x64-gnu": {
          version: "4.34.8",
        },
      },
      dependencies: {
        rollup: {
          version: "4.34.8",
        },
        "@rollup/rollup-linux-x64-gnu": {
          version: "4.34.8",
        },
      },
    });

    const adapted = JSON.parse(preparePackageLockForVivari(raw));
    expect(adapted.packages[""].optionalDependencies["@rollup/rollup-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.packages[""].optionalDependencies.fsevents).toBe("~2.3.2");
    expect(adapted.packages["node_modules/rollup"].name).toBe("@rollup/wasm-node");
    expect(adapted.packages["node_modules/rollup"].resolved).toBe(
      "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.34.8.tgz"
    );
    expect(adapted.packages["node_modules/@rollup/rollup-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.dependencies["@rollup/rollup-linux-x64-gnu"]).toBeUndefined();
    expect(adapted.dependencies.rollup.version).toBe("npm:@rollup/wasm-node@4.34.8");
  });

  it("cleanPackageLockFromVivari restores native lockfile structure without WASM overrides", () => {
    const adaptedLock = JSON.stringify({
      packages: {
        "": {
          overrides: {
            rollup: "npm:@rollup/wasm-node@*",
          },
        },
        "node_modules/rollup": {
          name: "@rollup/wasm-node",
          version: "4.58.0",
          resolved: "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.58.0.tgz",
        },
      },
      dependencies: {
        rollup: {
          version: "npm:@rollup/wasm-node@4.58.0",
          resolved: "https://registry.npmjs.org/@rollup/wasm-node/-/wasm-node-4.58.0.tgz",
        },
      },
    });

    const cleaned = cleanPackageLockFromVivari(adaptedLock);
    const parsed = JSON.parse(cleaned);

    expect(parsed.packages[""].overrides).toBeUndefined();
    expect(parsed.packages["node_modules/rollup"].name).toBeUndefined();
    expect(parsed.packages["node_modules/rollup"].resolved).toBe(
      "https://registry.npmjs.org/rollup/-/rollup-4.58.0.tgz"
    );
    expect(parsed.dependencies.rollup.version).toBe("4.58.0");
    expect(parsed.dependencies.rollup.resolved).toBe(
      "https://registry.npmjs.org/rollup/-/rollup-4.58.0.tgz"
    );
  });

  it("syncToNode without isInstall does NOT delete packages from /project/node_modules", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/dist/native.js", "native binary loader");
    mockVfs.set(
      "/project/node_modules/rollup/package.json",
      JSON.stringify({ name: "rollup" })
    );

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode(); // default / build call

    // Must NOT be deleted right before build
    expect(mockVfs.has("/project/node_modules/rollup")).toBe(true);
  });

  it("syncFromNode with requireManifest: false returns cleanly without error when manifest is missing", async () => {
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    const result = await service.syncFromNode({ requireManifest: false });

    expect(result.manifestCopied).toBe(false);
    expect(result.copiedAssets).toEqual([]);
  });

  it("syncFromNode does not overwrite workspace package-lock.json with runtime-adapted lockfile", async () => {
    const originalWorkspaceLock = JSON.stringify({ name: "clean-host-lock" });
    mockPhpFs.set("/workspace/package-lock.json", originalWorkspaceLock);
    mockVfs.set(
      "/project/package-lock.json",
      JSON.stringify({ name: "vivari-adapted-lock" })
    );

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    const result = await service.syncFromNode({ requireManifest: false });

    expect(result.packageLockUpdated).toBe(false);
    expect(mockPhpFs.get("/workspace/package-lock.json")).toBe(originalWorkspaceLock);
  });

  it("syncToNode preserves valid @rollup/wasm-node installation and does NOT delete it", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node", version: "4.58.0" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "export function parseAst() {}");
    mockVfs.set("/project/node_modules/rollup/dist/wasm-node/bindings_wasm_bg.wasm", new Uint8Array([0, 97, 115, 109]));

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    // Valid WASM rollup must NOT be deleted
    expect(mockVfs.has("/project/node_modules/rollup")).toBe(true);
    expect(mockVfs.has("/project/node_modules/rollup/package.json")).toBe(true);
    expect(mockVfs.has("/project/node_modules/rollup/dist/parseAst.js")).toBe(true);
  });

  it("inspectRollupStage accurately inspects Rollup existence, package identity, and directory entries", async () => {
    const fs = mockRuntime.getFs!();
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node", version: "4.58.0" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "parseAst code");
    mockVfs.set("/project/node_modules/vite/package.json", JSON.stringify({ name: "vite", version: "7.0.7" }));

    const logs: string[] = [];
    const report = await inspectRollupStage(2, "Immediately after npm finishes", fs, (line) => logs.push(line));

    expect(report.stage).toBe(2);
    expect(report.rollupDirExists).toBe(true);
    expect(report.rollupPackageJsonExists).toBe(true);
    expect(report.rollupParseAstExists).toBe(true);
    expect(report.vitePackageJsonExists).toBe(true);
    expect(report.rollupPackageName).toBe("@rollup/wasm-node");
    expect(report.rollupPackageVersion).toBe("4.58.0");
    expect(logs.length).toBe(1);
    expect(logs[0]).toContain("@rollup/wasm-node@4.58.0");
  });

  it("verifyRollupInstallation validates complete files and node require.resolve", async () => {
    const fs = mockRuntime.getFs!();
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "content");

    (mockRuntime.spawn as any).mockImplementation(async (cmd: string, args: string[]) => {
      if (cmd === "node" && args[1]?.includes("require.resolve")) {
        return { exitCode: 0, stdout: "/project/node_modules/rollup/dist/parseAst.js\n", stderr: "", output: "" };
      }
      return { exitCode: 0, stdout: "", stderr: "", output: "" };
    });

    const check = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, fs);
    expect(check.valid).toBe(true);
  });

  it("verifyRollupInstallation reports error if package.json or parseAst.js is missing", async () => {
    const fs = mockRuntime.getFs!();
    // No package.json
    const check1 = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, fs);
    expect(check1.valid).toBe(false);
    expect(check1.error).toContain("package.json is missing");

    // Has package.json but missing parseAst.js
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    const check2 = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, fs);
    expect(check2.valid).toBe(false);
    expect(check2.error).toContain("parseAst.js is missing");
  });

  it("extractFrontendReferences extracts @import, @source, url, and import references", () => {
    const css = `
      @import "tailwindcss";
      @import "../../../../vendor/filament/filament/resources/css/theme.css";
      @source '../../../../app/Filament/**/*';
      @source '../../../../resources/views/filament/**/*';
      .icon { background: url('../images/icon.svg'); }
      @import './local.css' layer(base);
    `;
    const refs = extractFrontendReferences(css);
    expect(refs).toContain("tailwindcss");
    expect(refs).toContain("../../../../vendor/filament/filament/resources/css/theme.css");
    expect(refs).toContain("../../../../app/Filament/**/*");
    expect(refs).toContain("../../../../resources/views/filament/**/*");
    expect(refs).toContain("../images/icon.svg");
    expect(refs).toContain("./local.css");
  });

  it("resolveReferencePath resolves relative and vendor paths correctly", () => {
    const from = "/workspace/resources/css/filament/admin/theme.css";

    expect(
      resolveReferencePath("../../../../vendor/filament/filament/resources/css/theme.css", from)
    ).toBe("/workspace/vendor/filament/filament/resources/css/theme.css");

    expect(
      resolveReferencePath("./sub.css", from)
    ).toBe("/workspace/resources/css/filament/admin/sub.css");

    expect(
      resolveReferencePath("../../../../app/Filament/**/*", from)
    ).toBe("/workspace/app/Filament/**/*");

    expect(
      resolveReferencePath("vendor/filament/support/dist/index.css", from)
    ).toBe("/workspace/vendor/filament/support/dist/index.css");

    // Bare npm package should return null
    expect(resolveReferencePath("tailwindcss", from)).toBeNull();
  });

  it("syncToNode synchronizes vendor CSS referenced via nested @import in resources CSS", async () => {
    // 1. Setup Filament theme and its full nested import tree
    mockPhpFs.set(
      "/workspace/resources/css/filament/admin/theme.css",
      `@import "tailwindcss";\n@import "../../../../vendor/filament/filament/resources/css/theme.css";`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/css/theme.css",
      `@import 'tailwindcss' source(none);\n@import './index.css';`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/css/index.css",
      `@import '../../../support/resources/css/index.css';\n@import './components/header.css';`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/css/components/header.css",
      `.header { display: flex; }`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/support/resources/css/index.css",
      `@import './components/avatar.css';\n@import '../../dist/index.css';`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/support/resources/css/components/avatar.css",
      `.avatar { border-radius: 50%; }`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/support/dist/index.css",
      `.support-dist { color: green; }`
    );

    (mockApi.allFiles as any).mockResolvedValue([
      "/workspace/package.json",
      "/workspace/vite.config.js",
      "/workspace/resources/css/app.css",
      "/workspace/resources/css/filament/admin/theme.css",
      "/workspace/resources/js/app.js",
    ]);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    // Confirm that the entire nested chain of vendor files was discovered and copied to /project
    expect(mockVfs.has("/project/resources/css/filament/admin/theme.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/filament/resources/css/theme.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/filament/resources/css/index.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/filament/resources/css/components/header.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/support/resources/css/index.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/support/resources/css/components/avatar.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/support/dist/index.css")).toBe(true);
  });

  it("syncToNode synchronizes Tailwind @source globs and app files into Vivari", async () => {
    mockPhpFs.set(
      "/workspace/resources/css/filament/admin/theme.css",
      `@source '../../../../app/Filament/**/*';\n@source '../../../../resources/views/filament/**/*';`
    );
    mockPhpFs.set("/workspace/app/Filament/Resources/UserResource.php", "<?php class UserResource {}");
    mockPhpFs.set("/workspace/resources/views/filament/pages/settings.blade.php", "<div>Settings</div>");

    (mockApi.allFiles as any).mockResolvedValue([
      "/workspace/package.json",
      "/workspace/vite.config.js",
      "/workspace/resources/css/filament/admin/theme.css",
      "/workspace/app/Filament/Resources/UserResource.php",
      "/workspace/resources/views/filament/pages/settings.blade.php",
    ]);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    expect(mockVfs.has("/project/app/Filament/Resources/UserResource.php")).toBe(true);
    expect(mockVfs.has("/project/resources/views/filament/pages/settings.blade.php")).toBe(true);
  });

  it("syncToNode synchronizes font and image assets referenced via url()", async () => {
    mockPhpFs.set(
      "/workspace/resources/css/app.css",
      `@font-face { src: url('../../vendor/filament/support/resources/fonts/custom.woff2'); }`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/support/resources/fonts/custom.woff2",
      new Uint8Array([0x00, 0x01, 0x00, 0x00])
    );

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    expect(mockVfs.has("/project/vendor/filament/support/resources/fonts/custom.woff2")).toBe(true);
  });

  it("syncToNode incremental caching skips rewriting unchanged files on subsequent runs", async () => {
    mockPhpFs.set(
      "/workspace/resources/css/filament/admin/theme.css",
      `@import "../../../../vendor/filament/filament/resources/css/theme.css";`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/css/theme.css",
      `/* theme */`
    );

    const fs = mockRuntime.getFs!();
    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);

    // First run: writes files
    await service.syncToNode();
    expect(mockVfs.has("/project/vendor/filament/filament/resources/css/theme.css")).toBe(true);

    const writeFileSpy = vi.spyOn(fs, "writeFile");

    // Second run: no changes
    await service.syncToNode();

    // The unchanged vendor theme file should NOT have been re-written
    const vendorThemeWrites = writeFileSpy.mock.calls.filter(
      (c) => c[0] === "/project/vendor/filament/filament/resources/css/theme.css"
    );
    expect(vendorThemeWrites.length).toBe(0);
  });

  it("syncToNode synchronizes package assets discovered via listVendorFrontendFiles", async () => {
    mockPhpFs.set(
      "/workspace/resources/css/filament/admin/theme.css",
      `@import "../../../../vendor/filament/filament/resources/css/theme.css";`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/css/theme.css",
      `/* theme */`
    );
    mockPhpFs.set(
      "/workspace/vendor/filament/filament/resources/views/components/logo.blade.php",
      `<span>Logo</span>`
    );

    mockApi.listVendorFrontendFiles = vi.fn(async () => [
      "/workspace/vendor/filament/filament/resources/css/theme.css",
      "/workspace/vendor/filament/filament/resources/views/components/logo.blade.php",
    ]);

    const service = new ProjectSyncService(mockApi as PlaygroundApi, mockRuntime as NodeRuntimeManager);
    await service.syncToNode();

    expect(mockVfs.has("/project/vendor/filament/filament/resources/css/theme.css")).toBe(true);
    expect(mockVfs.has("/project/vendor/filament/filament/resources/views/components/logo.blade.php")).toBe(true);
  });

  describe("Tailwind v4 Oxide Shim & Package.json Sanitization", () => {
    it("preparePackageJsonForVivari strips php artisan commands from build scripts", () => {
      const originalPkg = JSON.stringify({
        name: "filament-app",
        scripts: {
          dev: "vite",
          build: "vite build && php artisan filament:assets",
          other: "php artisan optimize && vite build",
        },
        dependencies: {
          "@tailwindcss/vite": "^4.0.0",
        },
      });

      const prepared = preparePackageJsonForVivari(originalPkg);
      const parsed = JSON.parse(prepared);

      expect(parsed.scripts.dev).toBe("vite");
      expect(parsed.scripts.build).toBe("vite build");
      expect(parsed.scripts.other).toBe("vite build");
      expect(parsed.__original_scripts).toEqual({
        dev: "vite",
        build: "vite build && php artisan filament:assets",
        other: "php artisan optimize && vite build",
      });
    });

    it("cleanPackageJsonFromVivari restores original scripts", () => {
      const originalPkg = JSON.stringify({
        name: "filament-app",
        scripts: {
          build: "vite build && php artisan filament:assets",
        },
      });

      const prepared = preparePackageJsonForVivari(originalPkg);
      const cleaned = cleanPackageJsonFromVivari(prepared);
      const parsed = JSON.parse(cleaned);

      expect(parsed.scripts.build).toBe("vite build && php artisan filament:assets");
      expect(parsed.__original_scripts).toBeUndefined();
    });

    it("ensureTailwindOxideShim installs JS Scanner fallback when @tailwindcss/vite is present", async () => {
      const fs = mockRuntime.getFs!();
      // Simulate node_modules containing @tailwindcss/vite
      mockVfs.set("/project/node_modules/@tailwindcss/vite/package.json", "{}");

      const injected = await ensureTailwindOxideShim(fs);
      expect(injected).toBe(true);

      expect(mockVfs.has("/project/node_modules/@tailwindcss/oxide/package.json")).toBe(true);
      expect(mockVfs.has("/project/node_modules/@tailwindcss/oxide/index.js")).toBe(true);

      const indexJs = mockVfs.get("/project/node_modules/@tailwindcss/oxide/index.js");
      expect(indexJs).toContain("class Scanner");
      expect(indexJs).toContain("scanFiles");
      expect(indexJs).toContain("getCandidatesWithPositions");
    });

    it("ensureTailwindOxideShim skips when tailwind is not present", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.clear();

      const injected = await ensureTailwindOxideShim(fs);
      expect(injected).toBe(false);
      expect(mockVfs.has("/project/node_modules/@tailwindcss/oxide/index.js")).toBe(false);
    });

    it("ensureViteCompatibilityShim maps require in exports to ./dist/node/index.js and exposes createIdResolver in index.cjs", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.set(
        "/project/node_modules/vite/package.json",
        JSON.stringify({
          name: "vite",
          version: "6.4.3",
          exports: {
            ".": {
              "module-sync": "./dist/node/index.js",
              import: "./dist/node/index.js",
              require: "./index.cjs",
            },
          },
        })
      );
      mockVfs.set(
        "/project/node_modules/vite/index.cjs",
        `
const disallowedVariables = [
  'createIdResolver',
  'DevEnvironment'
];
module.exports = {};
`
      );

      const patched = await ensureViteCompatibilityShim(fs);
      expect(patched).toBe(true);

      const updatedPkg = JSON.parse(mockVfs.get("/project/node_modules/vite/package.json"));
      expect(updatedPkg.exports["."].require).toBe("./dist/node/index.js");

      const updatedCjs = mockVfs.get("/project/node_modules/vite/index.cjs");
      expect(updatedCjs).toContain("// 'createIdResolver',");
      expect(updatedCjs).toContain("module.exports.createIdResolver = function");
      expect(updatedCjs).toContain("module.exports.isCSSRequest = function");
    });

    it("ensureViteCompatibilityShim returns false when vite is not in node_modules", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.clear();

      const patched = await ensureViteCompatibilityShim(fs);
      expect(patched).toBe(false);
    });

    it("ensureTailwindOxideShim enables official WASI engine when wasm binary exists in @tailwindcss/oxide", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.set("/project/node_modules/@tailwindcss/oxide/package.json", "{}");
      mockVfs.set("/project/node_modules/@tailwindcss/oxide/tailwindcss-oxide.wasm32-wasi.wasm", "wasm-binary-content");

      const injected = await ensureTailwindOxideShim(fs);
      expect(injected).toBe(true);

      const indexJs = mockVfs.get("/project/node_modules/@tailwindcss/oxide/index.js");
      expect(indexJs).toContain("require('./tailwindcss-oxide.wasi.cjs')");
    });

    it("ensureTailwindOxideShim forwards @tailwindcss/oxide to installed @tailwindcss/oxide-wasm32-wasi", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.set("/project/node_modules/@tailwindcss/oxide/package.json", "{}");
      mockVfs.set("/project/node_modules/@tailwindcss/oxide-wasm32-wasi/tailwindcss-oxide.wasm32-wasi.wasm", "wasm-binary-content");

      const injected = await ensureTailwindOxideShim(fs);
      expect(injected).toBe(true);

      const indexJs = mockVfs.get("/project/node_modules/@tailwindcss/oxide/index.js");
      expect(indexJs).toContain("require('@tailwindcss/oxide-wasm32-wasi')");
    });

    it("ensureTailwindOxideShim unconditionally rewrites pre-existing package.json containing wasi entrypoints to index.js", async () => {
      const fs = mockRuntime.getFs!();
      // Simulate npm having installed @tailwindcss/oxide-wasm32-wasi with wasi entrypoints in package.json
      mockVfs.set(
        "/project/node_modules/@tailwindcss/oxide/package.json",
        JSON.stringify({
          name: "@tailwindcss/oxide-wasm32-wasi",
          main: "tailwindcss-oxide.wasi.cjs",
          browser: "tailwindcss-oxide.wasi-browser.js",
        })
      );
      mockVfs.set("/project/node_modules/@tailwindcss/oxide/tailwindcss-oxide.wasm32-wasi.wasm", "wasm-binary-content");

      const injected = await ensureTailwindOxideShim(fs);
      expect(injected).toBe(true);

      const pkgJson = JSON.parse(mockVfs.get("/project/node_modules/@tailwindcss/oxide/package.json"));
      expect(pkgJson.main).toBe("index.js");
      expect(pkgJson.browser).toBe("index.js");
      expect(pkgJson.module).toBe("index.js");
      expect(pkgJson.exports["."].import).toBe("./index.js");
      expect(pkgJson.exports["."].require).toBe("./index.js");

      // Verify forwarders for direct requires of wasi files
      expect(mockVfs.get("/project/node_modules/@tailwindcss/oxide/tailwindcss-oxide.wasi.cjs")).toContain(
        "module.exports = require('./index.js')"
      );
      expect(mockVfs.get("/project/node_modules/@tailwindcss/oxide/tailwindcss-oxide.wasi-browser.js")).toContain(
        "module.exports = require('./index.js')"
      );
    });

    it("ensureLightningCssCompatibility writes napi-wasm and nested fallbacks", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.set("/project/node_modules/lightningcss/package.json", JSON.stringify({ name: "lightningcss" }));

      const success = await ensureLightningCssCompatibility(fs);
      expect(success).toBe(true);

      expect(mockVfs.has("/project/node_modules/napi-wasm/package.json")).toBe(true);
      expect(mockVfs.has("/project/node_modules/napi-wasm/index.js")).toBe(true);
      expect(mockVfs.has("/project/node_modules/napi-wasm/index.mjs")).toBe(true);

      expect(mockVfs.has("/project/node_modules/lightningcss/node_modules/napi-wasm/index.js")).toBe(true);
    });

    it("ensureLightningCssCompatibility forwards lightningcss to lightningcss-wasm if wasm binary missing in lightningcss", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.set("/project/node_modules/lightningcss/package.json", JSON.stringify({ name: "lightningcss", main: "node/index.js" }));
      mockVfs.set("/project/node_modules/lightningcss-wasm/package.json", JSON.stringify({ name: "lightningcss-wasm" }));

      const success = await ensureLightningCssCompatibility(fs);
      expect(success).toBe(true);

      const pkg = JSON.parse(mockVfs.get("/project/node_modules/lightningcss/package.json"));
      expect(pkg.main).toBe("index.js");
      const indexJs = mockVfs.get("/project/node_modules/lightningcss/index.js");
      expect(indexJs).toContain("require('lightningcss-wasm')");
    });

    it("ensureLightningCssCompatibility returns false when neither lightningcss nor vite nor tailwind is present", async () => {
      const fs = mockRuntime.getFs!();
      mockVfs.clear();

      const success = await ensureLightningCssCompatibility(fs);
      expect(success).toBe(false);
    });

    it("preparePackageLockForVivari and cleanPackageLockFromVivari handle @tailwindcss/oxide and lightningcss correctly", () => {
      const rawLock = JSON.stringify({
        name: "tailwind-app",
        lockfileVersion: 3,
        packages: {
          "": { name: "tailwind-app" },
          "node_modules/@tailwindcss/oxide": {
            version: "4.1.18",
            resolved: "https://registry.npmjs.org/@tailwindcss/oxide/-/oxide-4.1.18.tgz",
            integrity: "sha512-native-oxide",
            optionalDependencies: {
              "@tailwindcss/oxide-linux-x64-gnu": "4.1.18",
              "@tailwindcss/oxide-wasm32-wasi": "4.1.18",
            },
          },
          "node_modules/@tailwindcss/oxide-linux-x64-gnu": {
            version: "4.1.18",
            resolved: "https://registry.npmjs.org/@tailwindcss/oxide-linux-x64-gnu/-/oxide-linux-x64-gnu-4.1.18.tgz",
          },
          "node_modules/@tailwindcss/oxide-wasm32-wasi": {
            version: "4.1.18",
            resolved: "https://registry.npmjs.org/@tailwindcss/oxide-wasm32-wasi/-/oxide-wasm32-wasi-4.1.18.tgz",
            cpu: ["wasm32"],
            os: ["wasi"],
          },
          "node_modules/lightningcss": {
            version: "1.30.2",
            resolved: "https://registry.npmjs.org/lightningcss/-/lightningcss-1.30.2.tgz",
            integrity: "sha512-native-lightning",
          },
          "node_modules/@lightningcss/linux-x64-gnu": {
            version: "1.30.2",
            resolved: "https://registry.npmjs.org/@lightningcss/linux-x64-gnu/-/lightningcss-linux-x64-gnu-1.30.2.tgz",
          },
          "node_modules/lightningcss-wasm": {
            version: "1.30.2",
            resolved: "https://registry.npmjs.org/lightningcss-wasm/-/lightningcss-wasm-1.30.2.tgz",
          },
        },
        dependencies: {
          "@tailwindcss/oxide": {
            version: "4.1.18",
            resolved: "https://registry.npmjs.org/@tailwindcss/oxide/-/oxide-4.1.18.tgz",
          },
          lightningcss: {
            version: "1.30.2",
            resolved: "https://registry.npmjs.org/lightningcss/-/lightningcss-1.30.2.tgz",
          },
        },
      });

      const prepared = preparePackageLockForVivari(rawLock);
      const parsedPrepared = JSON.parse(prepared);

      // Verify overrides in root
      expect(parsedPrepared.packages[""].overrides["@tailwindcss/oxide"]).toBe("npm:@tailwindcss/oxide-wasm32-wasi@*");
      expect(parsedPrepared.packages[""].overrides["lightningcss"]).toBe("npm:lightningcss-wasm@*");
      expect(parsedPrepared.packages[""].overrides["napi-wasm"]).toBe("^1.1.3");

      // Verify @tailwindcss/oxide is transformed to oxide-wasm32-wasi
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide"].resolved).toBe(
        "https://registry.npmjs.org/@tailwindcss/oxide-wasm32-wasi/-/oxide-wasm32-wasi-4.1.18.tgz"
      );
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide"].integrity).toBeUndefined();

      // Verify @tailwindcss/oxide-wasm32-wasi and lightningcss-wasm are NOT pruned
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide-wasm32-wasi"]).toBeDefined();
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide-wasm32-wasi"].cpu).toBeUndefined();
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide-wasm32-wasi"].os).toBeUndefined();
      expect(parsedPrepared.packages["node_modules/lightningcss-wasm"]).toBeDefined();

      // Verify native packages ARE pruned
      expect(parsedPrepared.packages["node_modules/@tailwindcss/oxide-linux-x64-gnu"]).toBeUndefined();
      expect(parsedPrepared.packages["node_modules/@lightningcss/linux-x64-gnu"]).toBeUndefined();

      // Verify napi-wasm package is added to lock packages
      expect(parsedPrepared.packages["node_modules/napi-wasm"]).toBeDefined();

      // Now verify cleanPackageLockFromVivari cleans it back
      const cleaned = cleanPackageLockFromVivari(prepared);
      const parsedCleaned = JSON.parse(cleaned);

      expect(parsedCleaned.packages[""].overrides).toBeUndefined();
      expect(parsedCleaned.packages["node_modules/@tailwindcss/oxide"].name).toBeUndefined();
      expect(parsedCleaned.packages["node_modules/@tailwindcss/oxide"].resolved).toBe(
        "https://registry.npmjs.org/@tailwindcss/oxide/-/oxide-4.1.18.tgz"
      );
      expect(parsedCleaned.packages["node_modules/lightningcss"].resolved).toBe(
        "https://registry.npmjs.org/lightningcss/-/lightningcss-1.30.2.tgz"
      );
    });

    it("TAILWIND_OXIDE_JS_SCANNER extracts candidates correctly from content", () => {
      // Create a test scanner via Function evaluation
      const scannerModule = { exports: {} as any };
      const runFn = new Function("module", "exports", "require", TAILWIND_OXIDE_JS_SCANNER);
      runFn(scannerModule, scannerModule.exports, require);

      const Scanner = scannerModule.exports.Scanner;
      const scanner = new Scanner();

      const sampleBlade = `
        <div class="flex items-center justify-between p-4 bg-blue-500 hover:bg-blue-600 text-white rounded-lg shadow-md">
          <span class="font-bold text-sm">Laravel Playground</span>
        </div>
      `;

      const candidates = scanner.scanFiles([{ content: sampleBlade }]);
      expect(candidates).toContain("flex");
      expect(candidates).toContain("items-center");
      expect(candidates).toContain("justify-between");
      expect(candidates).toContain("p-4");
      expect(candidates).toContain("bg-blue-500");
      expect(candidates).toContain("hover:bg-blue-600");
      expect(candidates).toContain("text-white");
      expect(candidates).toContain("rounded-lg");
      expect(candidates).toContain("shadow-md");
      expect(candidates).toContain("font-bold");
      expect(candidates).toContain("text-sm");
    });
  });
});

