/// <reference lib="webworker" />

import { unzipSync, zipSync } from "fflate";
import { loadWebRuntime } from "@php-wasm/web";
import { exposeAPI, loadPHPRuntime, PHP, PHPRequestHandler, sandboxedSpawnHandlerFactory } from "@php-wasm/universal";

type RootfsSample = { files: Record<string, string> };

type PersistedSnapshot = {
  version: 1;
  zip: ArrayBuffer;
  updatedAt: string;
};

type PersistedSettings = {
  version: 1;
  persistVendor: boolean;
  updatedAt: string;
};

type PersistedBaseline = {
  version: 1;
  zip: ArrayBuffer;
  updatedAt: string;
};

type NamedSnapshot = PersistedSnapshot & {
  name: string;
};

const SNAPSHOT_DB = "laravel-playground";
const SNAPSHOT_STORE = "snapshots";
const SNAPSHOT_KEY = "overlay-v1";
const SETTINGS_KEY = "settings-v1";
const BASELINE_KEY = "baseline-v1";
const NAMED_PREFIX = "named-v1:";

function emitWorkerLog(level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) {
  try {
    (self as any).postMessage({
      type: "playground/log",
      entry: {
        ts: new Date().toISOString(),
        source: "worker",
        level,
        message,
        data: data ?? undefined
      }
    });
  } catch {
    // ignore
  }
}

function sanitizeSnapshotName(name: string): string {
  const trimmed = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return "";
  return trimmed.slice(0, 80);
}

function namedSnapshotKey(name: string): string {
  return `${NAMED_PREFIX}${sanitizeSnapshotName(name)}`;
}

function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SNAPSHOT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) db.createObjectStore(SNAPSHOT_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

async function idbGetSnapshot(): Promise<PersistedSnapshot | null> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(SNAPSHOT_KEY);
      req.onsuccess = () => resolve((req.result as PersistedSnapshot) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbPutSnapshot(snapshot: PersistedSnapshot): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.objectStore(SNAPSHOT_STORE).put(snapshot, SNAPSHOT_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbDeleteSnapshot(): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.objectStore(SNAPSHOT_STORE).delete(SNAPSHOT_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbPutNamedSnapshot(snapshot: NamedSnapshot): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.objectStore(SNAPSHOT_STORE).put(snapshot, namedSnapshotKey(snapshot.name));
    });
  } finally {
    db.close();
  }
}

async function idbGetNamedSnapshot(name: string): Promise<NamedSnapshot | null> {
  const key = namedSnapshotKey(name);
  if (!key || key === NAMED_PREFIX) return null;
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as NamedSnapshot) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbDeleteNamedSnapshot(name: string): Promise<void> {
  const key = namedSnapshotKey(name);
  if (!key || key === NAMED_PREFIX) return;
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.objectStore(SNAPSHOT_STORE).delete(key);
    });
  } finally {
    db.close();
  }
}

async function idbListNamedSnapshots(): Promise<Array<{ name: string; updatedAt: string; bytes: number }>> {
  const db = await openSnapshotDb();
  try {
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = (store as any).getAllKeys ? (store as any).getAllKeys() : null;
      if (!req) return resolve([]);
      req.onsuccess = () => resolve(req.result as IDBValidKey[]);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB getAllKeys failed"));
    });

    const namedKeys = keys.filter((k) => typeof k === "string" && (k as string).startsWith(NAMED_PREFIX)) as string[];
    if (!namedKeys.length) return [];

    const items = await Promise.all(
      namedKeys.map(
        (k) =>
          new Promise<NamedSnapshot | null>((resolve) => {
            const tx = db.transaction(SNAPSHOT_STORE, "readonly");
            const store = tx.objectStore(SNAPSHOT_STORE);
            const req = store.get(k);
            req.onsuccess = () => resolve((req.result as NamedSnapshot) ?? null);
            req.onerror = () => resolve(null);
          })
      )
    );

    return items
      .filter(Boolean)
      .map((s) => ({
        name: String((s as any).name ?? "").replace(/\s+/g, " ").trim(),
        updatedAt: String((s as any).updatedAt ?? ""),
        bytes: (s as any).zip && typeof (s as any).zip.byteLength === "number" ? (s as any).zip.byteLength : 0
      }))
      .filter((m) => !!m.name)
      .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "") || a.name.localeCompare(b.name));
  } finally {
    db.close();
  }
}

async function idbGetSettings(): Promise<PersistedSettings | null> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(SETTINGS_KEY);
      req.onsuccess = () => resolve((req.result as PersistedSettings) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbPutSettings(settings: PersistedSettings): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.objectStore(SNAPSHOT_STORE).put(settings, SETTINGS_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbDeleteSettings(): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.objectStore(SNAPSHOT_STORE).delete(SETTINGS_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbGetBaseline(): Promise<PersistedBaseline | null> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(BASELINE_KEY);
      req.onsuccess = () => resolve((req.result as PersistedBaseline) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbPutBaseline(baseline: PersistedBaseline): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.objectStore(SNAPSHOT_STORE).put(baseline, BASELINE_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbDeleteBaseline(): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.objectStore(SNAPSHOT_STORE).delete(BASELINE_KEY);
    });
  } finally {
    db.close();
  }
}

function generateAppKey(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return `base64:${btoa(binary)}`;
}

function buildDefaultEnv(origin: string): string {
  const appUrl = `${origin}`;
  return [
    "APP_NAME=Laravel",
    "APP_ENV=local",
    "APP_DEBUG=true",
    `APP_URL=${appUrl}`,
    `APP_KEY=${generateAppKey()}`,
    "",
    // Ensure Laravel does not accidentally use cached config from imported projects.
    // Laravel 11/12 will not have `config/app.php` providers; those are merged at runtime
    // unless config is considered "cached".
    "APP_CONFIG_CACHE=/workspace/bootstrap/cache/config.playground.php",
    "APP_SERVICES_CACHE=/workspace/bootstrap/cache/services.playground.php",
    "APP_PACKAGES_CACHE=/workspace/bootstrap/cache/packages.playground.php",
    "APP_ROUTES_CACHE=/workspace/bootstrap/cache/routes.playground.php",
    "APP_EVENTS_CACHE=/workspace/bootstrap/cache/events.playground.php",
    "",
    "LOG_CHANNEL=stack",
    "",
    "DB_CONNECTION=sqlite",
    "DB_DATABASE=/workspace/database/database.sqlite",
    "",
    "CACHE_STORE=file",
    "SESSION_DRIVER=file",
    "QUEUE_CONNECTION=sync",
    ""
  ].join("\n");
}

function getPlaygroundEnvOverrides(origin: string): Record<string, string> {
  return {
    APP_URL: origin,
    DB_CONNECTION: "sqlite",
    DB_DATABASE: "/workspace/database/database.sqlite",
    // Avoid requiring database migrations for sessions/cache.
    SESSION_DRIVER: "file",
    CACHE_STORE: "file",
    QUEUE_CONNECTION: "sync",
    // Force Laravel cache paths to be playground-specific so imported `bootstrap/cache/*.php`
    // files do not break provider registration (e.g. "view" binding missing).
    APP_CONFIG_CACHE: "/workspace/bootstrap/cache/config.playground.php",
    APP_SERVICES_CACHE: "/workspace/bootstrap/cache/services.playground.php",
    APP_PACKAGES_CACHE: "/workspace/bootstrap/cache/packages.playground.php",
    APP_ROUTES_CACHE: "/workspace/bootstrap/cache/routes.playground.php",
    APP_EVENTS_CACHE: "/workspace/bootstrap/cache/events.playground.php"
  };
}

function clearLaravelBootstrapCachePhp(): void {
  try {
    const dir = "/workspace/bootstrap/cache";
    if (!php.isDir(dir)) return;
    // Best-effort: delete common cache filenames explicitly (some FS backends
    // may not enumerate all entries reliably).
    const common = [
      "config.php",
      "services.php",
      "packages.php",
      "events.php",
      "routes.php",
      "routes-v7.php",
      "config.playground.php",
      "services.playground.php",
      "packages.playground.php",
      "events.playground.php",
      "routes.playground.php"
    ];
    for (const name of common) {
      try {
        const p = `${dir}/${name}`;
        if (php.isFile(p)) php.unlink(p);
      } catch {
        // ignore
      }
    }
    const entries: string[] = php.listFiles(dir);
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      if (!name.endsWith(".php")) continue;
      try {
        php.unlink(`${dir}/${name}`);
      } catch {
        // ignore
      }
    }
  } catch {
    // ignore
  }
}

const PLAYGROUND_LARAVEL_CACHE_SERVER_ENV: Record<string, string> = {
  APP_CONFIG_CACHE: "/workspace/bootstrap/cache/config.playground.php",
  APP_SERVICES_CACHE: "/workspace/bootstrap/cache/services.playground.php",
  APP_PACKAGES_CACHE: "/workspace/bootstrap/cache/packages.playground.php",
  APP_ROUTES_CACHE: "/workspace/bootstrap/cache/routes.playground.php",
  APP_EVENTS_CACHE: "/workspace/bootstrap/cache/events.playground.php"
};

function createRequestHandler(): PHPRequestHandler {
  if (!php) throw new Error("PHP runtime is not initialized");
  const handler: any = new PHPRequestHandler({
    php,
    documentRoot: "/workspace/public",
    // Important: Laravel expects to be served from `/` for routing purposes.
    // We keep the scoped `/preview/<scope>/` URL purely as a browser/SW concern.
    absoluteUrl: PHP_ABSOLUTE_URL,
    // @php-wasm/universal expects `uri` here (not `url`).
    // Without this, non-file routes (e.g. `/admin/login`) may return 404 instead of
    // being forwarded to Laravel's front controller.
    getFileNotFoundAction: () => ({ type: "internal-redirect", uri: "/index.php" })
  });
  // Ensure Laravel never "sees" cached config from imported projects.
  // If config is considered cached, Laravel skips loading `.env`, which prevents us from
  // overriding cache paths via the `.env` file. Injecting these into `$_SERVER` breaks
  // that cycle by changing what Laravel checks for cached config.
  try {
    const original = handler.prepare_$_SERVER_superglobal?.bind(handler);
    if (typeof original === "function") {
      handler.prepare_$_SERVER_superglobal = (...args: any[]) => {
        const base = original(...args) || {};
        return { ...base, ...PLAYGROUND_LARAVEL_CACHE_SERVER_ENV };
      };
    }
  } catch {
    // ignore
  }
  return handler;
}

async function rotatePhpRuntime(reason: string): Promise<void> {
  if (!php || !phpLoaderModule) return;
  const rotate = (php as any).rotateRuntime;
  const enable = (php as any).enableRuntimeRotation;
  if (typeof rotate !== "function" || typeof enable !== "function") return;
  try {
    enable.call(php, {
      recreateRuntime: async () => createPhpRuntime(),
      maxRequests: 200
    });
    await rotate.call(php);
    requestHandler = createRequestHandler();
    emitWorkerLog("info", "PHP runtime rotated", { reason });
  } catch (e) {
    emitWorkerLog("warn", "PHP runtime rotation failed (continuing)", { reason, error: String(e) });
  }
}

function responseIndicatesMissingViewBinding(res: any): boolean {
  if (!res || typeof res !== "object") return false;
  const errors = typeof (res as any).errors === "string" ? String((res as any).errors) : "";
  if (errors.includes('Class "view" does not exist') || errors.includes("Class 'view' does not exist")) return true;

  try {
    const bytes = (res as any).bytes;
    if (!bytes || typeof bytes.byteLength !== "number") return false;
    const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 8000));
    return head.includes('Class "view" does not exist') || head.includes("Class 'view' does not exist");
  } catch {
    return false;
  }
}

