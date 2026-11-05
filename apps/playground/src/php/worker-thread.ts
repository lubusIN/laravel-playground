/// <reference lib="webworker" />

import { unzipSync, zipSync } from "fflate";
import { loadWebRuntime } from "@php-wasm/web";
import {
  __private__dont__use,
  exposeAPI,
  HttpCookieStore,
  loadPHPRuntime,
  PHP,
  PHPRequestHandler,
  sandboxedSpawnHandlerFactory,
  setPhpIniEntries,
  withPHPIniValues
} from "@php-wasm/universal";
import {
  DEFAULT_PHP_MEMORY_LIMIT,
  formatBytes,
  generateIniSetPhp,
  isPhpMemoryLimitError,
  isWasmCapacityError,
  normalizeMemoryLimit,
  parsePhpCliArgs
} from "./phpCliParser";
import { isExcludedFromTracking, normalizeTrackedPath } from "./trackingExclusions";
import type { MemoryConfig, SetMemoryResult } from "./client";

type RootfsSample = { files: Record<string, string> };

type PersistedSnapshot = {
  version: 1;
  zip: ArrayBuffer;
  updatedAt: string;
};

type PersistedSettings = {
  version: 1;
  persistVendor: boolean;
  dependenciesInstalledOnce?: boolean;
  memoryLimit?: string;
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
const SETUP_STATE_KEY = "setup-state-v1";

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

async function idbGetSetupState(): Promise<any | null> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(SETUP_STATE_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbPutSetupState(state: any): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
      tx.objectStore(SNAPSHOT_STORE).put(state, SETUP_STATE_KEY);
    });
  } finally {
    db.close();
  }
}

async function idbDeleteSetupState(): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
      tx.objectStore(SNAPSHOT_STORE).delete(SETUP_STATE_KEY);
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

function ensurePlaygroundEarlyExceptionGuard(): void {
  try {
    const indexPath = "/workspace/public/index.php";
    if (!safeIsFile(indexPath)) return;
    let content = php.readFileAsText(indexPath);
    if (content.includes("Playground Early Exception Guard")) return;

    const inlineTarget1 = "(require_once __DIR__.'/../bootstrap/app.php')->handleRequest(Request::capture());";
    const inlineTarget2 = "(require_once __DIR__ . '/../bootstrap/app.php')->handleRequest(Request::capture());";
    if (content.includes(inlineTarget1)) {
      content = content.replace(inlineTarget1, "$app = require_once __DIR__.'/../bootstrap/app.php';\n$app->handleRequest(Request::capture());");
    } else if (content.includes(inlineTarget2)) {
      content = content.replace(inlineTarget2, "$app = require_once __DIR__ . '/../bootstrap/app.php';\n$app->handleRequest(Request::capture());");
    }

    const target = "$app->handleRequest(Request::capture());";
    const guardCode = `// Playground Early Exception Guard:
// If an exception occurs before ViewServiceProvider is booted, Laravel's exception handler
// attempts to resolve 'view', throwing ReflectionException: Class "view" does not exist and
// masking the true bootstrap exception. Binding a fallback view factory ensures the true
// exception is cleanly captured and rendered.
if (isset($app) && is_object($app) && method_exists($app, 'bound') && method_exists($app, 'bind')) {
    if (!$app->bound('view')) {
        $app->bind('view', function () {
            return new class {
                public function exists($view) { return false; }
                public function make($view, $data = [], $mergeData = []) {
                    return new class {
                        public function render() { return ''; }
                        public function __toString() { return ''; }
                    };
                }
                public function share($key, $value = null) {}
                public function composer($views, $callback) {}
                public function creator($views, $callback) {}
            };
        });
    }
}

try {
    $app->handleRequest(Request::capture());
} catch (\\Throwable $e) {
    if (function_exists('post_message_to_js')) {
        @post_message_to_js(json_encode([
            'action' => 'bootstrap_error',
            'class' => get_class($e),
            'message' => $e->getMessage(),
            'file' => $e->getFile(),
            'line' => $e->getLine(),
            'trace' => $e->getTraceAsString()
        ]));
    }
    error_log('[Laravel Bootstrap Error] ' . get_class($e) . ': ' . $e->getMessage() . ' in ' . $e->getFile() . ':' . $e->getLine());
    http_response_code(500);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Application Error</title><style>body{font-family:ui-sans-serif,system-ui,sans-serif;padding:2rem;background:#fafafa;color:#171717}.card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:24px;max-width:700px;margin:2rem auto}h1{font-size:1.25rem;color:#dc2626;margin-top:0}pre{background:#f8fafc;padding:12px;border-radius:8px;overflow-x:auto;font-size:12px;border:1px solid #e2e8f0}</style></head><body><div class="card"><h1>Application Error: ' . htmlspecialchars($e->getMessage()) . '</h1><p><strong>' . htmlspecialchars(get_class($e)) . '</strong> in ' . htmlspecialchars($e->getFile()) . ':' . $e->getLine() . '</p><pre>' . htmlspecialchars($e->getTraceAsString()) . '</pre></div></body></html>';
    exit(1);
}`;

    if (content.includes(target)) {
      content = content.replace(target, guardCode);
      php.writeFile(indexPath, textEncoder.encode(content));
    }
  } catch (err) {
    // non-fatal
  }
}

const PLAYGROUND_LARAVEL_CACHE_SERVER_ENV: Record<string, string> = {
  APP_CONFIG_CACHE: "/workspace/bootstrap/cache/config.playground.php",
  APP_SERVICES_CACHE: "/workspace/bootstrap/cache/services.playground.php",
  APP_PACKAGES_CACHE: "/workspace/bootstrap/cache/packages.playground.php",
  APP_ROUTES_CACHE: "/workspace/bootstrap/cache/routes.playground.php",
  APP_EVENTS_CACHE: "/workspace/bootstrap/cache/events.playground.php"
};

let cookieStore = new HttpCookieStore();

