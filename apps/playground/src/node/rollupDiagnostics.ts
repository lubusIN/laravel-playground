import type { NodeRuntimeManager } from "./nodeRuntime";

export interface RollupStageInspection {
  stage: number;
  stageName: string;
  rollupDirExists: boolean;
  rollupPackageJsonExists: boolean;
  rollupParseAstExists: boolean;
  vitePackageJsonExists: boolean;
  rollupPackageName: string | null;
  rollupPackageVersion: string | null;
  rollupDirEntries: string[];
}

/**
 * Inspect Rollup installation state at critical lifecycle stages.
 */
export async function inspectRollupStage(
  stage: number,
  stageName: string,
  fs: any,
  logFn?: (msg: string) => void
): Promise<RollupStageInspection> {
  const rollupDirExists = await fs.exists("/project/node_modules/rollup").catch(() => false);
  const rollupPackageJsonExists = await fs.exists("/project/node_modules/rollup/package.json").catch(() => false);
  const rollupParseAstExists = await fs.exists("/project/node_modules/rollup/dist/parseAst.js").catch(() => false);
  const vitePackageJsonExists = await fs.exists("/project/node_modules/vite/package.json").catch(() => false);

  let rollupPackageName: string | null = null;
  let rollupPackageVersion: string | null = null;
  if (rollupPackageJsonExists) {
    try {
      const text = await fs.readFile("/project/node_modules/rollup/package.json", "utf-8");
      const parsed = JSON.parse(text);
      rollupPackageName = parsed.name || null;
      rollupPackageVersion = parsed.version || null;
    } catch (e: any) {
      rollupPackageName = `[Error parsing: ${e?.message}]`;
    }
  }

  let rollupDirEntries: string[] = [];
  if (rollupDirExists) {
    try {
      rollupDirEntries = await fs.readdir("/project/node_modules/rollup");
    } catch (e: any) {
      rollupDirEntries = [`[Error reading dir: ${e?.message}]`];
    }
  }

  const inspection: RollupStageInspection = {
    stage,
    stageName,
    rollupDirExists,
    rollupPackageJsonExists,
    rollupParseAstExists,
    vitePackageJsonExists,
    rollupPackageName,
    rollupPackageVersion,
    rollupDirEntries,
  };

  const idStr = rollupPackageName ? `${rollupPackageName}@${rollupPackageVersion || "unknown"}` : "none";
  const entriesStr = rollupDirEntries.length > 0 ? rollupDirEntries.join(", ") : "empty";
  const line = `[diagnostic:stage-${stage}] ${stageName} -> rollupDir=${rollupDirExists}, pkgJson=${rollupPackageJsonExists} (${idStr}), parseAst=${rollupParseAstExists}, vitePkg=${vitePackageJsonExists}, entries=[${entriesStr}]`;

  console.log(line);
  if (logFn) {
    logFn(line);
  }

  return inspection;
}

/**
 * Verify whether an installed package is a stale or corrupted native build that must be cleaned.
 * Returns false if the package is a valid WASM build (@rollup/wasm-node, esbuild-wasm, lightningcss-wasm).
 */
export async function isStaleNativePackage(pkgName: string, fs: any): Promise<boolean> {
  const modDir = `/project/node_modules/${pkgName}`;
  const exists = await fs.exists(modDir).catch(() => false);
  if (!exists) return false;

  const pkgJsonPath = `${modDir}/package.json`;
  const hasPkgJson = await fs.exists(pkgJsonPath).catch(() => false);

  // If the directory exists but package.json is missing, it is corrupted/incomplete
  if (!hasPkgJson) {
    return true;
  }

  try {
    const text = await fs.readFile(pkgJsonPath, "utf-8");
    const json = JSON.parse(text);

    if (pkgName === "rollup") {
      // @rollup/wasm-node has name "@rollup/wasm-node" and contains wasm binary bindings
      if (json.name === "@rollup/wasm-node") {
        return false;
      }
      const hasWasm = await fs.exists(`${modDir}/dist/wasm-node/bindings_wasm_bg.wasm`).catch(() => false);
      if (hasWasm) {
        return false;
      }
      // If name is "rollup" and it lacks wasm bindings, it is the native binary package
      return true;
    }

    if (pkgName === "esbuild") {
      if (json.name === "esbuild-wasm") {
        return false;
      }
      const hasWasm = await fs.exists(`${modDir}/esbuild.wasm`).catch(() => false);
      if (hasWasm) {
        return false;
      }
      return true;
    }

    if (pkgName === "lightningcss") {
      if (json.name === "lightningcss-wasm") {
        return false;
      }
      const hasWasm = await fs.exists(`${modDir}/lightningcss_node.wasm`).catch(() => false);
      if (hasWasm) {
        return false;
      }
      return true;
    }

    if (pkgName === "@tailwindcss/oxide" || pkgName === "oxide") {
      if (json.name === "@tailwindcss/oxide-wasm32-wasi") {
        return false;
      }
      const hasWasm = await fs.exists(`${modDir}/tailwindcss-oxide.wasm32-wasi.wasm`).catch(() => false);
      if (hasWasm) {
        return false;
      }
      return true;
    }
  } catch {
    return true; // Corrupted package.json
  }

  return false;
}

/**
 * Validate that Rollup files are complete and require.resolve('rollup/parseAst') resolves.
 */
export async function verifyRollupInstallation(
  nodeRuntime: NodeRuntimeManager,
  fs: any,
  signal?: AbortSignal
): Promise<{ valid: boolean; error?: string }> {
  const hasPkgJson = await fs.exists("/project/node_modules/rollup/package.json").catch(() => false);
  if (!hasPkgJson) {
    return {
      valid: false,
      error: "Rollup installation incomplete: /project/node_modules/rollup/package.json is missing",
    };
  }

  const hasParseAst = await fs.exists("/project/node_modules/rollup/dist/parseAst.js").catch(() => false);
  if (!hasParseAst) {
    return {
      valid: false,
      error: "Rollup installation incomplete: /project/node_modules/rollup/dist/parseAst.js is missing",
    };
  }

  // Ensure Rollup is the official WASM build, not an incompatible native binary build
  const isNative = await isStaleNativePackage("rollup", fs);
  if (isNative) {
    return {
      valid: false,
      error: "Rollup installation invalid: Native Rollup binary installed instead of @rollup/wasm-node (missing dist/wasm-node/bindings_wasm_bg.wasm)",
    };
  }

  try {
    const res = await nodeRuntime.spawn(
      "node",
      ["-e", "console.log(require.resolve('rollup/parseAst'))"],
      { cwd: "/project", ...(signal ? { signal } : {}) }
    );
    if (res.exitCode !== 0) {
      return {
        valid: false,
        error: `require.resolve('rollup/parseAst') failed with exit code ${res.exitCode}: ${res.output || res.stderr}`,
      };
    }
  } catch (err: any) {
    return {
      valid: false,
      error: `Failed to test require.resolve('rollup/parseAst'): ${err?.message || String(err)}`,
    };
  }

  return { valid: true };
}