function responseIndicatesMissingAutoloadFile(res: any): string | null {
  if (!res || typeof res !== "object") return null;
  const errors = typeof (res as any).errors === "string" ? String((res as any).errors) : "";
  const match = errors.match(/Failed opening required '([^']+)'/i);
  if (match && match[1]) return match[1];

  try {
    const bytes = (res as any).bytes;
    if (!bytes || typeof bytes.byteLength !== "number") return null;
    const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 8000));
    const m = head.match(/Failed opening required '([^']+)'/i);
    if (m && m[1]) return m[1];
  } catch {
    // ignore
  }
  return null;
}

function sanitizeComposerAutoloader(): void {
  try {
    if (!php) return;
    const autoloadRealPath = "/workspace/vendor/composer/autoload_real.php";
    if (php.isFile(autoloadRealPath)) {
      let content = php.readFileAsText(autoloadRealPath);
      // In Composer's autoload_real.php:
      // require $file;
      // If a package was partially imported or a helper file is missing on disk,
      // `require $file;` throws an uncaught fatal error that crashes the entire runtime.
      // Replacing `require $file;` with `if (file_exists($file)) { require $file; }` prevents fatal crashes.
      if (content.includes("require $file;") && !content.includes("file_exists($file)")) {
        content = content.replace("require $file;", "if (file_exists($file)) { require $file; }");
        php.writeFile(autoloadRealPath, textEncoder.encode(content));
      }
    }

    // Ensure common stub helpers exist if their parent dirs or packages were referenced
    const bladeIconsHelper = "/workspace/vendor/blade-ui-kit/blade-icons/src/helpers.php";
    if (!php.isFile(bladeIconsHelper)) {
      const autoloadFiles = "/workspace/vendor/composer/autoload_files.php";
      const autoloadStatic = "/workspace/vendor/composer/autoload_static.php";
      const hasBladeIconsRef =
        (php.isFile(autoloadFiles) && php.readFileAsText(autoloadFiles).includes("blade-icons")) ||
        (php.isFile(autoloadStatic) && php.readFileAsText(autoloadStatic).includes("blade-icons"));

      if (hasBladeIconsRef) {
        php.mkdirTree("/workspace/vendor/blade-ui-kit/blade-icons/src");
        php.writeFile(
          bladeIconsHelper,
          textEncoder.encode(`<?php
declare(strict_types=1);
if (!function_exists('svg')) {
    function svg(string $name, $class = '', array $attributes = []) {
        if (class_exists('BladeUI\\Icons\\Factory') && function_exists('app') && app()->bound('BladeUI\\Icons\\Factory')) {
            return app('BladeUI\\Icons\\Factory')->svg($name, $class, $attributes);
        }
        return new class {
            public function toHtml() { return ''; }
            public function __toString() { return ''; }
        };
    }
}
`)
        );
      }
    }
  } catch (err) {
    emitWorkerLog("warn", "Failed to sanitize composer autoloader", { error: String(err) });
  }
}

function upsertEnvText(prev: string, updates: Record<string, string>): string {
  const nextLines: string[] = [];
  const seen = new Set<string>();

  const lines = prev.split(/\r?\n/);
  for (const line of lines) {
    // Preserve comments/blank lines verbatim.
    if (!line.trim() || line.trimStart().startsWith("#")) {
      nextLines.push(line);
      continue;
    }
    const m = /^\s*([A-Z0-9_]+)\s*=.*$/.exec(line);
    if (!m) {
      nextLines.push(line);
      continue;
    }
    const key = m[1]!;
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      nextLines.push(`${key}=${updates[key]}`);
      seen.add(key);
    } else {
      nextLines.push(line);
    }
  }

  for (const [k, v] of Object.entries(updates)) {
    if (seen.has(k)) continue;
    if (nextLines.length && nextLines[nextLines.length - 1]?.trim() !== "") nextLines.push("");
    nextLines.push(`${k}=${v}`);
  }

  // Avoid leading/trailing excessive blank lines.
  while (nextLines.length && nextLines[0]?.trim() === "") nextLines.shift();
  while (nextLines.length && nextLines[nextLines.length - 1]?.trim() === "") nextLines.pop();
  return nextLines.join("\n") + "\n";
}

type BootstrapStatus = {
  ready: boolean;
  mode: "laravel" | "stub";
  installedLaravel: boolean;
  rootfsZipAvailable: boolean;
  boot?: { phase: string; message: string; progress: number | null };
  scope: string;
  baseUrl: string;
};

type ArtisanResult = { exitCode: number; stdout: string; stderr: string };

type ExposedApi = {
  getStatus(): Promise<BootstrapStatus>;
  getPhpPlatform(): Promise<{ version: string; extensions: string[] }>;
  getPreviewUrl(): Promise<string>;
  list(path: string): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>>;
  allFiles(): Promise<string[]>;
  searchText(query: string): Promise<Array<{ path: string; line: number; column: number; lineText: string }>>;
  mkdir(path: string): Promise<void>;
  deletePath(path: string): Promise<void>;
  renamePath(fromPath: string, toPath: string): Promise<void>;
  readText(path: string): Promise<string>;
  readBinary(path: string): Promise<Uint8Array | null>;
  writeText(path: string, text: string): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array): Promise<void>;
  runPhp(args: string[]): Promise<ArtisanResult>;
  runArtisan(args: string[]): Promise<ArtisanResult>;
  runComposer(args: string[]): Promise<ArtisanResult>;
  sqliteListTables(): Promise<string[]>;
  sqliteQuery(sql: string, options?: { maxRows?: number }): Promise<any>;
  importZip(buffer: ArrayBuffer, options?: { mode?: "merge" | "replace"; persistVendor?: boolean }): Promise<void>;
  getChanges(options?: { includeVendor?: boolean }): Promise<{ added: string[]; modified: string[]; deleted: string[]; baselineReady: boolean }>;
  setBaseline(options?: { includeVendor?: boolean }): Promise<void>;
  revertPaths(paths: string[], options?: { includeVendor?: boolean }): Promise<void>;
  getDiffTexts(path: string, options?: { includeVendor?: boolean }): Promise<{ baseline: string | null; current: string | null; note?: string }>;
  listSnapshots(): Promise<Array<{ name: string; updatedAt: string; bytes: number }>>;
  saveSnapshot(name: string, options?: { includeVendor?: boolean }): Promise<void>;
  loadSnapshot(name: string): Promise<void>;
  deleteSnapshot(name: string): Promise<void>;
  reset(): Promise<void>;
  exportZip(options?: { includeVendor?: boolean }): Promise<ArrayBuffer>;
  request: (req: any) => Promise<any>;
  submitTerminalInput(promptId: string, value: any): Promise<void>;
  cancelTerminalInput(promptId?: string): Promise<void>;
};

const textEncoder = new TextEncoder();

const PHP_VERSION = "8.3";
const SCOPE = crypto.randomUUID();
const ORIGIN = self.location.origin;
const BASE_URL = `${ORIGIN.replace(/\/+$/, "")}/preview/${SCOPE}`;
const ABSOLUTE_URL = `${BASE_URL}/`;
const PHP_ABSOLUTE_URL = `${ORIGIN.replace(/\/+$/, "")}/`;

// Let the UI know the scope immediately (so it can wire the SW bridge).
self.postMessage({ type: "playground/scope", scope: SCOPE, baseUrl: BASE_URL });

let php: any | null = null;
let requestHandler: PHPRequestHandler | null = null;
let status: BootstrapStatus | null = null;
let baseUrl: string | null = null;
let absoluteUrl: string | null = null;
let initPromise: Promise<void> | null = null;
let persistTimer: number | null = null;
let persistInFlight: Promise<void> | null = null;
let persistVendor = false;
let persistSuspended = false;
let boot: BootstrapStatus["boot"] | undefined = undefined;
let phpLoaderModule: any | null = null;
let missingViewHealAttempted = false;

async function createPhpRuntime(): Promise<number> {
  return await loadWebRuntime("8.3", {
    withIntl: true,
    onPhpLoaderModuleLoaded: (loader) => {
      phpLoaderModule = loader;
    }
  });
}

let baselineInMemory: Record<string, Uint8Array> | null = null;
let baselineUpdatedAt: string | null = null;

const WORKSPACE_ROOT = "/workspace";

function normalizePosixPath(input: string): string {
  const raw = String(input ?? "");
  if (raw.includes("\0")) throw new Error("Invalid path");
  const withSlashes = raw.replace(/\\/g, "/");
  const absolute = withSlashes.startsWith("/") ? withSlashes : `/${withSlashes}`;
  const parts = absolute.split("/");
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (stack.length) stack.pop();
      continue;
    }
    stack.push(part);
  }
  return "/" + stack.join("/");
}

function ensureWorkspacePath(input: string): string {
  const raw = String(input ?? "");
  if (!raw || raw === "/") return WORKSPACE_ROOT;

  if (!raw.startsWith("/")) {
    const joined = normalizePosixPath(`${WORKSPACE_ROOT}/${raw}`);
    if (joined === WORKSPACE_ROOT || joined.startsWith(WORKSPACE_ROOT + "/")) return joined;
    throw new Error("Path escapes workspace");
  }

  const normalized = normalizePosixPath(raw);
  if (normalized === WORKSPACE_ROOT || normalized.startsWith(WORKSPACE_ROOT + "/")) return normalized;
  throw new Error("Path outside workspace");
}

function emitStatus(next: BootstrapStatus) {
  status = next;
  try {
    self.postMessage({ type: "playground/status", status: next });
  } catch {
    // ignore
  }
}

function setBoot(next: NonNullable<BootstrapStatus["boot"]>) {
  boot = next;
  if (!status) return;
  emitStatus({ ...status, boot: next });
}

async function fetchMaybe(url: string): Promise<Response | null> {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return null;
    return res;
  } catch {
    return null;
  }
}

function isZipMagic(bytes: Uint8Array): boolean {
  // ZIP files begin with "PK". (e.g. PK\x03\x04, PK\x05\x06, PK\x07\x08)
  return bytes.byteLength >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
}

async function fetchZipBytes(url: string): Promise<Uint8Array | null> {
  const res = await fetchMaybe(url);
  if (!res) return null;
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!isZipMagic(buf)) return null;
    return buf;
  } catch {
    return null;
  }
}

async function headZipOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    if (!res.ok) return false;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    // Vite dev server SPA fallback commonly returns text/html with 200 for unknown paths.
    if (ct.includes("text/html")) return false;
    return true;
  } catch {
    return false;
  }
}

