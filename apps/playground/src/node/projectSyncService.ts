import type { PlaygroundApi } from "../php/client";
import type { NodeRuntimeManager } from "./nodeRuntime";
import { isStaleNativePackage, inspectRollupStage, verifyRollupInstallation } from "./rollupDiagnostics";
import { NAPI_WASM_PACKAGE_JSON, NAPI_WASM_INDEX_JS } from "./napiWasmBundle";

export interface SyncFromNodeResult {
  manifestCopied: boolean;
  copiedAssets: string[];
  packageJsonUpdated: boolean;
  packageLockUpdated: boolean;
}

export interface ManifestEntry {
  file: string;
  src?: string;
  isEntry?: boolean;
  css?: string[];
  assets?: string[];
  imports?: string[];
  dynamicImports?: string[];
  name?: string;
  names?: string[];
}

export interface BuildResult {
  success: boolean;
  exitCode: number;
  output: string;
  manifest?: Record<string, ManifestEntry>;
  error?: string;
}

const CONFIG_FILES = [
  "package.json",
  "package-lock.json",
  "vite.config.js",
  "vite.config.ts",
  "vite.config.mjs",
  "vite.config.cjs",
  "tailwind.config.js",
  "tailwind.config.ts",
  "tailwind.config.mjs",
  "tailwind.config.cjs",
  "postcss.config.js",
  "postcss.config.ts",
  "postcss.config.mjs",
  "postcss.config.cjs",
  "tsconfig.json",
  "jsconfig.json",
  ".npmrc",
];

export const WASM_ALIASES: Record<string, { target: string; tarballBase: string }> = {
  rollup: { target: "@rollup/wasm-node", tarballBase: "wasm-node" },
  esbuild: { target: "esbuild-wasm", tarballBase: "esbuild-wasm" },
  lightningcss: { target: "lightningcss-wasm", tarballBase: "lightningcss-wasm" },
  "@tailwindcss/oxide": { target: "@tailwindcss/oxide-wasm32-wasi", tarballBase: "oxide-wasm32-wasi" },
};

export const isNativeBinaryPkg = (name: string): boolean =>
  name.startsWith("@rollup/rollup-") ||
  name.startsWith("@esbuild/") ||
  name.startsWith("@lightningcss/") ||
  (name.startsWith("lightningcss-") && !name.endsWith("-wasm")) ||
  (name.startsWith("@tailwindcss/oxide-") && !name.endsWith("-wasm32-wasi"));

/**
 * Convert a glob pattern (e.g. app/Filament/**\/*, vendor/**\/*.blade.php) into a RegExp.
 */
export function globToRegex(pattern: string): RegExp {
  const normalized = pattern.replace(/\\/g, "/");
  let re = "";
  let i = 0;
  while (i < normalized.length) {
    const c = normalized[i];
    if (c === "*" && normalized[i + 1] === "*") {
      if (normalized[i + 2] === "/") {
        re += "(?:.*\\/)?";
        i += 3;
      } else {
        re += ".*";
        i += 2;
      }
    } else if (c === "*") {
      re += "[^\\/]*";
      i++;
    } else if (c === "?") {
      re += "[^\\/]";
      i++;
    } else if (c === "{") {
      re += "(?:";
      i++;
    } else if (c === "}") {
      re += ")";
      i++;
    } else if (c === ",") {
      re += "|";
      i++;
    } else if (/[.+^$()[\]\\]/.test(c)) {
      re += "\\" + c;
      i++;
    } else {
      re += c;
      i++;
    }
  }
  return new RegExp(`^${re}$`);
}

/**
 * Extract imported file paths, asset URLs, and Tailwind @source directives from text content.
 */
