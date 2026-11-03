import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  inspectRollupStage,
  isStaleNativePackage,
  verifyRollupInstallation,
} from "./rollupDiagnostics";
import type { NodeRuntimeManager } from "./nodeRuntime";

describe("Rollup Diagnostics & Verification", () => {
  let mockVfs: Map<string, any>;
  let mockFs: any;
  let mockRuntime: Partial<NodeRuntimeManager>;

  beforeEach(() => {
    mockVfs = new Map();
    mockFs = {
      exists: vi.fn(async (path: string) => {
        if (mockVfs.has(path)) return true;
        const prefix = path.endsWith("/") ? path : path + "/";
        return Array.from(mockVfs.keys()).some((k) => k.startsWith(prefix));
      }),
      readFile: vi.fn(async (path: string) => {
        if (!mockVfs.has(path)) throw new Error(`File not found: ${path}`);
        return mockVfs.get(path);
      }),
      readdir: vi.fn(async (path: string) => {
        const prefix = path.endsWith("/") ? path : path + "/";
        const keys = Array.from(mockVfs.keys())
          .filter((k) => k.startsWith(prefix))
          .map((k) => k.slice(prefix.length).split("/")[0]);
        return Array.from(new Set(keys));
      }),
      rm: vi.fn(async (path: string) => {
        mockVfs.delete(path);
      }),
    };

    mockRuntime = {
      spawn: vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "", output: "" })),
    };
  });

  it("Stage 1: accurately records clean state before npm install", async () => {
    const report = await inspectRollupStage(1, "Before npm install", mockFs);
    expect(report.stage).toBe(1);
    expect(report.rollupDirExists).toBe(false);
    expect(report.rollupPackageJsonExists).toBe(false);
    expect(report.rollupParseAstExists).toBe(false);
    expect(report.vitePackageJsonExists).toBe(false);
  });

  it("Stage 2: captures installed @rollup/wasm-node before any synchronization", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set(
      "/project/node_modules/rollup/package.json",
      JSON.stringify({ name: "@rollup/wasm-node", version: "4.58.0" })
    );
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "parseAst code");
    mockVfs.set("/project/node_modules/vite/package.json", JSON.stringify({ name: "vite" }));

    const report = await inspectRollupStage(2, "Immediately after npm finishes (before sync)", mockFs);
    expect(report.stage).toBe(2);
    expect(report.rollupDirExists).toBe(true);
    expect(report.rollupPackageJsonExists).toBe(true);
    expect(report.rollupPackageName).toBe("@rollup/wasm-node");
    expect(report.rollupPackageVersion).toBe("4.58.0");
    expect(report.rollupParseAstExists).toBe(true);
    expect(report.vitePackageJsonExists).toBe(true);
  });

  it("Stage 3: verifies Rollup files survive workspace synchronization", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set(
      "/project/node_modules/rollup/package.json",
      JSON.stringify({ name: "@rollup/wasm-node", version: "4.58.0" })
    );
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "parseAst code");

    const report = await inspectRollupStage(3, "After syncing Vivari files back to workspace", mockFs);
    expect(report.stage).toBe(3);
    expect(report.rollupPackageJsonExists).toBe(true);
    expect(report.rollupParseAstExists).toBe(true);
  });

  it("Stage 4 & 5: verifies Rollup files survive syncToNode and remain intact for build", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set(
      "/project/node_modules/rollup/package.json",
      JSON.stringify({ name: "@rollup/wasm-node", version: "4.58.0" })
    );
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "parseAst code");
    mockVfs.set("/project/node_modules/vite/package.json", JSON.stringify({ name: "vite" }));

    const stage4 = await inspectRollupStage(4, "After syncing workspace files into Vivari for next command", mockFs);
    expect(stage4.rollupPackageJsonExists).toBe(true);

    const stage5 = await inspectRollupStage(5, "Immediately before executing npm run build", mockFs);
    expect(stage5.rollupPackageJsonExists).toBe(true);
    expect(stage5.rollupParseAstExists).toBe(true);
  });

  it("isStaleNativePackage correctly discriminates native Rollup vs @rollup/wasm-node", async () => {
    // 1. Valid WASM package
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    expect(await isStaleNativePackage("rollup", mockFs)).toBe(false);

    // 2. Stale native package
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "rollup" }));
    expect(await isStaleNativePackage("rollup", mockFs)).toBe(true);

    // 3. Incomplete package (directory exists but package.json missing)
    mockVfs.delete("/project/node_modules/rollup/package.json");
    expect(await isStaleNativePackage("rollup", mockFs)).toBe(true);
  });

  it("verifyRollupInstallation catches missing package.json and aborts with error", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    // package.json is missing!
    const check = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, mockFs);
    expect(check.valid).toBe(false);
    expect(check.error).toContain("package.json is missing");
  });

  it("verifyRollupInstallation catches missing parseAst.js and aborts with error", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    // parseAst.js is missing!
    const check = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, mockFs);
    expect(check.valid).toBe(false);
    expect(check.error).toContain("dist/parseAst.js is missing");
  });

  it("verifyRollupInstallation catches node require.resolve failure", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "@rollup/wasm-node" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "code");

    (mockRuntime.spawn as any).mockImplementation(async () => {
      return { exitCode: 1, stderr: "Cannot find module 'rollup/parseAst'", output: "Error" };
    });

    const check = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, mockFs);
    expect(check.valid).toBe(false);
    expect(check.error).toContain("require.resolve('rollup/parseAst') failed with exit code 1");
  });

  it("verifyRollupInstallation catches native binary Rollup and aborts with error", async () => {
    mockVfs.set("/project/node_modules/rollup", true);
    mockVfs.set("/project/node_modules/rollup/package.json", JSON.stringify({ name: "rollup" }));
    mockVfs.set("/project/node_modules/rollup/dist/parseAst.js", "code");

    const check = await verifyRollupInstallation(mockRuntime as NodeRuntimeManager, mockFs);
    expect(check.valid).toBe(false);
    expect(check.error).toContain("Native Rollup binary installed instead of @rollup/wasm-node");
  });
});