async function headOk(url: string): Promise<boolean> {
  try {
    const res = await fetch(url, { method: "HEAD", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

const ROOTFS_ZIP_URL = "/rootfs.zip";

async function isRootfsZipAvailable(): Promise<boolean> {
  // Vite dev server supports HEAD; if it ever doesn't, we fall back to GET.
  return (await headZipOk(ROOTFS_ZIP_URL)) || !!(await fetchZipBytes(ROOTFS_ZIP_URL));
}

async function yieldToEvents(): Promise<void> {
  await new Promise<void>((r) => setTimeout(r, 0));
}

async function fetchRootfsSample(): Promise<RootfsSample> {
  const res = await fetchMaybe("/rootfs-sample.json");
  if (!res) {
    return {
      files: {
        "public/index.php": `<?php header('Content-Type: text/html; charset=utf-8'); ?><!doctype html><html><body><h1>Laravel Playground</h1><p>rootfs.zip not found. Run <code>corepack pnpm base-image</code> to build a real Laravel 12 filesystem.</p></body></html>`,
        "routes/web.php": "<?php\n\n// Run `corepack pnpm base-image` for real Laravel routes.\n"
      }
    };
  }
  return (await res.json()) as RootfsSample;
}

async function installRootfsZip(zipBytes: Uint8Array): Promise<void> {
  setBoot({ phase: "installing-rootfs", message: "Unpacking base image…", progress: null });
  const unzipped = unzipSync(zipBytes);
  const entries = Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"));
  const total = entries.length || 1;
  let i = 0;
  setBoot({ phase: "installing-rootfs", message: `Installing files… (0/${total})`, progress: 0 });

  for (const [path, data] of entries) {
    if (path.endsWith("/")) continue;
    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${path.replace(/^\/+/, "")}`);
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) php.mkdirTree(dir);
    php.writeFile(fullPath, data);
    i++;
    if (i === total || i % 80 === 0) {
      setBoot({ phase: "installing-rootfs", message: `Installing files… (${i}/${total})`, progress: Math.min(1, i / total) });
      await yieldToEvents();
    }
  }
}

async function installRootfsSample(sample: RootfsSample): Promise<void> {
  setBoot({ phase: "installing-rootfs", message: "Using stub filesystem…", progress: null });
  for (const [path, text] of Object.entries(sample.files)) {
    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${path.replace(/^\/+/, "")}`);
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) php.mkdirTree(dir);
    php.writeFile(fullPath, textEncoder.encode(text));
  }
}

async function ensureBootstrapped(origin: string, options?: { emitReady?: boolean }): Promise<void> {
  const marker = "/workspace/.playground_bootstrapped";
  const safeIsFile = (p: string) => {
    try {
      return php.isFile(p);
    } catch {
      return false;
    }
  };
  const safeIsDir = (p: string) => {
    try {
      return php.isDir(p);
    } catch {
      return false;
    }
  };

  const hasMarker = safeIsFile(marker);

  let mode: "laravel" | "stub" = "laravel";
  let installedLaravel = false;
  let rootfsZipAvailable = false;

  // Ensure a Laravel-like skeleton always exists (even in stub mode)
  // so the Explorer shows the expected structure.
  let createdSkeleton = false;
  const standardDirs = [
    "/workspace/app",
    "/workspace/bootstrap/cache",
    "/workspace/config",
    "/workspace/database",
    "/workspace/public",
    "/workspace/resources",
    "/workspace/routes",
    "/workspace/storage"
  ];
  for (const dir of standardDirs) {
    try {
      if (!safeIsDir(dir)) {
        php.mkdirTree(dir);
        createdSkeleton = true;
      }
    } catch {
      // ignore
    }
  }

  if (!hasMarker) {
    php.mkdirTree("/workspace");

    const zipBytes = await fetchZipBytes(ROOTFS_ZIP_URL);
    if (zipBytes) {
      rootfsZipAvailable = true;
      await installRootfsZip(zipBytes);
    } else {
      mode = "stub";
      rootfsZipAvailable = false;
      await installRootfsSample(await fetchRootfsSample());
    }

    installedLaravel = safeIsFile("/workspace/vendor/autoload.php");
    if (!installedLaravel) mode = "stub";

    // Ensure key files exist in stub mode.
    const routesPath = "/workspace/routes/web.php";
    if (!safeIsFile(routesPath)) {
      php.writeFile(
        routesPath,
        textEncoder.encode("<?php\n\n// Build a real rootfs.zip to run full Laravel.\n")
      );
      createdSkeleton = true;
    }

    const envPath = "/workspace/.env";
    const rawPrevEnv = safeIsFile(envPath) ? php.readFileAsText(envPath) : "";
    const hasAppKey = /^\s*APP_KEY\s*=/.test(rawPrevEnv);
		    const prevEnv = rawPrevEnv || buildDefaultEnv(baseUrl ?? origin);
		    const desiredEnv: Record<string, string> = getPlaygroundEnvOverrides(baseUrl ?? origin);
    if (!hasAppKey) desiredEnv.APP_KEY = generateAppKey();
		    const env = upsertEnvText(prevEnv, desiredEnv);
		    php.writeFile(envPath, textEncoder.encode(env));
		    createdSkeleton = true;
		    clearLaravelBootstrapCachePhp();

    const dbPath = "/workspace/database/database.sqlite";
    if (!safeIsFile(dbPath)) {
      php.writeFile(dbPath, new Uint8Array());
      createdSkeleton = true;
    }

    php.writeFile(marker, textEncoder.encode(new Date().toISOString()));
  } else {
    installedLaravel = safeIsFile("/workspace/vendor/autoload.php");
    mode = installedLaravel ? "laravel" : "stub";
    rootfsZipAvailable = await isRootfsZipAvailable();

    // Ensure required files exist even after a user import (some zips may omit them).
    try {
      const envPath = "/workspace/.env";
      const rawPrevEnv = safeIsFile(envPath) ? php.readFileAsText(envPath) : "";
      const prevEnv = rawPrevEnv || buildDefaultEnv(baseUrl ?? origin);
		      const env = upsertEnvText(prevEnv, getPlaygroundEnvOverrides(baseUrl ?? origin));
		      php.writeFile(envPath, textEncoder.encode(env));
		      clearLaravelBootstrapCachePhp();

      const dbPath = "/workspace/database/database.sqlite";
      if (!safeIsFile(dbPath)) {
        const dir = "/workspace/database";
        if (!safeIsDir(dir)) php.mkdirTree(dir);
        php.writeFile(dbPath, new Uint8Array());
      }
    } catch {
      // ignore
    }
  }

  sanitizeComposerAutoloader();

  if (options?.emitReady !== false) {
    emitStatus({
      ready: true,
      mode,
      installedLaravel,
      rootfsZipAvailable,
      boot: { phase: "ready", message: "Ready", progress: 1 },
      scope: SCOPE,
      baseUrl: baseUrl ?? origin
    });
  } else {
    emitStatus({
      ready: false,
      mode,
      installedLaravel,
      rootfsZipAvailable,
      boot: { phase: "booting-runtime", message: "Restoring workspace…", progress: null },
      scope: SCOPE,
      baseUrl: baseUrl ?? origin
    });
  }
}

const PERSIST_ROOT = "/workspace";
const PERSIST_PATHS = [
  "/workspace/app",
  "/workspace/bootstrap",
  "/workspace/config",
  "/workspace/database",
  "/workspace/public",
  "/workspace/resources",
  "/workspace/routes",
  "/workspace/storage",
  "/workspace/composer.json",
  "/workspace/composer.lock",
  "/workspace/.env"
];

function shouldSkipPath(absPath: string): boolean {
  if (!persistVendor && absPath.startsWith("/workspace/vendor/")) return true;
  if (absPath.includes("/node_modules/")) return true;
  if (absPath.startsWith("/workspace/storage/logs/")) return true;
  if (absPath.startsWith("/workspace/storage/framework/cache/")) return true;
  if (absPath.startsWith("/workspace/storage/framework/views/")) return true;
  return false;
}

function shouldSkipImportPath(absPath: string): boolean {
  if (absPath.includes("/node_modules/")) return true;
  if (absPath.startsWith("/workspace/storage/logs/")) return true;
  if (absPath.startsWith("/workspace/storage/framework/cache/")) return true;
  if (absPath.startsWith("/workspace/storage/framework/views/")) return true;
  return false;
}

function shouldSkipBaselinePath(absPath: string, includeVendor: boolean): boolean {
  if (!includeVendor && absPath.startsWith("/workspace/vendor/")) return true;
  if (absPath.includes("/node_modules/")) return true;
  if (absPath.startsWith("/workspace/storage/")) return true;
  if (absPath.startsWith("/workspace/bootstrap/cache/")) return true;
  if (absPath === "/workspace/database/database.sqlite") return true;
  if (absPath === "/workspace/.env") return true;
  return false;
}

function exportWorkspaceZipBytes(options: { includeVendor: boolean }): Uint8Array {
  const files: Record<string, Uint8Array> = {};

  const walk = (abs: string) => {
    if (shouldSkipBaselinePath(abs, options.includeVendor)) return;
    if (php.isDir(abs)) {
      const entries: string[] = php.listFiles(abs);
      for (const name of entries) {
        if (name === "." || name === "..") continue;
        const child = `${abs}/${name}`.replace(/\/+/g, "/");
        walk(child);
      }
      return;
    }
    if (php.isFile(abs)) {
      const rel = abs.startsWith(PERSIST_ROOT) ? abs.slice(PERSIST_ROOT.length).replace(/^\/+/, "") : abs.replace(/^\/+/, "");
      files[rel] = php.readFileAsBuffer(abs);
    }
  };

  walk(WORKSPACE_ROOT);
  return zipSync(files, { level: 6 });
}

function exportOverlayZipBytes(options?: { includeVendor?: boolean }): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const shouldIncludeVendor = options?.includeVendor !== undefined ? !!options.includeVendor : persistVendor;

  const walk = (abs: string) => {
    try {
      if (!shouldIncludeVendor && abs.startsWith("/workspace/vendor/")) return;
      if (shouldSkipImportPath(abs)) return;
      if (php.isDir(abs)) {
        let entries: string[] = [];
        try {
          entries = php.listFiles(abs);
        } catch {
          return;
        }
        for (const name of entries) {
          if (name === "." || name === "..") continue;
          const child = `${abs}/${name}`.replace(/\/+/g, "/");
          walk(child);
        }
        return;
      }
      if (php.isFile(abs)) {
        const rel = abs.startsWith(PERSIST_ROOT) ? abs.slice(PERSIST_ROOT.length).replace(/^\/+/, "") : abs.replace(/^\/+/, "");
        files[rel] = php.readFileAsBuffer(abs);
      }
    } catch {
      // ignore individual file read issues
    }
  };

  const paths = shouldIncludeVendor ? [...PERSIST_PATHS, "/workspace/vendor"] : PERSIST_PATHS;
  for (const p of paths) {
    try {
      if (php.isFile(p) || php.isDir(p)) walk(p);
    } catch {
      // ignore
    }
  }

  const hasApp = !!files["vendor/laravel/framework/src/Illuminate/Foundation/Application.php"];
  emitWorkerLog("info", `exportOverlayZip: collected ${Object.keys(files).length} files (vendor=${shouldIncludeVendor}, hasApp=${hasApp})`);
  console.log(`[Worker Persistence] exportOverlayZip: collected ${Object.keys(files).length} files (vendor=${shouldIncludeVendor}, hasApp=${hasApp})`);
  return zipSync(files, { level: 0 });
}

async function persistOverlayNow(): Promise<void> {
  if (persistSuspended) return;
  if (!php) return;
  if (persistInFlight) return persistInFlight;
  persistInFlight = (async () => {
    const zip = exportOverlayZipBytes();
    const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
    await idbPutSnapshot({ version: 1, zip: buf, updatedAt: new Date().toISOString() });
  })();
  try {
    await persistInFlight;
  } finally {
    persistInFlight = null;
  }
}

function schedulePersistOverlay(): void {
  if (persistSuspended) return;
  if (persistTimer !== null) return;
  persistTimer = self.setTimeout(() => {
    persistTimer = null;
    persistOverlayNow().catch(() => {});
  }, 800);
}

async function restoreOverlayFromIdb(): Promise<boolean> {
  const snap = await idbGetSnapshot();
  console.log("[Worker Persistence] restoreOverlay called, snap=", snap ? {
    version: snap.version,
    zipType: Object.prototype.toString.call(snap.zip),
    isAB: snap.zip instanceof ArrayBuffer,
    byteLen: (snap.zip as any)?.byteLength
  } : null);
  if (!snap || snap.version !== 1) return false;
  const rawBytes = snap.zip instanceof ArrayBuffer
    ? new Uint8Array(snap.zip)
    : (snap.zip instanceof Uint8Array
      ? snap.zip
      : ((snap.zip as any)?.buffer ? new Uint8Array((snap.zip as any).buffer) : null));
  if (!rawBytes) {
    console.warn("[Worker Persistence] snap.zip is not valid buffer bytes");
    return false;
  }
  setBoot({ phase: "restoring-overlay", message: "Restoring workspace…", progress: null });
  const unzipped = unzipSync(rawBytes);
  const entries = Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"));
  if (entries.some(([p]) => p.replace(/^\/+/, "").startsWith("vendor/"))) {
    persistVendor = true;
  }
  emitWorkerLog("info", `restoreOverlay: unzipped ${entries.length} files (persistVendor=${persistVendor})`);
  const hasApp = entries.some(([p]) => p.includes("Illuminate/Foundation/Application.php"));
  console.log(`[Worker Persistence] restoreOverlay: unzipped ${entries.length} files (persistVendor=${persistVendor}, hasApp=${hasApp})`);
  const total = entries.length || 1;
  let i = 0;
  for (const [rel, data] of entries) {
    if (!rel || rel.endsWith("/")) continue;
    const abs = `/workspace/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipImportPath(abs)) continue;
    const dir = abs.slice(0, abs.lastIndexOf("/"));
    try {
      if (dir) php.mkdirTree(dir);
      php.writeFile(abs, data);
    } catch (err) {
      console.warn(`[Worker Persistence] Failed writing ${abs}:`, err);
      emitWorkerLog("warn", `Failed writing ${abs}`, { error: String(err) });
    }
    i++;
    if (i === total || i % 120 === 0) {
      setBoot({ phase: "restoring-overlay", message: `Restoring workspace… (${i}/${total})`, progress: Math.min(1, i / total) });
      await yieldToEvents();
    }
  }
  sanitizeComposerAutoloader();
  return true;
}

async function loadSettingsFromIdb(): Promise<void> {
  try {
    const s = await idbGetSettings();
    if (s && s.version === 1) {
      persistVendor = !!s.persistVendor;
    }
  } catch {
    // ignore
  }
}

async function setPersistVendor(next: boolean): Promise<void> {
  persistVendor = !!next;
  await idbPutSettings({ version: 1, persistVendor, updatedAt: new Date().toISOString() });
}

async function rebootWorkspace({ clearOverlay, clearSettings }: { clearOverlay: boolean; clearSettings: boolean }): Promise<void> {
  await init();

  // Prevent any pending/async persistence from re-writing the overlay snapshot while we're resetting.
  persistSuspended = true;
  try {
    if (persistTimer !== null) {
      try {
        clearTimeout(persistTimer);
      } catch {
        // ignore
      }
      persistTimer = null;
    }
    try {
      await persistInFlight;
    } catch {
      // ignore
    }
  } finally {
    // Keep suspended until after the workspace is rebuilt.
  }

  if (clearOverlay) await idbDeleteSnapshot();
  if (clearOverlay) await idbDeleteBaseline();
  if (clearOverlay) {
    baselineInMemory = null;
    baselineUpdatedAt = null;
  }
  if (clearSettings) {
    await idbDeleteSettings();
    persistVendor = false;
  }

  // Best-effort: wipe the entire workspace tree in one go. This is both faster and more reliable
  // than attempting to enumerate entries (which may omit dotfiles on some FS backends).
  try {
    if (php.isDir("/workspace")) php.rmdir("/workspace", { recursive: true });
  } catch {
    // ignore and fall back to manual deletion below
  }
  try {
    php.mkdirTree("/workspace");
  } catch {
    // ignore
  }

  // Make sure bootstrap marker is removed even if listFiles() omits dotfiles.
  try {
    if (php.isFile("/workspace/.playground_bootstrapped")) php.unlink("/workspace/.playground_bootstrapped");
  } catch {
    // ignore
  }
  const entries: string[] = (() => {
    try {
      return php.listFiles("/workspace");
    } catch {
      return [];
    }
  })();
  for (const name of entries) {
    if (name === "." || name === "..") continue;
    if (name === "lost+found") continue;
    const p = `/workspace/${name}`;
    try {
      // Avoid calling rmdir() on regular files — some FS implementations
      // log noisy errors (e.g. ErrnoError 54) even though we recover.
      if (php.isDir(p)) php.rmdir(p, { recursive: true });
      else php.unlink(p);
    } catch {
      // Best-effort: try both operations to leave the workspace empty.
      try {
        php.unlink(p);
      } catch {
        try {
          php.rmdir(p, { recursive: true });
        } catch {
          // ignore
        }
      }
    }
  }

  // Reinstall base on next init.
  php = null;
  requestHandler = null;
  status = null;
  baseUrl = null;
  absoluteUrl = null;
  initPromise = null;
  if (persistTimer !== null) {
    try {
      clearTimeout(persistTimer);
    } catch {
      // ignore
    }
  }
  persistTimer = null;
  persistInFlight = null;
  await init();
  persistSuspended = false;
}

async function init(): Promise<void> {
  if (php) return;
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      baseUrl = BASE_URL;
      absoluteUrl = ABSOLUTE_URL;

      boot = { phase: "booting-runtime", message: "Booting PHP…", progress: null };
      emitStatus({
        ready: false,
        mode: "stub",
        installedLaravel: false,
        rootfsZipAvailable: await isRootfsZipAvailable(),
        boot,
        scope: SCOPE,
        baseUrl
      });

      await yieldToEvents();
      const runtimeId = await createPhpRuntime();
      php = new PHP(runtimeId);
      registerPhpBridge(php);
      try {
        await php.setSpawnHandler(sandboxedSpawnHandlerFactory(() => Promise.resolve({ php, reap: () => {} })));
      } catch (err) {
        // ignore
      }
      requestHandler = createRequestHandler();
      try {
        (php as any).enableRuntimeRotation?.({
          recreateRuntime: async () => createPhpRuntime(),
          maxRequests: 200
        });
      } catch {
        // ignore
      }
      missingViewHealAttempted = false;

      setBoot({ phase: "booting-runtime", message: "Preparing workspace…", progress: null });
      await loadSettingsFromIdb();
      await ensureBootstrapped(ORIGIN, { emitReady: false });
      // Apply persisted overlay after base image install.
      await restoreOverlayFromIdb();
      // Recompute status and emit ready after overlay restore.
      await ensureBootstrapped(ORIGIN, { emitReady: true });
    } catch (e) {
      emitWorkerLog("error", "PHP runtime boot failed", { error: String(e), stack: (e as any)?.stack });
      throw e;
    }
  })();

  try {
    await initPromise;
  } finally {
    // Keep initPromise around if init failed; callers will see the rejection.
  }
}

async function list(path: string): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>> {
  await init();
  const safePath = ensureWorkspacePath(path);
  const names: string[] = php.listFiles(safePath);
  const out: Array<{ name: string; path: string; type: "file" | "dir" }> = [];
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const childPath = safePath.endsWith("/") ? `${safePath}${name}` : `${safePath}/${name}`;
    const type = php.isDir(childPath) ? "dir" : "file";
    out.push({ name, path: childPath, type });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function getPhpPlatform(): Promise<{ version: string; extensions: string[] }> {
  await init();
  const response = await php.run({
    code: "<?php echo json_encode(['version' => PHP_VERSION, 'extensions' => array_values(array_unique(array_map('strtolower', get_loaded_extensions())))]);"
  });
  const parsed = JSON.parse(String(response.text ?? "")) as { version?: unknown; extensions?: unknown };
  const version = typeof parsed.version === "string" ? parsed.version : PHP_VERSION;
  const extensions = Array.isArray(parsed.extensions)
    ? parsed.extensions.filter((value): value is string => typeof value === "string").sort((left, right) => left.localeCompare(right))
    : [];
  if (!extensions.length) throw new Error("Unable to inspect the PHP-WASM extension platform");
  return { version, extensions };
}

async function allFiles(): Promise<string[]> {
  await init();
  const root = "/workspace";
  const out: string[] = [];
  const MAX = 8000;

  const shouldSkipDir = (dir: string) => {
    if (dir.startsWith("/workspace/vendor")) return true;
    if (dir.includes("/node_modules")) return true;
    if (dir.startsWith("/workspace/storage/framework/cache")) return true;
    if (dir.startsWith("/workspace/storage/framework/views")) return true;
    return false;
  };

  const walk = (dir: string) => {
    if (out.length >= MAX) return;
    if (shouldSkipDir(dir)) return;
    let entries: string[] = [];
    try {
      entries = php.listFiles(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const abs = `${dir}/${name}`.replace(/\/+/g, "/");
      try {
        if (php.isDir(abs)) walk(abs);
        else if (php.isFile(abs)) out.push(abs);
      } catch {
        // ignore
      }
      if (out.length >= MAX) return;
    }
  };

  walk(root);
  return out.sort((a, b) => a.localeCompare(b));
}

async function searchText(query: string): Promise<Array<{ path: string; line: number; column: number; lineText: string }>> {
  await init();
  const q = query.trim();
  if (!q) return [];

  const root = "/workspace";
  const MAX_MATCHES = 500;
  const MAX_FILE_BYTES = 512 * 1024;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  const shouldSkipDir = (dir: string) => {
    if (dir.startsWith("/workspace/vendor")) return true;
    if (dir.includes("/node_modules")) return true;
    if (dir.startsWith("/workspace/storage/framework/cache")) return true;
    if (dir.startsWith("/workspace/storage/framework/views")) return true;
    return false;
  };

  const shouldSkipFile = (filePath: string) => {
    if (filePath.startsWith("/workspace/vendor/")) return true;
    if (filePath.includes("/node_modules/")) return true;
    if (filePath.endsWith(".sqlite")) return true;
    if (filePath.startsWith("/workspace/storage/framework/sessions/")) return true;
    if (filePath.startsWith("/workspace/storage/logs/")) return true;
    return false;
  };

  const out: Array<{ path: string; line: number; column: number; lineText: string }> = [];
  const qLower = q.toLowerCase();

  const upperBound = (arr: number[], value: number) => {
    let lo = 0;
    let hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (arr[mid]! <= value) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const searchFile = (filePath: string, bytes: Uint8Array) => {
    // Heuristic: skip likely-binary files.
    for (let i = 0; i < Math.min(bytes.length, 4096); i++) {
      if (bytes[i] === 0) return;
    }
    const text = decoder.decode(bytes);
    if (!text) return;

    const hay = text.toLowerCase();
    if (!hay.includes(qLower)) return;

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) lineStarts.push(i + 1);
    }

    let idx = 0;
    while (out.length < MAX_MATCHES) {
      const found = hay.indexOf(qLower, idx);
      if (found === -1) break;
      idx = found + Math.max(1, qLower.length);

      const lineIndex = Math.max(0, upperBound(lineStarts, found) - 1);
      const lineStart = lineStarts[lineIndex] ?? 0;
      const lineEnd = text.indexOf("\n", lineStart);
      const rawLine = (lineEnd === -1 ? text.slice(lineStart) : text.slice(lineStart, lineEnd)).replace(/\r$/, "");
      const lineNumber = lineIndex + 1;
      const column = found - lineStart + 1;

      out.push({
        path: filePath,
        line: lineNumber,
        column,
        lineText: rawLine
      });
    }
  };

  const walk = (dir: string) => {
    if (out.length >= MAX_MATCHES) return;
    if (shouldSkipDir(dir)) return;

    let entries: string[] = [];
    try {
      entries = php.listFiles(dir);
    } catch {
      return;
    }

    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const abs = `${dir}/${name}`.replace(/\/+/g, "/");
      try {
        if (php.isDir(abs)) {
          walk(abs);
        } else if (php.isFile(abs)) {
          if (shouldSkipFile(abs)) continue;
          const bytes = php.readFileAsBuffer(abs) as Uint8Array;
          if (!bytes || bytes.byteLength > MAX_FILE_BYTES) continue;
          searchFile(abs, bytes);
        }
      } catch {
        // ignore
      }
      if (out.length >= MAX_MATCHES) return;
    }
  };

  walk(root);
  return out;
}

async function mkdir(path: string): Promise<void> {
  await init();
  php.mkdirTree(ensureWorkspacePath(path));
  schedulePersistOverlay();
}

async function deletePath(path: string): Promise<void> {
  await init();
  const abs = ensureWorkspacePath(path);
  try {
    if (php.isDir(abs)) php.rmdir(abs, { recursive: true });
    else php.unlink(abs);
  } catch {
    try {
      php.rmdir(abs, { recursive: true });
    } catch {
      try {
        php.unlink(abs);
      } catch {
        // ignore
      }
    }
  }
  schedulePersistOverlay();
}

function copyRecursive(fromPath: string, toPath: string): void {
  if (php.isDir(fromPath)) {
    php.mkdirTree(toPath);
    const entries: string[] = php.listFiles(fromPath);
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const childFrom = `${fromPath}/${name}`.replace(/\/+/g, "/");
      const childTo = `${toPath}/${name}`.replace(/\/+/g, "/");
      copyRecursive(childFrom, childTo);
    }
    return;
  }
  const dir = toPath.slice(0, toPath.lastIndexOf("/"));
  if (dir) php.mkdirTree(dir);
  php.writeFile(toPath, php.readFileAsBuffer(fromPath));
}

async function renamePath(fromPath: string, toPath: string): Promise<void> {
  await init();
  const absFrom = ensureWorkspacePath(fromPath);
  const absTo = ensureWorkspacePath(toPath);
  const toDir = absTo.slice(0, absTo.lastIndexOf("/"));
  if (toDir) php.mkdirTree(toDir);
  try {
    if (typeof (php as any).rename === "function") {
      (php as any).rename(absFrom, absTo);
    } else {
      copyRecursive(absFrom, absTo);
      await deletePath(absFrom);
    }
  } catch {
    // Fallback for cross-mount renames etc.
    copyRecursive(absFrom, absTo);
    await deletePath(absFrom);
  }
  schedulePersistOverlay();
}

async function listSnapshots(): Promise<Array<{ name: string; updatedAt: string; bytes: number }>> {
  await init();
  return await idbListNamedSnapshots();
}

async function saveSnapshot(name: string, options?: { includeVendor?: boolean }): Promise<void> {
  await init();
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const zip = exportOverlayZipBytes(options);
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
  await idbPutNamedSnapshot({ version: 1, zip: buf, updatedAt: new Date().toISOString(), name: n });
}

async function loadSnapshot(name: string): Promise<void> {
  await init();
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const snap = await idbGetNamedSnapshot(n);
  if (!snap) throw new Error(`Snapshot not found: ${n}`);
  // Load snapshot into the active overlay slot, then reboot so it gets applied after base install.
  await idbPutSnapshot({ version: 1, zip: snap.zip, updatedAt: new Date().toISOString() });
  await rebootWorkspace({ clearOverlay: false, clearSettings: false });
}

async function deleteSnapshot(name: string): Promise<void> {
  await init();
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  await idbDeleteNamedSnapshot(n);
}

async function reset(): Promise<void> {
  await rebootWorkspace({ clearOverlay: true, clearSettings: true });
}

async function loadBaselineFromIdb(): Promise<PersistedBaseline | null> {
  const baseline = await idbGetBaseline();
  if (!baseline || baseline.version !== 1 || !(baseline.zip instanceof ArrayBuffer)) return null;
  return baseline;
}

async function getBaselineMap(options: { includeVendor: boolean }): Promise<Record<string, Uint8Array> | null> {
  const baseline = await loadBaselineFromIdb();
  if (!baseline) return null;
  if (baselineInMemory && baselineUpdatedAt && baseline.updatedAt === baselineUpdatedAt) return baselineInMemory;
  const unzipped = unzipSync(new Uint8Array(baseline.zip));
  const map: Record<string, Uint8Array> = {};
  for (const [rel, data] of Object.entries(unzipped)) {
    if (!rel || rel.endsWith("/")) continue;
    const abs = `${WORKSPACE_ROOT}/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipBaselinePath(abs, options.includeVendor)) continue;
    map[rel] = data;
  }
  baselineInMemory = map;
  baselineUpdatedAt = baseline.updatedAt;
  return map;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

function looksBinary(bytes: Uint8Array): boolean {
  const n = Math.min(bytes.byteLength, 8000);
  for (let i = 0; i < n; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function decodeUtf8(bytes: Uint8Array): string {
  // fatal=false for best-effort decode; we separately block obvious binary.
  const decoder = new TextDecoder("utf-8", { fatal: false });
  return decoder.decode(bytes);
}

async function setBaseline(options?: { includeVendor?: boolean }): Promise<void> {
  await init();
  const includeVendor = !!options?.includeVendor;
  const zip = exportWorkspaceZipBytes({ includeVendor });
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength);
  const updatedAt = new Date().toISOString();
  await idbPutBaseline({ version: 1, zip: buf, updatedAt });
  baselineInMemory = null;
  baselineUpdatedAt = updatedAt;
}

async function ensureBaseline(options: { includeVendor: boolean }): Promise<Record<string, Uint8Array>> {
  const existing = await getBaselineMap(options);
  if (existing) return existing;
  await setBaseline({ includeVendor: options.includeVendor });
  const created = await getBaselineMap(options);
  if (!created) throw new Error("Failed to create baseline");
  return created;
}

async function getChanges(options?: { includeVendor?: boolean }): Promise<{
  added: string[];
  modified: string[];
  deleted: string[];
  baselineReady: boolean;
}> {
  await init();
  const includeVendor = !!options?.includeVendor;
  const baseline = await getBaselineMap({ includeVendor });
  if (!baseline) return { added: [], modified: [], deleted: [], baselineReady: false };

  const added: string[] = [];
  const modified: string[] = [];
  const deleted: string[] = [];

  const currentZip = exportWorkspaceZipBytes({ includeVendor });
  const current = unzipSync(currentZip);

  const currentKeys = new Set<string>();
  for (const [rel, data] of Object.entries(current)) {
    if (!rel || rel.endsWith("/")) continue;
    const abs = `${WORKSPACE_ROOT}/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipBaselinePath(abs, includeVendor)) continue;
    currentKeys.add(rel);
    const baseBytes = baseline[rel];
    if (!baseBytes) added.push(`${WORKSPACE_ROOT}/${rel}`);
    else if (!bytesEqual(baseBytes, data)) modified.push(`${WORKSPACE_ROOT}/${rel}`);
  }

  for (const rel of Object.keys(baseline)) {
    if (!currentKeys.has(rel)) deleted.push(`${WORKSPACE_ROOT}/${rel}`);
  }

  const sort = (a: string, b: string) => a.localeCompare(b);
  return {
    added: added.sort(sort),
    modified: modified.sort(sort),
    deleted: deleted.sort(sort),
    baselineReady: true
  };
}

function listFilesRecursive(absPath: string, includeVendor: boolean): string[] {
  const out: string[] = [];
  const walk = (abs: string) => {
    if (shouldSkipBaselinePath(abs, includeVendor)) return;
    if (php.isDir(abs)) {
      const entries: string[] = php.listFiles(abs);
      for (const name of entries) {
        if (name === "." || name === "..") continue;
        walk(`${abs}/${name}`.replace(/\/+/g, "/"));
      }
      return;
    }
    if (php.isFile(abs)) out.push(abs);
  };
  walk(absPath);
  return out;
}

async function revertPaths(paths: string[], options?: { includeVendor?: boolean }): Promise<void> {
  await init();
  const includeVendor = !!options?.includeVendor;
  const baseline = await ensureBaseline({ includeVendor });

  const toRevert = Array.isArray(paths) ? paths : [];
  for (const input of toRevert) {
    const abs = ensureWorkspacePath(input);
    const relBase = abs.startsWith(WORKSPACE_ROOT + "/") ? abs.slice(WORKSPACE_ROOT.length + 1) : "";
    const isDir = (() => {
      try {
        return php.isDir(abs);
      } catch {
        return false;
      }
    })();

    if (isDir) {
      const prefixRel = relBase ? `${relBase.replace(/^\/+/, "").replace(/\/+$/, "")}/` : "";
      const baselineRels = Object.keys(baseline).filter((r) => (prefixRel ? r.startsWith(prefixRel) : true));
      const baselineSet = new Set(baselineRels.map((r) => `${WORKSPACE_ROOT}/${r}`));
      const currentFiles = listFilesRecursive(abs, includeVendor);

      for (const f of currentFiles) {
        if (!baselineSet.has(f)) {
          try {
            php.unlink(f);
          } catch {
            // ignore
          }
        }
      }

      for (const rel of baselineRels) {
        const dst = `${WORKSPACE_ROOT}/${rel}`;
        const dir = dst.slice(0, dst.lastIndexOf("/"));
        if (dir) php.mkdirTree(dir);
        php.writeFile(dst, baseline[rel]!);
      }

      continue;
    }

    const baseBytes = relBase ? baseline[relBase] : undefined;
    if (!baseBytes) {
      try {
        if (php.isFile(abs)) php.unlink(abs);
        else php.rmdir(abs, { recursive: true });
      } catch {
        // ignore
      }
    } else {
      const dir = abs.slice(0, abs.lastIndexOf("/"));
      if (dir) php.mkdirTree(dir);
      php.writeFile(abs, baseBytes);
    }
  }

  schedulePersistOverlay();
}

async function getDiffTexts(
  path: string,
  options?: { includeVendor?: boolean }
): Promise<{ baseline: string | null; current: string | null; note?: string }> {
  await init();
  const includeVendor = !!options?.includeVendor;
  const abs = ensureWorkspacePath(path);
  if (shouldSkipBaselinePath(abs, includeVendor)) {
    return { baseline: null, current: null, note: "This path is not tracked for changes/diff." };
  }

  const baseline = await getBaselineMap({ includeVendor });
  if (!baseline) throw new Error("Baseline not set yet");

  const rel = abs.startsWith(WORKSPACE_ROOT + "/") ? abs.slice(WORKSPACE_ROOT.length + 1) : "";
  const baseBytes = rel ? baseline[rel] : undefined;

  const MAX_BYTES = 1024 * 1024; // 1MB per side
  const baseTooLarge = !!baseBytes && baseBytes.byteLength > MAX_BYTES;
  const baseBinary = !!baseBytes && !baseTooLarge && looksBinary(baseBytes);
  const baselineText = !baseBytes || baseTooLarge || baseBinary ? null : decodeUtf8(baseBytes);

  let curBytes: Uint8Array | null = null;
  try {
    if (php.isFile(abs)) curBytes = php.readFileAsBuffer(abs) as Uint8Array;
  } catch {
    curBytes = null;
  }
  const curTooLarge = !!curBytes && curBytes.byteLength > MAX_BYTES;
  const curBinary = !!curBytes && !curTooLarge && looksBinary(curBytes);
  const currentText = !curBytes || curTooLarge || curBinary ? null : decodeUtf8(curBytes);

  let note: string | undefined;
  if (baseTooLarge || curTooLarge) note = "Diff is disabled for files larger than 1MB.";
  else if (baseBinary || curBinary) note = "Diff is disabled for binary files.";

  return { baseline: baselineText, current: currentText, note };
}

function isProbablyTopDirArchive(paths: string[]): string | null {
  const normalized = paths
    .map((p) => String(p).replace(/\\/g, "/").replace(/^\/+/, "").trim())
    .filter((p) => p && !p.endsWith("/"));
  if (!normalized.length) return null;

  const firstSegs = new Set(normalized.map((p) => p.split("/")[0] ?? ""));
  if (firstSegs.size !== 1) return null;
  const seg = Array.from(firstSegs)[0]!;
  if (!seg) return null;

  // If there are any root-level files (no slash), it's not a wrapper dir.
  if (normalized.some((p) => !p.includes("/"))) return null;

  // Require that the archive looks like a Laravel project inside the top dir.
  const hasLaravelMarker = normalized.some(
    (p) => p === `${seg}/artisan` || p === `${seg}/composer.json` || p.startsWith(`${seg}/app/`) || p.startsWith(`${seg}/routes/`)
  );
  return hasLaravelMarker ? seg : null;
}

async function clearWorkspaceContents({ keepMarker }: { keepMarker: boolean }): Promise<void> {
  const keep = new Set<string>(keepMarker ? [".playground_bootstrapped"] : []);
  const entries: string[] = (() => {
    try {
      return php.listFiles(WORKSPACE_ROOT);
    } catch {
      return [];
    }
  })();

  // Best-effort: delete common dotfiles explicitly (listFiles may omit them).
  const dotCandidates = [".env", ".playground_bootstrapped", ".gitignore"];
  for (const name of dotCandidates) {
    if (keep.has(name)) continue;
    const p = `${WORKSPACE_ROOT}/${name}`;
    try {
      if (php.isFile(p)) php.unlink(p);
    } catch {
      // ignore
    }
  }

  for (const name of entries) {
    if (name === "." || name === "..") continue;
    if (name === "lost+found") continue;
    if (keep.has(name)) continue;
    const p = `${WORKSPACE_ROOT}/${name}`;
    try {
      php.rmdir(p, { recursive: true });
    } catch {
      try {
        php.unlink(p);
      } catch {
        // ignore
      }
    }
  }
}

async function importZip(buffer: ArrayBuffer, options?: { mode?: "merge" | "replace"; persistVendor?: boolean }): Promise<void> {
  await init();
  const mode = options?.mode === "replace" ? "replace" : "merge";
  const shouldPersistVendor = !!options?.persistVendor;

  // Update settings first so persistence behavior matches the imported workspace.
  await setPersistVendor(shouldPersistVendor);
  if (mode === "replace") {
    await idbDeleteSnapshot();
    await clearWorkspaceContents({ keepMarker: true });
  }

  const unzipped = unzipSync(new Uint8Array(buffer));
  const keys = Object.keys(unzipped);
  const prefix = isProbablyTopDirArchive(keys);

  for (const [rawPath, data] of Object.entries(unzipped)) {
    const p = String(rawPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!p || p.endsWith("/")) continue;
    if (p.startsWith("__MACOSX/")) continue;
    if (p.endsWith(".DS_Store")) continue;

    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    if (!rel) continue;

    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${rel}`);
    if (shouldSkipImportPath(fullPath)) continue;
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) php.mkdirTree(dir);
    php.writeFile(fullPath, data);
  }

  // Ensure env/db are in a usable state and status reflects the imported workspace.
  try {
    const marker = `${WORKSPACE_ROOT}/.playground_bootstrapped`;
    if (!php.isFile(marker)) php.writeFile(marker, textEncoder.encode(new Date().toISOString()));
  } catch {
    // ignore
  }
  await ensureBootstrapped(ORIGIN);
  await rotatePhpRuntime(`importZip:${mode}`);
  await persistOverlayNow();
}