function createRequestHandler(): PHPRequestHandler {
  if (!php) throw new Error("PHP runtime is not initialized");
  const handler: any = new PHPRequestHandler({
    php,
    documentRoot: "/workspace/public",
    // Important: Laravel expects to be served from `/` for routing purposes.
    // We keep the scoped `/preview/<scope>/` URL purely as a browser/SW concern.
    absoluteUrl: PHP_ABSOLUTE_URL,
    cookieStore,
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
    if (safeIsFile(autoloadRealPath)) {
      let content = php.readFileAsText(autoloadRealPath);
      let changed = false;
      // In Composer's autoload_real.php:
      // require $file;
      // If a package was partially imported or a helper file is missing on disk,
      // `require $file;` throws an uncaught fatal error that crashes the entire runtime.
      // Replacing `require $file;` with `if (file_exists($file)) { require $file; }` prevents fatal crashes.
      if (content.includes("require $file;") && !content.includes("file_exists($file)")) {
        content = content.replace("require $file;", "if (file_exists($file)) { require $file; }");
        changed = true;
      }
      // Disable platform_check.php execution in autoload_real.php to prevent fatal runtime exceptions on browser WASM (PHP 8.3)
      if (content.includes("platform_check.php")) {
        const nextContent = content.replace(
          /([ \t]*require[ \t]+__DIR__[ \t]*\.[ \t]*['"]\/platform_check\.php['"][ \t]*;)/g,
          "// [wasm-playground] $1"
        );
        if (nextContent !== content) {
          content = nextContent;
          changed = true;
        }
      }
      if (changed) {
        php.writeFile(autoloadRealPath, textEncoder.encode(content));
      }
    }

    const platformCheckPath = "/workspace/vendor/composer/platform_check.php";
    if (safeIsFile(platformCheckPath)) {
      const checkContent = php.readFileAsText(platformCheckPath);
      // Neutralize platform_check.php so requiring it returns immediately without throwing RuntimeException or sending HTTP 500 header
      if (!checkContent.includes("[wasm-playground-neutralized]")) {
        const neutralized = `<?php
// [wasm-playground-neutralized] Neutralized for browser WebAssembly (PHP 8.3) runtime
return;
`;
        php.writeFile(platformCheckPath, textEncoder.encode(neutralized));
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
  dependenciesComplete?: boolean;
  missingPackages?: string[];
  dependenciesInstalledOnce?: boolean;
  hasLocalSnapshot?: boolean;
  hasProject?: boolean;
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
  getMemoryConfig(): Promise<MemoryConfig>;
  setMemoryLimit(limit: string): Promise<SetMemoryResult>;
  restartPhpWorker(): Promise<void>;
  list(path: string): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>>;
  allFiles(): Promise<string[]>;
  listVendorFrontendFiles(): Promise<string[]>;
  searchText(
    query: string,
    options?: { caseSensitive?: boolean; wholeWord?: boolean; includeVendor?: boolean }
  ): Promise<Array<{ path: string; line: number; column: number; lineText: string }>>;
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
  getChanges(options?: { includeVendor?: boolean }): Promise<{
    added: string[];
    modified: string[];
    deleted: string[];
    baselineReady: boolean;
    trackingUnavailable?: boolean;
  }>;
  setBaseline(options?: { includeVendor?: boolean }): Promise<void>;
  revertPaths(paths: string[], options?: { includeVendor?: boolean }): Promise<void>;
  getDiffTexts(path: string, options?: { includeVendor?: boolean }): Promise<{ baseline: string | null; current: string | null; note?: string }>;
  listSnapshots(): Promise<Array<{ name: string; updatedAt: string; bytes: number }>>;
  saveSnapshot(name: string, options?: { includeVendor?: boolean }): Promise<void>;
  loadSnapshot(name: string): Promise<void>;
  deleteSnapshot(name: string): Promise<void>;
  renameSnapshot(oldName: string, newName: string): Promise<void>;
  duplicateSnapshot(sourceName: string, targetName: string): Promise<void>;
  exportSnapshot(name: string): Promise<ArrayBuffer>;
  reset(): Promise<void>;
  getSetupState(): Promise<any | null>;
  saveSetupState(state: any): Promise<void>;
  clearSetupState(): Promise<void>;
  exportZip(options?: { includeVendor?: boolean; includeSensitive?: boolean }): Promise<ArrayBuffer>;
  restoreDependencies(snapshotName?: string): Promise<{ ok: boolean; error?: string }>;
  persistOverlayNow(): Promise<void>;
  request: (req: any) => Promise<any>;
  ensureAdminerTools(): Promise<boolean>;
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
let dependenciesInstalledOnce = false;
let playgroundMemoryLimit = DEFAULT_PHP_MEMORY_LIMIT;
let persistSuspended = false;
let workspaceRestored = false;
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

let cachedRootfsBytes: Uint8Array | null = null;
let cachedUnzippedRootfsEntries: Array<[string, Uint8Array]> | null = null;

async function fetchZipBytes(url: string): Promise<Uint8Array | null> {
  if (url === ROOTFS_ZIP_URL && cachedRootfsBytes) {
    return cachedRootfsBytes;
  }
  const res = await fetchMaybe(url);
  if (!res) return null;
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!isZipMagic(buf)) return null;
    if (url === ROOTFS_ZIP_URL) {
      cachedRootfsBytes = buf;
    }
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
  if (cachedRootfsBytes) return true;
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

async function installRootfsZip(zipBytes: Uint8Array, options?: { skipVendor?: boolean }): Promise<void> {
  setBoot({ phase: "installing-rootfs", message: "Unpacking base image…", progress: null });
  let entries: Array<[string, Uint8Array]>;
  if (zipBytes === cachedRootfsBytes && cachedUnzippedRootfsEntries) {
    entries = cachedUnzippedRootfsEntries;
  } else {
    const unzipped = unzipSync(zipBytes);
    entries = Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"));
    if (zipBytes === cachedRootfsBytes || !cachedRootfsBytes) {
      cachedRootfsBytes = zipBytes;
      cachedUnzippedRootfsEntries = entries;
    }
  }

  const total = entries.length || 1;
  let i = 0;
  setBoot({ phase: "installing-rootfs", message: `Installing files… (0/${total})`, progress: 0 });

  const createdDirs = new Set<string>();

  for (const [path, data] of entries) {
    if (path.endsWith("/")) continue;
    const cleanPath = path.replace(/^\/+/, "");
    // NEVER write cached bootstrap files from rootfs.zip
    if (cleanPath.startsWith("bootstrap/cache/") && cleanPath.endsWith(".php")) {
      continue;
    }
    // If the project already has an active persistent vendor layer,
    // do not overwrite /workspace/vendor/ with base starter files
    if (options?.skipVendor && cleanPath.startsWith("vendor/")) {
      continue;
    }
    // Base starter rootfs.zip must never install or overwrite public/build or public/hot
    if (cleanPath.startsWith("public/build/") || cleanPath === "public/hot") {
      continue;
    }

    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${cleanPath}`);
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir && !createdDirs.has(dir)) {
      php.mkdirTree(dir);
      createdDirs.add(dir);
    }
    php.writeFile(fullPath, data);
    i++;
    if (i === total || i % 150 === 0) {
      setBoot({ phase: "installing-rootfs", message: `Installing files… (${i}/${total})`, progress: Math.min(1, i / total) });
      await yieldToEvents();
    }
  }
  clearLaravelBootstrapCachePhp();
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

function safeIsFile(p: string): boolean {
  try {
    return !!php && php.isFile(p);
  } catch {
    return false;
  }
}

function safeIsDir(p: string): boolean {
  try {
    return !!php && php.isDir(p);
  } catch {
    return false;
  }
}

function checkHasProject(): boolean {
  return (
    safeIsFile("/workspace/artisan") ||
    safeIsFile("/workspace/composer.json") ||
    safeIsFile("/workspace/composer.lock") ||
    safeIsFile("/workspace/vendor/autoload.php")
  );
}

function validateDependenciesInstalled(): { complete: boolean; missingPackages: string[] } {
  if (!php) return { complete: true, missingPackages: [] };

  const hasAutoload = safeIsFile("/workspace/vendor/autoload.php");
  const hasLock = safeIsFile("/workspace/composer.lock");
  const hasJson = safeIsFile("/workspace/composer.json");

  // If neither composer.lock nor composer.json exists, rely on vendor/autoload.php
  if (!hasLock && !hasJson) {
    return { complete: hasAutoload, missingPackages: hasAutoload ? [] : ["vendor/autoload.php"] };
  }

  // If autoload.php is missing entirely while composer file is present, dependencies are incomplete
  if (!hasAutoload) {
    const missing: string[] = [];
    if (hasLock) {
      try {
        const rawLock = php.readFileAsText("/workspace/composer.lock");
        const parsed = JSON.parse(rawLock);
        const pkgs = Array.isArray(parsed?.packages) ? parsed.packages : [];
        for (const p of pkgs) {
          if (p?.name) missing.push(p.name);
        }
      } catch {
        // ignore
      }
    } else if (hasJson) {
      try {
        const rawJson = php.readFileAsText("/workspace/composer.json");
        const parsed = JSON.parse(rawJson);
        const reqs = Object.keys(parsed?.require || {});
        for (const r of reqs) {
          if (r !== "php" && !r.startsWith("ext-")) missing.push(r);
        }
      } catch {
        // ignore
      }
    }
    return { complete: false, missingPackages: missing.length > 0 ? missing : ["vendor/autoload.php"] };
  }

  // autoload.php exists: verify Composer metadata integrity
  const hasAutoloadReal = safeIsFile("/workspace/vendor/composer/autoload_real.php");
  const hasInstalledPhp = safeIsFile("/workspace/vendor/composer/installed.php");
  const hasInstalledJson = safeIsFile("/workspace/vendor/composer/installed.json");
  if (!hasAutoloadReal && !hasInstalledPhp && !hasInstalledJson) {
    return { complete: false, missingPackages: ["vendor/composer autoload metadata missing"] };
  }

  // Check which packages are expected based on lock file / json and installed manifest
  if (hasLock) {
    try {
      const rawLock = php.readFileAsText("/workspace/composer.lock");
      const parsedLock = JSON.parse(rawLock);
      const prodPkgs: Array<{ name?: string }> = Array.isArray(parsedLock?.packages) ? parsedLock.packages : [];

      // Check installed.json to see if dev packages were installed or intentionally excluded
      let checkDevPackages = false;
      const installedDevNames = new Set<string>();
      if (hasInstalledJson) {
        try {
          const rawInstalled = php.readFileAsText("/workspace/vendor/composer/installed.json");
          const parsedInstalled = JSON.parse(rawInstalled);
          if (parsedInstalled?.dev === true) {
            checkDevPackages = true;
          }
          if (Array.isArray(parsedInstalled?.["dev-package-names"])) {
            for (const dn of parsedInstalled["dev-package-names"]) {
              installedDevNames.add(dn);
            }
          }
        } catch {
          // ignore
        }
      }

      const expectedPackages: string[] = [];
      for (const p of prodPkgs) {
        if (p?.name) expectedPackages.push(p.name);
      }

      // Only check dev packages if installed manifest indicates they were installed
      if (checkDevPackages && Array.isArray(parsedLock?.["packages-dev"])) {
        for (const dp of parsedLock["packages-dev"]) {
          if (dp?.name && (installedDevNames.size === 0 || installedDevNames.has(dp.name))) {
            expectedPackages.push(dp.name);
          }
        }
      }

      const missing: string[] = [];
      for (const pkgName of expectedPackages) {
        const dir = `/workspace/vendor/${pkgName}`;
        if (!safeIsDir(dir)) {
          missing.push(pkgName);
          continue;
        }
        const hasPkgJson = safeIsFile(`${dir}/composer.json`);
        if (!hasPkgJson) {
          const entries = php.listFiles(dir).filter((f: string) => f !== "." && f !== "..");
          if (entries.length === 0) {
            missing.push(pkgName);
          }
        }
      }

      return {
        complete: missing.length === 0,
        missingPackages: missing
      };
    } catch {
      return { complete: true, missingPackages: [] };
    }
  }

  if (hasJson) {
    try {
      const rawJson = php.readFileAsText("/workspace/composer.json");
      const parsed = JSON.parse(rawJson);
      const reqs = Object.keys(parsed?.require || {});
      const missing: string[] = [];
      for (const r of reqs) {
        if (r === "php" || r.startsWith("ext-")) continue;
        const dir = `/workspace/vendor/${r}`;
        if (!safeIsDir(dir)) {
          missing.push(r);
          continue;
        }
        const hasPkgJson = safeIsFile(`${dir}/composer.json`);
        if (!hasPkgJson) {
          const entries = php.listFiles(dir).filter((f: string) => f !== "." && f !== "..");
          if (entries.length === 0) {
            missing.push(r);
          }
        }
      }
      return {
        complete: missing.length === 0,
        missingPackages: missing
      };
    } catch {
      return { complete: true, missingPackages: [] };
    }
  }

  return { complete: true, missingPackages: [] };
}

async function ensureAdminerTools(): Promise<boolean> {
  await init();
  const wrapperPath = "/workspace/public/__tools__/adminer.php";
  const corePath = "/workspace/public/__tools__/adminer-core.php";

  if (safeIsFile(wrapperPath) && safeIsFile(corePath)) {
    return true;
  }

  try {
    const toolsDir = "/workspace/public/__tools__";
    if (!safeIsDir(toolsDir)) {
      php.mkdirTree(toolsDir);
    }

    // 1. Fetch from host /__tools__/ (Vite public directory)
    const [wrapperRes, coreRes] = await Promise.all([
      fetch("/__tools__/adminer.php").catch(() => null),
      fetch("/__tools__/adminer-core.php").catch(() => null),
    ]);

    if (wrapperRes?.ok && coreRes?.ok) {
      const wrapperBytes = new Uint8Array(await wrapperRes.arrayBuffer());
      const coreBytes = new Uint8Array(await coreRes.arrayBuffer());
      php.writeFile(wrapperPath, wrapperBytes);
      php.writeFile(corePath, coreBytes);
      emitWorkerLog("info", "Adminer tools installed from host into /workspace/public/__tools__");
      return true;
    }

    // 2. Fallback: extract from rootfs.zip
    const zipBytes = await fetchZipBytes(ROOTFS_ZIP_URL);
    if (zipBytes) {
      const unzipped = unzipSync(zipBytes);
      const wData = unzipped["public/__tools__/adminer.php"];
      const cData = unzipped["public/__tools__/adminer-core.php"];
      if (wData && cData) {
        php.writeFile(wrapperPath, wData);
        php.writeFile(corePath, cData);
        emitWorkerLog("info", "Adminer tools extracted from rootfs.zip into /workspace/public/__tools__");
        return true;
      }
    }
  } catch (e) {
    emitWorkerLog("warn", "Failed to install Adminer tools", { error: String(e) });
  }
  return false;
}

async function ensureBootstrapped(origin: string, options?: { emitReady?: boolean; skipRootfsVendor?: boolean }): Promise<void> {
  const marker = "/workspace/.playground_bootstrapped";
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
      await installRootfsZip(zipBytes, { skipVendor: options?.skipRootfsVendor });
    } else {
      mode = "stub";
      rootfsZipAvailable = false;
      await installRootfsSample(await fetchRootfsSample());
    }

    const depCheck = validateDependenciesInstalled();
    installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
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
		    ensurePlaygroundEarlyExceptionGuard();

    const dbPath = "/workspace/database/database.sqlite";
    if (!safeIsFile(dbPath)) {
      php.writeFile(dbPath, new Uint8Array());
      createdSkeleton = true;
    }

    php.writeFile(marker, textEncoder.encode(new Date().toISOString()));
    try {
      await setBaseline({ includeVendor: false });
    } catch {
      // ignore
    }
  } else {
    const depCheck = validateDependenciesInstalled();
    installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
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

      const indexPath = "/workspace/public/index.php";
      if (!safeIsFile(indexPath)) {
        const dir = "/workspace/public";
        if (!safeIsDir(dir)) php.mkdirTree(dir);
        php.writeFile(indexPath, textEncoder.encode(`<?php
use Illuminate\\Foundation\\Application;
use Illuminate\\Http\\Request;

define('LARAVEL_START', microtime(true));

if (file_exists($maintenance = __DIR__.'/../storage/framework/maintenance.php')) {
    require $maintenance;
}

if (file_exists(__DIR__.'/../vendor/autoload.php')) {
    require __DIR__.'/../vendor/autoload.php';
}

if (file_exists(__DIR__.'/../bootstrap/app.php')) {
    $app = require_once __DIR__.'/../bootstrap/app.php';
    $app->handleRequest(Request::capture());
}
`));
      }
		      ensurePlaygroundEarlyExceptionGuard();

      const dbPath = "/workspace/database/database.sqlite";
      if (!safeIsFile(dbPath)) {
        const dir = "/workspace/database";
        if (!safeIsDir(dir)) php.mkdirTree(dir);
        php.writeFile(dbPath, new Uint8Array());
      }

      const requiredStorageDirs = [
        "/workspace/storage/framework/views",
        "/workspace/storage/framework/cache/data",
        "/workspace/storage/framework/sessions",
        "/workspace/storage/logs",
        "/workspace/bootstrap/cache"
      ];
      for (const d of requiredStorageDirs) {
        if (!safeIsDir(d)) php.mkdirTree(d);
      }
    } catch {
      // ignore
    }
  }

  await ensureAdminerTools().catch(() => {});

  sanitizeComposerAutoloader();
  ensurePlaygroundEarlyExceptionGuard();

  let depCheck = validateDependenciesInstalled();
  if (!depCheck.complete && dependenciesInstalledOnce && options?.emitReady !== false) {
    try {
      const autoRes = await restoreDependencies();
      if (autoRes.ok) {
        depCheck = validateDependenciesInstalled();
      }
    } catch {
      // non-fatal
    }
  }

  installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
  mode = installedLaravel ? "laravel" : "stub";
  const hasProject = checkHasProject();

  if (options?.emitReady !== false) {
    emitStatus({
      ready: true,
      mode,
      installedLaravel,
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce,
      hasProject,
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
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce,
      hasProject,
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

function shouldSkipImportPath(absPath: string, includeVendor: boolean = false): boolean {
  const norm = normalizeTrackedPath(absPath);
  // SQLite database and associated state must be preserved across snapshots and workspace overlays
  if (norm === "database/database.sqlite" || norm.startsWith("database/database.sqlite")) {
    return false;
  }
  // Vite build assets (manifest, compiled css/js, chunks) must be preserved across snapshots and workspace overlays
  if (norm === "public/build" || norm.startsWith("public/build/")) {
    return false;
  }
  return isExcludedFromTracking(absPath, { includeVendor });
}

function shouldSkipBaselinePath(absPath: string, includeVendor: boolean): boolean {
  return isExcludedFromTracking(absPath, { includeVendor });
}

function exportWorkspaceZipBytes(options: { includeVendor: boolean }): Uint8Array {
  const files: Record<string, Uint8Array> = {};

  const walk = (abs: string) => {
    if (abs !== WORKSPACE_ROOT && shouldSkipBaselinePath(abs, options.includeVendor)) return;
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
  const hasVendorOnDisk = safeIsFile("/workspace/vendor/autoload.php") && safeIsDir("/workspace/vendor");
  const shouldIncludeVendor = options?.includeVendor !== undefined
    ? !!options.includeVendor
    : (persistVendor || hasVendorOnDisk);

  if (hasVendorOnDisk && !persistVendor && options?.includeVendor !== false) {
    persistVendor = true;
    dependenciesInstalledOnce = true;
    setPersistVendor(true, true).catch(() => {});
  }

  const walk = (abs: string) => {
    try {
      if (!shouldIncludeVendor && abs.startsWith("/workspace/vendor/")) return;
      if (shouldSkipImportPath(abs, shouldIncludeVendor)) return;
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

  let rootEntries: string[] = [];
  try {
    rootEntries = php.listFiles(WORKSPACE_ROOT);
  } catch {
    rootEntries = [];
  }
  for (const name of rootEntries) {
    if (name === "." || name === ".." || name === "lost+found" || name === ".playground_bootstrapped") continue;
    if (!shouldIncludeVendor && name === "vendor") continue;
    const p = `/workspace/${name}`;
    walk(p);
  }

  const hasApp = !!files["vendor/laravel/framework/src/Illuminate/Foundation/Application.php"];
  emitWorkerLog("info", `exportOverlayZip: collected ${Object.keys(files).length} files (vendor=${shouldIncludeVendor}, hasApp=${hasApp})`);
  return zipSync(files, { level: 0 });
}

async function persistOverlayNow(): Promise<void> {
  if (persistSuspended || !workspaceRestored) return;
  if (!php) return;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (persistInFlight) {
    try {
      await persistInFlight;
    } catch {
      // ignore
    }
  }
  persistInFlight = (async () => {
    try {
      const zip = exportOverlayZipBytes();
      if (!zip || zip.byteLength === 0) return;
      const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
      await idbPutSnapshot({ version: 1, zip: buf, updatedAt: new Date().toISOString() });
    } catch (err: any) {
      if (err?.name === "QuotaExceededError" || String(err).includes("quota")) {
        emitWorkerLog("error", "Storage quota exceeded while persisting workspace overlay", { error: String(err) });
        console.warn("[Worker Persistence] Storage quota exceeded while persisting overlay:", err);
      } else {
        emitWorkerLog("error", "Failed to persist workspace overlay", { error: String(err) });
        console.warn("[Worker Persistence] Failed to persist overlay:", err);
      }
    }
  })();
  try {
    await persistInFlight;
  } finally {
    persistInFlight = null;
  }
}

function schedulePersistOverlay(): void {
  if (persistSuspended || !workspaceRestored) return;
  if (persistTimer !== null) return;
  persistTimer = self.setTimeout(() => {
    persistTimer = null;
    persistOverlayNow().catch(() => {});
  }, 800);
}

async function restoreOverlayFromIdb(): Promise<boolean> {
  const snap = await idbGetSnapshot();
  if (!snap || snap.version !== 1) return false;
  const rawBytes = snap.zip instanceof ArrayBuffer
    ? new Uint8Array(snap.zip)
    : ((snap.zip as any) instanceof Uint8Array
      ? (snap.zip as any)
      : ((snap.zip as any)?.buffer ? new Uint8Array((snap.zip as any).buffer) : null));
  if (!rawBytes) {
    console.warn("[Worker Persistence] snap.zip is not valid buffer bytes");
    return false;
  }
  setBoot({ phase: "restoring-overlay", message: "Restoring workspace…", progress: null });
  const unzipped = unzipSync(rawBytes);
  const entries = Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"));
  const hasVendorInZip = entries.some(([p]) => p.replace(/^\/+/, "").startsWith("vendor/"));
  if (hasVendorInZip) {
    persistVendor = true;
    await setPersistVendor(true);
  }
  const shouldIncludeVendor = persistVendor || hasVendorInZip;
  emitWorkerLog("info", `restoreOverlay: unzipped ${entries.length} files (persistVendor=${persistVendor}, hasVendorInZip=${hasVendorInZip})`);
  const hasApp = entries.some(([p]) => p.includes("Illuminate/Foundation/Application.php"));
  const total = entries.length || 1;
  let i = 0;
  const createdDirs = new Set<string>();
  for (const [rel, data] of entries) {
    if (!rel || rel.endsWith("/")) continue;
    const abs = `/workspace/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipImportPath(abs, shouldIncludeVendor)) continue;
    const dir = abs.slice(0, abs.lastIndexOf("/"));
    try {
      if (dir && !createdDirs.has(dir)) {
        php.mkdirTree(dir);
        createdDirs.add(dir);
      }
      php.writeFile(abs, data);
    } catch (err) {
      console.warn(`[Worker Persistence] Failed writing ${abs}:`, err);
      emitWorkerLog("warn", `Failed writing ${abs}`, { error: String(err) });
    }
    i++;
    if (i === total || i % 150 === 0) {
      setBoot({ phase: "restoring-overlay", message: `Restoring workspace… (${i}/${total})`, progress: Math.min(1, i / total) });
      await yieldToEvents();
    }
  }
  sanitizeComposerAutoloader();
  clearLaravelBootstrapCachePhp();
  ensurePlaygroundEarlyExceptionGuard();
  return true;
}

async function loadSettingsFromIdb(): Promise<void> {
  try {
    const s = await idbGetSettings();
    if (s && s.version === 1) {
      persistVendor = !!s.persistVendor;
      dependenciesInstalledOnce = !!s.dependenciesInstalledOnce;
      if (s.memoryLimit) {
        const norm = normalizeMemoryLimit(s.memoryLimit);
        if (norm) {
          playgroundMemoryLimit = norm;
        }
      }
    }
  } catch {
    // ignore
  }
}

async function setPersistVendor(next: boolean, installedOnce?: boolean): Promise<void> {
  persistVendor = !!next;
  if (installedOnce !== undefined) {
    dependenciesInstalledOnce = !!installedOnce;
  }
  await idbPutSettings({
    version: 1,
    persistVendor,
    dependenciesInstalledOnce,
    memoryLimit: playgroundMemoryLimit,
    updatedAt: new Date().toISOString()
  });
}

async function setMemoryLimit(limit: string): Promise<SetMemoryResult> {
  const norm = normalizeMemoryLimit(limit);
  if (!norm) {
    return {
      success: false,
      memoryLimit: playgroundMemoryLimit,
      error: `Invalid memory limit "${limit}". Examples: 256M, 512M, 1G, -1`
    };
  }
  playgroundMemoryLimit = norm;
  try {
    await idbPutSettings({
      version: 1,
      persistVendor,
      dependenciesInstalledOnce,
      memoryLimit: norm,
      updatedAt: new Date().toISOString()
    });
  } catch {
    // ignore
  }
  if (php) {
    try {
      await setPhpIniEntries(php, { memory_limit: norm });
    } catch {
      // ignore
    }
  }
  emitWorkerLog("info", `Playground PHP memory_limit set to ${norm} (persisted across sessions)`);
  return { success: true, memoryLimit: norm };
}

async function getMemoryConfig(): Promise<MemoryConfig> {
  await init();
  let effective = playgroundMemoryLimit;
  try {
    const res = await php.run({ code: "<?php echo ini_get('memory_limit');" });
    effective = String(res.text || "").trim() || playgroundMemoryLimit;
  } catch {
    // fallback
  }
  let wasmHeapBytes: number | undefined;
  try {
    const b = (php as any)?.[__private__dont__use]?.HEAPU8?.buffer?.byteLength;
    if (typeof b === "number") wasmHeapBytes = b;
  } catch {
    // ignore
  }
  return {
    defaultLimit: DEFAULT_PHP_MEMORY_LIMIT,
    configuredLimit: playgroundMemoryLimit,
    effectiveLimit: effective,
    wasmHeapBytes
  };
}

async function restartPhpWorker(): Promise<void> {
  emitWorkerLog("info", "Restarting PHP-WASM worker runtime...");
  try {
    if (php && !persistSuspended) {
      await persistOverlayNow();
    }
  } catch {
    // ignore
  }
  php = null;
  requestHandler = null;
  status = null;
  initPromise = null;
  await init();
  emitWorkerLog("info", "PHP-WASM worker runtime restarted successfully");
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
    cookieStore = new HttpCookieStore();
    requestHandler = null;
  }
  if (clearSettings) {
    await idbDeleteSettings();
    await idbDeleteSetupState();
    persistVendor = false;
    dependenciesInstalledOnce = false;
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
    persistSuspended = true;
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

      // Verify ICU data integrity for ext-intl
      try {
        const icuPath = "/internal/shared/icudt74l.dat";
        if (typeof (php as any).fileExists === "function" && (php as any).fileExists(icuPath)) {
          const icuBytes: Uint8Array | null = (php as any).readFileAsBuffer(icuPath);
          if (icuBytes && icuBytes.byteLength >= 16) {
            const magic = String.fromCharCode(icuBytes[12], icuBytes[13], icuBytes[14], icuBytes[15]);
            if (magic !== "CmnD") {
              emitWorkerLog("warn", `ICU data header mismatch (magic=${magic}), intl formatting may fail`);
            } else {
              emitWorkerLog("info", `ICU 74 data verified (${icuBytes.byteLength.toLocaleString()} bytes, CmnD valid)`);
            }
          }
        }
      } catch (err) {
        // non-fatal check
      }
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
      if (playgroundMemoryLimit !== DEFAULT_PHP_MEMORY_LIMIT) {
        try {
          await setPhpIniEntries(php, { memory_limit: playgroundMemoryLimit });
        } catch {
          // ignore
        }
      }
      // Check if persistent vendor or build assets exist in IDB overlay before base unpack
      let hasVendorInIdb = persistVendor;
      let hasBuildInIdb = false;
      try {
        const snap = await idbGetSnapshot();
        if (snap?.zip) {
          const rawBytes = snap.zip instanceof ArrayBuffer ? new Uint8Array(snap.zip) : (snap.zip as Uint8Array);
          if (rawBytes && rawBytes.byteLength > 0) {
            const unzipped = unzipSync(rawBytes);
            if (!hasVendorInIdb) {
              hasVendorInIdb = Object.keys(unzipped).some((p) => p.replace(/^\/+/, "").startsWith("vendor/"));
            }
            hasBuildInIdb = Object.keys(unzipped).some((p) => p.replace(/^\/+/, "").startsWith("public/build/"));
          }
        }
      } catch {
        // ignore
      }

      await ensureBootstrapped(ORIGIN, { emitReady: false, skipRootfsVendor: hasVendorInIdb });
      // Apply persisted overlay after base image install.
      await restoreOverlayFromIdb();
      clearLaravelBootstrapCachePhp();
      sanitizeComposerAutoloader();
      if (safeIsFile("/workspace/public/hot")) {
        try {
          php.unlink("/workspace/public/hot");
        } catch {
          // ignore
        }
      }
      ensurePlaygroundEarlyExceptionGuard();
      // Recompute status and emit ready after overlay restore.
      await ensureBootstrapped(ORIGIN, { emitReady: true });
      workspaceRestored = true;
    } catch (e) {
      emitWorkerLog("error", "PHP runtime boot failed", { error: String(e), stack: (e as any)?.stack });
      throw e;
    } finally {
      persistSuspended = false;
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
    if (dir.startsWith("/workspace/.composer")) return true;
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

async function listVendorFrontendFiles(): Promise<string[]> {
  await init();
  const root = "/workspace/vendor";
  try {
    if (!php.isDir(root)) return [];
  } catch {
    return [];
  }
  const out: string[] = [];
  const MAX = 4000;

  const FRONTEND_EXT_REGEX = /\.(css|scss|sass|less|pcss|js|mjs|cjs|ts|jsx|tsx|svg|png|jpg|jpeg|gif|webp|ico|woff|woff2|ttf|otf|eot|blade\.php)$/i;

  const shouldSkipDir = (dirName: string) => {
    return (
      dirName === ".git" ||
      dirName === "bin" ||
      dirName === "cache" ||
      dirName === "test" ||
      dirName === "tests" ||
      dirName === "docs" ||
      dirName === "doc" ||
      dirName === "vendor" ||
      dirName === "node_modules"
    );
  };

  const walk = (dir: string, depth = 0) => {
    if (out.length >= MAX || depth > 8) return;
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
          if (!shouldSkipDir(name)) {
            walk(abs, depth + 1);
          }
        } else if (php.isFile(abs)) {
          if (FRONTEND_EXT_REGEX.test(name)) {
            out.push(abs);
          }
        }
      } catch {
        // ignore
      }
      if (out.length >= MAX) return;
    }
  };

  walk(root);
  return out.sort((a, b) => a.localeCompare(b));
}

async function searchText(
  query: string,
  options?: { caseSensitive?: boolean; wholeWord?: boolean; includeVendor?: boolean }
): Promise<Array<{ path: string; line: number; column: number; lineText: string }>> {
  await init();
  const q = options?.caseSensitive ? query : query.trim();
  if (!q) return [];

  const root = "/workspace";
  const MAX_MATCHES = 500;
  const MAX_FILE_BYTES = 512 * 1024;
  const decoder = new TextDecoder("utf-8", { fatal: false });

  const includeVendor = Boolean(options?.includeVendor);
  const caseSensitive = Boolean(options?.caseSensitive);
  const wholeWord = Boolean(options?.wholeWord);

  const shouldSkipDir = (dir: string) => {
    if (!includeVendor && dir.startsWith("/workspace/vendor")) return true;
    if (dir.includes("/node_modules")) return true;
    if (dir.startsWith("/workspace/storage/framework/cache")) return true;
    if (dir.startsWith("/workspace/storage/framework/views")) return true;
    return false;
  };

  const shouldSkipFile = (filePath: string) => {
    if (!includeVendor && filePath.startsWith("/workspace/vendor/")) return true;
    if (filePath.includes("/node_modules/")) return true;
    if (filePath.endsWith(".sqlite")) return true;
    if (filePath.startsWith("/workspace/storage/framework/sessions/")) return true;
    if (filePath.startsWith("/workspace/storage/logs/")) return true;
    return false;
  };

  const out: Array<{ path: string; line: number; column: number; lineText: string }> = [];
  const searchNeedle = caseSensitive ? q : q.toLowerCase();

  const isWordChar = (char: string) => /[a-zA-Z0-9_]/.test(char);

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

    const hay = caseSensitive ? text : text.toLowerCase();
    if (!hay.includes(searchNeedle)) return;

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) lineStarts.push(i + 1);
    }

    let idx = 0;
    while (out.length < MAX_MATCHES) {
      const found = hay.indexOf(searchNeedle, idx);
      if (found === -1) break;
      idx = found + Math.max(1, searchNeedle.length);

      if (wholeWord) {
        const charBefore = found > 0 ? text[found - 1]! : "";
        const charAfter = found + searchNeedle.length < text.length ? text[found + searchNeedle.length]! : "";
        if (isWordChar(charBefore) || isWordChar(charAfter)) {
          continue;
        }
      }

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

function removeRecursive(abs: string): void {
  try {
    if (!php.isDir(abs)) {
      php.unlink(abs);
      return;
    }
    const entries = php.listFiles(abs);
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const child = `${abs}/${name}`.replace(/\/+/g, "/");
      removeRecursive(child);
    }
    php.rmdir(abs);
  } catch {
    // ignore
  }
}

async function deletePath(path: string): Promise<void> {
  await init();
  const abs = ensureWorkspacePath(path);
  removeRecursive(abs);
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

  // Coordinate SQLite: Checkpoint WAL so database.sqlite is fully written and consistent
  try {
    const dbPath = "/workspace/database/database.sqlite";
    if (safeIsFile(dbPath)) {
      await sqliteQuery("PRAGMA wal_checkpoint(TRUNCATE);");
    }
  } catch {
    // ignore
  }

  const zip = exportOverlayZipBytes(options);
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;

  try {
    await idbPutNamedSnapshot({ version: 1, zip: buf, updatedAt: new Date().toISOString(), name: n });
  } catch (err: any) {
    if (err?.name === "QuotaExceededError" || String(err).includes("quota")) {
      throw new Error("Not enough browser storage is available.");
    }
    throw err;
  }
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

async function renameSnapshot(oldName: string, newName: string): Promise<void> {
  await init();
  const oldSanitized = sanitizeSnapshotName(oldName);
  const newSanitized = sanitizeSnapshotName(newName);
  if (!oldSanitized) throw new Error("Current snapshot name is required");
  if (!newSanitized) throw new Error("New snapshot name is required");
  if (oldSanitized === newSanitized) return;

  const snap = await idbGetNamedSnapshot(oldSanitized);
  if (!snap) throw new Error(`Snapshot not found: ${oldSanitized}`);

  const existing = await idbGetNamedSnapshot(newSanitized);
  if (existing) throw new Error(`A snapshot named "${newSanitized}" already exists`);

  await idbDeleteNamedSnapshot(oldSanitized);
  await idbPutNamedSnapshot({
    version: 1,
    zip: snap.zip,
    updatedAt: snap.updatedAt || new Date().toISOString(),
    name: newSanitized
  });
}

async function duplicateSnapshot(sourceName: string, targetName: string): Promise<void> {
  await init();
  const srcSanitized = sanitizeSnapshotName(sourceName);
  const tgtSanitized = sanitizeSnapshotName(targetName);
  if (!srcSanitized) throw new Error("Source snapshot name is required");
  if (!tgtSanitized) throw new Error("Target snapshot name is required");

  const snap = await idbGetNamedSnapshot(srcSanitized);
  if (!snap) throw new Error(`Snapshot not found: ${srcSanitized}`);

  const copyZip = snap.zip.slice(0);
  await idbPutNamedSnapshot({
    version: 1,
    zip: copyZip,
    updatedAt: new Date().toISOString(),
    name: tgtSanitized
  });
}

async function exportSnapshot(name: string): Promise<ArrayBuffer> {
  await init();
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const snap = await idbGetNamedSnapshot(n);
  if (!snap) throw new Error(`Snapshot not found: ${n}`);
  return snap.zip;
}

async function restoreDependencies(snapshotName?: string): Promise<{ ok: boolean; error?: string }> {
  await init();
  const candidates: Array<{ name: string; zip: ArrayBuffer }> = [];

  if (snapshotName) {
    const sName = sanitizeSnapshotName(snapshotName);
    if (sName) {
      const snap = await idbGetNamedSnapshot(sName);
      if (snap?.zip) candidates.push({ name: sName, zip: snap.zip });
    }
  }

  const activeSnap = await idbGetSnapshot();
  if (activeSnap?.zip) {
    candidates.push({ name: "active-overlay", zip: activeSnap.zip });
  }

  try {
    const allNamed = await idbListNamedSnapshots();
    for (const item of allNamed) {
      if (snapshotName && item.name === sanitizeSnapshotName(snapshotName)) continue;
      const snap = await idbGetNamedSnapshot(item.name);
      if (snap?.zip) candidates.push({ name: item.name, zip: snap.zip });
    }
  } catch {
    // ignore
  }

  for (const candidate of candidates) {
    try {
      const rawBytes = candidate.zip instanceof ArrayBuffer ? new Uint8Array(candidate.zip) : (candidate.zip as Uint8Array);
      if (!rawBytes || rawBytes.byteLength === 0) continue;
      const unzipped = unzipSync(rawBytes);
      const entries = Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"));
      const vendorEntries = entries.filter(([p]) => {
        const clean = p.replace(/^\/+/, "");
        return clean.startsWith("vendor/");
      });

      if (vendorEntries.length === 0) continue;

      emitWorkerLog("info", `Restoring dependencies from snapshot "${candidate.name}" (${vendorEntries.length} files)...`);
      for (const [rel, data] of vendorEntries) {
        const cleanRel = rel.replace(/^\/+/, "");
        const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${cleanRel}`);
        const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
        if (dir && !php.isDir(dir)) php.mkdirTree(dir);
        php.writeFile(fullPath, data);
      }

      persistVendor = true;
      dependenciesInstalledOnce = true;
      await setPersistVendor(true, true);
      sanitizeComposerAutoloader();
      clearLaravelBootstrapCachePhp();

      const depCheck = validateDependenciesInstalled();
      if (depCheck.complete) {
        if (!persistSuspended && workspaceRestored) {
          await persistOverlayNow();
        }
        await rotatePhpRuntime("dependencies-restored");
        await ensureBootstrapped(ORIGIN, { emitReady: true });
        emitWorkerLog("info", `Successfully restored dependencies from "${candidate.name}"`);
        return { ok: true };
      }
    } catch (err) {
      emitWorkerLog("warn", `Failed restoring dependencies from candidate "${candidate.name}"`, { error: String(err) });
    }
  }

  return { ok: false, error: "No local snapshot found with complete dependencies." };
}

async function reset(): Promise<void> {
  await rebootWorkspace({ clearOverlay: true, clearSettings: true });
}

async function getSetupState(): Promise<any | null> {
  await init();
  return await idbGetSetupState();
}

async function saveSetupState(state: any): Promise<void> {
  await init();
  await idbPutSetupState(state);
}

async function clearSetupState(): Promise<void> {
  await init();
  await idbDeleteSetupState();
}

async function loadBaselineFromIdb(): Promise<PersistedBaseline | null> {
  const baseline = await idbGetBaseline();
  if (!baseline || baseline.version !== 1) return null;
  const isBuffer =
    baseline.zip instanceof ArrayBuffer ||
    (baseline.zip as any) instanceof Uint8Array ||
    !!(baseline.zip && (baseline.zip as any).buffer instanceof ArrayBuffer);
  if (!isBuffer) return null;
  return baseline;
}

async function getBaselineMap(options: { includeVendor: boolean }): Promise<Record<string, Uint8Array> | null> {
  const baseline = await loadBaselineFromIdb();
  if (!baseline) return null;
  if (baselineInMemory && baselineUpdatedAt && baseline.updatedAt === baselineUpdatedAt) return baselineInMemory;

  let rawBytes: Uint8Array;
  if (baseline.zip instanceof Uint8Array) {
    rawBytes = baseline.zip;
  } else if (baseline.zip instanceof ArrayBuffer) {
    rawBytes = new Uint8Array(baseline.zip);
  } else if ((baseline.zip as any)?.buffer instanceof ArrayBuffer) {
    rawBytes = new Uint8Array(
      (baseline.zip as any).buffer,
      (baseline.zip as any).byteOffset ?? 0,
      (baseline.zip as any).byteLength ?? (baseline.zip as any).buffer.byteLength
    );
  } else {
    return null;
  }

  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(rawBytes);
  } catch {
    return null;
  }

  const map: Record<string, Uint8Array> = {};
  for (const [rel, data] of Object.entries(unzipped)) {
    if (!rel || rel.endsWith("/")) continue;
    const abs = `${WORKSPACE_ROOT}/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipBaselinePath(abs, options.includeVendor)) continue;
    map[rel] = data;
  }

  // Self-heal: If the baseline map is empty while the workspace has files,
  // treat baseline as missing so getChanges / ensureBaseline re-establishes a valid baseline.
  if (Object.keys(map).length === 0) {
    try {
      const workspaceEntries = php.listFiles(WORKSPACE_ROOT);
      if (workspaceEntries && workspaceEntries.length > 2) {
        return null;
      }
    } catch {
      // ignore
    }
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
  const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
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
  trackingUnavailable?: boolean;
}> {
  await init();
  const includeVendor = !!options?.includeVendor;
  let baseline = await getBaselineMap({ includeVendor });
  if (!baseline) {
    try {
      await setBaseline({ includeVendor });
      baseline = await getBaselineMap({ includeVendor });
    } catch (err) {
      emitWorkerLog("error", "Failed to auto-initialize baseline reference", { error: String(err) });
      return { added: [], modified: [], deleted: [], baselineReady: false, trackingUnavailable: true };
    }
  }
  if (!baseline) {
    return { added: [], modified: [], deleted: [], baselineReady: false, trackingUnavailable: true };
  }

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
    if (!rel || rel.endsWith("/")) continue;
    const abs = `${WORKSPACE_ROOT}/${rel.replace(/^\/+/, "")}`;
    if (shouldSkipBaselinePath(abs, includeVendor)) continue;
    if (!currentKeys.has(rel)) deleted.push(abs);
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
    if (abs !== absPath && shouldSkipBaselinePath(abs, includeVendor)) return;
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
    if (shouldSkipBaselinePath(abs, includeVendor)) {
      // Safety: Never perform revert/delete operations on excluded/generated files
      continue;
    }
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
        if (shouldSkipBaselinePath(f, includeVendor)) continue;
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

  let baseline = await getBaselineMap({ includeVendor });
  if (!baseline) {
    try {
      await setBaseline({ includeVendor });
      baseline = await getBaselineMap({ includeVendor });
    } catch {
      // ignore
    }
  }
  if (!baseline) throw new Error("Baseline reference is unavailable");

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
      if (php.isDir(p)) {
        php.rmdir(p, { recursive: true });
      } else {
        php.unlink(p);
      }
    } catch {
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
}

async function importZip(buffer: ArrayBuffer, options?: { mode?: "merge" | "replace"; persistVendor?: boolean }): Promise<void> {
  await init();
  const mode = options?.mode === "replace" ? "replace" : "merge";

  const unzipped = unzipSync(new Uint8Array(buffer));
  const keys = Object.keys(unzipped);
  const prefix = isProbablyTopDirArchive(keys);

  const hasVendorInZip = keys.some((raw) => {
    const p = String(raw ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    return rel.startsWith("vendor/") && !rel.endsWith("/");
  });

  const shouldPersistVendor = options?.persistVendor !== undefined
    ? !!options.persistVendor
    : hasVendorInZip;

  dependenciesInstalledOnce = hasVendorInZip;
  // Update settings first so persistence behavior matches the imported workspace.
  await setPersistVendor(shouldPersistVendor, dependenciesInstalledOnce);
  if (mode === "replace") {
    await idbDeleteSnapshot();
    await clearWorkspaceContents({ keepMarker: true });
  }

  for (const [rawPath, data] of Object.entries(unzipped)) {
    const p = String(rawPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!p || p.endsWith("/")) continue;
    if (p.startsWith("__MACOSX/")) continue;
    if (p.endsWith(".DS_Store")) continue;

    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    if (!rel) continue;

    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${rel}`);
    if (shouldSkipImportPath(fullPath, shouldPersistVendor)) continue;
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
  try {
    await setBaseline({ includeVendor: shouldPersistVendor });
  } catch {
    // ignore
  }
}

async function exportZip(options?: { includeVendor?: boolean; includeSensitive?: boolean }): Promise<ArrayBuffer> {
  await init();
  const includeVendor = options?.includeVendor !== false;
  const includeSensitive = options?.includeSensitive === true;
  const files: Record<string, Uint8Array> = {};

  if (includeSensitive && safeIsFile("/workspace/database/database.sqlite")) {
    try {
      await sqliteQuery("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // ignore
    }
  }

  const walk = async (dir: string, rel: string) => {
    let entries: string[] = [];
    try {
      entries = php.listFiles(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      if (!includeVendor && dir === "/workspace" && name === "vendor") continue;
      if (dir === "/workspace" && name === "node_modules") continue;

      // Always exclude runtime caches, OS metadata, and temporary files
      if (dir === "/workspace" && (name === ".composer" || name === ".cache" || name === ".npm" || name === ".git" || name === ".playground" || name.startsWith(".playground_"))) continue;
      if (dir === "/workspace/public" && (name === "__tools__" || name === "hot")) continue;
      if (name === ".DS_Store" || name === "Thumbs.db" || name === "__MACOSX") continue;
      if (dir === "/workspace/database" && (name.endsWith("-wal") || name.endsWith("-shm"))) continue;

      // Exclude temporary runtime cache outputs inside storage and bootstrap
      if ((dir === "/workspace/storage/framework/views" || dir === "/workspace/storage/framework/sessions" || dir === "/workspace/storage/framework/cache" || dir === "/workspace/storage/logs") && name !== ".gitignore") continue;
      if (dir === "/workspace/bootstrap/cache" && name !== ".gitignore") continue;

      // Sensitive files protection
      if (!includeSensitive) {
        if (dir === "/workspace" && name === ".env") continue;
        if (dir === "/workspace/database" && name.startsWith("database.sqlite")) continue;
        if (name.endsWith(".key") || name.endsWith(".pem") || name.startsWith("id_rsa")) continue;
      }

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

  // If .env was excluded, ensure a safe .env.example is available
  if (!includeSensitive && !files[".env.example"] && safeIsFile("/workspace/.env")) {
    try {
      const rawEnv = php.readFileAsText("/workspace/.env");
      const sanitized = rawEnv
        .replace(/^APP_KEY=.*$/m, "APP_KEY=")
        .replace(/^DB_PASSWORD=.*$/m, "DB_PASSWORD=")
        .replace(/^(.*_SECRET)=.*$/m, "$1=")
        .replace(/^(.*_KEY)=.*$/m, (_m: string, k: string) => k === "APP_KEY" ? "APP_KEY=" : `${k}=`)
        .replace(/^(.*_PASSWORD)=.*$/m, "$1=")
        .replace(/^(.*_TOKEN)=.*$/m, "$1=");
      files[".env.example"] = new TextEncoder().encode(sanitized);
    } catch {
      // ignore
    }
  }

  const zipped = zipSync(files, { level: 6 });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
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

async function runArtisan(
  args: string[],
  options?: { iniSettings?: Record<string, string> }
): Promise<ArtisanResult> {
  await init();
  cancelTerminalInput();
  sanitizeComposerAutoloader();

  const rawArgs = Array.isArray(args) ? [...args] : [];
  if (rawArgs[0] === "artisan") {
    rawArgs.shift();
  }

  const effectiveIni: Record<string, string> = {
    memory_limit: playgroundMemoryLimit,
    ...(options?.iniSettings || {})
  };

  const cleanArgs: string[] = [];
  let idx = 0;
  let inDoubleDash = false;
  while (idx < rawArgs.length) {
    const a = rawArgs[idx];
    if (a === "--") {
      inDoubleDash = true;
      cleanArgs.push(a);
      idx++;
      continue;
    }
    if (!inDoubleDash && (a === "artisan" || a.endsWith("/artisan"))) {
      idx++;
      continue;
    }
    if (!inDoubleDash && a === "-d") {
      idx++;
      if (idx < rawArgs.length) {
        const setting = rawArgs[idx];
        const eqIdx = setting.indexOf("=");
        if (eqIdx !== -1) {
          effectiveIni[setting.slice(0, eqIdx).trim()] = setting.slice(eqIdx + 1).trim();
        } else {
          effectiveIni[setting.trim()] = "1";
        }
      }
      idx++;
      continue;
    }
    if (!inDoubleDash && a.startsWith("-d") && a.length > 2) {
      const setting = a.slice(2);
      const eqIdx = setting.indexOf("=");
      if (eqIdx !== -1) {
        effectiveIni[setting.slice(0, eqIdx).trim()] = setting.slice(eqIdx + 1).trim();
      } else {
        effectiveIni[setting.trim()] = "1";
      }
      idx++;
      continue;
    }
    cleanArgs.push(a);
    idx++;
  }

  try {
    const argv = ["artisan", ...cleanArgs];
    const argvJson = JSON.stringify(argv).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const iniPhp = generateIniSetPhp(effectiveIni);

    const code = `<?php
chdir('/workspace');
${iniPhp}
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

    const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
    let stdout = response.text || "";
    let stderr = response.errors || "";
    const exitCode = response.exitCode ?? 0;
    const isReadOnlyTinker = cleanArgs[0] === "tinker" && cleanArgs.includes("--execute");
    if (!isReadOnlyTinker) {
      schedulePersistOverlay();
    }

    if (exitCode !== 0 && (isPhpMemoryLimitError(stderr) || isPhpMemoryLimitError(stdout))) {
      const limitUsed = effectiveIni.memory_limit || playgroundMemoryLimit;
      stderr += `\n[hint] PHP memory limit was reached (${limitUsed}).\n` +
        `To increase memory for this command, use: php -d memory_limit=512M artisan ${cleanArgs.join(" ")}\n` +
        `Or configure playground default: php --memory-limit=512M\n`;
    }

    return { exitCode, stdout, stderr };
  } catch (e) {
    schedulePersistOverlay();
    let errStr = String(e);

    if (isWasmCapacityError(e)) {
      emitWorkerLog("error", "WebAssembly memory capacity exceeded; restarting PHP-WASM worker runtime", { error: errStr });
      await restartPhpWorker().catch(() => {});
      errStr += `\n[warning] WebAssembly runtime memory capacity exceeded.\n` +
        `The browser was unable to allocate additional physical memory for the WebAssembly heap.\n` +
        `PHP worker runtime was automatically restarted and workspace was preserved.\n`;
      return { exitCode: 1, stdout: "", stderr: errStr };
    }

    if (isPhpMemoryLimitError(errStr)) {
      const limitUsed = effectiveIni.memory_limit || playgroundMemoryLimit;
      errStr += `\n[hint] PHP memory limit was reached (${limitUsed}).\n` +
        `To increase memory for this command, use: php -d memory_limit=512M artisan ${cleanArgs.join(" ")}\n` +
        `Or configure playground default: php --memory-limit=512M\n`;
    }

    return { exitCode: 1, stdout: "", stderr: errStr };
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

    if (msg.action === "bootstrap_error") {
      emitWorkerLog("error", `Laravel bootstrap exception: [${msg.class || "Error"}] ${msg.message || ""}`, {
        class: msg.class,
        message: msg.message,
        file: msg.file,
        line: msg.line,
        trace: msg.trace
      });
      return "";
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

  const parsed = parsePhpCliArgs(args);
  const effectiveIni: Record<string, string> = {
    memory_limit: playgroundMemoryLimit,
    ...parsed.iniSettings
  };

  // 1. Memory limit inspection or configuration
  if (parsed.commandType === "memory-limit") {
    if (parsed.memoryLimitArg) {
      const res = await setMemoryLimit(parsed.memoryLimitArg);
      if (res.success) {
        return {
          exitCode: 0,
          stdout: `Playground PHP memory_limit set to ${res.memoryLimit} (persisted across sessions)\n`,
          stderr: ""
        };
      }
      return {
        exitCode: 1,
        stdout: "",
        stderr: `${res.error}\n`
      };
    }

    const cfg = await getMemoryConfig();
    const heapStr = typeof cfg.wasmHeapBytes === "number" ? formatBytes(cfg.wasmHeapBytes) : "unknown";
    return {
      exitCode: 0,
      stdout:
        `PHP Memory Limits:\n` +
        `  Default limit:     ${cfg.defaultLimit}\n` +
        `  Configured limit:  ${cfg.configuredLimit}\n` +
        `  Effective limit:   ${cfg.effectiveLimit}\n` +
        `  WebAssembly heap:  ${heapStr}\n`,
      stderr: ""
    };
  }

  // 2. php -v or php --version
  if (parsed.commandType === "version") {
    const code = `<?php
echo 'PHP ' . PHP_VERSION . ' (cli) (built: WebAssembly)' . PHP_EOL;
echo 'Copyright (c) The PHP Group' . PHP_EOL;
echo 'Zend Engine v' . zend_version() . ', Copyright (c) Zend Technologies' . PHP_EOL;
`;
    const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // 3. php -m (modules)
  if (parsed.commandType === "modules") {
    const code = `<?php
echo "[PHP Modules]\\n";
$exts = get_loaded_extensions();
sort($exts, SORT_NATURAL | SORT_FLAG_CASE);
foreach ($exts as $e) echo $e . "\\n";
echo "\\n[Zend Modules]\\n";
`;
    const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // 4. php -i or php --info
  if (parsed.commandType === "info") {
    const iniPhp = generateIniSetPhp(effectiveIni);
    const code = `<?php ${iniPhp} phpinfo();`;
    const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
    return {
      exitCode: response.exitCode ?? 0,
      stdout: response.text ?? "",
      stderr: response.errors ?? ""
    };
  }

  // 5. php --ini
  if (parsed.commandType === "ini") {
    let effectiveLimit = playgroundMemoryLimit;
    try {
      const res = await php.run({ code: "<?php echo ini_get('memory_limit');" });
      effectiveLimit = String(res.text || "").trim() || playgroundMemoryLimit;
    } catch {
      // ignore
    }
    return {
      exitCode: 0,
      stdout:
        `Configuration File (php.ini) Path: /internal/shared\n` +
        `Loaded Configuration File:         /internal/shared/php.ini\n` +
        `Scan for additional .ini files in: (none)\n` +
        `Additional .ini files parsed:      (none)\n` +
        `Current memory_limit:              ${effectiveLimit}\n`,
      stderr: ""
    };
  }

  // 6. php artisan ...
  if (parsed.commandType === "artisan") {
    return runArtisan(parsed.artisanArgs || [], { iniSettings: parsed.iniSettings });
  }

  // 7. php -r "code"
  if (parsed.commandType === "run") {
    const snippet = (parsed.code || "").trim();
    if (!snippet) {
      return { exitCode: 1, stdout: "", stderr: "php: no code specified for -r\n" };
    }
    const iniPhp = generateIniSetPhp(effectiveIni);
    const code = `<?php
chdir('/workspace');
${iniPhp}
if (!defined('STDIN')) define('STDIN', fopen('php://stdin', 'r'));
if (!defined('STDOUT')) define('STDOUT', fopen('php://stdout', 'w'));
if (!defined('STDERR')) define('STDERR', fopen('php://stderr', 'w'));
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
    ${snippet}${snippet.endsWith(";") ? "" : ";"}
    exit(0);
} catch (\\Throwable $e) {
    fwrite(fopen('php://stderr', 'w'), (string) $e . PHP_EOL);
    exit(1);
}
`;
    try {
      const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
      schedulePersistOverlay();
      let stdout = response.text ?? "";
      let stderr = response.errors ?? "";
      const exitCode = response.exitCode ?? 0;

      if (exitCode !== 0 && (isPhpMemoryLimitError(stderr) || isPhpMemoryLimitError(stdout))) {
        stderr += `\n[hint] PHP memory limit was reached (${effectiveIni.memory_limit || playgroundMemoryLimit}).\n` +
          `Try running with a higher limit: php -d memory_limit=512M -r "..."\n`;
      }

      return {
        exitCode,
        stdout,
        stderr
      };
    } catch (e) {
      schedulePersistOverlay();
      let errStr = String(e);

      if (isWasmCapacityError(e)) {
        emitWorkerLog("error", "WebAssembly memory capacity exceeded in php -r; restarting worker", { error: errStr });
        await restartPhpWorker().catch(() => {});
        errStr += `\n[warning] WebAssembly runtime memory capacity exceeded.\n` +
          `The browser was unable to allocate additional physical memory for the WebAssembly heap.\n` +
          `PHP worker runtime was automatically restarted and workspace was preserved.\n`;
        return { exitCode: 1, stdout: "", stderr: errStr };
      }

      if (isPhpMemoryLimitError(errStr)) {
        errStr += `\n[hint] PHP memory limit was reached (${effectiveIni.memory_limit || playgroundMemoryLimit}).\n` +
          `Try running with a higher limit: php -d memory_limit=512M -r "..."\n`;
      }

      return { exitCode: 1, stdout: "", stderr: errStr };
    }
  }

  // 8. php <script.php>
  if (parsed.commandType === "script" && parsed.scriptPath) {
    const filePath = parsed.scriptPath.startsWith("/") ? parsed.scriptPath : `/workspace/${parsed.scriptPath}`;
    if (!php.fileExists(filePath)) {
      return { exitCode: 1, stdout: "", stderr: `Could not open input file: ${parsed.scriptPath}\n` };
    }
    const iniPhp = generateIniSetPhp(effectiveIni);
    const code = `<?php
chdir(dirname('${filePath}'));
${iniPhp}
require '${filePath}';
`;
    try {
      const response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
      schedulePersistOverlay();
      let stdout = response.text ?? "";
      let stderr = response.errors ?? "";
      const exitCode = response.exitCode ?? 0;

      if (exitCode !== 0 && (isPhpMemoryLimitError(stderr) || isPhpMemoryLimitError(stdout))) {
        stderr += `\n[hint] PHP memory limit was reached (${effectiveIni.memory_limit || playgroundMemoryLimit}).\n` +
          `Try running with a higher limit: php -d memory_limit=512M ${parsed.scriptPath}\n`;
      }

      return {
        exitCode,
        stdout,
        stderr
      };
    } catch (e) {
      schedulePersistOverlay();
      let errStr = String(e);

      if (isWasmCapacityError(e)) {
        emitWorkerLog("error", "WebAssembly memory capacity exceeded in script; restarting worker", { error: errStr });
        await restartPhpWorker().catch(() => {});
        errStr += `\n[warning] WebAssembly runtime memory capacity exceeded.\n` +
          `The browser was unable to allocate additional physical memory for the WebAssembly heap.\n` +
          `PHP worker runtime was automatically restarted and workspace was preserved.\n`;
        return { exitCode: 1, stdout: "", stderr: errStr };
      }

      if (isPhpMemoryLimitError(errStr)) {
        errStr += `\n[hint] PHP memory limit was reached (${effectiveIni.memory_limit || playgroundMemoryLimit}).\n` +
          `Try running with a higher limit: php -d memory_limit=512M ${parsed.scriptPath}\n`;
      }

      return { exitCode: 1, stdout: "", stderr: errStr };
    }
  }

  if (parsed.commandType === "empty") {
    return { exitCode: 0, stdout: "", stderr: "" };
  }

  return {
    exitCode: 1,
    stdout: "",
    stderr: `Usage: php [-d key=val] [-v] [-m] [-r <code>] [--memory-limit[=val]] [file.php] [artisan <command>]\n`
  };
}

let composerRunning = false;

async function runComposer(args: string[]): Promise<ArtisanResult> {
  if (composerRunning) {
    return {
      exitCode: 1,
      stdout: "",
      stderr: "Another Composer process is already running in this playground.\n"
    };
  }
  composerRunning = true;
  try {
    await init();
    const ok = await ensureComposerInstalled();
    if (!ok) {
      return { exitCode: 1, stdout: "", stderr: "composer.zip not available" };
    }

    try {
      if (!php.isDir("/workspace/.composer")) php.mkdirTree("/workspace/.composer");
      const composerConfigPath = "/workspace/.composer/config.json";
      let composerConfig: any = {};
      if (safeIsFile(composerConfigPath)) {
        try {
          composerConfig = JSON.parse(php.readFileAsText(composerConfigPath)) || {};
        } catch {
          composerConfig = {};
        }
      }
      if (!composerConfig.config) composerConfig.config = {};
      if (composerConfig.config["platform-check"] !== false) {
        composerConfig.config["platform-check"] = false;
        php.writeFile(composerConfigPath, textEncoder.encode(JSON.stringify(composerConfig, null, 2)));
      }
    } catch {
      // ignore
    }

    const rawArgs = Array.isArray(args) ? [...args] : [];
    const cleanArgs: string[] = [];
    const dFlags: Record<string, string> = {};
    let idx = 0;
    while (idx < rawArgs.length) {
      const a = rawArgs[idx];
      if (a === "-d") {
        idx++;
        if (idx < rawArgs.length) {
          const setting = rawArgs[idx];
          const eqIdx = setting.indexOf("=");
          if (eqIdx !== -1) {
            dFlags[setting.slice(0, eqIdx).trim()] = setting.slice(eqIdx + 1).trim();
          } else {
            dFlags[setting.trim()] = "1";
          }
        }
        idx++;
        continue;
      }
      if (a.startsWith("-d") && a.length > 2) {
        const setting = a.slice(2);
        const eqIdx = setting.indexOf("=");
        if (eqIdx !== -1) {
          dFlags[setting.slice(0, eqIdx).trim()] = setting.slice(eqIdx + 1).trim();
        } else {
          dFlags[setting.trim()] = "1";
        }
        idx++;
        continue;
      }
      cleanArgs.push(a);
      idx++;
    }

    const command = cleanArgs[0] ?? "";
    const isModifyingCommand = ["require", "remove", "update", "install", "dump-autoload"].includes(command);

    // Normalize args for browser execution
    const normalizedArgs = [...cleanArgs];
    if (isModifyingCommand) {
      if (!normalizedArgs.includes("--no-interaction")) {
        normalizedArgs.push("--no-interaction");
      }
      if (!normalizedArgs.includes("--no-plugins")) {
        normalizedArgs.push("--no-plugins");
      }
      if (!normalizedArgs.includes("--no-scripts")) {
        normalizedArgs.push("--no-scripts");
      }
      if (command === "install" && !normalizedArgs.includes("--prefer-dist") && !normalizedArgs.includes("--prefer-source")) {
        normalizedArgs.push("--prefer-dist");
      }
      if (
        !normalizedArgs.includes("--ignore-platform-reqs") &&
        !normalizedArgs.some((a) => a.startsWith("--ignore-platform-req="))
      ) {
        normalizedArgs.push("--ignore-platform-req=php");
      }
    }

    // Backup state for transaction safety
    let backupComposerJson: Uint8Array | null = null;
    let backupComposerLock: Uint8Array | null = null;
    if (isModifyingCommand) {
      if (safeIsFile("/workspace/composer.json")) {
        try {
          backupComposerJson = php.readFileAsBuffer("/workspace/composer.json");
        } catch {
          // ignore
        }
      }
      if (safeIsFile("/workspace/composer.lock")) {
        try {
          backupComposerLock = php.readFileAsBuffer("/workspace/composer.lock");
        } catch {
          // ignore
        }
      }
    }

    const argv = ["composer", ...normalizedArgs];
    const argvJson = JSON.stringify(argv).replace(/\\/g, "\\\\").replace(/'/g, "\\'");

    const effectiveIni: Record<string, string> = {
      memory_limit: dFlags.memory_limit || playgroundMemoryLimit || "1G",
      ...dFlags
    };
    const iniPhp = generateIniSetPhp(effectiveIni);

    const code = `<?php
chdir('/workspace');
${iniPhp}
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
      let stdout = "";
      let stderr = "";
      const exitCode = await withPHPIniValues(php, effectiveIni, async () => {
        const streamedResponse = await php.runStream({ code });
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

        return await streamedResponse.exitCode;
      });

      if (exitCode === 0 && isModifyingCommand) {
        clearLaravelBootstrapCachePhp();
        sanitizeComposerAutoloader();

        // Run Laravel package discovery if artisan & autoloader exist
        if (safeIsFile("/workspace/artisan") && safeIsFile("/workspace/vendor/autoload.php")) {
          try {
            self.postMessage({
              type: "playground/composer-output",
              data: {
                stream: "stdout",
                chunk: "\nRunning package discovery...\n",
                timestamp: Date.now()
              }
            });
            const discoverRes = await runArtisan(["package:discover", "--ansi"]);
            if (discoverRes.stdout) {
              self.postMessage({
                type: "playground/composer-output",
                data: {
                  stream: "stdout",
                  chunk: discoverRes.stdout + "\n",
                  timestamp: Date.now()
                }
              });
            }
          } catch {
            // non-fatal
          }
        }

        dependenciesInstalledOnce = true;
        await setPersistVendor(true, true);
        await persistOverlayNow();
        await rotatePhpRuntime("composer-package-change");
        await ensureBootstrapped(ORIGIN, { emitReady: true });
      } else {
        if (exitCode !== 0 && isModifyingCommand) {
          // Rollback corrupted lock/json if failure occurred
          if (backupComposerJson) {
            try {
              php.writeFile("/workspace/composer.json", backupComposerJson);
            } catch {}
          }
          if (backupComposerLock) {
            try {
              php.writeFile("/workspace/composer.lock", backupComposerLock);
            } catch {}
          }
        }
        schedulePersistOverlay();
      }
      return { exitCode, stdout, stderr };
    } catch (e) {
      if (isModifyingCommand) {
        if (backupComposerJson) {
          try {
            php.writeFile("/workspace/composer.json", backupComposerJson);
          } catch {}
        }
        if (backupComposerLock) {
          try {
            php.writeFile("/workspace/composer.lock", backupComposerLock);
          } catch {}
        }
      }
      schedulePersistOverlay();
      return { exitCode: 1, stdout: "", stderr: String(e) };
    }
  } finally {
    composerRunning = false;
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
  if (status && (abs.endsWith("/composer.json") || abs.endsWith("/composer.lock"))) {
    const depCheck = validateDependenciesInstalled();
    const installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
    emitStatus({
      ...status,
      installedLaravel,
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce
    });
  }
}

async function writeBinary(path: string, bytes: Uint8Array): Promise<void> {
  await init();
  const abs = ensureWorkspacePath(path);
  const dir = abs.slice(0, abs.lastIndexOf("/"));
  if (dir) php.mkdirTree(dir);
  php.writeFile(abs, bytes);
  schedulePersistOverlay();
  if (status && (abs.endsWith("/composer.json") || abs.endsWith("/composer.lock"))) {
    const depCheck = validateDependenciesInstalled();
    const installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
    emitStatus({
      ...status,
      installedLaravel,
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce
    });
  }
}

async function getStatus(): Promise<BootstrapStatus> {
  // Always kick init in the background, but don't block the UI.
  init().catch(() => {});

  if (status) {
    const depCheck = validateDependenciesInstalled();
    const installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
    return {
      ...status,
      hasProject: checkHasProject(),
      installedLaravel,
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce
    };
  }
  return {
    ready: false,
    mode: "stub",
    installedLaravel: false,
    dependenciesComplete: false,
    missingPackages: [],
    dependenciesInstalledOnce: !!dependenciesInstalledOnce,
    hasProject: checkHasProject(),
    rootfsZipAvailable: await isRootfsZipAvailable(),
    scope: SCOPE,
    baseUrl: BASE_URL
  };
}

const STATIC_ASSET_MIME_TYPES: Record<string, string> = {
  js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8",
  cjs: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  wasm: "application/wasm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  webp: "image/webp",
  avif: "image/avif",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8"
};

const api: ExposedApi = {
  async request(req: any) {
    await init();
    const url = typeof req?.url === "string" ? req.url : "";
    let u: URL;
    try {
      u = new URL(url);
      if (u.origin !== ORIGIN) throw new Error("Cross-origin requests are not allowed");
    } catch {
      throw new Error("Invalid request URL");
    }

    const pathname = decodeURIComponent(u.pathname);
    const isGetOrHead = !req?.method || req.method === "GET" || req.method === "HEAD";
    const isStaticAsset = /\.(?:js|mjs|cjs|css|map|json|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|wasm|mp4|webm|mp3|wav|txt|xml)$/i.test(pathname);
    if (isStaticAsset && isGetOrHead) {
      const safeFsPath = normalizePosixPath(`/workspace/public${pathname}`);
      if (!safeFsPath.startsWith("/workspace/public/") && safeFsPath !== "/workspace/public") {
        return {
          httpStatusCode: 404,
          headers: {
            "content-type": ["text/plain; charset=utf-8"],
            "cache-control": ["no-cache"],
            "access-control-allow-origin": ["*"]
          },
          bytes: textEncoder.encode("Asset not found"),
          errors: ""
        };
      }

      if (safeIsFile(safeFsPath)) {
        const bytes = php.readFileAsBuffer(safeFsPath) as Uint8Array;
        const ext = pathname.split(".").pop()?.toLowerCase() || "";
        const mime = STATIC_ASSET_MIME_TYPES[ext] || "application/octet-stream";
        return {
          httpStatusCode: 200,
          headers: {
            "content-type": [mime],
            "content-length": [String(bytes.byteLength)],
            "accept-ranges": ["bytes"],
            "cache-control": ["public, max-age=3600"],
            "access-control-allow-origin": ["*"]
          },
          bytes,
          errors: ""
        };
      }
      // If the file does not exist on disk, do not return 404 here!
      // Dynamic routes (such as Livewire 4's /livewire-{hash}/livewire.js, /livewire.css, .map, etc.)
      // must fall through to Laravel's HTTP front controller.
    }

    if (typeof req?.headers?.cookie === "string" && req.headers.cookie) {
      for (const pair of req.headers.cookie.split(";")) {
        const trimmed = pair.trim();
        if (trimmed.includes("=")) {
          const idx = trimmed.indexOf("=");
          const name = trimmed.slice(0, idx).trim();
          const val = trimmed.slice(idx + 1).trim();
          if (name) {
            cookieStore.cookies[name] = val;
          }
        }
      }
    }

    if (pathname.startsWith("/__tools__/")) {
      await ensureAdminerTools().catch(() => {});
    }

    const depCheck = validateDependenciesInstalled();
    if (!depCheck.complete && !pathname.startsWith("/__tools__/")) {
      return {
        httpStatusCode: 503,
        headers: {
          "content-type": ["text/plain; charset=utf-8"],
          "cache-control": ["no-cache"],
          "access-control-allow-origin": ["*"]
        },
        bytes: textEncoder.encode("503 Service Unavailable: Dependencies missing or incomplete."),
        errors: "Dependencies missing or incomplete."
      };
    }

    sanitizeComposerAutoloader();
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
      sanitizeComposerAutoloader();
      ensurePlaygroundEarlyExceptionGuard();
      await rotatePhpRuntime("missing-view-binding");
      res = await requestHandler!.request(req);
    }

    if (res && res.httpStatusCode >= 500) {
      let bodySnippet = "";
      try {
        if (res.bytes && res.bytes.byteLength > 0) {
          bodySnippet = new TextDecoder("utf-8", { fatal: false }).decode(res.bytes.slice(0, 1000));
        }
      } catch {
        // ignore
      }
      emitWorkerLog("error", `Laravel preview response HTTP ${res.httpStatusCode}`, {
        url,
        errors: res.errors || undefined,
        snippet: bodySnippet.slice(0, 300) || undefined
      });
    }

    // Laravel may write sessions/cache/etc during requests.
    schedulePersistOverlay();
    return res;
  },
  getStatus,
  getPhpPlatform,
  getPreviewUrl,
  getMemoryConfig,
  setMemoryLimit,
  restartPhpWorker,
  list,
  allFiles,
  listVendorFrontendFiles,
  searchText,
  mkdir,
  deletePath,
  renamePath,
  listSnapshots,
  saveSnapshot,
  loadSnapshot,
  deleteSnapshot,
  renameSnapshot,
  duplicateSnapshot,
  exportSnapshot,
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
  getSetupState,
  saveSetupState,
  clearSetupState,
  exportZip,
  restoreDependencies,
  persistOverlayNow,
  ensureAdminerTools,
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