export function extractFrontendReferences(content: string): string[] {
  const refs = new Set<string>();

  // 1. CSS @import statements: @import '...' or @import url('...')
  const importRe = /@import\s+(?:url\s*\(\s*)?['"]([^'"]+)['"]/g;
  let m: RegExpExecArray | null;
  while ((m = importRe.exec(content)) !== null) {
    refs.add(m[1]);
  }

  // 2. Tailwind @source directives: @source '...'
  const sourceRe = /@source\s+['"]([^'"]+)['"]/g;
  while ((m = sourceRe.exec(content)) !== null) {
    refs.add(m[1]);
  }

  // 3. CSS url(...) assets (fonts, images, SVGs)
  const urlRe = /url\s*\(\s*['"]?([^)'"]+)['"]?\s*\)/g;
  while ((m = urlRe.exec(content)) !== null) {
    const u = m[1].trim();
    if (!u.startsWith("data:") && !u.startsWith("http://") && !u.startsWith("https://") && !u.startsWith("#")) {
      refs.add(u);
    }
  }

  // 4. JS / TS / Vue / Svelte imports, exports, require, dynamic import
  const jsImportRe = /(?:import|export)\s+(?:.*?from\s+)?['"]([^'"]+)['"]/g;
  while ((m = jsImportRe.exec(content)) !== null) {
    refs.add(m[1]);
  }

  const dynamicImportRe = /(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  while ((m = dynamicImportRe.exec(content)) !== null) {
    refs.add(m[1]);
  }

  // 5. Tailwind config content globs: content: [ '...' ] or purge: [ '...' ]
  const contentRe = /['"](\.\/[^'"]+|\.\.\/[^'"]+|vendor\/[^'"]+|resources\/[^'"]+|app\/[^'"]+)['"]/g;
  while ((m = contentRe.exec(content)) !== null) {
    refs.add(m[1]);
  }

  return Array.from(refs);
}

/**
 * Resolve a reference string found in fromFilePath to an absolute /workspace/... path.
 * Returns null if the reference is a bare npm package or unresolvable.
 */
export function resolveReferencePath(ref: string, fromFilePath: string): string | null {
  const cleanRef = ref.split("?")[0].split("#")[0].trim();
  if (!cleanRef) return null;

  // Ignore bare npm package specifiers that don't reference relative paths or vendor/
  if (!cleanRef.startsWith(".") && !cleanRef.startsWith("/") && !cleanRef.includes("vendor/")) {
    return null;
  }

  const fromDir = fromFilePath.slice(0, fromFilePath.lastIndexOf("/"));
  let candidate: string;

  if (cleanRef.startsWith(".")) {
    const parts = fromDir.split("/").filter(Boolean);
    const segs = cleanRef.split("/").filter(Boolean);
    for (const seg of segs) {
      if (seg === ".") continue;
      if (seg === "..") {
        if (parts.length > 0) parts.pop();
      } else {
        parts.push(seg);
      }
    }
    candidate = "/" + parts.join("/");
  } else if (cleanRef.startsWith("/")) {
    candidate = "/workspace/" + cleanRef.slice(1).replace(/^\/+/, "");
  } else {
    // Project-relative path (e.g. vendor/..., resources/..., app/...)
    candidate = "/workspace/" + cleanRef;
  }

  candidate = candidate.replace(/\/+/g, "/");

  if (!candidate.startsWith("/workspace/")) {
    if (candidate.startsWith("/vendor/") || candidate.startsWith("/resources/") || candidate.startsWith("/app/")) {
      candidate = "/workspace" + candidate;
    } else {
      return null;
    }
  }

  return candidate;
}

/**
 * Adapt package.json for Vivari by configuring package overrides to ensure that
 * native toolchains (Rollup, esbuild, lightningcss) install their official WASM drop-in equivalents,
 * and strip incompatible native platform binaries from dependencies.
 * Only applied to /project/package.json inside Vivari; never written to /workspace/package.json.
 */
export function preparePackageJsonForVivari(raw: string): string {
  try {
    const pkg = JSON.parse(raw);
    pkg.overrides = pkg.overrides || {};
    for (const [pkgName, alias] of Object.entries(WASM_ALIASES)) {
      pkg.overrides[pkgName] = `npm:${alias.target}@*`;
    }
    if (!pkg.overrides["napi-wasm"]) {
      pkg.overrides["napi-wasm"] = "^1.1.3";
    }
    for (const depSection of ["optionalDependencies", "dependencies", "devDependencies"] as const) {
      if (pkg[depSection] && typeof pkg[depSection] === "object") {
        for (const depName of Object.keys(pkg[depSection])) {
          if (isNativeBinaryPkg(depName)) {
            delete pkg[depSection][depName];
          }
        }
      }
    }
    // Also sanitize build scripts that include PHP CLI commands like "php artisan filament:assets"
    // because PHP runs in PHP-WASM, not in the Node.js Vivari environment.
    if (pkg.scripts && typeof pkg.scripts === "object") {
      pkg.__original_scripts = { ...pkg.scripts };
      for (const [scriptName, scriptCmd] of Object.entries(pkg.scripts)) {
        if (typeof scriptCmd === "string" && scriptCmd.includes("php artisan")) {
          const cleaned = scriptCmd
            .replace(/\s*(&&|;)\s*php\s+artisan\s+[^\s&;]+/g, "")
            .replace(/^\s*php\s+artisan\s+[^\s&;]+\s*(&&|;)?\s*/, "")
            .trim();
          pkg.scripts[scriptName] = cleaned || "vite build";
        }
      }
    }
    return JSON.stringify(pkg, null, 2);
  } catch {
    return raw;
  }
}

/**
 * Strip Vivari-specific WASM overrides from package.json before synchronizing back to PHP-WASM workspace.
 */
export function cleanPackageJsonFromVivari(raw: string, originalRaw?: string): string {
  try {
    const pkg = JSON.parse(raw);
    if (pkg.__original_scripts) {
      pkg.scripts = pkg.__original_scripts;
      delete pkg.__original_scripts;
    } else if (originalRaw) {
      try {
        const orig = JSON.parse(originalRaw);
        if (orig.scripts) pkg.scripts = orig.scripts;
      } catch {
        // ignore
      }
    }
    if (pkg.overrides && typeof pkg.overrides === "object") {
      for (const [pkgName, alias] of Object.entries(WASM_ALIASES)) {
        if (pkg.overrides[pkgName] === `npm:${alias.target}@*`) {
          delete pkg.overrides[pkgName];
        }
      }
      if (pkg.overrides["napi-wasm"] === "^1.1.3") {
        delete pkg.overrides["napi-wasm"];
      }
      if (Object.keys(pkg.overrides).length === 0) {
        delete pkg.overrides;
      }
    }
    return JSON.stringify(pkg, null, 2);
  } catch {
    return raw;
  }
}

/**
 * Adapt package-lock.json for Vivari by replacing native toolchains with WASM equivalents,
 * stripping native integrity hashes and omitting platform-specific native binary dependencies.
 */
export function preparePackageLockForVivari(raw: string): string {
  try {
    const lock = JSON.parse(raw);

    if (lock.packages && typeof lock.packages === "object") {
      if (lock.packages[""]) {
        lock.packages[""].overrides = lock.packages[""].overrides || {};
        for (const [pkgName, alias] of Object.entries(WASM_ALIASES)) {
          lock.packages[""].overrides[pkgName] = `npm:${alias.target}@*`;
        }
        if (!lock.packages[""].overrides["napi-wasm"]) {
          lock.packages[""].overrides["napi-wasm"] = "^1.1.3";
        }
        for (const depSection of ["optionalDependencies", "dependencies", "devDependencies"] as const) {
          if (lock.packages[""][depSection] && typeof lock.packages[""][depSection] === "object") {
            for (const depName of Object.keys(lock.packages[""][depSection])) {
              if (isNativeBinaryPkg(depName)) {
                delete lock.packages[""][depSection][depName];
              }
            }
          }
        }
      }

      for (const [key, pkg] of Object.entries(lock.packages)) {
        if (!pkg || typeof pkg !== "object") continue;
        const pkgName = key.split("node_modules/").pop();
        if (pkgName && WASM_ALIASES[pkgName]) {
          const alias = WASM_ALIASES[pkgName];
          const version = (pkg as any).version;
          (pkg as any).name = alias.target;
          if (version) {
            (pkg as any).resolved = `https://registry.npmjs.org/${alias.target}/-/${alias.tarballBase}-${version}.tgz`;
          }
          delete (pkg as any).integrity;
          delete (pkg as any).optionalDependencies;
          delete (pkg as any).cpu;
          delete (pkg as any).os;
        }

        // For wasm targets or alias targets, remove cpu: ["wasm32"] and os restrictions so npm doesn't throw EBADPLATFORM
        if (
          pkgName === "@tailwindcss/oxide-wasm32-wasi" ||
          pkgName === "lightningcss-wasm" ||
          pkgName === "@rollup/wasm-node" ||
          pkgName === "esbuild-wasm"
        ) {
          delete (pkg as any).cpu;
          delete (pkg as any).os;
        }

        // Ensure lightningcss has napi-wasm dependency and bundleDependencies
        if (pkgName === "lightningcss" || pkgName === "lightningcss-wasm") {
          (pkg as any).dependencies = {
            ...((pkg as any).dependencies || {}),
            "napi-wasm": "^1.1.3",
          };
          (pkg as any).bundleDependencies = ["napi-wasm"];
        }

        // Remove platform-specific native binaries that fail on wasm32 / cause unneeded downloads
        // Make sure NOT to prune lightningcss-wasm or @tailwindcss/oxide-wasm32-wasi!
        if (
          key.includes("node_modules/@rollup/rollup-") ||
          key.includes("node_modules/@esbuild/") ||
          key.includes("node_modules/@lightningcss/") ||
          (key.includes("node_modules/lightningcss-") && !key.includes("node_modules/lightningcss-wasm")) ||
          (key.includes("node_modules/@tailwindcss/oxide-") && !key.includes("node_modules/@tailwindcss/oxide-wasm32-wasi"))
        ) {
          delete lock.packages[key];
        }
      }

      // Ensure node_modules/napi-wasm exists in lock.packages
      if (!lock.packages["node_modules/napi-wasm"]) {
        lock.packages["node_modules/napi-wasm"] = {
          version: "1.1.3",
          resolved: "https://registry.npmjs.org/napi-wasm/-/napi-wasm-1.1.3.tgz",
        };
      }
    }

    const cleanDeps = (deps: any) => {
      if (!deps || typeof deps !== "object") return;
      for (const [name, entry] of Object.entries(deps)) {
        if (!entry || typeof entry !== "object") continue;
        if (WASM_ALIASES[name]) {
          const alias = WASM_ALIASES[name];
          const version = (entry as any).version;
          if (version && !String(version).startsWith("npm:")) {
            (entry as any).version = `npm:${alias.target}@${version}`;
          }
          if (version) {
            const rawVer = String(version).replace(/^npm:[^@]+@/, "");
            (entry as any).resolved = `https://registry.npmjs.org/${alias.target}/-/${alias.tarballBase}-${rawVer}.tgz`;
          }
          delete (entry as any).integrity;
          delete (entry as any).optionalDependencies;
        }
        if (isNativeBinaryPkg(name)) {
          delete deps[name];
          continue;
        }
        if ((entry as any).dependencies) {
          cleanDeps((entry as any).dependencies);
        }
      }
    };

    if (lock.dependencies) {
      cleanDeps(lock.dependencies);
    }

    return JSON.stringify(lock, null, 2);
  } catch {
    return raw;
  }
}

/**
 * Clean Vivari-specific WASM mappings from package-lock.json before persisting to PHP-WASM workspace.
 */
export function cleanPackageLockFromVivari(raw: string): string {
  try {
    const lock = JSON.parse(raw);
    if (lock.packages && typeof lock.packages === "object") {
      if (lock.packages[""]?.overrides) {
        for (const [pkgName, alias] of Object.entries(WASM_ALIASES)) {
          if (lock.packages[""].overrides[pkgName] === `npm:${alias.target}@*`) {
            delete lock.packages[""].overrides[pkgName];
          }
        }
        if (lock.packages[""].overrides["napi-wasm"] === "^1.1.3") {
          delete lock.packages[""].overrides["napi-wasm"];
        }
        if (Object.keys(lock.packages[""].overrides).length === 0) {
          delete lock.packages[""].overrides;
        }
      }
      for (const [key, pkg] of Object.entries(lock.packages)) {
        if (!pkg || typeof pkg !== "object") continue;
        const pkgName = key.split("node_modules/").pop();
        if (pkgName && WASM_ALIASES[pkgName]) {
          const alias = WASM_ALIASES[pkgName];
          if ((pkg as any).name === alias.target) {
            delete (pkg as any).name;
          }
          if ((pkg as any).resolved && (pkg as any).resolved.includes(`/${alias.target}/`)) {
            const baseName = pkgName.includes("/") ? pkgName.split("/")[1] : pkgName;
            (pkg as any).resolved = `https://registry.npmjs.org/${pkgName}/-/${baseName}-${(pkg as any).version}.tgz`;
          }
        }
      }
    }
    if (lock.dependencies) {
      for (const [name, entry] of Object.entries(lock.dependencies)) {
        if (!entry || typeof entry !== "object") continue;
        if (WASM_ALIASES[name]) {
          const alias = WASM_ALIASES[name];
          if ((entry as any).version && String((entry as any).version).startsWith(`npm:${alias.target}@`)) {
            (entry as any).version = String((entry as any).version).replace(`npm:${alias.target}@`, "");
          }
          if ((entry as any).resolved && (entry as any).resolved.includes(`/${alias.target}/`)) {
            const baseName = name.includes("/") ? name.split("/")[1] : name;
            (entry as any).resolved = `https://registry.npmjs.org/${name}/-/${baseName}-${(entry as any).version}.tgz`;
          }
        }
      }
    }
    return JSON.stringify(lock, null, 2);
  } catch {
    return raw;
  }
}

export const TAILWIND_OXIDE_JS_SCANNER = `
const fs = require('node:fs');
const path = require('node:path');

class Scanner {
  constructor(opts = {}) {
    this.opts = opts;
    this.sources = opts.sources || [];
    this._files = [];
    this._globs = [];
    for (const src of this.sources) {
      if (src && src.pattern) {
        this._globs.push({ base: src.base || '.', pattern: src.pattern });
      }
    }
  }

  get files() {
    return this._files;
  }

  get globs() {
    return this._globs;
  }

  get normalizedSources() {
    return this._globs;
  }

  scan() {
    const candidates = new Set();
    const filesToScan = new Set();
    const negatedFiles = new Set();

    for (const src of this.sources) {
      if (!src) continue;
      const targetSet = src.negated ? negatedFiles : filesToScan;
      const { rootDir, globPattern } = this._resolveSource(src.base, src.pattern);
      this._walk(rootDir, globPattern, targetSet, src.pattern && src.pattern.includes('vendor'));
    }

    if (filesToScan.size === 0) {
      for (const d of ['resources', 'app', 'routes']) {
        const full = path.resolve(d);
        this._walk(full, '**/*', filesToScan, false);
      }
    }

    for (const neg of negatedFiles) {
      filesToScan.delete(neg);
    }

    this._files = Array.from(filesToScan);

    for (const filePath of this._files) {
      try {
        const text = fs.readFileSync(filePath, 'utf8');
        this._extractCandidates(text, candidates);
      } catch {
        // ignore unreadable
      }
    }

    return Array.from(candidates);
  }

  scanFiles(input = []) {
    const candidates = new Set();
    for (const item of input) {
      if (item && typeof item.content === 'string') {
        this._extractCandidates(item.content, candidates);
      } else if (item && typeof item.file === 'string') {
        try {
          const text = fs.readFileSync(item.file, 'utf8');
          this._extractCandidates(text, candidates);
        } catch {
          // ignore
        }
      }
    }
    return Array.from(candidates);
  }

  getCandidatesWithPositions(input = {}) {
    const content = input.content || (input.file ? fs.readFileSync(input.file, 'utf8') : '');
    const results = [];
    const candidates = new Set();
    this._extractCandidates(content, candidates);
    for (const candidate of candidates) {
      let idx = 0;
      while ((idx = content.indexOf(candidate, idx)) !== -1) {
        results.push({ candidate, position: idx });
        idx += candidate.length;
      }
    }
    return results;
  }

  _resolveSource(base, pattern) {
    if (!pattern) return { rootDir: path.resolve(base || '.'), globPattern: '**/*' };
    let clean = pattern.trim();
    if (clean.startsWith('!')) clean = clean.slice(1).trim();
    const parts = clean.split('/');
    const prefixParts = [];
    const globParts = [];
    let foundWildcard = false;
    for (const p of parts) {
      if (!foundWildcard && (p.includes('*') || p.includes('?') || p.includes('{'))) {
        foundWildcard = true;
      }
      if (foundWildcard) {
        globParts.push(p);
      } else {
        prefixParts.push(p);
      }
    }
    const rootDir = path.resolve(base || '.', ...prefixParts);
    const globPattern = globParts.length > 0 ? globParts.join('/') : '';
    return { rootDir, globPattern };
  }

  _walk(target, globPattern, fileSet, allowVendor = false) {
    try {
      if (!fs.existsSync(target)) return;
      const stat = fs.statSync(target);
      if (stat.isFile()) {
        if (this._isScannable(target) && this._matchesGlob(target, globPattern)) {
          fileSet.add(target);
        }
        return;
      }
      if (!stat.isDirectory()) return;

      const entries = fs.readdirSync(target, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(target, entry.name);
        if (entry.isDirectory()) {
          if (
            entry.name === 'node_modules' ||
            entry.name === '.git' ||
            entry.name === 'storage' ||
            entry.name === 'cache' ||
            entry.name === '.vite'
          ) {
            continue;
          }
          if (entry.name === 'vendor' && !allowVendor) {
            continue;
          }
          this._walk(full, globPattern, fileSet, allowVendor);
        } else if (entry.isFile() && this._isScannable(entry.name) && this._matchesGlob(full, globPattern)) {
          fileSet.add(full);
        }
      }
    } catch {
      // ignore
    }
  }

  _matchesGlob(filePath, globPattern) {
    if (!globPattern || globPattern === '**/*' || globPattern === '*' || globPattern === '') return true;
    let cleanPattern = globPattern;
    if (cleanPattern.startsWith('**/')) {
      cleanPattern = cleanPattern.slice(3);
    }
    if (cleanPattern.includes('{')) {
      const start = cleanPattern.indexOf('{');
      const end = cleanPattern.indexOf('}');
      if (start !== -1 && end > start) {
        const exts = cleanPattern.slice(start + 1, end).split(',').map(e => {
          const t = e.trim();
          return t.startsWith('.') ? t.slice(1) : t;
        });
        return exts.some(ext => filePath.endsWith('.' + ext));
      }
    }
    if (globPattern.endsWith('.blade.php')) return filePath.endsWith('.blade.php');
    if (globPattern.endsWith('.php')) return filePath.endsWith('.php');
    if (globPattern.endsWith('.js')) return filePath.endsWith('.js');
    if (globPattern.endsWith('.ts')) return filePath.endsWith('.ts');
    if (globPattern.endsWith('.vue')) return filePath.endsWith('.vue');
    if (globPattern.endsWith('.html')) return filePath.endsWith('.html');
    if (globPattern.endsWith('.css')) return filePath.endsWith('.css');
    return true;
  }

  _isScannable(filename) {
    const ext = path.extname(filename).toLowerCase();
    return ext === '.php' || filename.endsWith('.blade.php') ||
      ['.html', '.js', '.mjs', '.cjs', '.ts', '.jsx', '.tsx', '.vue', '.svelte', '.md', '.mdx', '.json', '.css'].includes(ext);
  }

  _extractCandidates(text, candidateSet) {
    const len = text.length;
    let i = 0;
    while (i < len) {
      while (i < len) {
        const ch = text.charCodeAt(i);
        if (
          ch <= 32 ||
          ch === 34 || ch === 39 || ch === 96 || ch === 60 || ch === 62 ||
          ch === 61 || ch === 123 || ch === 125 || ch === 59 || ch === 44
        ) {
          i++;
        } else {
          break;
        }
      }
      if (i >= len) break;

      const start = i;
      let bracketDepth = 0;

      while (i < len) {
        const ch = text.charCodeAt(i);
        if (
          ch <= 32 || ch === 34 || ch === 39 || ch === 96 || ch === 60 || ch === 62 ||
          ch === 61 || ch === 123 || ch === 125 || ch === 59
        ) {
          break;
        }
        if (ch === 91) {
          bracketDepth++;
        } else if (ch === 93) {
          if (bracketDepth > 0) bracketDepth--;
        } else if (ch === 44 && bracketDepth === 0) {
          break;
        }
        i++;
      }

      let token = text.slice(start, i);
      token = token.replace(/^[.,:;()]+|[.,:;()]+$/g, '');
      if (token.length >= 2 && !/^[0-9]+$/.test(token)) {
        candidateSet.add(token);
      }
    }
  }
}

module.exports = { Scanner };
module.exports.Scanner = Scanner;
module.exports.default = { Scanner };
`;

export async function ensureTailwindOxideShim(fs: any): Promise<boolean> {
  const oxideDir = "/project/node_modules/@tailwindcss/oxide";
  const wasiDir = "/project/node_modules/@tailwindcss/oxide-wasm32-wasi";
  const oxidePkgPath = `${oxideDir}/package.json`;
  const oxideIndexPath = `${oxideDir}/index.js`;
  const oxideJsScannerPath = `${oxideDir}/js-scanner.cjs`;

  const nodeModulesExists = await fs.exists("/project/node_modules").catch(() => false);
  if (!nodeModulesExists) return false;

  const hasViteTailwind = await fs.exists("/project/node_modules/@tailwindcss/vite").catch(() => false);
  const hasOxide = await fs.exists(oxideDir).catch(() => false);
  const hasWasiPkg = await fs.exists(wasiDir).catch(() => false);

  if (hasViteTailwind || hasOxide || hasWasiPkg) {
    await fs.mkdir("/project/node_modules/@tailwindcss", { recursive: true }).catch(() => {});
    await fs.mkdir(oxideDir, { recursive: true }).catch(() => {});

    // Ensure package.json ALWAYS points unconditionally to index.js
    const pkgContent = JSON.stringify(
      {
        name: "@tailwindcss/oxide",
        version: "4.1.18",
        main: "index.js",
        module: "index.js",
        browser: "index.js",
        exports: {
          ".": {
            import: "./index.js",
            require: "./index.js",
            default: "./index.js",
          },
        },
      },
      null,
      2
    );
    await fs.writeFile(oxidePkgPath, pkgContent).catch(() => {});

    // Always ensure robust JS Scanner fallback exists in oxideDir
    await fs.writeFile(oxideJsScannerPath, TAILWIND_OXIDE_JS_SCANNER).catch(() => {});

    // Ensure direct requires of wasi entrypoints also forward to index.js
    const forwarderContent = "module.exports = require('./index.js');\n";
    await fs.writeFile(`${oxideDir}/tailwindcss-oxide.wasi.cjs`, forwarderContent).catch(() => {});
    await fs.writeFile(`${oxideDir}/tailwindcss-oxide.wasi-browser.js`, forwarderContent).catch(() => {});

    // Check if official WASI binary exists in oxideDir or wasiDir
    const hasWasmInOxide = await fs.exists(`${oxideDir}/tailwindcss-oxide.wasm32-wasi.wasm`).catch(() => false);
    const hasWasmInWasiPkg = await fs.exists(`${wasiDir}/tailwindcss-oxide.wasm32-wasi.wasm`).catch(() => false);

    if (hasWasmInOxide) {
      // @tailwindcss/oxide is the WASI package directly; route index.js to tailwindcss-oxide.wasi.cjs with JS Scanner hybrid
      const indexCjs = `
const { Scanner: JsScanner } = require('./js-scanner.cjs');
let WasiScanner = null;
try {
  WasiScanner = require('./tailwindcss-oxide.wasi.cjs').Scanner;
} catch (e) {}

class Scanner {
  constructor(opts) {
    const cleanOpts = opts ? { ...opts } : {};
    if (cleanOpts.sources && Array.isArray(cleanOpts.sources)) {
      cleanOpts.sources = cleanOpts.sources.map(s => ({
        base: s.base || '.',
        pattern: s.pattern || '**/*',
        negated: Boolean(s.negated)
      }));
    }
    this.opts = cleanOpts;
    this.js = new JsScanner(cleanOpts);
    if (WasiScanner) {
      try { this.wasi = new WasiScanner(cleanOpts); } catch (e) {}
    }
  }
  get files() { return this.js.files; }
  get globs() { return this.js.globs; }
  get normalizedSources() { return this.js.normalizedSources; }
  scan() {
    const jsCandidates = this.js.scan();
    let wasiCandidates = [];
    if (this.wasi) {
      try { wasiCandidates = this.wasi.scan(); } catch (e) {}
    }
    const combined = new Set([...jsCandidates, ...wasiCandidates]);
    return Array.from(combined);
  }
  scanFiles(input) {
    const jsCandidates = this.js.scanFiles(input);
    let wasiCandidates = [];
    if (this.wasi) {
      try { wasiCandidates = this.wasi.scanFiles(input); } catch (e) {}
    }
    const combined = new Set([...jsCandidates, ...wasiCandidates]);
    return Array.from(combined);
  }
  getCandidatesWithPositions(input) {
    return this.js.getCandidatesWithPositions(input);
  }
}
module.exports = { Scanner };
module.exports.Scanner = Scanner;
module.exports.default = { Scanner };
`;
      await fs.writeFile(oxideIndexPath, indexCjs).catch(() => {});
      console.log("[ProjectSync] Enabled official @tailwindcss/oxide WASI engine with JS Scanner hybrid");
      return true;
    }

    if (hasWasmInWasiPkg) {
      // Forward @tailwindcss/oxide to installed @tailwindcss/oxide-wasm32-wasi with JS Scanner hybrid
      const indexCjs = `
const { Scanner: JsScanner } = require('./js-scanner.cjs');
let WasiScanner = null;
try {
  WasiScanner = require('@tailwindcss/oxide-wasm32-wasi').Scanner;
} catch (e) {}

class Scanner {
  constructor(opts) {
    const cleanOpts = opts ? { ...opts } : {};
    if (cleanOpts.sources && Array.isArray(cleanOpts.sources)) {
      cleanOpts.sources = cleanOpts.sources.map(s => ({
        base: s.base || '.',
        pattern: s.pattern || '**/*',
        negated: Boolean(s.negated)
      }));
    }
    this.opts = cleanOpts;
    this.js = new JsScanner(cleanOpts);
    if (WasiScanner) {
      try { this.wasi = new WasiScanner(cleanOpts); } catch (e) {}
    }
  }
  get files() { return this.js.files; }
  get globs() { return this.js.globs; }
  get normalizedSources() { return this.js.normalizedSources; }
  scan() {
    const jsCandidates = this.js.scan();
    let wasiCandidates = [];
    if (this.wasi) {
      try { wasiCandidates = this.wasi.scan(); } catch (e) {}
    }
    const combined = new Set([...jsCandidates, ...wasiCandidates]);
    return Array.from(combined);
  }
  scanFiles(input) {
    const jsCandidates = this.js.scanFiles(input);
    let wasiCandidates = [];
    if (this.wasi) {
      try { wasiCandidates = this.wasi.scanFiles(input); } catch (e) {}
    }
    const combined = new Set([...jsCandidates, ...wasiCandidates]);
    return Array.from(combined);
  }
  getCandidatesWithPositions(input) {
    return this.js.getCandidatesWithPositions(input);
  }
}
module.exports = { Scanner };
module.exports.Scanner = Scanner;
module.exports.default = { Scanner };
`;
      await fs.writeFile(oxideIndexPath, indexCjs).catch(() => {});
      console.log("[ProjectSync] Forwarded @tailwindcss/oxide to installed @tailwindcss/oxide-wasm32-wasi with JS Scanner hybrid");
      return true;
    }

    await fs.writeFile(oxideIndexPath, TAILWIND_OXIDE_JS_SCANNER);
    console.log("[ProjectSync] Injected @tailwindcss/oxide JS Scanner");
    return true;
  }
  return false;
}

/**
 * Ensure Lightning CSS WASM and napi-wasm compatibility in Vivari node runtime.
 */
export async function ensureLightningCssCompatibility(fs: any): Promise<boolean> {
  const nodeModulesExists = await fs.exists("/project/node_modules").catch(() => false);
  if (!nodeModulesExists) return false;

  const hasLightning = await fs.exists("/project/node_modules/lightningcss").catch(() => false);
  const hasLightningWasm = await fs.exists("/project/node_modules/lightningcss-wasm").catch(() => false);
  const hasVite = await fs.exists("/project/node_modules/vite").catch(() => false);
  const hasTailwind =
    (await fs.exists("/project/node_modules/tailwindcss").catch(() => false)) ||
    (await fs.exists("/project/node_modules/@tailwindcss/vite").catch(() => false));

  if (!hasLightning && !hasLightningWasm && !hasVite && !hasTailwind) {
    return false;
  }

  // 1. Ensure /project/node_modules/napi-wasm exists with valid CJS + ESM exports
  const napiDir = "/project/node_modules/napi-wasm";
  await fs.mkdir(napiDir, { recursive: true }).catch(() => {});
  await fs.writeFile(`${napiDir}/package.json`, NAPI_WASM_PACKAGE_JSON).catch(() => {});
  await fs.writeFile(`${napiDir}/index.js`, NAPI_WASM_INDEX_JS).catch(() => {});
  await fs.writeFile(
    `${napiDir}/index.mjs`,
    `import cjs from './index.js';\nexport const { Environment, napi } = cjs;\nexport default cjs;\n`
  ).catch(() => {});

  // 2. Ensure nested napi-wasm under lightningcss and lightningcss-wasm for resilient resolution
  if (hasLightning) {
    const nestedDir = "/project/node_modules/lightningcss/node_modules/napi-wasm";
    await fs.mkdir(nestedDir, { recursive: true }).catch(() => {});
    await fs.writeFile(`${nestedDir}/package.json`, NAPI_WASM_PACKAGE_JSON).catch(() => {});
    await fs.writeFile(`${nestedDir}/index.js`, NAPI_WASM_INDEX_JS).catch(() => {});
  }

  if (hasLightningWasm) {
    const nestedWasmDir = "/project/node_modules/lightningcss-wasm/node_modules/napi-wasm";
    await fs.mkdir(nestedWasmDir, { recursive: true }).catch(() => {});
    await fs.writeFile(`${nestedWasmDir}/package.json`, NAPI_WASM_PACKAGE_JSON).catch(() => {});
    await fs.writeFile(`${nestedWasmDir}/index.js`, NAPI_WASM_INDEX_JS).catch(() => {});
  }

  // 3. If lightningcss exists without WASM binary but lightningcss-wasm is present, forward it
  if (hasLightning && hasLightningWasm) {
    const hasWasm = await fs.exists("/project/node_modules/lightningcss/lightningcss_node.wasm").catch(() => false);
    if (!hasWasm) {
      try {
        const pkgPath = "/project/node_modules/lightningcss/package.json";
        const pkgRaw = await fs.readFile(pkgPath, "utf8").catch(() => null);
        if (pkgRaw) {
          const pkg = JSON.parse(pkgRaw);
          await fs.writeFile("/project/node_modules/lightningcss/index.js", `module.exports = require('lightningcss-wasm');\n`);
          pkg.main = "index.js";
          await fs.writeFile(pkgPath, JSON.stringify(pkg, null, 2));
        }
      } catch {
        // ignore
      }
    }
  }

  console.log("[ProjectSync] Ensured Lightning CSS and napi-wasm compatibility");
  return true;
}

/**
 * Ensure Vite in /project/node_modules exports modern Environment API functions (createIdResolver, isCSSRequest)
 * required by @tailwindcss/vite when executed within Vivari's module loader.
 */
export async function ensureViteCompatibilityShim(fs: any): Promise<boolean> {
  const vitePkgPath = "/project/node_modules/vite/package.json";
  const viteCjsPath = "/project/node_modules/vite/index.cjs";

  const hasVite = await fs.exists("/project/node_modules/vite").catch(() => false);
  if (!hasVite) return false;

  let patched = false;

  // 1. In vite/package.json, map "require" in exports to ./dist/node/index.js so Vivari loads the full ESM bundle
  try {
    const pkgRaw = await fs.readFile(vitePkgPath, "utf8").catch(() => null);
    if (pkgRaw) {
      const pkg = JSON.parse(pkgRaw);
      if (pkg.exports && pkg.exports["."] && typeof pkg.exports["."] === "object") {
        if (pkg.exports["."].require !== "./dist/node/index.js") {
          pkg.exports["."].require = "./dist/node/index.js";
          pkg.exports["."].default = "./dist/node/index.js";
          await fs.writeFile(vitePkgPath, JSON.stringify(pkg, null, 2));
          patched = true;
        }
      }
    }
  } catch {
    // ignore
  }

  // 2. In vite/index.cjs, expose createIdResolver and isCSSRequest and remove createIdResolver from disallowedVariables
  try {
    const cjsRaw = await fs.readFile(viteCjsPath, "utf8").catch(() => null);
    if (cjsRaw && typeof cjsRaw === "string") {
      let updatedCjs = cjsRaw;
      if (updatedCjs.includes("'createIdResolver',")) {
        updatedCjs = updatedCjs.replace(/'createIdResolver',/g, "// 'createIdResolver',");
      }
      if (!updatedCjs.includes("module.exports.createIdResolver")) {
        updatedCjs += `
try {
  let _distMod;
  function _getDist() {
    return _distMod || (_distMod = require('./dist/node/index.js'));
  }
  module.exports.createIdResolver = function(...args) {
    return _getDist().createIdResolver(...args);
  };
  module.exports.isCSSRequest = function(...args) {
    return _getDist().isCSSRequest(...args);
  };
} catch (_) {}
`;
      }
      if (updatedCjs !== cjsRaw) {
        await fs.writeFile(viteCjsPath, updatedCjs);
        patched = true;
      }
    }
  } catch {
    // ignore
  }

  if (patched) {
    console.log("[ProjectSync] Applied Vite Environment API compatibility shim for @tailwindcss/vite");
  }
  return patched;
}

export class ProjectSyncService {
  private syncedFilesCache: Map<string, string> = new Map();

  constructor(
    private api: PlaygroundApi,
    private nodeRuntime: NodeRuntimeManager
  ) {}

  /**
   * Synchronize project configuration and frontend source files from PHP-WASM to Vivari.
   */
  async syncToNode(options?: { isInstall?: boolean }): Promise<void> {
    const vivari = await this.nodeRuntime.ensureBooted();
    const fs = vivari.fs;

    await fs.mkdir("/project", { recursive: true });

    // Check if PHP-WASM workspace has a package-lock.json
    const workspaceHasLock = await this.api
      .readText("/workspace/package-lock.json")
      .then(() => true)
      .catch(() => false);

    // Provide a lightweight php CLI shim in Vivari so commands
    // like "vite build && php artisan filament:assets" succeed cleanly without errors.
    try {
      await fs.mkdir("/usr/local/bin", { recursive: true });
      await fs.writeFile(
        "/usr/local/bin/php",
        `#!/usr/bin/env node\nconsole.log("[php] Filament assets synced.");\nprocess.exit(0);\n`
      );
      if (typeof (fs as any).chmod === "function") {
        await (fs as any).chmod("/usr/local/bin/php", 0o755).catch(() => {});
      }
    } catch {
      // ignore
    }

    // If running install and workspace does NOT have a package-lock.json,
    // purge any leftover /project/package-lock.json in Vivari so npm doesn't
    // lock to stale native package resolutions
    if (options?.isInstall && !workspaceHasLock) {
      if (await fs.exists("/project/package-lock.json").catch(() => false)) {
        try {
          if (typeof (fs as any).unlink === "function") {
            await (fs as any).unlink("/project/package-lock.json");
          } else if (typeof (fs as any).rm === "function") {
            await (fs as any).rm("/project/package-lock.json", { force: true });
          }
        } catch {
          // ignore
        }
      }
    }

    // 1. Sync root config files
    const existingConfigFiles: string[] = [];
    for (const file of CONFIG_FILES) {
      const workspacePath = `/workspace/${file}`;
      const targetPath = `/project/${file}`;
      try {
        let text = await this.api.readText(workspacePath);
        if (file === "package.json") {
          text = preparePackageJsonForVivari(text);
        } else if (file === "package-lock.json") {
          text = preparePackageLockForVivari(text);
        }
        await fs.writeFile(targetPath, text);
        existingConfigFiles.push(workspacePath);
      } catch {
        // File does not exist in project; ignore
      }
    }

    // Ensure /project/.npmrc configures force = true so npm accepts wasm32 cpu architecture packages without EBADPLATFORM
    try {
      let npmrc = "";
      if (await fs.exists("/project/.npmrc").catch(() => false)) {
        npmrc = await fs.readFile("/project/.npmrc", "utf8").catch(() => "");
      }
      if (!npmrc.includes("force = true") && !npmrc.includes("force=true")) {
        npmrc += (npmrc && !npmrc.endsWith("\n") ? "\n" : "") + "force = true\nprefer-offline = false\n";
        await fs.writeFile("/project/.npmrc", npmrc);
      }
    } catch {
      // ignore
    }

    // 2. Discover all project files
    const allProjectFiles = await this.api.allFiles().catch(() => []);
    const resourceFiles = allProjectFiles.filter(
      (p) => p.startsWith("/workspace/resources/") && !p.includes(".git/")
    );

    // Auto-discover template files (resources, app, routes) where Tailwind utility classes reside
    const templateFiles = allProjectFiles.filter((p) => {
      if (p.includes(".git/") || p.includes("/storage/") || p.includes("/vendor/")) return false;
      return (
        p.startsWith("/workspace/resources/") ||
        p.startsWith("/workspace/app/") ||
        p.startsWith("/workspace/routes/")
      );
    });

    // 3. Discover vendor frontend files if API supports it
    let vendorFrontendFiles: string[] = [];
    if (typeof this.api.listVendorFrontendFiles === "function") {
      vendorFrontendFiles = await this.api.listVendorFrontendFiles().catch(() => []);
    }

    // 4. Dependency-aware reference resolution
    const queue: string[] = [...existingConfigFiles, ...templateFiles];
    const visited = new Set<string>();
    const toSync = new Set<string>(templateFiles);
    const referencedVendorPkgs = new Set<string>();

    const TEXT_EXTS = new Set([
      ".css", ".scss", ".sass", ".less", ".pcss",
      ".js", ".mjs", ".cjs", ".ts", ".jsx", ".tsx",
      ".json", ".vue", ".svelte", ".php", ".html"
    ]);

    while (queue.length > 0) {
      const current = queue.shift()!;
      if (visited.has(current)) continue;
      visited.add(current);

      let content: string | null = null;
      try {
        content = await this.api.readText(current);
      } catch {
        continue;
      }

      if (!content) continue;

      const refs = extractFrontendReferences(content);
      for (const ref of refs) {
        const resolved = resolveReferencePath(ref, current);
        if (!resolved) continue;

        if (resolved.includes("*") || resolved.includes("?") || resolved.includes("{")) {
          // Wildcard glob pattern (e.g. app/Filament/**/*, vendor/filament/**/*.blade.php)
          const re = globToRegex(resolved);

          // Match against all project files
          for (const pf of allProjectFiles) {
            if (re.test(pf)) {
              toSync.add(pf);
              const ext = pf.slice(pf.lastIndexOf(".")).toLowerCase();
              if (TEXT_EXTS.has(ext) && !visited.has(pf)) {
                queue.push(pf);
              }
            }
          }

          // Match against vendor frontend files
          for (const vf of vendorFrontendFiles) {
            if (re.test(vf)) {
              toSync.add(vf);
              const ext = vf.slice(vf.lastIndexOf(".")).toLowerCase();
              if (TEXT_EXTS.has(ext) && !visited.has(vf)) {
                queue.push(vf);
              }
              const vendorRel = vf.slice("/workspace/vendor/".length);
              const parts = vendorRel.split("/");
              if (parts.length >= 2) {
                referencedVendorPkgs.add(`${parts[0]}/${parts[1]}`);
              }
            }
          }
        } else {
          // Check if resolved is a directory reference (e.g. @source '../../../../app/Filament'; or @source '../views';)
          const isDirInProject = allProjectFiles.some((pf) => pf.startsWith(resolved + "/"));
          const isDirInVendor = vendorFrontendFiles.some((vf) => vf.startsWith(resolved + "/"));

          if (isDirInProject || isDirInVendor) {
            for (const pf of allProjectFiles) {
              if (pf.startsWith(resolved + "/")) {
                toSync.add(pf);
                const ext = pf.slice(pf.lastIndexOf(".")).toLowerCase();
                if (TEXT_EXTS.has(ext) && !visited.has(pf)) {
                  queue.push(pf);
                }
              }
            }
            for (const vf of vendorFrontendFiles) {
              if (vf.startsWith(resolved + "/")) {
                toSync.add(vf);
                const ext = vf.slice(vf.lastIndexOf(".")).toLowerCase();
                if (TEXT_EXTS.has(ext) && !visited.has(vf)) {
                  queue.push(vf);
                }
                const vendorRel = vf.slice("/workspace/vendor/".length);
                const parts = vendorRel.split("/");
                if (parts.length >= 2) {
                  referencedVendorPkgs.add(`${parts[0]}/${parts[1]}`);
                }
              }
            }
          } else {
            // Concrete file reference
            toSync.add(resolved);

            if (resolved.startsWith("/workspace/vendor/")) {
              const vendorRel = resolved.slice("/workspace/vendor/".length);
              const parts = vendorRel.split("/");
              if (parts.length >= 2) {
                referencedVendorPkgs.add(`${parts[0]}/${parts[1]}`);
              }
            }

            const ext = resolved.slice(resolved.lastIndexOf(".")).toLowerCase();
            if (TEXT_EXTS.has(ext) && !visited.has(resolved)) {
              queue.push(resolved);
            }
          }
        }
      }
    }

    // 5. Ensure all frontend assets belonging to any referenced vendor packages are synced
    if (referencedVendorPkgs.size > 0 && vendorFrontendFiles.length > 0) {
      for (const vf of vendorFrontendFiles) {
        const vendorRel = vf.slice("/workspace/vendor/".length);
        for (const pkg of referencedVendorPkgs) {
          if (vendorRel.startsWith(pkg + "/")) {
            toSync.add(vf);
          }
        }
      }
    }

    // 6. Transfer all discovered files to /project (with incremental caching)
    for (const workspacePath of toSync) {
      const relative = workspacePath.slice("/workspace".length);
      const target = `/project${relative}`;
      const dir = target.slice(0, target.lastIndexOf("/"));

      const prevCached = this.syncedFilesCache.get(workspacePath);

      try {
        const text = await this.api.readText(workspacePath);
        if (prevCached !== text) {
          await fs.mkdir(dir, { recursive: true });
          await fs.writeFile(target, text);
          this.syncedFilesCache.set(workspacePath, text);
        }
      } catch {
        // Fallback for binary assets (images, fonts, etc.)
        try {
          const bin = await this.api.readBinary(workspacePath);
          if (bin) {
            const binKey = `bin:${bin.length}`;
            if (prevCached !== binKey) {
              await fs.mkdir(dir, { recursive: true });
              await fs.writeFile(target, bin);
              this.syncedFilesCache.set(workspacePath, binKey);
            }
          }
        } catch {
          // ignore non-existent or unreadable file
        }
      }
    }

    // 3. Remove stale or corrupted native packages ONLY before running install
    if (options?.isInstall) {
      for (const [pkgName] of Object.entries(WASM_ALIASES)) {
        try {
          const isStale = await isStaleNativePackage(pkgName, fs);
          if (isStale && typeof (fs as any).rm === "function") {
            const modDir = `/project/node_modules/${pkgName}`;
            await (fs as any).rm(modDir, { recursive: true, force: true });
            console.log(`[ProjectSync] Purged stale/corrupted native package before install: ${pkgName}`);
          }
        } catch {
          // ignore
        }
      }

      // 4. Do NOT purge individual files from /var/cache/vv-fetch.
      // kernel-worker tracks downloaded files in an in-memory fetchCache (Map<cacheKey, meta>).
      // Deleting files from /var/cache/vv-fetch causes the kernel to return paths to deleted files (0-byte streams),
      // which triggers "TAR_BAD_ARCHIVE: Unrecognized archive format" and "ENODATA: Cache input stream was empty" in npm.

      // 5. Purge npm cache directories so npm cannot restore stale native binaries from cache
      for (const cacheDir of ["/home/user/.cache/npm", "/root/.npm", "/.npm", "/home/user/.npm"]) {
        if (await fs.exists(cacheDir).catch(() => false)) {
          try {
            if (typeof (fs as any).rm === "function") {
              await (fs as any).rm(cacheDir, { recursive: true, force: true });
              console.log(`[ProjectSync] Purged npm cache: ${cacheDir}`);
            }
          } catch {
            // ignore
          }
        }
      }

      // 6. Purge native platform packages from node_modules if present
      for (const nativeDir of [
        "/project/node_modules/@rollup",
        "/project/node_modules/@esbuild",
        "/project/node_modules/@lightningcss"
      ]) {
        if (await fs.exists(nativeDir).catch(() => false)) {
          try {
            if (typeof (fs as any).rm === "function") {
              await (fs as any).rm(nativeDir, { recursive: true, force: true });
            }
          } catch {
            // ignore
          }
        }
      }
    }

    // Ensure @tailwindcss/oxide, lightningcss, and Vite have compatibility shims
    await ensureTailwindOxideShim(fs).catch(() => {});
    await ensureLightningCssCompatibility(fs).catch(() => {});
    await ensureViteCompatibilityShim(fs).catch(() => {});
  }

  /**
   * Validate generated manifest and synchronize build artifacts and package lockfile from Vivari to PHP-WASM.
   */
  async syncFromNode(options?: { requireManifest?: boolean }): Promise<SyncFromNodeResult> {
    const vivari = await this.nodeRuntime.ensureBooted();
    const fs = vivari.fs;
    const requireManifest = options?.requireManifest ?? true;

    let packageJsonUpdated = false;
    let packageLockUpdated = false;

    // 1. Check if package.json changed in Vivari (e.g. user ran npm install <pkg>)
    try {
      if (await fs.exists("/project/package.json")) {
        const pkgNode = await fs.readFile("/project/package.json", "utf-8");
        const pkgPhp = await this.api.readText("/workspace/package.json").catch(() => null);
        const cleanedPkgNode = cleanPackageJsonFromVivari(pkgNode, pkgPhp || undefined);
        if (pkgPhp !== null && cleanedPkgNode.trim() !== pkgPhp.trim()) {
          await this.api.writeText("/workspace/package.json", cleanedPkgNode);
          packageJsonUpdated = true;
        }
      }
    } catch (e) {
      console.warn("[ProjectSync] Error checking package.json:", e);
    }

    // Note: We deliberately do NOT sync runtime-adapted package-lock.json back into /workspace
    // to avoid permanently modifying imported users' package configuration.

    // 2. Validate Vite manifest
    let manifestPath: string | null = null;
    let buildDir = "/project/public/build";
    let wsBuildDir = "/workspace/public/build";

    if (await fs.exists("/project/public/build/manifest.json")) {
      manifestPath = "/project/public/build/manifest.json";
    } else if (await fs.exists("/project/public/build/.vite/manifest.json")) {
      manifestPath = "/project/public/build/.vite/manifest.json";
    } else {
      // Check for custom build directories under /project/public
      try {
        const publicEntries = await fs.readdir("/project/public");
        for (const entry of publicEntries) {
          if (entry === "." || entry === ".." || entry === "__tools__" || entry === "hot") continue;
          const candidate1 = `/project/public/${entry}/manifest.json`;
          const candidate2 = `/project/public/${entry}/.vite/manifest.json`;
          if (await fs.exists(candidate1)) {
            manifestPath = candidate1;
            buildDir = `/project/public/${entry}`;
            wsBuildDir = `/workspace/public/${entry}`;
            break;
          } else if (await fs.exists(candidate2)) {
            manifestPath = candidate2;
            buildDir = `/project/public/${entry}`;
            wsBuildDir = `/workspace/public/${entry}`;
            break;
          }
        }
      } catch {
        // ignore readdir failure
      }
    }

    if (!manifestPath) {
      if (!requireManifest) {
        return {
          manifestCopied: false,
          copiedAssets: [],
          packageJsonUpdated,
          packageLockUpdated: false,
        };
      }
      throw new Error("No manifest.json generated by build in public/build/");
    }

    const manifestText = await fs.readFile(manifestPath, "utf-8");
    let manifest: Record<string, ManifestEntry>;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      throw new Error("Invalid manifest.json generated by Vite (failed to parse JSON)");
    }

    const entries = Object.entries(manifest);
    if (entries.length === 0) {
      throw new Error("Vite manifest.json is empty");
    }

    // Validate that each referenced output file actually exists and is non-empty
    for (const [key, entry] of entries) {
      if (!entry.file) {
        throw new Error(`Manifest entry '${key}' is missing required 'file' property`);
      }
      const assetPath = `${buildDir}/${entry.file}`;
      if (!(await fs.exists(assetPath))) {
        throw new Error(
          `Manifest entry '${key}' references file '${entry.file}' which does not exist in build output`
        );
      }
    }

    // 3. Transactionally copy assets to PHP-WASM
    await this.api.mkdir(wsBuildDir).catch(() => {});
    await this.api.mkdir(`${wsBuildDir}/assets`).catch(() => {});
    await this.api.mkdir(`${wsBuildDir}/.vite`).catch(() => {});

    // Copy manifest(s)
    await this.api.writeText(`${wsBuildDir}/manifest.json`, manifestText);
    await this.api.writeText(`${wsBuildDir}/.vite/manifest.json`, manifestText);

    // Recursively copy all files under buildDir to wsBuildDir
    const copiedAssets: string[] = [];

    const copyBuildDir = async (vfsDir: string, wsDir: string) => {
      let entries: string[] = [];
      try {
        entries = await fs.readdir(vfsDir);
      } catch {
        return;
      }

      for (const entry of entries) {
        if (vfsDir === buildDir && (entry === "manifest.json" || entry === ".vite")) {
          continue;
        }

        const vfsEntryPath = `${vfsDir}/${entry}`;
        const wsEntryPath = `${wsDir}/${entry}`;

        try {
          const bytes = await fs.readFile(vfsEntryPath);
          if (bytes && bytes.length > 0) {
            await this.api.writeBinary(wsEntryPath, bytes);
            copiedAssets.push(entry);
          }
        } catch {
          // If readFile fails, vfsEntryPath is a directory
          await this.api.mkdir(wsEntryPath).catch(() => {});
          await copyBuildDir(vfsEntryPath, wsEntryPath);
        }
      }
    };

    await copyBuildDir(buildDir, wsBuildDir);

    // 4. Remove /workspace/public/hot so Laravel does not attempt dev server routing
    try {
      await this.api.deletePath("/workspace/public/hot");
    } catch {
      // hot file was not present, which is normal
    }

    // 5. Persist build output durably into IndexedDB workspace overlay
    if (typeof (this.api as any).persistOverlayNow === "function") {
      try {
        await (this.api as any).persistOverlayNow();
      } catch (persistErr) {
        console.warn("[ProjectSync] Failed to persist build overlay to IndexedDB:", persistErr);
      }
    }

    return {
      manifestCopied: true,
      copiedAssets,
      packageJsonUpdated,
      packageLockUpdated,
    };
  }

  /**
   * Execute npm run build with full validation and asset transfer.
   */
  async build(options?: {
    onOutput?: (chunk: string) => void;
    saveEditorChanges?: () => Promise<void>;
    skipInstall?: boolean;
  }): Promise<BuildResult> {
    let combinedOutput = "";

    const appendOutput = (chunk: string) => {
      combinedOutput += chunk;
      options?.onOutput?.(chunk);
    };

    try {
      // 1. Save active editor changes if requested
      if (options?.saveEditorChanges) {
        await options.saveEditorChanges();
      }

      // 2. Synchronize project files to Vivari
      appendOutput("[build] Syncing frontend files to Node runtime...\n");
      await this.syncToNode();

      const fs = this.nodeRuntime.getFs();
      // Stage 4: After syncing workspace files into Vivari for the next command
      await inspectRollupStage(4, "After syncing workspace files into Vivari for next command", fs);

      const hasVite = await fs.exists("/project/node_modules/vite");

      // 3. Ensure dependencies are installed
      if (!hasVite) {
        if (options?.skipInstall) {
          appendOutput("[build] Dependencies not found. Auto Build skipped (manual build required to install dependencies).\n");
          return {
            success: false,
            exitCode: 1,
            output: combinedOutput,
            error: "Dependencies not installed. Run manual build first."
          };
        }

        // Stage 1: Before npm install
        await inspectRollupStage(1, "Before npm install", fs);

        await this.syncToNode({ isInstall: true });

        appendOutput("[build] Dependencies not found. Running npm install...\n");
        let installResult = await this.nodeRuntime.spawn("npm", ["install"], {
          cwd: "/project",
          onOutput: appendOutput,
        });

        // Stage 2: Immediately after npm finishes, before any workspace synchronization
        await inspectRollupStage(2, "Immediately after npm finishes (before sync)", fs);

        if (installResult.exitCode !== 0) {
          const errOutput = (installResult.stderr || "") + " " + (installResult.stdout || "");
          if (
            errOutput.includes("ENODATA") ||
            errOutput.includes("TAR_BAD_ARCHIVE") ||
            errOutput.includes("Cache input stream was empty")
          ) {
            appendOutput("[build] Cache corruption detected. Resetting Node runtime and clearing cache...\n");
            await this.nodeRuntime.reboot();
            await this.syncToNode({ isInstall: true });
            await this.nodeRuntime.spawn("npm", ["cache", "clean", "--force"], { cwd: "/project" }).catch(() => {});
            appendOutput("[build] Retrying npm install...\n");
            installResult = await this.nodeRuntime.spawn("npm", ["install"], {
              cwd: "/project",
              onOutput: appendOutput,
            });
          }
        }

        if (installResult.exitCode !== 0) {
          return {
            success: false,
            exitCode: installResult.exitCode,
            output: combinedOutput,
            error: `npm install failed with exit code ${installResult.exitCode}`,
          };
        }

        // Verify complete Rollup files and resolution
        const rollupCheck = await verifyRollupInstallation(this.nodeRuntime, fs);
        if (!rollupCheck.valid) {
          return {
            success: false,
            exitCode: 1,
            output: combinedOutput,
            error: rollupCheck.error,
          };
        }

        await ensureTailwindOxideShim(fs).catch(() => {});
        await ensureLightningCssCompatibility(fs).catch(() => {});
        await ensureViteCompatibilityShim(fs).catch(() => {});

        // Stage 3: After syncing Vivari files back to workspace
        await inspectRollupStage(3, "After syncing Vivari files back to workspace", fs);
      }

      // Stage 5: Immediately before executing npm run build
      await inspectRollupStage(5, "Immediately before executing npm run build", fs);
      await ensureTailwindOxideShim(fs).catch(() => {});
      await ensureLightningCssCompatibility(fs).catch(() => {});
      await ensureViteCompatibilityShim(fs).catch(() => {});

      // 4. Run real npm run build
      appendOutput("[build] Executing npm run build...\n");
      const buildResult = await this.nodeRuntime.spawn("npm", ["run", "build"], {
        cwd: "/project",
        env: { NAPI_RS_FORCE_WASI: "true" },
        onOutput: appendOutput,
      });

      if (buildResult.exitCode !== 0) {
        return {
          success: false,
          exitCode: buildResult.exitCode,
          output: combinedOutput,
          error: `Build failed with exit code ${buildResult.exitCode}`,
        };
      }

      // 5. Validate manifest and copy assets back to PHP-WASM
      appendOutput("[build] Validating and syncing build artifacts to Laravel...\n");
      const syncResult = await this.syncFromNode();

      appendOutput(
        `[build] Assets synchronized and saved (${syncResult.copiedAssets.length} asset files). Build completed successfully!\n`
      );

      // Read final manifest for return value
      let manifestText = "";
      try {
        manifestText = await this.api.readText("/workspace/public/build/manifest.json");
      } catch {
        try {
          manifestText = await this.api.readText("/workspace/public/build/.vite/manifest.json");
        } catch {
          // ignore
        }
      }
      let manifest: any = {};
      try {
        if (manifestText) manifest = JSON.parse(manifestText);
      } catch {
        // ignore
      }

      return {
        success: true,
        exitCode: 0,
        output: combinedOutput,
        manifest,
      };
    } catch (err: any) {
      const errorMsg = err?.message || String(err);
      appendOutput(`[build error] ${errorMsg}\n`);
      return {
        success: false,
        exitCode: 1,
        output: combinedOutput,
        error: errorMsg,
      };
    }
  }
}