async function exportZip(options?: { includeVendor?: boolean }): Promise<ArrayBuffer> {
  await init();
  const includeVendor = options?.includeVendor !== false;
  const files: Record<string, Uint8Array> = {};
  const walk = async (dir: string, rel: string) => {
    const entries: string[] = php.listFiles(dir);
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      if (!includeVendor && dir === "/workspace" && name === "vendor") continue;
      if (dir === "/workspace" && name === "node_modules") continue;
      const abs = `${dir}/${name}`.replace(/\/+/g, "/");
      const childRel = rel ? `${rel}/${name}` : name;
      if (php.isDir(abs)) {
        await walk(abs, childRel);
      } else {
        files[childRel] = php.readFileAsBuffer(abs);
      }
    }
  };
  await walk("/workspace", "");
  const zipped = zipSync(files, { level: 6 });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength);
}

let activePromptId: string | null = null;
let activePromptResolver: ((res: { status: "ok" | "cancelled"; value?: any }) => void) | null = null;
let promptSeq = 0;

function submitTerminalInput(promptId: string, value: any): Promise<void> {
  console.log("[Worker API] submitTerminalInput:", promptId, "active:", activePromptId, "value:", value);
  if (activePromptId === promptId && activePromptResolver) {
    const res = activePromptResolver;
    activePromptId = null;
    activePromptResolver = null;
    res({ status: "ok", value });
  } else {
    console.warn("[Worker API] submitTerminalInput: no matching activePromptId", promptId, activePromptId);
  }
  return Promise.resolve();
}

function cancelTerminalInput(promptId?: string): Promise<void> {
  console.log("[Worker API] cancelTerminalInput:", promptId, "active:", activePromptId);
  if (activePromptResolver && (!promptId || activePromptId === promptId)) {
    const res = activePromptResolver;
    activePromptId = null;
    activePromptResolver = null;
    res({ status: "cancelled" });
  }
  return Promise.resolve();
}

async function runArtisan(args: string[]): Promise<ArtisanResult> {
  await init();
  cancelTerminalInput();
  sanitizeComposerAutoloader();
  try {
    const argv = ["artisan", ...(Array.isArray(args) ? args : [])];
    const argvJson = JSON.stringify(argv).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

    const code = `<?php
chdir('/workspace');
$argv = json_decode('${argvJson}', true) ?: [];
$argc = count($argv);
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = $argc;

if (!defined('STDIN')) define('STDIN', fopen('php://stdin', 'r'));
if (!defined('STDOUT')) define('STDOUT', fopen('php://stdout', 'w'));
if (!defined('STDERR')) define('STDERR', fopen('php://stderr', 'w'));

define('LARAVEL_START', microtime(true));
if (file_exists('/workspace/vendor/autoload.php')) {
    require_once '/workspace/vendor/autoload.php';
}

if (!class_exists('PlaygroundBridge', false)) {
class PlaygroundBridge {
    public static $recentOutput = '';
    public static $currentQuestion = null;

    public static function onOutput(string $str): void {
        self::$recentOutput .= $str;
    }

    public static function getAndClearOutput(): string {
        $out = self::$recentOutput;
        self::$recentOutput = '';
        return $out;
    }

    public static function askUser(array $promptData): mixed {
        $recent = self::getAndClearOutput();
        $promptData['action'] = 'terminal_prompt';
        if (!isset($promptData['bufferedOutput']) || $promptData['bufferedOutput'] === '') {
            $promptData['bufferedOutput'] = $recent;
        }
        $resJson = post_message_to_js(json_encode($promptData));
        $res = json_decode($resJson, true);
        if (!$res || ($res['status'] ?? '') === 'cancelled') {
            throw new \\RuntimeException('Command cancelled by user.');
        }
        return $res['value'] ?? null;
    }

    public static function handlePromptsFallback($prompt): mixed {
        $type = match (true) {
            $prompt instanceof \\Laravel\\Prompts\\PasswordPrompt => 'password',
            $prompt instanceof \\Laravel\\Prompts\\ConfirmPrompt => 'confirm',
            $prompt instanceof \\Laravel\\Prompts\\SelectPrompt => 'select',
            $prompt instanceof \\Laravel\\Prompts\\MultiSelectPrompt => 'multiselect',
            $prompt instanceof \\Laravel\\Prompts\\SuggestPrompt => 'suggest',
            $prompt instanceof \\Laravel\\Prompts\\SearchPrompt => 'search',
            $prompt instanceof \\Laravel\\Prompts\\MultiSearchPrompt => 'multisearch',
            $prompt instanceof \\Laravel\\Prompts\\TextareaPrompt => 'textarea',
            default => 'text',
        };

        $options = property_exists($prompt, 'options') ? $prompt->options : [];
        if (is_callable($options)) {
            $options = [];
        }

        $error = null;
        while (true) {
            $label = $prompt->label ?? '';
            $placeholder = $prompt->placeholder ?? '';
            $default = $prompt->default ?? null;
            $hint = $prompt->hint ?? '';

            $val = self::askUser([
                'type' => $type,
                'label' => $label,
                'placeholder' => $placeholder,
                'default' => $default,
                'options' => $options,
                'hint' => $hint,
                'error' => $error,
                'hidden' => ($type === 'password'),
            ]);

            // Required validation
            if ($prompt->required !== false) {
                $isInvalid = ($val === '' || $val === [] || $val === false || $val === null);
                if ($isInvalid) {
                    $error = (is_string($prompt->required) && strlen($prompt->required) > 0)
                        ? $prompt->required
                        : 'Required.';
                    continue;
                }
            }

            // Custom validator closure
            if (isset($prompt->validate) && is_callable($prompt->validate)) {
                $validationError = ($prompt->validate)($val);
                if (is_string($validationError) && strlen($validationError) > 0) {
                    $error = $validationError;
                    continue;
                }
            }

            // Transform
            if (isset($prompt->transform) && is_callable($prompt->transform)) {
                $val = ($prompt->transform)($val);
            }

            return $val;
        }
    }
}
}

if (!class_exists('PlaygroundInputStream', false)) {
class PlaygroundInputStream {
    public $context;
    private $buffer = '';

    public function stream_open($path, $mode, $options, &$opened_path) {
        return true;
    }

    public function stream_read($count) {
        if ($this->buffer === '') {
            $recent = PlaygroundBridge::getAndClearOutput();
            $q = PlaygroundBridge::$currentQuestion;
            $type = 'text';
            $options = null;
            $default = null;
            $label = $recent;

            if ($q instanceof \\Symfony\\Component\\Console\\Question\\ChoiceQuestion) {
                $type = $q->isMultiselect() ? 'multiselect' : 'select';
                $options = $q->getChoices();
                $default = $q->getDefault();
                $label = $q->getQuestion();
            } elseif ($q instanceof \\Symfony\\Component\\Console\\Question\\ConfirmationQuestion) {
                $type = 'confirm';
                $default = $q->getDefault();
                $label = $q->getQuestion();
            } elseif ($q && $q->isHidden()) {
                $type = 'password';
                $label = $q->getQuestion();
            } elseif ($q) {
                $default = $q->getDefault();
                $label = $q->getQuestion();
            } else {
                if (preg_match('/password|secret/i', $recent)) {
                    $type = 'password';
                }
            }

            $cleanRecent = preg_replace('/\\x1b\\[[0-9;]*[a-zA-Z]/', '', $recent);
            $error = null;
            if (preg_match('/ERROR\\s+([^\\r\\n]+)/i', $cleanRecent, $errMatch)) {
                $error = trim($errMatch[1]);
            } elseif (preg_match('/Value\\s+.*\\s+is\\s+invalid/i', $cleanRecent, $errMatch)) {
                $error = trim($errMatch[0]);
            }

            $userVal = PlaygroundBridge::askUser([
                'type' => $type,
                'label' => $label,
                'default' => $default,
                'options' => $options,
                'error' => $error,
                'bufferedOutput' => $recent,
                'hidden' => ($type === 'password'),
            ]);

            if (is_array($userVal)) {
                $userVal = implode(',', $userVal);
            } elseif (is_bool($userVal)) {
                $userVal = $userVal ? 'yes' : 'no';
            } elseif ($q instanceof \\Symfony\\Component\\Console\\Question\\ChoiceQuestion && is_numeric($userVal)) {
                $choices = $q->getChoices();
                $keys = array_keys($choices);
                $idx = (int) $userVal;
                if (isset($keys[$idx])) {
                    $userVal = $keys[$idx];
                }
            }
            $this->buffer = ((string) $userVal) . "\\n";
        }

        $ret = substr($this->buffer, 0, $count);
        $this->buffer = (string) substr($this->buffer, strlen($ret));
        return $ret;
    }

    public function stream_eof() {
        return false;
    }

    public function stream_stat() {
        return [];
    }
}
}

if (!class_exists('PlaygroundConsoleOutput', false)) {
class PlaygroundConsoleOutput extends \\Symfony\\Component\\Console\\Output\\ConsoleOutput {
    protected function doWrite(string $message, bool $newline): void {
        PlaygroundBridge::onOutput($message . ($newline ? "\\n" : ""));
        parent::doWrite($message, $newline);
    }
}
}

if (!class_exists('PlaygroundQuestionHelper', false)) {
class PlaygroundQuestionHelper extends \\Symfony\\Component\\Console\\Helper\\QuestionHelper {
    public function ask(\\Symfony\\Component\\Console\\Input\\InputInterface $input, \\Symfony\\Component\\Console\\Output\\OutputInterface $output, \\Symfony\\Component\\Console\\Question\\Question $question): mixed {
        PlaygroundBridge::$currentQuestion = $question;
        try {
            return parent::ask($input, $output, $question);
        } finally {
            PlaygroundBridge::$currentQuestion = null;
        }
    }
}
}

if (!in_array('playground-input', stream_get_wrappers())) {
    stream_wrapper_register('playground-input', PlaygroundInputStream::class);
}

try {
    $app = require '/workspace/bootstrap/app.php';
    $kernel = $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class);

    try {
        $app->bind(\\Illuminate\\Console\\OutputStyle::class, function ($app, $params) {
            return new class($params['input'], $params['output']) extends \\Illuminate\\Console\\OutputStyle {
                public function askQuestion(\\Symfony\\Component\\Console\\Question\\Question $question): mixed {
                    PlaygroundBridge::$currentQuestion = $question;
                    try {
                        return parent::askQuestion($question);
                    } finally {
                        PlaygroundBridge::$currentQuestion = null;
                    }
                }
            };
        });
    } catch (\\Throwable $e) {
        // ignore
    }

    if (class_exists(\\Laravel\\Prompts\\Prompt::class)) {
        \\Laravel\\Prompts\\Prompt::fallbackWhen(true);
        $promptClasses = [
            \\Laravel\\Prompts\\TextPrompt::class,
            \\Laravel\\Prompts\\PasswordPrompt::class,
            \\Laravel\\Prompts\\ConfirmPrompt::class,
            \\Laravel\\Prompts\\SelectPrompt::class,
            \\Laravel\\Prompts\\MultiSelectPrompt::class,
            \\Laravel\\Prompts\\SuggestPrompt::class,
            \\Laravel\\Prompts\\SearchPrompt::class,
            \\Laravel\\Prompts\\MultiSearchPrompt::class,
            \\Laravel\\Prompts\\TextareaPrompt::class,
        ];
        foreach ($promptClasses as $pc) {
            if (class_exists($pc)) {
                $pc::fallbackUsing(fn ($p) => PlaygroundBridge::handlePromptsFallback($p));
            }
        }
    }

    $stream = fopen('playground-input://stdin', 'r+');
    $input = new \\Symfony\\Component\\Console\\Input\\ArgvInput($argv);
    $input->setInteractive(true);
    $input->setStream($stream);
    $output = new PlaygroundConsoleOutput();

    try {
        $kernel->bootstrap();
        $ref = new \\ReflectionProperty($kernel, 'artisan');
        $artisan = $ref->getValue($kernel);
        if (!$artisan && method_exists($kernel, 'getArtisan')) {
            $artisan = $kernel->getArtisan();
        }
        if ($artisan) {
            $artisan->getHelperSet()->set(new PlaygroundQuestionHelper(), 'question');
        }
    } catch (\\Throwable $e) {
        // ignore
    }

    $status = $kernel->handle($input, $output);
    $kernel->terminate($input, $status);
    exit((int) $status);
} catch (Throwable $e) {
    $fp = fopen('php://stderr', 'w');
    fwrite($fp, (string) $e);
    fwrite($fp, "\\n");
    exit(1);
}
`;

    const response = await php.run({ code });
    const stdout = response.text;
    const stderr = response.errors;
    const exitCode = response.exitCode;
    const isReadOnlyTinker = args[0] === "tinker" && args.includes("--execute");
    if (!isReadOnlyTinker) {
      schedulePersistOverlay();
    }
    return { exitCode, stdout, stderr };
  } catch (e) {
    schedulePersistOverlay();
    return { exitCode: 1, stdout: "", stderr: String(e) };
  } finally {
    cancelTerminalInput();
  }
}

function registerPhpBridge(instance: PHP) {
  instance.onMessage(async (data: string) => {
    let msg: any;
    try {
      msg = JSON.parse(data);
    } catch {
      return "";
    }

    if (msg.action === "http_download") {
      try {
        const targetUrl = msg.url;
        console.log("[Worker Composer Download URL]", targetUrl);
        const composerProxyBase = (typeof import.meta !== "undefined" && (import.meta as any).env?.VITE_COMPOSER_PROXY_URL)
          ? String((import.meta as any).env.VITE_COMPOSER_PROXY_URL).replace(/\/+$/, "")
          : "/__composer_proxy__";
        const proxyUrl = `${composerProxyBase}?url=${encodeURIComponent(targetUrl)}`;
        const reqHeaders: Record<string, string> = {
          Accept: "*/*",
          ...(msg.headers || {})
        };
        const res = await fetch(proxyUrl, {
          method: msg.method || "GET",
          headers: reqHeaders
        });

        const statusCode = res.status;
        const statusText = res.statusText || (statusCode === 200 ? "OK" : "");

        const responseHeaders: string[] = [
          `HTTP/1.1 ${statusCode} ${statusText}`
        ];
        res.headers.forEach((val, key) => {
          responseHeaders.push(`${key}: ${val}`);
        });

        if (statusCode === 304) {
          return JSON.stringify({
            statusCode: 304,
            statusText: "Not Modified",
            headers: responseHeaders,
            body: ""
          });
        }

        const ct = (res.headers.get("content-type") || "").toLowerCase();
        if (targetUrl.includes(".json") && ct.includes("text/html")) {
          return JSON.stringify({
            statusCode: 502,
            statusText: "Proxy returned HTML fallback instead of JSON. Ensure Cloudflare Pages Function is deployed or VITE_COMPOSER_PROXY_URL is set.",
            headers: ["HTTP/1.1 502 Bad Gateway"],
            body: ""
          });
        }
        const isJson = ct.includes("application/json") || ct.includes("text/json");
        const isText = isJson || ct.includes("text/") || ct.includes("xml");

        if (isText && statusCode < 300) {
          const text = await res.text();
          return JSON.stringify({
            statusCode,
            statusText,
            headers: responseHeaders,
            body: text
          });
        } else {
          const arrayBuf = await res.arrayBuffer();
          const bytes = new Uint8Array(arrayBuf);
          let binary = "";
          const len = bytes.byteLength;
          const chunkSize = 8192;
          for (let i = 0; i < len; i += chunkSize) {
            const chunk = bytes.subarray(i, Math.min(i + chunkSize, len));
            binary += String.fromCharCode.apply(null, chunk as any);
          }
          const bodyBase64 = btoa(binary);
          return JSON.stringify({
            statusCode,
            statusText,
            headers: responseHeaders,
            bodyBase64
          });
        }
      } catch (e: any) {
        return JSON.stringify({
          statusCode: 599,
          statusText: "Network Error: " + (e?.message || String(e)),
          headers: ["HTTP/1.1 599 Network Error"],
          body: ""
        });
      }
    }

    if (msg.action === "terminal_prompt") {
      console.log("[Worker] terminal_prompt message from PHP:", msg);
      if (activePromptResolver) {
        activePromptResolver({ status: "cancelled" });
        activePromptResolver = null;
        activePromptId = null;
      }
      const promptId = `prompt_${Date.now()}_${++promptSeq}`;
      activePromptId = promptId;
      const promptPromise = new Promise<{ status: "ok" | "cancelled"; value?: any }>((resolve) => {
        activePromptResolver = resolve;
      });
      console.log("[Worker] Posting playground/terminal-prompt to main thread:", promptId);
      self.postMessage({
        type: "playground/terminal-prompt",
        prompt: {
          id: promptId,
          type: msg.type || "text",
          label: msg.label || msg.prompt || "",
          placeholder: msg.placeholder || "",
          default: msg.default ?? null,
          options: msg.options ?? null,
          error: msg.error ?? null,
          hint: msg.hint ?? null,
          bufferedOutput: msg.bufferedOutput ?? null,
          hidden: Boolean(msg.hidden || msg.type === "password")
        }
      });
      const result = await promptPromise;
      console.log("[Worker] Prompt resolved with result:", result);
      return JSON.stringify(result);
    }

    return "";
  });
}

const COMPOSER_BUILD_MARKER = "/composer/.composer_built_v4";

async function ensureComposerInstalled(): Promise<boolean> {
  try {
    if (php.isFile(COMPOSER_BUILD_MARKER)) return true;
  } catch {
    // not present
  }
  const zipBytes = await fetchZipBytes("/composer.zip");
  if (!zipBytes) return false;
  const unzipped = unzipSync(zipBytes);
  for (const [path, data] of Object.entries(unzipped)) {
    if (path.endsWith("/")) continue;
    const fullPath = `/composer/${path.replace(/^\/+/, "")}`;
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) php.mkdirTree(dir);
    php.writeFile(fullPath, data);
  }
  php.writeFile(COMPOSER_BUILD_MARKER, textEncoder.encode("v4"));
  return true;
}

async function runPhp(args: string[]): Promise<ArtisanResult> {
  await init();
  cancelTerminalInput();
  sanitizeComposerAutoloader();

  // php -v or php --version
  if (args.length === 0 || args[0] === "-v" || args[0] === "--version") {
    const code = `<?php
echo 'PHP ' . PHP_VERSION . ' (cli) (built: WebAssembly)' . PHP_EOL;
echo 'Copyright (c) The PHP Group' . PHP_EOL;
echo 'Zend Engine v' . zend_version() . ', Copyright (c) Zend Technologies' . PHP_EOL;
`;
    const response = await php.run({ code });
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // php -m (modules)
  if (args[0] === "-m") {
    const code = `<?php
echo "[PHP Modules]\\n";
$exts = get_loaded_extensions();
sort($exts, SORT_NATURAL | SORT_FLAG_CASE);
foreach ($exts as $e) echo $e . "\\n";
echo "\\n[Zend Modules]\\n";
`;
    const response = await php.run({ code });
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // php -i or php --info
  if (args[0] === "-i" || args[0] === "--info") {
    const code = `<?php phpinfo();`;
    const response = await php.run({ code });
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // php -r "code"
  if (args[0] === "-r") {
    const snippet = args.slice(1).join(" ");
    if (!snippet.trim()) {
      return { exitCode: 1, stdout: "", stderr: "php: no code specified for -r\\n" };
    }
    const cleanSnippet = snippet.trim();
    const code = `<?php
chdir('/workspace');
if (file_exists('/workspace/vendor/autoload.php')) {
    require_once '/workspace/vendor/autoload.php';
}
if (file_exists('/workspace/bootstrap/app.php')) {
    try {
        $app = require '/workspace/bootstrap/app.php';
        if ($app instanceof \\Illuminate\\Foundation\\Application) {
            $app->make(\\Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap();
        }
    } catch (\\Throwable $e) {
        // ignore if kernel boot fails
    }
}
try {
    ${cleanSnippet}${cleanSnippet.endsWith(";") ? "" : ";"}
    exit(0);
} catch (\\Throwable $e) {
    fwrite(fopen('php://stderr', 'w'), (string) $e . PHP_EOL);
    exit(1);
}
`;
    const response = await php.run({ code });
    schedulePersistOverlay();
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // php artisan ...
  if (args[0] === "artisan") {
    return runArtisan(args.slice(1));
  }

  // php <script.php>
  if (args[0] && !args[0].startsWith("-")) {
    const filePath = args[0].startsWith("/") ? args[0] : `/workspace/${args[0]}`;
    if (!php.fileExists(filePath)) {
      return { exitCode: 1, stdout: "", stderr: `Could not open input file: ${args[0]}\\n` };
    }
    const code = `<?php
chdir(dirname('${filePath}'));
require '${filePath}';
`;
    const response = await php.run({ code });
    schedulePersistOverlay();
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  return {
    exitCode: 1,
    stdout: "",
    stderr: `Usage: php [-v] [-m] [-r <code>] [file.php] [artisan <command>]\\n`
  };
}

async function runComposer(args: string[]): Promise<ArtisanResult> {
  await init();
  const ok = await ensureComposerInstalled();
  if (!ok) {
    return { exitCode: 1, stdout: "", stderr: "composer.zip not available" };
  }

  try {
    if (!php.isDir("/workspace/.composer")) php.mkdirTree("/workspace/.composer");
  } catch {
    // ignore
  }

  const argv = ["composer", ...(Array.isArray(args) ? args : [])];
  const argvJson = JSON.stringify(argv).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  const code = `<?php
chdir('/workspace');
ini_set('memory_limit', '1G');
putenv('COMPOSER_HOME=/workspace/.composer');
putenv('COMPOSER_CACHE_DIR=/workspace/.composer/cache');
putenv('COMPOSER_DISABLE_XDEBUG_WARN=1');
putenv('COMPOSER_ALLOW_SUPERUSER=1');

$argv = json_decode('${argvJson}', true) ?: [];
$argc = count($argv);
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = $argc;
$_SERVER['COMPOSER_HOME'] = '/workspace/.composer';

try {
    require '/composer/bin/composer';
    exit(0);
} catch (Throwable $e) {
    $fp = fopen('php://stderr', 'w');
    fwrite($fp, (string) $e . "\\n");
    exit(1);
}
`;

  try {
    const streamedResponse = await php.runStream({ code });
    let stdout = "";
    let stderr = "";
    const decoder = new TextDecoder();

    const readStream = async (stream: ReadableStream<Uint8Array>, isStderr: boolean) => {
      const reader = stream.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.length > 0) {
            const chunk = decoder.decode(value, { stream: true });
            if (isStderr) {
              stderr += chunk;
            } else {
              stdout += chunk;
            }
            self.postMessage({
              type: "playground/composer-output",
              data: {
                stream: isStderr ? "stderr" : "stdout",
                chunk,
                timestamp: Date.now()
              }
            });
          }
        }
      } catch {
        // Stream reading completed or interrupted
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore
        }
      }
    };

    await Promise.all([
      readStream(streamedResponse.stdout, false),
      readStream(streamedResponse.stderr, true),
      streamedResponse.finished
    ]);

    const exitCode = await streamedResponse.exitCode;

    const isModifyingCommand = args.some((a) =>
      ["require", "remove", "update", "install", "dump-autoload"].includes(a)
    );
    if (exitCode === 0 && isModifyingCommand) {
      clearLaravelBootstrapCachePhp();
      sanitizeComposerAutoloader();
      await setPersistVendor(true);
      await persistOverlayNow();
      await rotatePhpRuntime("composer-package-change");
    } else {
      schedulePersistOverlay();
    }
    return { exitCode, stdout, stderr };
  } catch (e) {
    schedulePersistOverlay();
    return { exitCode: 1, stdout: "", stderr: String(e) };
  }
}

async function sqliteQuery(sql: string, options?: { maxRows?: number }): Promise<any> {
  await init();
  const raw = String(sql ?? "");
  if (!raw.trim()) return { ok: false, error: "Empty SQL" };
  if (raw.length > 64 * 1024) return { ok: false, error: "SQL too large (max 64KB)" };

  const maxRows = Math.max(1, Math.min(2000, Math.floor(options?.maxRows ?? 200)));
  const payloadJson = JSON.stringify({ sql: raw, maxRows }).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  const code = `<?php
chdir('/workspace');
$payload = json_decode('${payloadJson}', true) ?: [];
$sql = (string)($payload['sql'] ?? '');
$maxRows = (int)($payload['maxRows'] ?? 200);
if ($maxRows < 1) $maxRows = 1;
if ($maxRows > 2000) $maxRows = 2000;

try {
    $dbPath = '/workspace/database/database.sqlite';
    if (!file_exists($dbPath)) {
        // Create an empty DB file so queries like listing tables still work.
        @mkdir(dirname($dbPath), 0777, true);
        @touch($dbPath);
    }

    $pdo = new PDO('sqlite:' . $dbPath);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);

    $stmt = $pdo->prepare($sql);
    $stmt->execute();

    $colCount = (int) $stmt->columnCount();
    if ($colCount > 0) {
        $rows = [];
        $truncated = false;
        while (($row = $stmt->fetch(PDO::FETCH_ASSOC)) !== false) {
            $rows[] = $row;
            if (count($rows) >= $maxRows) {
                $truncated = true;
                break;
            }
        }
        $cols = [];
        if (count($rows)) {
            $cols = array_keys($rows[0]);
        } else {
            for ($i = 0; $i < $colCount; $i++) {
                $meta = $stmt->getColumnMeta($i);
                $cols[] = (string)($meta['name'] ?? ('col_' . $i));
            }
        }
        echo json_encode([
            'ok' => true,
            'kind' => 'rows',
            'columns' => $cols,
            'rows' => $rows,
            'truncated' => $truncated,
        ], JSON_UNESCAPED_UNICODE);
        exit(0);
    }

    $changes = (int) $stmt->rowCount();
    echo json_encode(['ok' => true, 'kind' => 'changes', 'changes' => $changes], JSON_UNESCAPED_UNICODE);
    exit(0);
} catch (Throwable $e) {
    echo json_encode(['ok' => false, 'error' => (string) $e], JSON_UNESCAPED_UNICODE);
    exit(0);
}
`;

  const res = await php.run({ code });
  schedulePersistOverlay();
  const out = String(res.text ?? "").trim();
  try {
    return JSON.parse(out);
  } catch {
    return {
      ok: false,
      error: "Failed to parse query result",
      stdout: String(res.text ?? ""),
      stderr: String(res.errors ?? "")
    };
  }
}

async function sqliteListTables(): Promise<string[]> {
  const r = await sqliteQuery(
    "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;",
    { maxRows: 500 }
  );
  if (!r || r.ok !== true || r.kind !== "rows") return [];
  const rows = Array.isArray(r.rows) ? r.rows : [];
  return rows.map((x: any) => String(x?.name ?? "")).filter(Boolean);
}

async function getPreviewUrl(): Promise<string> {
  // Preview URL is deterministic from scope; no need to block on runtime boot.
  return `${BASE_URL}/`;
}

async function readText(path: string): Promise<string> {
  await init();
  return php.readFileAsText(ensureWorkspacePath(path));
}

async function readBinary(path: string): Promise<Uint8Array | null> {
  await init();
  const abs = ensureWorkspacePath(path);
  if (!php.isFile(abs)) return null;
  return php.readFileAsBuffer(abs) as Uint8Array;
}

async function writeText(path: string, text: string): Promise<void> {
  await init();
  const abs = ensureWorkspacePath(path);
  const dir = abs.slice(0, abs.lastIndexOf("/"));
  if (dir) php.mkdirTree(dir);
  php.writeFile(abs, textEncoder.encode(text));
  schedulePersistOverlay();
}

async function writeBinary(path: string, bytes: Uint8Array): Promise<void> {
  await init();
  const abs = ensureWorkspacePath(path);
  const dir = abs.slice(0, abs.lastIndexOf("/"));
  if (dir) php.mkdirTree(dir);
  php.writeFile(abs, bytes);
  schedulePersistOverlay();
}

async function getStatus(): Promise<BootstrapStatus> {
  // Always kick init in the background, but don't block the UI.
  init().catch(() => {});

  if (status) return status;
  return {
    ready: false,
    mode: "stub",
    installedLaravel: false,
    rootfsZipAvailable: await isRootfsZipAvailable(),
    scope: SCOPE,
    baseUrl: BASE_URL
  };
}

const api: ExposedApi = {
  async request(req: any) {
    await init();
    const url = typeof req?.url === "string" ? req.url : "";
    try {
      const u = new URL(url);
      if (u.origin !== ORIGIN) throw new Error("Cross-origin requests are not allowed");
    } catch {
      throw new Error("Invalid request URL");
    }
    let res = await requestHandler!.request(req);
    const missingAutoloadFile = responseIndicatesMissingAutoloadFile(res);
    if (missingAutoloadFile) {
      emitWorkerLog("warn", `Detected missing required autoload file: ${missingAutoloadFile}; creating stub and patching autoloader`, {
        missingFile: missingAutoloadFile
      });
      try {
        const fullPath = missingAutoloadFile.startsWith("/workspace/")
          ? missingAutoloadFile
          : `/workspace/${missingAutoloadFile.replace(/^\/+/, "")}`;
        const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
        if (dir) php.mkdirTree(dir);
        if (fullPath.includes("blade-icons") && fullPath.endsWith("helpers.php")) {
          php.writeFile(
            fullPath,
            textEncoder.encode(`<?php
declare(strict_types=1);
if (!function_exists('svg')) {
    function svg(string $name, $class = '', array $attributes = []) {
        if (class_exists('BladeUI\\Icons\\Factory') && function_exists('app') && app()->bound('BladeUI\\Icons\\Factory')) {
            return app('BladeUI\\Icons\\Factory')->svg($name, $class, $attributes);
        }
        return new class {
            public function toHtml() { return ''; }
            public function __toString() { return ''; }
        };
    }
}
`)
          );
        } else {
          php.writeFile(fullPath, textEncoder.encode("<?php\n"));
        }
        sanitizeComposerAutoloader();
        clearLaravelBootstrapCachePhp();
        await rotatePhpRuntime("missing-autoload-file");
        res = await requestHandler!.request(req);
      } catch (err) {
        emitWorkerLog("error", "Failed to heal missing autoload file", { error: String(err) });
      }
    }

    if (!missingViewHealAttempted && responseIndicatesMissingViewBinding(res)) {
      missingViewHealAttempted = true;
      emitWorkerLog("warn", 'Detected missing "view" binding; clearing bootstrap cache and rotating runtime', {
        hint: "This usually happens when an imported zip includes stale bootstrap/cache/*.php files."
      });
      try {
        const envPath = "/workspace/.env";
        const rawPrevEnv = php.isFile(envPath) ? php.readFileAsText(envPath) : "";
        const prevEnv = rawPrevEnv || buildDefaultEnv(baseUrl ?? ORIGIN);
        const env = upsertEnvText(prevEnv, getPlaygroundEnvOverrides(baseUrl ?? ORIGIN));
        php.writeFile(envPath, textEncoder.encode(env));
      } catch {
        // ignore
      }
      clearLaravelBootstrapCachePhp();
      await rotatePhpRuntime("missing-view-binding");
      res = await requestHandler!.request(req);
    }
    // Laravel may write sessions/cache/etc during requests.
    schedulePersistOverlay();
    return res;
  },
  getStatus,
  getPhpPlatform,
  getPreviewUrl,
  list,
  allFiles,
  searchText,
  mkdir,
  deletePath,
  renamePath,
  listSnapshots,
  saveSnapshot,
  loadSnapshot,
  deleteSnapshot,
  readText,
  readBinary,
  writeText,
  writeBinary,
  runPhp,
  runArtisan,
  runComposer,
  sqliteListTables,
  sqliteQuery,
  importZip,
  getChanges,
  setBaseline,
  revertPaths,
  getDiffTexts,
  reset,
  exportZip,
  submitTerminalInput,
  cancelTerminalInput,
};

const [setReady] = exposeAPI(api);
setReady();
init().catch((e) => {
  try {
    self.postMessage({ type: "playground/init-error", error: String(e) });
  } catch {
    // ignore
  }
});
