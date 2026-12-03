/// <reference lib="webworker" />

import { unzipSync, zipSync } from "fflate";
import { loadWebRuntime } from "@php-wasm/web";
import { journalFSEvents } from "@php-wasm/fs-journal";
import { loadIcuData } from "virtual:php-wasm-icu-bytes";
import {
  PHP_NET_PROXY_PREFIX,
  ensurePhpNetworkingCa,
  getWorkerNetworkPolicy,
  installPhpWorkerFetchGuard,
  setWorkerNetworkPolicy,
  writePhpNetworkingFiles,
} from "./phpNetworkingBridge";
import { unpackProjectArchive } from "../setup/projectArchive";
import { canActivatePreparedWorkspace, validatePreparedArchive, type PreparedWorkspace } from "../setup/prebuiltWorkspace";
import { checkpointWrite, readCheckpointKeys, requireCheckpointWriter, ownerKey, writerKey,
  changeKey, demoBaselineKey, hasReservedSnapshotPrefix, OVERLAY_WRITER_KEY, openSnapshotDb, SNAPSHOT_STORE, NAMED_PREFIX, OVERLAY_KEY, type CheckpointWriter, type ProjectCheckpointChange, CheckpointOwnershipError, isCheckpointWriterCurrent, notifyCheckpointWriterChange } from "./checkpointStore";
import type { ZipImportResult } from "./client";
import type { EffectiveNetworkPolicy } from "../networking/networkPolicy";
import {
  __private__dont__use,
  exposeAPI,
  HttpCookieStore,
  loadPHPRuntime,
  PHP,
  PHPRequestHandler,
  proxyFileSystem,
  sandboxedSpawnHandlerFactory,
  setPhpIniEntries,
  withPHPIniValues,
  type PHPLoaderModule
} from "@php-wasm/universal";
import { createSpawnHandler } from "@php-wasm/util";
import {
  CHILD_PROCESS_TIMEOUT_MS,
  checkTerminalCapabilityCommand,
  isPhpCommand,
  normalizeComposerArguments,
  normalizeSpawnCliTokens
} from "./composerSpawnHelper";
import {
  DEFAULT_PHP_MEMORY_LIMIT,
  formatBytes,
  generateIniSetPhp,
  isPhpMemoryLimitError,
  isWasmCapacityError,
  normalizeMemoryLimit,
  parsePhpCliArgs
} from "./phpCliParser";
import {
  DEFAULT_ISOLATED_TEST_DB,
  DEFAULT_JUNIT_REPORT_PATH,
  detectTestingFramework,
  detectInMemoryDatabaseConfig,
  buildRunnerArguments,
  generateTestRunnerPhpCode,
  parseJUnitReportXml,
  parseRawTestOutput,
  parseTestCliArgs,
  type TestExecutionResult,
  type TestRunOptions,
  type TestingFramework
} from "./testRunner";
import { isExcludedFromTracking, normalizeTrackedPath } from "./trackingExclusions";
import {
  inspectProjectPhpCompatibility,
  resolveTargetPhpVersion,
  satisfiesPhpVersion,
  type ProjectPhpCompatibilityResult
} from "./phpVersionCompatibility";
import type { MemoryConfig, OverlayPersistenceResult, ProjectResumeContext, SetMemoryResult } from "./client";

type RootfsSample = { files: Record<string, string> };

type PersistedSnapshot = {
  version: 1;
  zip: ArrayBuffer;
  updatedAt: string;
  projectId?: string;
};

type PersistedSettings = {
  version: 1;
  phpVersion?: "8.3" | "8.4";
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

const SNAPSHOT_KEY = OVERLAY_KEY;
const SETTINGS_KEY = "settings-v1";
const BASELINE_KEY = "baseline-v1";
const SETUP_STATE_KEY = "setup-state-v1";
const COOKIES_PREFIX = "cookies-v1:";
const LOGOUT_PREFIX = "logged-out-v1:";

export interface FsOperationContext {
  projectId?: string;
  sessionId?: string;
  operationId?: string;
}

let currentOwnerProjectId: string = "";
let currentSessionId: string = "";
let currentProjectSnapshotName: string | null = null;

function verifyFsWriteAccess(operationType: string, path: string, context?: FsOperationContext): void {
  if (context?.projectId && currentOwnerProjectId && context.projectId !== currentOwnerProjectId) {
    const errMsg = `[ProjectIsolation] Write rejected: Operation "${operationType}" on "${path}" belongs to project "${context.projectId}", but active workspace is owned by "${currentOwnerProjectId}".`;
    emitWorkerLog("error", errMsg, {
      operationType,
      path,
      operationProjectId: context.projectId,
      ownerProjectId: currentOwnerProjectId,
      operationSessionId: context.sessionId,
      activeSessionId: currentSessionId
    });
    throw new Error(errMsg);
  }

  if (context?.sessionId && currentSessionId && context.sessionId !== currentSessionId) {
    const errMsg = `[ProjectIsolation] Write rejected: Operation "${operationType}" on "${path}" has stale session "${context.sessionId}", active session is "${currentSessionId}".`;
    emitWorkerLog("warn", errMsg, {
      operationType,
      path,
      operationSessionId: context.sessionId,
      activeSessionId: currentSessionId
    });
    throw new Error(errMsg);
  }
}

function getBaselineKey(): string {
  return currentProjectSnapshotName ? `baseline:${currentProjectSnapshotName}` : BASELINE_KEY;
}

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

async function readRecoveryCheckpoint(): Promise<PersistedSnapshot | null> {
  const writer = activeCheckpointWriter();
  if (writer) {
    const named = await idbGetNamedSnapshot(writer.snapshotName);
    if (named && (!named.projectId || named.projectId === writer.projectId)) return named;
  }
  const overlay = await idbGetSnapshot();
  return (overlay?.projectId ?? "") === (writer?.projectId ?? "") ? overlay : null;
}

function activeCheckpointWriter(): CheckpointWriter | null {
  if (!currentOwnerProjectId || !currentProjectSnapshotName) return null;
  return { projectId: currentOwnerProjectId, sessionId: currentSessionId, snapshotName: currentProjectSnapshotName };
}

function assertCurrentCheckpoint(writer: CheckpointWriter | null, epoch: number): void {
  if (epoch !== persistenceEpoch || (writer?.projectId ?? "") !== currentOwnerProjectId ||
      (writer && (writer.sessionId !== currentSessionId || writer.snapshotName !== currentProjectSnapshotName))) {
    throw new Error("Workspace changed before its checkpoint could be saved.");
  }
}

async function claimCheckpointWriter(writer: CheckpointWriter, requireNew: boolean): Promise<void> {
  await checkpointWrite((store, fail) => {
    readCheckpointKeys(store, [writerKey(writer.projectId), ownerKey(writer.snapshotName), namedSnapshotKey(writer.snapshotName)], fail,
      (previous, owner, snapshot) => {
        if (requireNew && (previous || owner || snapshot)) {
          throw new Error("A checkpoint already exists for this project. Reopen the saved workspace.");
        }
        if (previous?.retired || (previous?.snapshotName && previous.snapshotName !== writer.snapshotName) ||
            (owner && owner !== writer.projectId) || (snapshot?.projectId && snapshot.projectId !== writer.projectId)) {
          throw new Error("The checkpoint does not belong to this project.");
        }
        store.put(writer.projectId, ownerKey(writer.snapshotName));
        store.put(writer, writerKey(writer.projectId));
        store.put(writer, OVERLAY_WRITER_KEY);
      });
  });
  notifyCheckpointWriterChange(writer.projectId);
}

async function idbPutSnapshot(
  snapshot: PersistedSnapshot,
  writer: CheckpointWriter | null,
  epoch: number,
  vendor?: NamedSnapshot | null,
): Promise<void> {
  await checkpointWrite((store, fail) => {
    requireCheckpointWriter(store, writer, fail, () => {
      readCheckpointKeys(store, [OVERLAY_WRITER_KEY], fail, (overlayWriter) => {
        assertCurrentCheckpoint(writer, epoch);
        const stored = writer ? { ...snapshot, projectId: writer.projectId } : snapshot;
        if (writer) {
          store.put({ ...stored, name: writer.snapshotName }, namedSnapshotKey(writer.snapshotName));
          if (vendor) store.put({ ...vendor, projectId: writer.projectId }, namedSnapshotKey(vendor.name));
          else if (vendor === null) store.delete(namedSnapshotKey(`proj-vendor-${writer.projectId}`));
          if (overlayWriter?.sessionId === writer.sessionId && overlayWriter.projectId === writer.projectId) {
            store.put(stored, SNAPSHOT_KEY);
          }
        } else {
          if (overlayWriter) throw new CheckpointOwnershipError("Another tab owns the workspace overlay.");
          store.put(stored, SNAPSHOT_KEY);
        }
      });
    });
  });
}

async function idbDeleteSnapshot(): Promise<void> {
  const writer = activeCheckpointWriter();
  const epoch = persistenceEpoch;
  await checkpointWrite((store, fail) => {
    requireCheckpointWriter(store, writer, fail, () => {
      readCheckpointKeys(store, [SNAPSHOT_KEY, OVERLAY_WRITER_KEY], fail, (overlay, overlayWriter) => {
        assertCurrentCheckpoint(writer, epoch);
        if ((writer && overlay?.projectId === writer.projectId) ||
            (!overlay?.projectId && (!overlayWriter || overlayWriter.projectId === writer?.projectId))) {
          store.delete(SNAPSHOT_KEY);
        }
      });
    });
  });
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
      const req = store.get(getBaselineKey());
      req.onsuccess = () => resolve((req.result as PersistedBaseline) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function writeBaseline(baseline?: PersistedBaseline): Promise<void> {
  const writer = activeCheckpointWriter();
  const epoch = persistenceEpoch;
  const key = getBaselineKey();
  await checkpointWrite((store, fail) => {
    requireCheckpointWriter(store, writer, fail, () => {
      assertCurrentCheckpoint(writer, epoch);
      if (baseline) store.put(baseline, key);
      else store.delete(key);
    });
  });
}

function projectCookiesKey(projectId: string): string {
  return `${COOKIES_PREFIX}${projectId}`;
}

async function idbGetProjectCookies(projectId: string): Promise<Record<string, string> | null> {
  if (!projectId) return null;
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(projectCookiesKey(projectId));
      req.onsuccess = () => resolve((req.result as Record<string, string>) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}

async function writeProjectSession(projectId: string, key: string, value?: Record<string, string> | boolean): Promise<void> {
  const writer = activeCheckpointWriter();
  if (!writer || writer.projectId !== projectId) return;
  const epoch = persistenceEpoch;
  await checkpointWrite((store, fail) => {
    requireCheckpointWriter(store, writer, fail, () => {
      assertCurrentCheckpoint(writer, epoch);
      if (value === undefined) store.delete(key);
      else store.put(value, key);
    });
  }).catch(() => {});
}

function idbPutProjectCookies(projectId: string, cookies: Record<string, string>): Promise<void> {
  return writeProjectSession(projectId, projectCookiesKey(projectId), cookies);
}

function idbDeleteProjectCookies(projectId: string): Promise<void> {
  return writeProjectSession(projectId, projectCookiesKey(projectId));
}

function projectLoggedOutKey(projectId: string): string {
  return `${LOGOUT_PREFIX}${projectId}`;
}

async function idbGetProjectLoggedOut(projectId: string): Promise<boolean> {
  if (!projectId) return false;
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const store = tx.objectStore(SNAPSHOT_STORE);
      const req = store.get(projectLoggedOutKey(projectId));
      req.onsuccess = () => resolve(Boolean(req.result));
      req.onerror = () => resolve(false);
    });
  } catch {
    return false;
  } finally {
    db.close();
  }
}

function idbPutProjectLoggedOut(projectId: string, loggedOut: boolean): Promise<void> {
  return writeProjectSession(projectId, projectLoggedOutKey(projectId), loggedOut);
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
    if (!php) return;
    const indexPath = "/workspace/public/index.php";
    if (!safeIsFile(indexPath)) return;
    let content = php.readFileAsText(indexPath);

    if (content.includes("Playground Early Exception Guard") && !content.includes("PlaygroundFallbackViewFactory")) {
      content = content.replace(/\/\/ Playground Early Exception Guard:[\s\S]*?\$app->handleRequest\(Request::capture\(\)\);/m, "$app->handleRequest(Request::capture());");
    }
    if (content.includes("PlaygroundFallbackViewFactory")) return;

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
if (!class_exists('PlaygroundFallbackViewFactory', false)) {
    if (interface_exists('Illuminate\\\\Contracts\\\\View\\\\Factory')) {
        class PlaygroundFallbackViewFactory implements \\Illuminate\\Contracts\\View\\Factory {
            public function exists($view) { return false; }
            public function file($path, $data = [], $mergeData = []) { return $this->make($path, $data, $mergeData); }
            public function make($view, $data = [], $mergeData = []) {
                return new class {
                    public function render() { return ''; }
                    public function toHtml() { return ''; }
                    public function __toString() { return ''; }
                };
            }
            public function share($key, $value = null) {}
            public function composer($views, $callback) { return []; }
            public function creator($views, $callback) { return []; }
            public function addNamespace($namespace, $hints) { return $this; }
            public function replaceNamespace($namespace, $hints) { return $this; }
        }
    } else {
        class PlaygroundFallbackViewFactory {
            public function exists($view) { return false; }
            public function file($path, $data = [], $mergeData = []) { return $this->make($path, $data, $mergeData); }
            public function make($view, $data = [], $mergeData = []) {
                return new class {
                    public function render() { return ''; }
                    public function toHtml() { return ''; }
                    public function __toString() { return ''; }
                };
            }
            public function share($key, $value = null) {}
            public function composer($views, $callback) { return []; }
            public function creator($views, $callback) { return []; }
            public function addNamespace($namespace, $hints) { return $this; }
            public function replaceNamespace($namespace, $hints) { return $this; }
        }
    }
}
if (isset($app) && is_object($app) && method_exists($app, 'bound') && method_exists($app, 'bind')) {
    if (!$app->bound('view')) {
        $app->bind('view', function () {
            return new PlaygroundFallbackViewFactory();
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
const primedSessionCookies = new Set<string>();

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
  const instance = php;
  const rotate = (instance as any).rotateRuntime;
  const enable = (instance as any).enableRuntimeRotation;
  if (typeof rotate !== "function" || typeof enable !== "function") return;
  const started = profilingPhp ? performance.now() : 0;
  const previousId = profilingPhp ? profiledRuntimeIds.get(trackedRuntime(php)) : undefined;
  profilePhpEvent("rotation-start", reason, { previousId });
  try {
    enable.call(instance, {
      recreateRuntime: async () => createPhpRuntime(undefined, profilingPhp && profiledExplicitRotations.has(instance) ? reason : "automatic-rotation"),
      maxRequests: 200
    });
    // Critical: purge /internal from the old runtime before rotation so copyMEMFSNodes
    // does not overwrite the freshly loaded target PHP runtime extensions (e.g. intl.so)
    // with stale or mismatched binaries from the old runtime.
    try {
      if (typeof (php as any).isDir === "function" && (php as any).isDir("/internal")) {
        (php as any).rmdir("/internal", { recursive: true });
      }
    } catch {
      // ignore
    }
    if (profilingPhp) profiledExplicitRotations.add(instance);
    try {
      await rotate.call(instance);
    } finally {
      if (profilingPhp) profiledExplicitRotations.delete(instance);
    }
    cachedRuntimePhpVersion = activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30";
    try {
      const verRes = await php.run({ code: "<?php echo PHP_VERSION;" });
      if (verRes.text && typeof verRes.text === "string" && verRes.text.trim()) {
        cachedRuntimePhpVersion = verRes.text.trim();
      }
    } catch {}
    requestHandler = createRequestHandler();
    registerPhpBridge(php);
    try {
      await attachPlaygroundSpawnHandler(php);
    } catch (err) {
      emitWorkerLog("warn", "Failed to re-attach spawn handler after rotation", { error: String(err) });
    }
    emitWorkerLog("info", "PHP runtime rotated", { reason, version: cachedRuntimePhpVersion });
    if (profilingPhp) {
      const current = trackedRuntime(php);
      profilePhpEvent("rotated", reason, {
        id: profiledRuntimeIds.get(current), previousId,
        version: cachedRuntimePhpVersion, durationMs: performance.now() - started,
        capacity: current?.HEAPU8?.buffer?.byteLength, previousDetached: previousId !== profiledRuntimeIds.get(current),
      });
    }
  } catch (e) {
    emitWorkerLog("warn", "PHP runtime rotation failed (continuing)", { reason, error: String(e) });
  }
}

function responseIndicatesUndefinedMethodPreventRequestForgery(res: any): boolean {
  if (!res || typeof res !== "object") return false;
  const errors = typeof (res as any).errors === "string" ? String((res as any).errors) : "";
  if (errors.includes("preventRequestForgery")) return true;

  try {
    const bytes = (res as any).bytes;
    if (!bytes || typeof bytes.byteLength !== "number") return false;
    const head = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, 8000));
    return head.includes("preventRequestForgery");
  } catch {
    return false;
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
      if (changed) {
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
  dependenciesComplete?: boolean;
  missingPackages?: string[];
  dependenciesInstalledOnce?: boolean;
  hasLocalSnapshot?: boolean;
  hasProject?: boolean;
  rootfsZipAvailable: boolean;
  boot?: { phase: string; message: string; progress: number | null };
  scope: string;
  baseUrl: string;
  phpVersion?: string;
  targetPhpVersion?: "8.3" | "8.4";
  phpCompatible?: boolean;
  phpIncompatibility?: ProjectPhpCompatibilityResult | null;
};

type ArtisanResult = { exitCode: number; stdout: string; stderr: string };

type ExposedApi = {
  getStatus(): Promise<BootstrapStatus>;
  getPhpPlatform(): Promise<{ version: string; extensions: string[] }>;
  getPreviewUrl(): Promise<string>;
  getMemoryConfig(): Promise<MemoryConfig>;
  setMemoryLimit(limit: string): Promise<SetMemoryResult>;
  restartPhpWorker(): Promise<void>;
  list(path: string, context?: FsOperationContext): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>>;
  allFiles(): Promise<string[]>;
  listVendorFrontendFiles(): Promise<string[]>;
  searchText(
    query: string,
    options?: {
      caseSensitive?: boolean;
      wholeWord?: boolean;
      isRegex?: boolean;
      includeVendor?: boolean;
      targetPath?: string;
    }
  ): Promise<Array<{ path: string; line: number; column: number; lineText: string; matchLength?: number }>>;
  mkdir(path: string, context?: FsOperationContext): Promise<void>;
  deletePath(path: string, context?: FsOperationContext): Promise<void>;
  renamePath(fromPath: string, toPath: string, context?: FsOperationContext): Promise<void>;
  readText(path: string, context?: FsOperationContext): Promise<string>;
  readBinary(path: string, context?: FsOperationContext): Promise<Uint8Array | null>;
  writeText(path: string, text: string, context?: FsOperationContext): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array, context?: FsOperationContext): Promise<void>;
  runPhp(args: string[]): Promise<ArtisanResult>;
  runArtisan(args: string[]): Promise<ArtisanResult>;
  runComposer(args: string[]): Promise<ArtisanResult>;
  resetComposerLock(): Promise<void>;
  runTests(options?: TestRunOptions): Promise<TestExecutionResult>;
  sqliteListTables(): Promise<string[]>;
  sqliteQuery(sql: string, options?: { maxRows?: number }): Promise<any>;
  importZip(buffer: ArrayBuffer, options?: { mode?: "merge" | "replace"; persistVendor?: boolean; context?: FsOperationContext; phpVersion?: "8.3" | "8.4" }): Promise<ZipImportResult>;
  stagePreparedWorkspace(buffer: ArrayBuffer, expected: PreparedWorkspace, context: ProjectResumeContext, options?: { allowRecovery?: boolean }): Promise<void>;
  discardPreparedWorkspace(context: ProjectResumeContext): Promise<void>;
  commitPreparedWorkspace(context: ProjectResumeContext, change: ProjectCheckpointAdd, options?: { allowRecovery?: boolean }): Promise<void>;
  saveDemoBaseline(projectId?: string): Promise<{ ok: boolean; error?: string }>;
  hasDemoBaseline(projectId?: string): Promise<boolean>;
  resetDemoFromLocalBaseline(): Promise<{ ok: boolean; reason?: "missing" | "error"; error?: string }>;
  resetDemoFromPreparedArchive(buffer: ArrayBuffer, expected: PreparedWorkspace): Promise<void>;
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
  saveSnapshot(name: string, options?: { includeVendor?: boolean; manual?: boolean }): Promise<void>;
  loadSnapshot(name: string): Promise<void>;
  deleteSnapshot(name: string): Promise<void>;
  renameSnapshot(oldName: string, newName: string): Promise<void>;
  duplicateSnapshot(sourceName: string, targetName: string): Promise<void>;
  duplicateProjectCheckpoint(source: { projectId: string; snapshotName: string; sessionId?: string }, change: ProjectCheckpointAdd): Promise<void>;
  deleteProjectCheckpoints(projectId: string, names: string[]): Promise<void>;
  exportSnapshot(name: string): Promise<ArrayBuffer>;
  setCurrentProject(projectId: string, snapshotName?: string, sessionId?: string, requireNew?: boolean): Promise<void>;
  getOwnerProjectId(): Promise<{ projectId: string; sessionId: string }>;
  beginProjectTransition(): Promise<void>;
  endProjectTransition(context: ProjectResumeContext): Promise<void>;
  reset(options?: { laravelVersion?: "12.x" | "13.x" | string; phpVersion?: "8.3" | "8.4" | string }): Promise<void>;
  getSetupState(): Promise<any | null>;
  saveSetupState(state: any): Promise<void>;
  clearSetupState(): Promise<void>;
  exportZip(options?: { includeVendor?: boolean; includeSensitive?: boolean }): Promise<ArrayBuffer>;
  restoreDependencies(snapshotName?: string): Promise<{ ok: boolean; error?: string }>;
  saveProjectDependencies(projectId?: string): Promise<{ ok: boolean; count?: number; error?: string }>;
  persistOverlayNow(context?: FsOperationContext): Promise<OverlayPersistenceResult>;
  request: (req: any) => Promise<any>;
  ensureAdminerTools(): Promise<boolean>;
  submitTerminalInput(promptId: string, value: any): Promise<void>;
  cancelTerminalInput(promptId?: string): Promise<void>;
  setPhpVersion(version: "8.3" | "8.4"): Promise<{ ok: boolean; version: string; error?: string }>;
  hasCheckpointOwnership(): Promise<boolean>;
  isPhpBusy(): Promise<boolean>;
  setSessionCookie(name: string, value: string): Promise<void>;
  getSessionCookies(): Promise<Record<string, string>>;
  clearSessionCookies(): Promise<void>;
  isProjectLoggedOut(): Promise<boolean>;
  setProjectLoggedOut(loggedOut: boolean): Promise<void>;
  setNetworkPolicy(policy: EffectiveNetworkPolicy | null, projectId?: string): Promise<void>;
  getNetworkPolicy(): Promise<EffectiveNetworkPolicy>;
};

const textEncoder = new TextEncoder();

const PHP_VERSION = "8.3";
let cachedRuntimePhpVersion = "8.3.30";
let SCOPE = crypto.randomUUID();
const ORIGIN = self.location.origin;
let BASE_URL = `${ORIGIN.replace(/\/+$/, "")}/preview/${SCOPE}`;
let ABSOLUTE_URL = `${BASE_URL}/`;
const PHP_ABSOLUTE_URL = `${ORIGIN.replace(/\/+$/, "")}/`;

installPhpWorkerFetchGuard(ORIGIN);


let php: any | null = null;
let requestHandler: PHPRequestHandler | null = null;
let status: BootstrapStatus | null = null;
let baseUrl: string | null = null;
let absoluteUrl: string | null = null;
let initPromise: Promise<void> | null = null;
let persistTimer: number | null = null;
let persistInFlight: Promise<OverlayPersistenceResult> | null = null;
let persistVendor = false;
let dependenciesInstalledOnce = false;
let playgroundMemoryLimit = DEFAULT_PHP_MEMORY_LIMIT;
let persistSuspended = false;
let persistenceEpoch = 0;
let isTransitioningProject = false;
let activePhpCommands = 0;
let changingPhpRuntime = false;

function requireIdlePhp(): void {
  if (activePhpCommands || changingPhpRuntime || phpRestartInFlight) {
    throw new Error("Wait for the active PHP command or runtime change to finish.");
  }
}

// Track public calls only. Composer and Artisan can call other PHP routines internally.
async function runWorkspaceCommand<T>(run: () => Promise<T>): Promise<T> {
  if (changingPhpRuntime || snapshotRestoreInProgress || projectSelectionInProgress ||
      ((isTransitioningProject || (currentOwnerProjectId && persistSuspended && workspaceRestored)) && !stagedPreparedWorkspace)) {
    throw new Error("Wait for the workspace to finish opening before running PHP commands.");
  }
  activePhpCommands++;
  try {
    return await run();
  } finally {
    activePhpCommands--;
  }
}

async function changePhpRuntime<T>(change: () => Promise<T>, waitForPreview = true): Promise<T> {
  requireIdlePhp();
  if (projectSelectionInProgress) throw new Error("Wait for the current project selection to finish.");
  changingPhpRuntime = true;
  try {
    if (waitForPreview) await Promise.allSettled(previewRequestsInFlight);
    return await change();
  } finally {
    changingPhpRuntime = false;
  }
}
let snapshotRestoreInProgress = false;
const previewRequestsInFlight = new Set<Promise<unknown>>();
let workspaceRestored = false;
let restoredOverlayZip: Uint8Array | null = null;
let projectHasDependencyArchive = false;
let boot: BootstrapStatus["boot"] | undefined = undefined;
let phpLoaderModule: any | null = null;
let missingViewHealAttempted = false;
let missingMethodHealAttempted = false;

let activePhpTargetVersion: "8.3" | "8.4" = "8.3";

const profilingPhp = import.meta.env.VITE_PLAYGROUND_PROFILE_PHP === "true";
const profiledRuntimeIds = new WeakMap<object, number>();
const profiledRuntimes = new Map<number, WeakRef<{ HEAPU8?: Uint8Array }>>();
const profiledExplicitRotations = new WeakSet<PHP>();
const trackedRuntime = (instance: PHP | null) => (instance as any)?.[__private__dont__use];

function profilePhpEvent(event: string, reason: string, data: Record<string, unknown>) {
  if (!profilingPhp) return;
  emitWorkerLog("info", "PHP runtime profile", {
    event, reason, scope: SCOPE, projectId: currentOwnerProjectId, sessionId: currentSessionId, ...data
  });
}

function trackPhpRuntime(id: number, module: any, version: string, reason: string, started: number) {
  if (!profilingPhp || !module) return;
  profiledRuntimeIds.set(module, id);
  profiledRuntimes.set(id, new WeakRef(module));
  const observed = samplePhpRuntimes();
  profilePhpEvent("initialized", reason, {
    id, version, capacity: module.HEAPU8?.buffer?.byteLength, durationMs: performance.now() - started,
    observedRuntimeCount: observed.length,
    observedCapacity: observed.reduce((bytes, runtime) => bytes + (runtime.capacity ?? 0), 0),
  });
}

function samplePhpRuntimes() {
  const runtimes: { id: number; capacity?: number }[] = [];
  for (const [id, reference] of profiledRuntimes) {
    const module = reference.deref();
    if (module) runtimes.push({ id, capacity: module.HEAPU8?.buffer?.byteLength });
    else profiledRuntimes.delete(id);
  }
  return runtimes;
}

if (profilingPhp) {
  (self as any).__lpPhpSample = samplePhpRuntimes;
  // PHP-WASM uses this internal method for request limits and runtime recovery.
  const prototype = PHP.prototype as unknown as {
    rotateRuntime(this: PHP): Promise<void>;
    hotSwapPHPRuntime(this: PHP, runtimeId: number): Promise<void>;
  };
  const hotSwap = prototype.hotSwapPHPRuntime;
  if (typeof hotSwap === "function") {
    prototype.hotSwapPHPRuntime = async function (runtimeId) {
      const previous = trackedRuntime(this);
      const previousId = previous ? profiledRuntimeIds.get(previous) : undefined;
      const started = performance.now();
      await hotSwap.call(this, runtimeId);
      const current = trackedRuntime(this);
      profilePhpEvent("filesystem-transfer", "library-hot-swap", {
        previousId, id: runtimeId, durationMs: performance.now() - started,
        previousCapacity: previous?.HEAPU8?.buffer?.byteLength,
        capacity: current?.HEAPU8?.buffer?.byteLength,
      });
    };
  }
  const rotate = prototype.rotateRuntime;
  if (typeof rotate === "function") {
    prototype.rotateRuntime = async function () {
      if (profiledExplicitRotations.has(this)) return rotate.call(this);
      const previous = trackedRuntime(this);
      const previousId = previous ? profiledRuntimeIds.get(previous) : undefined;
      const started = performance.now();
      let completed = false;
      try {
        await rotate.call(this);
        completed = true;
      } finally {
        const current = trackedRuntime(this);
        profilePhpEvent(completed ? "rotated" : "rotation-failed", "automatic-rotation", {
          id: current ? profiledRuntimeIds.get(current) : undefined, previousId,
          version: cachedRuntimePhpVersion, durationMs: performance.now() - started,
          capacity: current?.HEAPU8?.buffer?.byteLength, previousDetached: previous !== current,
        });
      }
    };
  }
  const exit = PHP.prototype.exit;
  PHP.prototype.exit = function (code?: number) {
    const module = trackedRuntime(this);
    const id = module ? profiledRuntimeIds.get(module) : undefined;
    const capacity = module?.HEAPU8?.buffer?.byteLength;
    const started = performance.now();
    try {
      return exit.call(this, code);
    } finally {
      if (id !== undefined) {
        const disposed = trackedRuntime(this) !== module;
        profilePhpEvent("exit", "library-exit", { id, capacity, disposed, durationMs: performance.now() - started });
      }
    }
  };
}

async function loadPhpRuntime(
  target: "8.3" | "8.4",
  reason: string,
  onPhpLoaderModuleLoaded?: (loader: PHPLoaderModule) => void
): Promise<number> {
  const started = profilingPhp ? performance.now() : 0;
  let profiledModule: any;
  const { caRoot, caPem } = await ensurePhpNetworkingCa();
  const { getIntlExtensionPath } = target === "8.4"
    ? await import("@php-wasm/web-8-4")
    : await import("@php-wasm/web-8-3");
  let intlAssets: [ArrayBuffer, ArrayBuffer] | null = await Promise.all([
    loadIcuData(),
    getIntlExtensionPath().then(async url => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`PHP ${target} Intl asset returned HTTP ${response.status}.`);
      return response.arrayBuffer();
    }),
  ]);
  const id = await loadWebRuntime(target, {
    tcpOverFetch: {
      CAroot: caRoot,
      corsProxyUrl: PHP_NET_PROXY_PREFIX,
    },
    onPhpLoaderModuleLoaded,
    emscriptenOptions: {
      ENV: {
        PHP_INI_SCAN_DIR: "/internal/shared/extensions",
        ICU_DATA: "/internal/shared",
      },
      onRuntimeInitialized: (module: any) => {
        if (!intlAssets) return;
        const [icu, extension] = intlAssets;
        // The SDK retains this callback with the runtime. Keep only the live MEMFS copies.
        intlAssets = null;
        if (profilingPhp) profiledModule = module;
        writePhpNetworkingFiles(module, caPem);
        const fs = module.FS;
        const directory = "/internal/shared/extensions";
        const intlPath = `${directory}/intl.so`;
        fs.mkdirTree(directory);
        fs.writeFile(intlPath, new Uint8Array(extension));
        fs.writeFile(`${directory}/intl.ini`, `extension=${intlPath}\n`);
        fs.writeFile("/internal/shared/icudt74l.dat", new Uint8Array(icu));
      }
    }
  });
  trackPhpRuntime(id, profiledModule, target, reason, started);
  return id;
}

async function createPhpRuntime(version?: "8.3" | "8.4", reason = "bootstrap"): Promise<number> {
  const target = version || activePhpTargetVersion || "8.3";
  activePhpTargetVersion = target;
  cachedRuntimePhpVersion = target === "8.4" ? "8.4.17" : "8.3.30";
  return loadPhpRuntime(target, reason, loader => { phpLoaderModule = loader; });
}

async function verifyRuntimeIntegrity(expectedVersion?: "8.3" | "8.4"): Promise<{
  ok: boolean;
  version: string;
  intl: boolean;
  intlFormatter: boolean;
  pdoSqlite: boolean;
  missingExtensions: string[];
}> {
  if (!php) {
    return {
      ok: false,
      version: "",
      intl: false,
      intlFormatter: false,
      pdoSqlite: false,
      missingExtensions: ["runtime_not_initialized"]
    };
  }
  try {
    const res = await php.run({
      code: "<?php echo json_encode([\n" +
        "  'version' => PHP_VERSION,\n" +
        "  'intl' => extension_loaded('intl'),\n" +
        "  'intl_formatter' => class_exists('IntlDateFormatter'),\n" +
        "  'pdo_sqlite' => extension_loaded('pdo_sqlite'),\n" +
        "  'tokenizer' => extension_loaded('tokenizer'),\n" +
        "  'extensions' => array_values(array_unique(array_map('strtolower', get_loaded_extensions())))\n" +
        "]);"
    });
    const parsed = JSON.parse(String(res.text || "{}"));
    const version = typeof parsed.version === "string" ? parsed.version : "";
    const intl = parsed.intl === true;
    const intlFormatter = parsed.intl_formatter === true;
    const pdoSqlite = parsed.pdo_sqlite === true;

    const missingExtensions: string[] = [];
    if (!intl) missingExtensions.push("intl");
    if (!intlFormatter) missingExtensions.push("IntlDateFormatter");
    if (!pdoSqlite) missingExtensions.push("pdo_sqlite");

    const target = expectedVersion || activePhpTargetVersion;
    const versionMatches = target ? version.startsWith(target) : true;

    const ok = missingExtensions.length === 0 && versionMatches;
    if (version) cachedRuntimePhpVersion = version;

    return {
      ok,
      version,
      intl,
      intlFormatter,
      pdoSqlite,
      missingExtensions
    };
  } catch (err) {
    return {
      ok: false,
      version: "",
      intl: false,
      intlFormatter: false,
      pdoSqlite: false,
      missingExtensions: [`error: ${String(err)}`]
    };
  }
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

const ROOTFS_ZIP_URL = "/rootfs.zip";
const ROOTFS_ZIP_13_URL = "/rootfs-13.x.zip";

const cachedZipBytesByUrl = new Map<string, Uint8Array>();

let activeLaravelTargetVersion: "12.x" | "13.x" = "12.x";
let requestedTargetLaravelVersion: "12.x" | "13.x" | null = null;
let detectedLaravelTargetVersion: "12.x" | "13.x" | null = null;

async function fetchZipBytes(url: string): Promise<Uint8Array | null> {
  const cached = cachedZipBytesByUrl.get(url);
  if (cached) return cached;
  const res = await fetchMaybe(url);
  if (!res) return null;
  try {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (!isZipMagic(buf)) return null;
    cachedZipBytesByUrl.set(url, buf);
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

async function isRootfsZipAvailable(version?: "12.x" | "13.x"): Promise<boolean> {
  if (version === "13.x") {
    if (cachedZipBytesByUrl.has(ROOTFS_ZIP_13_URL)) return true;
    return (await headZipOk(ROOTFS_ZIP_13_URL)) || !!(await fetchZipBytes(ROOTFS_ZIP_13_URL));
  }
  if (version === "12.x") {
    if (cachedZipBytesByUrl.has(ROOTFS_ZIP_URL)) return true;
    return (await headZipOk(ROOTFS_ZIP_URL)) || !!(await fetchZipBytes(ROOTFS_ZIP_URL));
  }
  return (
    cachedZipBytesByUrl.size > 0 ||
    (await headZipOk(ROOTFS_ZIP_URL)) ||
    (await headZipOk(ROOTFS_ZIP_13_URL)) ||
    !!(await fetchZipBytes(ROOTFS_ZIP_URL)) ||
    !!(await fetchZipBytes(ROOTFS_ZIP_13_URL))
  );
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
  const entries = Object.entries(unzipSync(zipBytes, {
    filter: ({ name }) => {
      const path = name.replace(/^\/+/, "");
      if (!path || path.endsWith("/")) return false;
      if (options?.skipVendor && path.startsWith("vendor/")) return false;
      if (path.startsWith("bootstrap/cache/") && path.endsWith(".php")) return false;
      return !path.startsWith("public/build/") && path !== "public/hot";
    },
  }));

  const total = entries.length || 1;
  let i = 0;
  setBoot({ phase: "installing-rootfs", message: `Installing files… (0/${total})`, progress: 0 });

  const createdDirs = new Set<string>();

  for (const [path, data] of entries) {
    const cleanPath = path.replace(/^\/+/, "");
    // NEVER write /workspace/vendor as a regular file if encountered as a directory entry
    if (cleanPath === "vendor") {
      if (!safeIsDir("/workspace/vendor")) {
        try { php.mkdirTree("/workspace/vendor"); } catch {}
      }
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
  sanitizeVendorDirectoryState();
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

/**
 * Self-heals malformed 0-byte regular files at /workspace/vendor caused by legacy
 * snapshots or unhandled ZIP directory entries. Ensures /workspace/vendor is either
 * a valid directory or completely absent (allowing Composer or rootfs to create it).
 * Never deletes a valid directory or a non-empty file.
 */
function sanitizeVendorDirectoryState(): void {
  if (!php) return;
  const vendorPath = "/workspace/vendor";
  try {
    if (safeIsFile(vendorPath) && !safeIsDir(vendorPath)) {
      let isZeroByte = false;
      try {
        const stat = (php as any).stat?.(vendorPath);
        if (stat && typeof stat.size === "number") {
          isZeroByte = stat.size === 0;
        } else {
          const buf = php.readFileAsBuffer(vendorPath);
          isZeroByte = buf.byteLength === 0;
        }
      } catch {
        try {
          const buf = php.readFileAsBuffer(vendorPath);
          isZeroByte = buf.byteLength === 0;
        } catch {
          // If stat/read fails on a file that safeIsFile says exists, treat as corrupted zero-byte
          isZeroByte = true;
        }
      }

      if (isZeroByte) {
        emitWorkerLog("warn", "Detected malformed zero-byte regular file at /workspace/vendor; self-healing by unlinking");
        try {
          php.unlink(vendorPath);
        } catch (unlinkErr) {
          emitWorkerLog("error", "Failed to unlink malformed zero-byte /workspace/vendor file", { error: String(unlinkErr) });
        }
      } else {
        emitWorkerLog("warn", "Non-empty regular file found at /workspace/vendor; leaving untouched to avoid data loss");
      }
    }
  } catch (err) {
    emitWorkerLog("warn", "Error while checking /workspace/vendor file/directory state", { error: String(err) });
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
          if (p?.name && p?.type !== "metapackage") missing.push(p.name);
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

  // Verify PHP version compatibility of project dependencies
  let rootJsonObj: any = null;
  if (hasJson) {
    try {
      rootJsonObj = JSON.parse(php.readFileAsText("/workspace/composer.json"));
    } catch {}
  }
  let lockObj: any = null;
  if (hasLock) {
    try {
      lockObj = JSON.parse(php.readFileAsText("/workspace/composer.lock"));
    } catch {}
  }
  let installedObj: any = null;
  if (hasInstalledJson) {
    try {
      installedObj = JSON.parse(php.readFileAsText("/workspace/vendor/composer/installed.json"));
    } catch {}
  }
  let platformCheckContent: string | undefined;
  if (safeIsFile("/workspace/vendor/composer/platform_check.php")) {
    try {
      platformCheckContent = php.readFileAsText("/workspace/vendor/composer/platform_check.php");
    } catch {}
  }

  const effectiveRuntimeVersion = cachedRuntimePhpVersion || (activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30");

  const phpCompat = inspectProjectPhpCompatibility({
    rootComposerJson: rootJsonObj,
    composerLock: lockObj,
    installedJson: installedObj,
    platformCheckContent,
    runtimeVersion: effectiveRuntimeVersion
  });

  if (!phpCompat.compatible) {
    return {
      complete: false,
      missingPackages: [],
      phpCompatible: false,
      phpIncompatibility: phpCompat
    } as any;
  }

  // Map installed packages from installed.json (authoritative manifest of installed packages)
  const installedMap = new Map<string, { type?: string; installPath?: string; version?: string }>();
  if (installedObj && typeof installedObj === "object") {
    const pkgs = Array.isArray(installedObj.packages)
      ? installedObj.packages
      : Array.isArray(installedObj)
      ? installedObj
      : [];
    for (const p of pkgs) {
      if (p?.name && typeof p.name === "string") {
        installedMap.set(p.name.toLowerCase(), {
          type: typeof p.type === "string" ? p.type : undefined,
          installPath: typeof p["install-path"] === "string" ? p["install-path"] : undefined,
          version: typeof p.version === "string" ? p.version : undefined
        });
      }
    }
  }

  // Identify packages replaced or provided by root or installed packages
  const replacedOrProvided = new Set<string>();
  if (rootJsonObj?.replace && typeof rootJsonObj.replace === "object") {
    for (const k of Object.keys(rootJsonObj.replace)) replacedOrProvided.add(k.toLowerCase());
  }
  if (rootJsonObj?.provide && typeof rootJsonObj.provide === "object") {
    for (const k of Object.keys(rootJsonObj.provide)) replacedOrProvided.add(k.toLowerCase());
  }
  if (lockObj?.packages && Array.isArray(lockObj.packages)) {
    for (const p of lockObj.packages) {
      if (p?.replace && typeof p.replace === "object") {
        for (const k of Object.keys(p.replace)) replacedOrProvided.add(k.toLowerCase());
      }
      if (p?.provide && typeof p.provide === "object") {
        for (const k of Object.keys(p.provide)) replacedOrProvided.add(k.toLowerCase());
      }
    }
  }

  // Authoritative filesystem helper to check whether a package actually exists on disk
  const isPackageOnDisk = (pkgName: string): boolean => {
    const lower = pkgName.toLowerCase();
    const inst = installedMap.get(lower);

    // Metapackages contain no files and write nothing to disk by Composer specification
    if (inst?.type === "metapackage") {
      return true;
    }

    // Check custom install-path from installed.json if present
    if (inst?.installPath) {
      const customPath = normalizePosixPath(`/workspace/vendor/composer/${inst.installPath}`);
      if (safeIsDir(customPath)) {
        if (safeIsFile(`${customPath}/composer.json`)) return true;
        try {
          const entries = php.listFiles(customPath).filter((f: string) => f !== "." && f !== "..");
          if (entries.length > 0) return true;
        } catch {}
      }
    }

    // Check standard /workspace/vendor/<name> path
    const standardPath = `/workspace/vendor/${pkgName}`;
    if (!safeIsDir(standardPath)) return false;
    if (safeIsFile(`${standardPath}/composer.json`)) return true;
    try {
      const entries = php.listFiles(standardPath).filter((f: string) => f !== "." && f !== "..");
      return entries.length > 0;
    } catch {
      return false;
    }
  };

  // Check packages expected from lock file
  if (hasLock && lockObj) {
    try {
      const prodPkgs: Array<{ name?: string; version?: string; type?: string }> = Array.isArray(lockObj?.packages) ? lockObj.packages : [];
      const missing: string[] = [];

      for (const p of prodPkgs) {
        if (!p?.name) continue;
        if (p.type === "metapackage") continue;
        if (replacedOrProvided.has(p.name.toLowerCase())) continue;

        if (!isPackageOnDisk(p.name)) {
          missing.push(p.name);
          continue;
        }

        // Validate package version from installed.json against locked version
        const inst = installedMap.get(p.name.toLowerCase());
        if (inst && inst.version && p.version) {
          const lockedMajor = p.version.replace(/^v/i, "").split(".")[0];
          const installedMajor = inst.version.replace(/^v/i, "").split(".")[0];
          if (lockedMajor && installedMajor && lockedMajor !== installedMajor) {
            missing.push(`${p.name} (version mismatch: locked ${p.version} vs installed ${inst.version})`);
          }
        }
      }

      // Authoritative check for core Laravel framework Application bootstrap
      const expectsLaravel = prodPkgs.some((p) => p.name === "laravel/framework") ||
        Boolean(rootJsonObj?.require?.["laravel/framework"]);
      if (expectsLaravel && !safeIsFile("/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Application.php")) {
        if (!missing.includes("laravel/framework")) {
          missing.push("laravel/framework (Application.php)");
        }
      }

      // If Laravel 13 is expected, verify Middleware class has preventRequestForgery
      const lockedLaravel = prodPkgs.find((p) => p.name === "laravel/framework");
      const isL13Expected = (lockedLaravel?.version && lockedLaravel.version.replace(/^v/i, "").startsWith("13.")) ||
        (rootJsonObj?.require?.["laravel/framework"] && String(rootJsonObj.require["laravel/framework"]).includes("13"));
      if (isL13Expected) {
        const mwPath = "/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php";
        if (safeIsFile(mwPath)) {
          try {
            const mwContent = php.readFileAsText(mwPath);
            if (!mwContent.includes("preventRequestForgery")) {
              missing.push("laravel/framework (outdated Middleware class missing preventRequestForgery)");
            }
          } catch {}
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

  if (hasJson && rootJsonObj) {
    try {
      const reqs = Object.keys(rootJsonObj?.require || {});
      const missing: string[] = [];
      for (const r of reqs) {
        if (r === "php" || r.startsWith("ext-")) continue;
        if (replacedOrProvided.has(r.toLowerCase())) continue;

        if (!isPackageOnDisk(r)) {
          missing.push(r);
        }
      }

      const expectsLaravel = reqs.includes("laravel/framework");
      if (expectsLaravel && !safeIsFile("/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Application.php")) {
        if (!missing.includes("laravel/framework")) {
          missing.push("laravel/framework (Application.php)");
        }
      }

      const isL13Expected = rootJsonObj?.require?.["laravel/framework"] &&
        String(rootJsonObj.require["laravel/framework"]).includes("13");
      if (isL13Expected) {
        const mwPath = "/workspace/vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php";
        if (safeIsFile(mwPath)) {
          try {
            const mwContent = php.readFileAsText(mwPath);
            if (!mwContent.includes("preventRequestForgery")) {
              missing.push("laravel/framework (outdated Middleware class missing preventRequestForgery)");
            }
          } catch {}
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

    // 2. Fallback: extract from rootfs.zip or rootfs-13.x.zip
    const zipBytes = (await fetchZipBytes(ROOTFS_ZIP_13_URL)) || (await fetchZipBytes(ROOTFS_ZIP_URL));
    if (zipBytes) {
      const unzipped = unzipSync(zipBytes);
      const wData = unzipped["public/__tools__/adminer.php"];
      const cData = unzipped["public/__tools__/adminer-core.php"];
      if (wData && cData) {
        php.writeFile(wrapperPath, wData);
        php.writeFile(corePath, cData);
        emitWorkerLog("info", "Adminer tools extracted from base image into /workspace/public/__tools__");
        return true;
      }
    }
  } catch (e) {
    emitWorkerLog("warn", "Failed to install Adminer tools", { error: String(e) });
  }
  return false;
}

async function ensureBootstrapped(
  origin: string,
  options?: {
    emitReady?: boolean;
    skipRootfsVendor?: boolean;
    skipAutoRestore?: boolean;
    pristineRuntime?: boolean;
    targetLaravelVersion?: "12.x" | "13.x";
  }
): Promise<void> {
  sanitizeVendorDirectoryState();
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
        if (php) php.mkdirTree(dir);
        createdSkeleton = true;
      }
    } catch {
      // ignore
    }
  }

  if (!hasMarker) {
    sanitizeVendorDirectoryState();
    if (php) php.mkdirTree("/workspace");

    const targetVersion: "12.x" | "13.x" =
      options?.targetLaravelVersion ||
      requestedTargetLaravelVersion ||
      detectedLaravelTargetVersion ||
      activeLaravelTargetVersion ||
      "12.x";
    const zipUrl = targetVersion === "13.x" ? ROOTFS_ZIP_13_URL : ROOTFS_ZIP_URL;
    const zipBytes = await fetchZipBytes(zipUrl);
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
      if (!currentProjectSnapshotName) {
        await setBaseline({ includeVendor: false });
      }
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
  sanitizeVendorDirectoryState();

  let depCheck = validateDependenciesInstalled();
  if (!depCheck.complete && (dependenciesInstalledOnce || Boolean(currentOwnerProjectId)) && options?.emitReady !== false && !options?.skipAutoRestore && !isRestoringDependencies) {
    try {
      const autoRes = await restoreDependencies(undefined, options?.pristineRuntime);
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
      if (rel === "vendor") return;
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
        if (rel === "vendor") return;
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
    if (name === "vendor" && !php.isDir(p)) continue;
    walk(p);
  }

  const hasApp = !!files["vendor/laravel/framework/src/Illuminate/Foundation/Application.php"];
  emitWorkerLog("info", `exportOverlayZip: collected ${Object.keys(files).length} files (vendor=${shouldIncludeVendor}, hasApp=${hasApp})`);
  return zipSync(files, { level: 1 });
}

function exportVendorZipBytes(): { zip: Uint8Array; count: number } {
  const files: Record<string, Uint8Array> = {};
  if (!php || !safeIsDir("/workspace/vendor")) {
    return { zip: zipSync(files, { level: 1 }), count: 0 };
  }

  const walk = (abs: string) => {
    try {
      if (php.isDir(abs)) {
        let entries: string[] = [];
        try {
          entries = php.listFiles(abs);
        } catch {
          return;
        }
        for (const name of entries) {
          if (name === "." || name === "..") continue;
          walk(`${abs}/${name}`.replace(/\/+/g, "/"));
        }
        return;
      }
      if (php.isFile(abs)) {
        const rel = abs.startsWith(PERSIST_ROOT) ? abs.slice(PERSIST_ROOT.length).replace(/^\/+/, "") : abs.replace(/^\/+/, "");
        if (rel === "vendor") return;
        files[rel] = php.readFileAsBuffer(abs);
      }
    } catch {
      // ignore individual file read issues
    }
  };

  walk("/workspace/vendor");
  const count = Object.keys(files).length;
  emitWorkerLog("info", `exportVendorZip: collected ${count} vendor files`);
  return { zip: zipSync(files, { level: 1 }), count };
}

let vendorDirty = false;
let vendorRevision = 0;

function markVendorDirty(): void {
  vendorDirty = true;
  vendorRevision++;
}

function isVendorCheckpointPath(path: string): boolean {
  return path === "/workspace/vendor" || path.startsWith("/workspace/vendor/");
}

function observeVendorWrites(runtime: PHP): void {
  journalFSEvents(runtime, "/", entry => {
    if (php !== runtime || !workspaceRestored || persistSuspended || isTransitioningProject) return;
    const absolute = (path: string) => normalizePosixPath(
      path.startsWith("/") ? path : `${runtime[__private__dont__use].FS.cwd()}/${path}`,
    );
    if (isVendorCheckpointPath(absolute(entry.path)) ||
        (entry.operation === "RENAME" && isVendorCheckpointPath(absolute(entry.toPath)))) {
      markVendorDirty();
    }
  });
}

function recordVendorCheckpoint(vendor: NamedSnapshot | null | undefined, revision: number): void {
  if (vendor === undefined) return;
  projectHasDependencyArchive = Boolean(vendor);
  if (revision === vendorRevision) vendorDirty = false;
}

function snapshotVendor(writer: CheckpointWriter | null, updatedAt: string): NamedSnapshot | null | undefined {
  if (!writer || (!vendorDirty && projectHasDependencyArchive)) return;
  if (!safeIsFile("/workspace/vendor/autoload.php")) return vendorDirty && projectHasDependencyArchive ? null : undefined;
  const { zip, count } = exportVendorZipBytes();
  if (!count) throw new Error("Could not export the project dependencies.");
  return { version: 1, name: `proj-vendor-${writer.projectId}`, zip: new Uint8Array(zip).buffer, updatedAt };
}

async function saveProjectDependencies(projectId?: string): Promise<{ ok: boolean; count?: number; error?: string; skipped?: boolean }> {
  await init();
  const targetId = projectId || currentOwnerProjectId;
  const writer = activeCheckpointWriter();
  const epoch = persistenceEpoch;
  if (!targetId || !writer) {
    return { ok: false, error: "No target project ID specified." };
  }
  if (projectId && currentOwnerProjectId && projectId !== currentOwnerProjectId) {
    emitWorkerLog(
      "warn",
      `saveProjectDependencies: requested project "${projectId}" does not match active worker project "${currentOwnerProjectId}". Aborting to prevent cross-project contamination.`
    );
    return { ok: false, error: "Project ID mismatch." };
  }
  sanitizeVendorDirectoryState();
  if (!safeIsFile("/workspace/vendor/autoload.php") || !safeIsDir("/workspace/vendor")) {
    return { ok: false, error: "No installed dependencies to save." };
  }

  const vendorSnapName = `proj-vendor-${targetId}`;
  if (!vendorDirty) {
    try {
      const existing = await idbGetNamedSnapshot(vendorSnapName);
      if (existing && existing.zip && existing.zip.byteLength > 0) {
        emitWorkerLog("info", `saveProjectDependencies: vendor unchanged for "${vendorSnapName}", skipping redundant archive export`);
        return { ok: true, count: 0, skipped: true };
      }
    } catch {
      // fallback to export
    }
  }

  try {
    await checkpointSqlite();
    assertCurrentCheckpoint(writer, epoch);
    const revision = vendorRevision;
    const sourceSnapshot = snapshotSource(false);
    profilePhpEvent("archive-start", "split-vendor", {});
    const { zip, count } = exportVendorZipBytes();
    if (count === 0) {
      return { ok: false, error: "No vendor files found to save." };
    }
    const buf = zip.buffer.slice(zip.byteOffset, zip.byteOffset + zip.byteLength) as ArrayBuffer;
    emitWorkerLog("info", `saveProjectDependencies: saving "${vendorSnapName}" (${buf.byteLength} bytes, ${count} files)`);
    await idbPutSnapshot(sourceSnapshot, writer, epoch, {
      version: 1, zip: buf, updatedAt: sourceSnapshot.updatedAt, name: vendorSnapName
    });
    projectHasDependencyArchive = true;
    if (revision === vendorRevision) vendorDirty = false;
    profilePhpEvent("archive-end", "split-vendor", { bytes: buf.byteLength, count });
    return { ok: true, count };
  } catch (err: any) {
    const isQuota = err?.name === "QuotaExceededError" || String(err).includes("quota");
    emitWorkerLog("error", `saveProjectDependencies failed for "proj-vendor-${targetId}": ${err?.message || err}`);
    return {
      ok: false,
      error: isQuota ? "Not enough browser storage available to persist dependencies." : String(err?.message || err)
    };
  }
}

async function beginProjectTransition(): Promise<void> {
  requireIdlePhp();
  if (projectSelectionInProgress) throw new Error("Wait for the current project selection to finish.");
  persistenceEpoch++;
  isTransitioningProject = true;
  persistSuspended = true;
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
  // Let requests that already entered Laravel finish before replacing the workspace filesystem.
  await Promise.allSettled(previewRequestsInFlight);
  emitWorkerLog("info", `Project transition begun: persistence suspended, epoch=${persistenceEpoch}`);
}

async function persistOverlayNow(context?: FsOperationContext): Promise<OverlayPersistenceResult> {
  const capturedEpoch = persistenceEpoch;
  const capturedOwnerProjectId = currentOwnerProjectId;
  const capturedSessionId = currentSessionId;
  const capturedSnapshotName = currentProjectSnapshotName;
  const writer = activeCheckpointWriter();

  if (persistSuspended || isTransitioningProject) return { status: "skipped", reason: "transition" };
  if (!workspaceRestored || !php || (context?.projectId && !capturedSnapshotName)) {
    return { status: "skipped", reason: "unavailable" };
  }

  while (persistInFlight) await persistInFlight;
  if (persistSuspended || isTransitioningProject) return { status: "skipped", reason: "transition" };
  if (
    persistenceEpoch !== capturedEpoch ||
    currentOwnerProjectId !== capturedOwnerProjectId ||
    currentSessionId !== capturedSessionId ||
    currentProjectSnapshotName !== capturedSnapshotName ||
    (context?.projectId && context.projectId !== capturedOwnerProjectId) ||
    (context?.sessionId && context.sessionId !== capturedSessionId)
  ) {
    return { status: "skipped", reason: "stale" };
  }
  if (!workspaceRestored || !php) return { status: "skipped", reason: "unavailable" };
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }

  persistInFlight = (async (): Promise<OverlayPersistenceResult> => {
    try {
      await checkpointSqlite();
      assertCurrentCheckpoint(writer, capturedEpoch);
      const source = snapshotSource(false);
      const revision = vendorRevision;
      const vendor = snapshotVendor(writer, source.updatedAt);
      await idbPutSnapshot(source, writer, capturedEpoch, vendor);
      recordVendorCheckpoint(vendor, revision);
      return { status: "persisted" };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      emitWorkerLog("error", "Failed to persist workspace overlay", { error });
      return { status: "failed", error, ...(err instanceof CheckpointOwnershipError ? { reason: "ownership" as const } : {}) };
    }
  })();
  try {
    return await persistInFlight;
  } finally {
    persistInFlight = null;
  }
}

async function checkpointSqlite(): Promise<void> {
  if (!safeIsFile("/workspace/database/database.sqlite-wal")) return;
  const result = await sqliteQuery("PRAGMA wal_checkpoint(TRUNCATE);");
  if (!result.ok || result.kind !== "rows" || Number(result.rows[0]?.busy ?? 0) !== 0) {
    throw new Error("SQLite could not finish its WAL checkpoint.");
  }
}

function snapshotSource(includeVendor: boolean): PersistedSnapshot {
  const zip = exportOverlayZipBytes({ includeVendor });
  return { version: 1, zip: new Uint8Array(zip).buffer, updatedAt: new Date().toISOString() };
}

function schedulePersistOverlay(): void {
  if (persistSuspended || isTransitioningProject || !workspaceRestored) return;
  if (persistTimer !== null) return;
  persistTimer = self.setTimeout(() => {
    persistTimer = null;
    persistOverlayNow().catch(() => {});
  }, 800);
}

async function restoreOverlayFromIdb(checkpoint?: PersistedSnapshot | null): Promise<boolean> {
  restoredOverlayZip = null;
  const snap = checkpoint === undefined ? await readRecoveryCheckpoint() : checkpoint;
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
  let restoredAllEntries = true;
  const createdDirs = new Set<string>();
  for (const [rel, data] of entries) {
    if (!rel || rel.endsWith("/")) continue;
    const cleanRel = rel.replace(/^\/+/, "");
    // NEVER write /workspace/vendor as a regular file if encountered as a directory entry
    if (cleanRel === "vendor") {
      if (!safeIsDir("/workspace/vendor")) {
        try { php.mkdirTree("/workspace/vendor"); } catch {}
      }
      continue;
    }
    const abs = `/workspace/${cleanRel}`;
    if (shouldSkipImportPath(abs, shouldIncludeVendor)) continue;
    const dir = abs.slice(0, abs.lastIndexOf("/"));
    try {
      if (dir && !createdDirs.has(dir)) {
        php.mkdirTree(dir);
        createdDirs.add(dir);
      }
      php.writeFile(abs, data);
    } catch (err) {
      restoredAllEntries = false;
      console.warn(`[Worker Persistence] Failed writing ${abs}:`, err);
      emitWorkerLog("warn", `Failed writing ${abs}`, { error: String(err) });
    }
    i++;
    if (i === total || i % 150 === 0) {
      setBoot({ phase: "restoring-overlay", message: `Restoring workspace… (${i}/${total})`, progress: Math.min(1, i / total) });
      await yieldToEvents();
    }
  }
  sanitizeVendorDirectoryState();
  sanitizeComposerAutoloader();
  clearLaravelBootstrapCachePhp();
  ensurePlaygroundEarlyExceptionGuard();
  if (restoredAllEntries) restoredOverlayZip = rawBytes;
  return true;
}

async function loadSettingsFromIdb(): Promise<void> {
  try {
    const s = await idbGetSettings();
    if (s && s.version === 1) {
      persistVendor = !!s.persistVendor;
      dependenciesInstalledOnce = !!s.dependenciesInstalledOnce;
      if (s.phpVersion === "8.3" || s.phpVersion === "8.4") {
        activePhpTargetVersion = s.phpVersion;
      }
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

async function setSettingsPhpVersion(version: "8.3" | "8.4"): Promise<void> {
  activePhpTargetVersion = version;
  const current = (await idbGetSettings()) || { version: 1 };
  await idbPutSettings({
    ...current,
    version: 1,
    phpVersion: version,
    persistVendor,
    dependenciesInstalledOnce,
    memoryLimit: playgroundMemoryLimit,
    updatedAt: new Date().toISOString()
  });
}

async function setPhpVersion(version: "8.3" | "8.4"): Promise<{ ok: boolean; version: string; error?: string }> {
  if (version !== "8.3" && version !== "8.4") {
    return { ok: false, version: cachedRuntimePhpVersion || (version === "8.4" ? "8.4.17" : "8.3.30"), error: `Unsupported PHP version: ${version}` };
  }
  if (version === activePhpTargetVersion && php) {
    const health = await verifyRuntimeIntegrity(version);
    if (health.ok) {
      return { ok: true, version: health.version };
    }
    emitWorkerLog("warn", `PHP runtime ${version} is active but failed health check (${health.missingExtensions.join(", ")}). Re-initializing worker runtime…`);
  }

  const prevActive = activePhpTargetVersion;
  const prevCached = cachedRuntimePhpVersion;
  try {
    emitWorkerLog("info", `Switching PHP runtime to PHP ${version}…`);
    activePhpTargetVersion = version;
    cachedRuntimePhpVersion = version === "8.4" ? "8.4.17" : "8.3.30";
    await setSettingsPhpVersion(version);
    await restartPhpWorker();
    const postHealth = await verifyRuntimeIntegrity(version);
    if (!postHealth.ok) {
      throw new Error(`PHP ${version} runtime failed extension verification after switch: ${postHealth.missingExtensions.join(", ")}`);
    }
    if (safeIsFile("/workspace/composer.json")) {
      try {
        const compJson = JSON.parse(php.readFileAsText("/workspace/composer.json"));
        if (compJson?.config?.platform?.php) {
          compJson.config.platform.php = version === "8.4" ? "8.4.17" : "8.3.30";
          php.writeFile("/workspace/composer.json", textEncoder.encode(JSON.stringify(compJson, null, 4)));
        }
      } catch {}
    }
    schedulePersistOverlay();
    return { ok: true, version: postHealth.version || cachedRuntimePhpVersion || (version === "8.4" ? "8.4.17" : "8.3.30") };
  } catch (err) {
    emitWorkerLog("error", `Failed to switch PHP runtime to PHP ${version}`, { error: String(err) });
    try {
      activePhpTargetVersion = prevActive;
      cachedRuntimePhpVersion = prevCached;
      await setSettingsPhpVersion(prevActive);
      await restartPhpWorker();
    } catch {}
    return {
      ok: false,
      version: cachedRuntimePhpVersion || (prevActive === "8.4" ? "8.4.17" : "8.3.30"),
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

async function setPersistVendor(next: boolean, installedOnce?: boolean): Promise<void> {
  persistVendor = !!next;
  if (installedOnce !== undefined) {
    dependenciesInstalledOnce = !!installedOnce;
  }
  const current = (await idbGetSettings()) || { version: 1 };
  await idbPutSettings({
    ...current,
    version: 1,
    phpVersion: activePhpTargetVersion,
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
    const current = (await idbGetSettings()) || { version: 1 };
    await idbPutSettings({
      ...current,
      version: 1,
      phpVersion: activePhpTargetVersion,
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

const LARAVEL_SESSION_DIRECTORY = "/workspace/storage/framework/sessions";
let phpRestartInFlight: Promise<void> | null = null;

function restartPhpWorker(): Promise<void> {
  if (!phpRestartInFlight) {
    phpRestartInFlight = restartPhpRuntime([...previewRequestsInFlight]).finally(() => {
      phpRestartInFlight = null;
    });
  }
  return phpRestartInFlight;
}

async function restartPhpRuntime(requests: Promise<unknown>[]): Promise<void> {
  await Promise.allSettled(requests);
  emitWorkerLog("info", "Restarting PHP-WASM worker runtime...");
  cancelActiveChildProcesses();
  const owner = currentOwnerProjectId;
  const session = currentSessionId;
  const epoch = persistenceEpoch;
  const isSameWorkspace = () =>
    owner === currentOwnerProjectId && session === currentSessionId &&
    epoch === persistenceEpoch && !isTransitioningProject;
  if (php && workspaceRestored) {
    const checkpoint = await persistOverlayNow();
    if (checkpoint.status !== "persisted") {
      throw new Error(checkpoint.status === "failed" ? checkpoint.error : "Save the current workspace before restarting PHP.");
    }
  }
  // File session state belongs to the live project, outside its saved checkpoints.
  const sessionFiles = new Map<string, Uint8Array>();
  if (owner && isSameWorkspace() && safeIsDir(LARAVEL_SESSION_DIRECTORY)) {
    try {
      for (const name of php.listFiles(LARAVEL_SESSION_DIRECTORY)) {
        if (!/^[A-Za-z0-9]{40}$/.test(name)) continue;
        const path = LARAVEL_SESSION_DIRECTORY + "/" + name;
        if (safeIsFile(path)) sessionFiles.set(path, php.readFileAsBuffer(path));
      }
    } catch {
      emitWorkerLog("warn", "Could not read all Laravel file sessions before PHP recovery.");
    }
  }
  if (profilingPhp && php) {
    profilePhpEvent("reference-dropped", "restart", { id: profiledRuntimeIds.get(trackedRuntime(php)), disposed: false });
  }
  php = null;
  requestHandler = null;
  status = null;
  initPromise = null;
  await init();
  if (sessionFiles.size && isSameWorkspace()) {
    try {
      php.mkdirTree(LARAVEL_SESSION_DIRECTORY);
      for (const [path, bytes] of sessionFiles) php.writeFile(path, bytes);
    } catch {
      emitWorkerLog("warn", "Could not restore all Laravel file sessions after PHP recovery.");
    }
  }
  emitWorkerLog("info", "PHP-WASM worker runtime restarted successfully");
}

async function rebootWorkspace({
  clearOverlay,
  clearSettings,
  targetLaravelVersion,
  targetPhpVersion,
  checkpoint,
  keepTransitionSuspended = false,
  rebuildRuntime = false,
}: {
  clearOverlay: boolean;
  clearSettings: boolean;
  targetLaravelVersion?: "12.x" | "13.x";
  targetPhpVersion?: "8.3" | "8.4";
  checkpoint?: PersistedSnapshot;
  keepTransitionSuspended?: boolean;
  rebuildRuntime?: boolean;
}): Promise<void> {
  if (targetLaravelVersion) {
    requestedTargetLaravelVersion = targetLaravelVersion;
    activeLaravelTargetVersion = targetLaravelVersion;
    detectedLaravelTargetVersion = null;
  }
  if (clearOverlay || clearSettings) {
    detectedLaravelTargetVersion = null;
  }
  if (targetPhpVersion) {
    activePhpTargetVersion = targetPhpVersion;
  } else if (targetLaravelVersion === "13.x") {
    activePhpTargetVersion = "8.4";
  } else if (targetLaravelVersion === "12.x" && clearSettings) {
    activePhpTargetVersion = "8.3";
  }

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
  if (clearOverlay) await writeBaseline();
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
    if (targetPhpVersion || targetLaravelVersion) {
      await setSettingsPhpVersion(activePhpTargetVersion);
    }
  }

  if (rebuildRuntime) {
    // A failed restore may have left stale code or filesystem state in the PHP instance.
    const discarded = php;
    php = null;
    requestHandler = null;
    workspaceRestored = false;
    try {
      discarded?.exit();
    } catch (error) {
      emitWorkerLog("warn", "Failed to dispose the PHP runtime after a checkpoint rollback", { error: String(error) });
    }
  }

  // Best-effort: wipe the entire workspace tree in one go if php runtime is active.
  // This is both faster and more reliable than attempting to enumerate entries (which may omit dotfiles on some FS backends).
  if (php) {
    sanitizeVendorDirectoryState();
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
  }

  const phpVersionNeedsChange = targetPhpVersion && targetPhpVersion !== activePhpTargetVersion;
  const phpHealthy = php ? (await verifyRuntimeIntegrity(activePhpTargetVersion)).ok : false;
  if (!php || clearSettings || phpVersionNeedsChange || !phpHealthy) {
    // Reinstall base on next init.
    if (profilingPhp && php) {
      profilePhpEvent("reference-dropped", "workspace-reboot", { id: profiledRuntimeIds.get(trackedRuntime(php)), disposed: false });
    }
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
    await init(undefined, clearOverlay ? null : checkpoint);
    persistSuspended = keepTransitionSuspended;
  } else {
    // Fast in-place reset: keep PHP runtime alive, restore workspace overlay
    cookieStore = new HttpCookieStore();
    if (currentOwnerProjectId) {
      const savedCookies = await idbGetProjectCookies(currentOwnerProjectId);
      if (savedCookies && Object.keys(savedCookies).length > 0) {
        cookieStore.cookies = { ...savedCookies };
      }
    }
    requestHandler = createRequestHandler();
    status = null;
    missingViewHealAttempted = false;
    if (persistTimer !== null) {
      try {
        clearTimeout(persistTimer);
      } catch {}
    }
    persistTimer = null;
    persistInFlight = null;

    const targetLaravel = requestedTargetLaravelVersion || detectedLaravelTargetVersion || activeLaravelTargetVersion || "12.x";
    let hasVendorInIdb = persistVendor;
    try {
      const snap = clearOverlay ? null : checkpoint ?? await readRecoveryCheckpoint();
      if (snap?.zip) {
        const rawBytes = snap.zip instanceof ArrayBuffer ? new Uint8Array(snap.zip) : (snap.zip as Uint8Array);
        if (rawBytes && rawBytes.byteLength > 0) {
          const unzipped = unzipSync(rawBytes);
          const vendorKeys = Object.keys(unzipped).filter((p) => p.replace(/^\/+/, "").startsWith("vendor/"));
          if (vendorKeys.length > 0) hasVendorInIdb = true;
        }
      }
    } catch {}

    if (!hasVendorInIdb && currentOwnerProjectId) {
      try {
        const vSnap = await idbGetNamedSnapshot(`proj-vendor-${currentOwnerProjectId}`);
        if (vSnap?.zip) {
          hasVendorInIdb = true;
          dependenciesInstalledOnce = true;
        }
      } catch {}
    }

    await ensureBootstrapped(ORIGIN, { emitReady: false, skipRootfsVendor: hasVendorInIdb, targetLaravelVersion: targetLaravel });
    await restoreOverlayFromIdb(clearOverlay ? null : checkpoint);
    sanitizeVendorDirectoryState();
    clearLaravelBootstrapCachePhp();
    sanitizeComposerAutoloader();
    if (safeIsFile("/workspace/public/hot")) {
      try {
        php.unlink("/workspace/public/hot");
      } catch {}
    }
    ensurePlaygroundEarlyExceptionGuard();
    await ensureBootstrapped(ORIGIN, { emitReady: true });
    workspaceRestored = true;
    persistSuspended = keepTransitionSuspended;
  }
}

const activeChildPhpInstances = new Set<PHP>();

function cancelActiveChildProcesses(): void {
  for (const child of activeChildPhpInstances) {
    try {
      child.exit(130);
    } catch {
      // ignore
    }
  }
  activeChildPhpInstances.clear();
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attachPlaygroundSpawnHandler(targetPhp: PHP): Promise<void> {
  const handler = createSpawnHandler(
    async (
      command: string[],
      processApi: any,
      options: { cwd?: string; env?: Record<string, string> }
    ) => {
      processApi.notifySpawn();

      const tokens = normalizeSpawnCliTokens(command);
      if (tokens.length === 0) {
        await delay(5);
        processApi.exit(0);
        return;
      }

      // Check terminal capability commands (e.g. stty size, tput cols, pwd)
      const termCheck = checkTerminalCapabilityCommand(tokens, options?.cwd || "/workspace");
      if (termCheck.isMatch) {
        if (termCheck.output) {
          processApi.stdout(termCheck.output);
        }
        await delay(5);
        processApi.exit(termCheck.exitCode ?? 0);
        return;
      }

      const binaryName = tokens[0]?.split("/").pop() ?? "";
      if (!isPhpCommand(tokens) && binaryName !== "ls") {
        processApi.stderr(`[Playground] Command not found or unsupported in browser runtime: ${tokens[0]}\n`);
        await delay(5);
        processApi.exit(127);
        return;
      }

      if (binaryName === "ls") {
        try {
          const targetDir = tokens[1] || options?.cwd || "/workspace";
          const entries = targetPhp.isDir(targetDir) ? targetPhp.listFiles(targetDir) : [];
          for (const entry of entries) {
            processApi.stdout(entry + "\n");
          }
          await delay(5);
          processApi.exit(0);
        } catch (err) {
          processApi.stderr(String(err) + "\n");
          await delay(5);
          processApi.exit(1);
        }
        return;
      }

      // Execute PHP / Artisan command on isolated child PHP-WASM instance
      let childPhp: PHP | null = null;
      let timer: any = null;
      let isTerminated = false;
      const childStarted = profilingPhp ? performance.now() : 0;
      const parsed = profilingPhp ? parsePhpCliArgs(tokens.slice(1)) : undefined;
      const action = parsed?.commandType === "artisan"
        ? "php artisan " + (parsed.artisanArgs?.[0] ?? "")
        : parsed?.commandType === "run" ? "php -r" : "php script";
      const parentId = profilingPhp ? profiledRuntimeIds.get(trackedRuntime(targetPhp)) : undefined;
      let childRuntimeId: number | undefined;
      profilePhpEvent("child-start", "composer-child", { action, parentId, activeChildren: activeChildPhpInstances.size });

      const cleanup = () => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        if (childPhp) {
          activeChildPhpInstances.delete(childPhp);
          try {
            childPhp.exit();
          } catch {
            // ignore
          }
          childPhp = null;
        }
      };

      const timeoutPromise = new Promise<{ timedOut: true }>((resolve) => {
        timer = setTimeout(() => {
          resolve({ timedOut: true });
        }, CHILD_PROCESS_TIMEOUT_MS);
      });

      try {
        const childVersion = activePhpTargetVersion;
        childRuntimeId = await loadPhpRuntime(childVersion, "composer-child");
        childPhp = new PHP(childRuntimeId);
        activeChildPhpInstances.add(childPhp);
        registerPhpBridge(childPhp);
        proxyFileSystem(targetPhp, childPhp, ["/workspace"]);

        if (playgroundMemoryLimit) {
          try {
            await setPhpIniEntries(childPhp, { memory_limit: playgroundMemoryLimit });
          } catch {
            // ignore
          }
        }

        const cwd = options?.cwd || "/workspace";
        if (cwd) {
          try {
            await childPhp.chdir(cwd);
          } catch {
            // ignore
          }
        }

        const cliArgs = tokens[0] === "php" ? tokens : ["php", ...tokens.slice(1)];

        const cliPromise = childPhp.cli(cliArgs, {
          env: {
            ...options?.env,
            SCRIPT_PATH: cliArgs[1] || "",
            SHELL_PIPE: "0",
            COMPOSER_RUNTIME_CHILD: "1"
          }
        });

        const outcome = await Promise.race([cliPromise, timeoutPromise]);

        if ("timedOut" in outcome) {
          isTerminated = true;
          processApi.stderr(
            `\n[Process timeout] Child command timed out after ${CHILD_PROCESS_TIMEOUT_MS / 1000}s: ${cliArgs.join(" ")}\n`
          );
          await delay(5);
          processApi.exit(124);
          cleanup();
          return;
        }

        const childResponse = outcome;

        const stdoutPromise = (async () => {
          const reader = childResponse.stdout.getReader();
          const decoder = new TextDecoder();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.length > 0) {
                processApi.stdout(value);
                const text = decoder.decode(value, { stream: true });
                self.postMessage({
                  type: "playground/composer-output",
                  data: {
                    stream: "stdout",
                    chunk: text,
                    timestamp: Date.now()
                  }
                });
              }
            }
          } catch {
            // ignore
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
          }
        })();

        const stderrPromise = (async () => {
          const reader = childResponse.stderr.getReader();
          const decoder = new TextDecoder();
          try {
            while (true) {
              const { done, value } = await reader.read();
              if (done) break;
              if (value && value.length > 0) {
                processApi.stderr(value);
                const text = decoder.decode(value, { stream: true });
                self.postMessage({
                  type: "playground/composer-output",
                  data: {
                    stream: "stderr",
                    chunk: text,
                    timestamp: Date.now()
                  }
                });
              }
            }
          } catch {
            // ignore
          } finally {
            try {
              reader.releaseLock();
            } catch {
              // ignore
            }
          }
        })();

        const [exitCode] = await Promise.all([
          childResponse.exitCode,
          stdoutPromise,
          stderrPromise
        ]);

        await delay(10);
        processApi.exit(exitCode ?? 0);
      } catch (err: any) {
        if (!isTerminated) {
          const msg = String(err?.message || err || "Child process execution error");
          processApi.stderr(msg + "\n");
          await delay(10);
          processApi.exit(1);
        }
      } finally {
        cleanup();
        profilePhpEvent("child-end", "composer-child", {
          action, parentId, id: childRuntimeId, durationMs: performance.now() - childStarted,
          activeChildren: activeChildPhpInstances.size,
        });
      }
    }
  );

  await targetPhp.setSpawnHandler(handler);
}

async function init(importRuntime?: { phpVersion?: "8.3" | "8.4" }, suppliedCheckpoint?: PersistedSnapshot | null): Promise<void> {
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

      // A replacement archive has its own workspace and cannot inherit the previous overlay.
      await loadSettingsFromIdb();
      const checkpoint = importRuntime ? null :
        suppliedCheckpoint === undefined ? await readRecoveryCheckpoint() : suppliedCheckpoint;
      if (importRuntime?.phpVersion) activePhpTargetVersion = importRuntime.phpVersion;
      try {
        const snap = checkpoint;
        if (snap?.zip) {
          const rawBytes = snap.zip instanceof ArrayBuffer ? new Uint8Array(snap.zip) : (snap.zip as Uint8Array);
          if (rawBytes && rawBytes.byteLength > 0) {
            const unzipped = unzipSync(rawBytes, { filter: ({ name }) => /^\/*composer\.(json|lock)$/.test(name) });
            const composerEntry = Object.entries(unzipped).find(([p]) => p.replace(/^\/+/, "") === "composer.json");
            if (composerEntry) {
              const composerText = new TextDecoder("utf-8").decode(composerEntry[1]);
              const parsed = JSON.parse(composerText);
              const phpReq = parsed?.require?.php;
              if (phpReq) {
                const satisfiesCurrent = activePhpTargetVersion === "8.4"
                  ? satisfiesPhpVersion("8.4.17", phpReq)
                  : satisfiesPhpVersion("8.3.30", phpReq);
                if (!satisfiesCurrent) {
                  const target = resolveTargetPhpVersion(phpReq);
                  if (target.supported && target.recommendedVersion) {
                    activePhpTargetVersion = target.recommendedVersion;
                    await setSettingsPhpVersion(target.recommendedVersion);
                  }
                }
              }
              const laravelReq = parsed?.require?.["laravel/framework"];
              if (laravelReq && String(laravelReq).includes("13")) {
                detectedLaravelTargetVersion = "13.x";
                activeLaravelTargetVersion = "13.x";
              } else if (laravelReq && String(laravelReq).includes("12")) {
                detectedLaravelTargetVersion = "12.x";
                activeLaravelTargetVersion = "12.x";
              }
            }
            const lockEntry = Object.entries(unzipped).find(([p]) => p.replace(/^\/+/, "") === "composer.lock");
            if (lockEntry) {
              try {
                const lockParsed = JSON.parse(new TextDecoder("utf-8").decode(lockEntry[1]));
                const lockedLaravel = lockParsed?.packages?.find((p: any) => p?.name === "laravel/framework");
                if (lockedLaravel?.version) {
                  if (lockedLaravel.version.replace(/^v/i, "").startsWith("13.")) {
                    detectedLaravelTargetVersion = "13.x";
                    activeLaravelTargetVersion = "13.x";
                  } else if (lockedLaravel.version.replace(/^v/i, "").startsWith("12.")) {
                    detectedLaravelTargetVersion = "12.x";
                    activeLaravelTargetVersion = "12.x";
                  }
                }
              } catch {}
            }
          }
        }
      } catch {}

      if (!importRuntime && (detectedLaravelTargetVersion === "13.x" || requestedTargetLaravelVersion === "13.x")) {
        if (activePhpTargetVersion !== "8.4") {
          activePhpTargetVersion = "8.4";
          await setSettingsPhpVersion("8.4");
        }
      }

      await yieldToEvents();
      const runtimeId = await createPhpRuntime(activePhpTargetVersion);
      php = new PHP(runtimeId);
      observeVendorWrites(php);
      registerPhpBridge(php);

      // Dynamically detect active runtime PHP version
      try {
        const verRes = await php.run({ code: "<?php echo PHP_VERSION;" });
        if (verRes.text && typeof verRes.text === "string" && verRes.text.trim()) {
          cachedRuntimePhpVersion = verRes.text.trim();
        }
      } catch {}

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
        await attachPlaygroundSpawnHandler(php);
      } catch (err) {
        emitWorkerLog("warn", "Failed to attach spawn handler to PHP runtime", { error: String(err) });
      }
      requestHandler = createRequestHandler();

      // Verify runtime extension integrity upon startup
      const startupHealth = await verifyRuntimeIntegrity(activePhpTargetVersion);
      if (!startupHealth.ok) {
        throw new Error(`PHP ${activePhpTargetVersion} failed startup verification (reported ${startupHealth.version || "unknown"}, missing ${startupHealth.missingExtensions.join(", ") || "none"}).`);
      }
      emitWorkerLog("info", `PHP ${startupHealth.version} runtime initialized with ext-intl & sqlite`, { extensions: ["intl", "pdo_sqlite"] });
      try {
        (php as any).enableRuntimeRotation?.({
          recreateRuntime: async () => createPhpRuntime(undefined, "automatic-rotation"),
          maxRequests: 200
        });
      } catch {
        // ignore
      }
      missingViewHealAttempted = false;

      setBoot({ phase: "booting-runtime", message: "Preparing workspace…", progress: null });
      if (playgroundMemoryLimit !== DEFAULT_PHP_MEMORY_LIMIT) {
        try {
          await setPhpIniEntries(php, { memory_limit: playgroundMemoryLimit });
        } catch {
          // ignore
        }
      }
      if (importRuntime) {
        php.mkdirTree("/workspace");
        return;
      }
      const targetLaravel = requestedTargetLaravelVersion || detectedLaravelTargetVersion || activeLaravelTargetVersion || "12.x";
      // Check if persistent vendor or build assets exist in IDB overlay before base unpack
      let hasVendorInIdb = persistVendor;
      try {
        const snap = checkpoint;
        if (snap?.zip) {
          const rawBytes = snap.zip instanceof ArrayBuffer ? new Uint8Array(snap.zip) : (snap.zip as Uint8Array);
          if (rawBytes && rawBytes.byteLength > 0) {
            const middlewarePath = "vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php";
            let hasOverlayVendor = false;
            const unzipped = unzipSync(rawBytes, { filter: ({ name }) => {
              const rel = name.replace(/^\/+/, "");
              if (rel.startsWith("vendor/")) hasOverlayVendor = true;
              return targetLaravel === "13.x" && rel === middlewarePath;
            } });
            if (hasOverlayVendor) {
              let vendorMatchesTarget = true;
              if (targetLaravel === "13.x") {
                const mwKey = Object.keys(unzipped)[0];
                if (mwKey && unzipped[mwKey]) {
                  const mwText = new TextDecoder("utf-8").decode(unzipped[mwKey]);
                  if (!mwText.includes("preventRequestForgery")) {
                    vendorMatchesTarget = false;
                  }
                }
              }
              if (vendorMatchesTarget) {
                hasVendorInIdb = true;
              }
            }
          }
        }
      } catch {
        // ignore
      }

      if (!hasVendorInIdb && currentOwnerProjectId) {
        try {
          const vSnap = await idbGetNamedSnapshot(`proj-vendor-${currentOwnerProjectId}`);
          if (vSnap?.zip) {
            hasVendorInIdb = true;
            dependenciesInstalledOnce = true;
          }
        } catch {
          // ignore
        }
      }

      await ensureBootstrapped(ORIGIN, { emitReady: false, skipRootfsVendor: hasVendorInIdb, targetLaravelVersion: targetLaravel });
      // Apply persisted overlay after base image install.
      await restoreOverlayFromIdb(checkpoint);
      sanitizeVendorDirectoryState();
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
      await ensureBootstrapped(ORIGIN, {
        emitReady: true,
        pristineRuntime: isTransitioningProject && !workspaceRestored,
      });
      workspaceRestored = true;
    } catch (e) {
      emitWorkerLog("error", "PHP runtime boot failed", { error: String(e), stack: (e as any)?.stack });
      const failedRuntime = php;
      php = null;
      requestHandler = null;
      workspaceRestored = false;
      try {
        failedRuntime?.exit();
      } catch {}
      throw e;
    } finally {
      persistSuspended = isTransitioningProject;
    }
  })();

  try {
    await initPromise;
  } catch (error) {
    initPromise = null;
    throw error;
  }
}

async function list(path: string, context?: FsOperationContext): Promise<Array<{ name: string; path: string; type: "file" | "dir" }>> {
  if (context?.projectId && currentOwnerProjectId && context.projectId !== currentOwnerProjectId) {
    return [];
  }
  await init();
  verifyFsWriteAccess("list", path, context);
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
  cachedRuntimePhpVersion = version;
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
  options?: {
    caseSensitive?: boolean;
    wholeWord?: boolean;
    isRegex?: boolean;
    includeVendor?: boolean;
    targetPath?: string;
  }
): Promise<Array<{ path: string; line: number; column: number; lineText: string; matchLength?: number }>> {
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
  const isRegex = Boolean(options?.isRegex);

  let compiledRegex: RegExp | null = null;
  if (isRegex) {
    try {
      const pattern = wholeWord ? `\\b(?:${q})\\b` : q;
      compiledRegex = new RegExp(pattern, caseSensitive ? "g" : "gi");
    } catch {
      return [];
    }
  }

  const shouldSkipDir = (dir: string) => {
    if (!includeVendor && dir.startsWith("/workspace/vendor")) return true;
    if (dir.includes("/node_modules")) return true;
    if (dir.includes("/.git")) return true;
    if (dir.startsWith("/workspace/public/build")) return true;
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

  const out: Array<{ path: string; line: number; column: number; lineText: string; matchLength?: number }> = [];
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

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 /* \n */) lineStarts.push(i + 1);
    }

    if (compiledRegex) {
      compiledRegex.lastIndex = 0;
      let m: RegExpExecArray | null;
      while (out.length < MAX_MATCHES && (m = compiledRegex.exec(text)) !== null) {
        const found = m.index;
        const matchLen = m[0].length;
        if (matchLen === 0) {
          compiledRegex.lastIndex++;
          continue;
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
          lineText: rawLine,
          matchLength: matchLen
        });
      }
      return;
    }

    const hay = caseSensitive ? text : text.toLowerCase();
    if (!hay.includes(searchNeedle)) return;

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
        lineText: rawLine,
        matchLength: searchNeedle.length
      });
    }
  };

  // If a single target file was requested (Current File scope):
  if (options?.targetPath) {
    const abs = options.targetPath.startsWith("/workspace")
      ? options.targetPath
      : `/workspace/${options.targetPath.replace(/^\/+/, "")}`;
    try {
      if (php.isFile(abs)) {
        const bytes = php.readFileAsBuffer(abs) as Uint8Array;
        if (bytes && bytes.byteLength <= MAX_FILE_BYTES) {
          searchFile(abs, bytes);
        }
      }
    } catch {}
    return out;
  }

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

async function mkdir(path: string, context?: FsOperationContext): Promise<void> {
  verifyFsWriteAccess("mkdir", path, context);
  await init();
  verifyFsWriteAccess("mkdir", path, context);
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

async function deletePath(path: string, context?: FsOperationContext): Promise<void> {
  verifyFsWriteAccess("deletePath", path, context);
  await init();
  verifyFsWriteAccess("deletePath", path, context);
  const abs = ensureWorkspacePath(path);
  if (isVendorCheckpointPath(abs)) markVendorDirty();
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

async function renamePath(fromPath: string, toPath: string, context?: FsOperationContext): Promise<void> {
  verifyFsWriteAccess("renamePath", fromPath, context);
  await init();
  verifyFsWriteAccess("renamePath", fromPath, context);
  const absFrom = ensureWorkspacePath(fromPath);
  const absTo = ensureWorkspacePath(toPath);
  const toDir = absTo.slice(0, absTo.lastIndexOf("/"));
  if (toDir) php.mkdirTree(toDir);
  try {
    if (typeof (php as any).rename === "function") {
      (php as any).rename(absFrom, absTo);
    } else {
      copyRecursive(absFrom, absTo);
      await deletePath(absFrom, context);
    }
  } catch {
    // Fallback for cross-mount renames etc.
    copyRecursive(absFrom, absTo);
    await deletePath(absFrom, context);
  }
  if (isVendorCheckpointPath(absFrom) || isVendorCheckpointPath(absTo)) markVendorDirty();
  schedulePersistOverlay();
}

async function listSnapshots(): Promise<Array<{ name: string; updatedAt: string; bytes: number }>> {
  return await idbListNamedSnapshots();
}

let projectSelectionInProgress = false;

async function setCurrentProject(
  projectId: string, snapshotName?: string, sessionId?: string, requireNew = false, staging = false,
): Promise<void> {
  if (projectSelectionInProgress) throw new Error("Wait for the current project selection to finish.");
  projectSelectionInProgress = true;
  try {
    await selectProject(projectId, snapshotName, sessionId, requireNew, staging);
  } finally {
    projectSelectionInProgress = false;
  }
}

async function selectProject(
  projectId: string, snapshotName: string | undefined, sessionId: string | undefined, requireNew: boolean, staging: boolean,
): Promise<void> {
  requireIdlePhp();
  if (snapshotRestoreInProgress) throw new Error("Wait for snapshot restoration before changing projects.");
  if (initPromise) await initPromise;
  requireIdlePhp();
  if (!requireNew && projectId === currentOwnerProjectId && sessionId && sessionId === currentSessionId &&
      sanitizeSnapshotName(snapshotName || `proj-snap-${projectId}`) === currentProjectSnapshotName) return;
  const transitionEpoch = ++persistenceEpoch;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  const n = projectId ? sanitizeSnapshotName(snapshotName || `proj-snap-${projectId}`) : "";
  const nextSessionId = sessionId || crypto.randomUUID();
  const wasSuspended = persistSuspended;
  persistSuspended = true;
  try {
    await Promise.allSettled(previewRequestsInFlight);
    requireIdlePhp();
    if (!staging && projectId && n) {
      await claimCheckpointWriter({ projectId, sessionId: nextSessionId, snapshotName: n }, requireNew);
    }
  } catch (error) {
    if (transitionEpoch === persistenceEpoch) {
      persistSuspended = wasSuspended;
      schedulePersistOverlay();
    }
    throw error;
  }
  if (transitionEpoch !== persistenceEpoch) throw new Error("Workspace changed during project ownership setup.");
  if (projectId !== currentOwnerProjectId || nextSessionId !== currentSessionId) {
    SCOPE = crypto.randomUUID();
    BASE_URL = `${ORIGIN.replace(/\/+$/, "")}/preview/${SCOPE}`;
    ABSOLUTE_URL = `${BASE_URL}/`;
    baseUrl = BASE_URL;
    absoluteUrl = ABSOLUTE_URL;
    self.postMessage({ type: "playground/scope", scope: SCOPE, baseUrl: BASE_URL });
  }
  currentOwnerProjectId = projectId;
  currentProjectSnapshotName = n || null;
  currentSessionId = nextSessionId;
  // Reset active worker networking policy on project switch so permissions remain isolated per project
  setWorkerNetworkPolicy(null, projectId || "default");
  if (projectId) {
    const savedCookies = await idbGetProjectCookies(projectId);
    cookieStore = new HttpCookieStore();
    if (savedCookies && Object.keys(savedCookies).length > 0) {
      cookieStore.cookies = { ...savedCookies };
    }
    if (requestHandler) {
      requestHandler = createRequestHandler();
    }
  }
  projectHasDependencyArchive = false;
  try {
    const vSnap = await idbGetNamedSnapshot(`proj-vendor-${projectId}`);
    if (vSnap?.zip) {
      projectHasDependencyArchive = true;
      dependenciesInstalledOnce = true;
    }
  } catch {}
  baselineInMemory = null;
  baselineUpdatedAt = null;
  vendorDirty = false;
  // Suspend persistence during project context transition until workspace load/reboot completes
  persistSuspended = true;
  emitWorkerLog("info", `Project context active: ownerProjectId="${currentOwnerProjectId}", snapshotName="${currentProjectSnapshotName}", sessionId="${currentSessionId}", epoch=${persistenceEpoch}`);
}

async function endProjectTransition(context: ProjectResumeContext): Promise<void> {
  if (projectSelectionInProgress) throw new Error("Wait for the current project selection to finish.");
  const name = sanitizeSnapshotName(context.snapshotName);
  const epoch = persistenceEpoch;
  const ownsWorkspace = (expectedEpoch: number) =>
    persistenceEpoch === expectedEpoch &&
    context.projectId === currentOwnerProjectId &&
    context.sessionId === currentSessionId &&
    name === currentProjectSnapshotName;

  if (!name || !isTransitioningProject || !ownsWorkspace(epoch)) {
    throw new Error("The workspace changed before project activation.");
  }

  const checkpoint = await idbGetNamedSnapshot(name);
  if (!checkpoint || checkpoint.version !== 1 || !checkpoint.zip?.byteLength) {
    throw new Error(`Saved workspace checkpoint "${name}" is missing or invalid.`);
  }
  if (!ownsWorkspace(epoch)) throw new Error("The workspace changed during project activation.");

  const checkpointBytes = new Uint8Array(checkpoint.zip);
  if (projectHasDependencyArchive || !restoredOverlayZip || !areByteArraysEqual(restoredOverlayZip, checkpointBytes)) {
    await applyCheckpoint(checkpoint, context.phpVersion);
  } else {
    await initializeMissingBaseline().catch(() => {});
  }

  const health = await verifyRuntimeIntegrity(context.phpVersion);
  if (!ownsWorkspace(epoch) || !workspaceRestored || !restoredOverlayZip ||
      !areByteArraysEqual(restoredOverlayZip, checkpointBytes) || !health.ok) {
    throw new Error("The saved workspace could not be verified for this project.");
  }

  restoredOverlayZip = null;
  isTransitioningProject = false;
  persistSuspended = false;
}

async function getOwnerProjectId(): Promise<{ projectId: string; sessionId: string }> {
  return {
    projectId: currentOwnerProjectId,
    sessionId: currentSessionId
  };
}

function assertManualCheckpoint(name: string, owner?: string, snapshot?: NamedSnapshot): void {
  if (hasReservedSnapshotPrefix(name) ||
      owner || snapshot?.projectId || name === currentProjectSnapshotName) {
    throw new Error("This checkpoint belongs to a project. Use the project controls to manage it.");
  }
}

async function saveSnapshot(name: string, options?: { includeVendor?: boolean; manual?: boolean }): Promise<void> {
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const writer = activeCheckpointWriter();
  const epoch = persistenceEpoch;
  await init();
  await checkpointSqlite();
  assertCurrentCheckpoint(writer, epoch);

  const projectSave = writer?.snapshotName === n && !options?.manual;
  const includeVendor = options?.includeVendor ?? !projectSave;
  if (includeVendor) profilePhpEvent("archive-start", "named-with-vendor", {});
  const source = snapshotSource(includeVendor);
  try {
    if (projectSave) {
      const revision = vendorRevision;
      const vendor = includeVendor && !projectHasDependencyArchive ? undefined : snapshotVendor(writer, source.updatedAt);
      await idbPutSnapshot(source, writer, epoch, vendor);
      recordVendorCheckpoint(vendor, revision);
    } else {
      await checkpointWrite((store, fail) => {
        requireCheckpointWriter(store, writer, fail, () => {
          readCheckpointKeys(store, [ownerKey(n), namedSnapshotKey(n)], fail, (owner, existing) => {
            assertCurrentCheckpoint(writer, epoch);
            assertManualCheckpoint(n, owner, existing);
            store.put({ ...source, name: n }, namedSnapshotKey(n));
          });
        });
      });
    }
    if (includeVendor) profilePhpEvent("archive-end", "named-with-vendor", { bytes: source.zip.byteLength });
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      throw new Error("Not enough browser storage is available.");
    }
    throw error;
  }
}

async function loadSnapshot(name: string): Promise<void> {
  requireIdlePhp();
  if (snapshotRestoreInProgress || projectSelectionInProgress) throw new Error("Wait for the current workspace operation to finish.");
  snapshotRestoreInProgress = true;
  try {
    await Promise.allSettled(previewRequestsInFlight);
    await restoreManualCheckpoint(name);
  } finally {
    snapshotRestoreInProgress = false;
  }
}

async function restoreManualCheckpoint(name: string): Promise<void> {
  if (initPromise) await initPromise;
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const writer = activeCheckpointWriter();
  const epoch = persistenceEpoch;
  const previousPhp = activePhpTargetVersion;
  const snap = await idbGetNamedSnapshot(n);
  if (!snap || snap.version !== 1 || !snap.zip?.byteLength) throw new Error(`Snapshot not found: ${n}`);
  if (writer?.snapshotName !== n) {
    const db = await openSnapshotDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const request = db.transaction(SNAPSHOT_STORE).objectStore(SNAPSHOT_STORE).get(ownerKey(n));
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          try { assertManualCheckpoint(n, request.result, snap); resolve(); }
          catch (error) { reject(error); }
        };
      });
    } finally { db.close(); }
  }
  let includesVendor = false;
  unzipSync(new Uint8Array(snap.zip), { filter: ({ name }) => {
    if (name.replace(/^\/+/, "") === "vendor/autoload.php") includesVendor = true;
    return false;
  } });
  assertCurrentCheckpoint(writer, epoch);
  const saved = await persistOverlayNow();
  if (saved.status === "failed" || (writer && saved.status !== "persisted")) {
    throw new Error(saved.status === "failed" ? saved.error : "Could not checkpoint the current workspace before restoring.");
  }
  const previous = await readRecoveryCheckpoint();
  assertCurrentCheckpoint(writer, epoch);
  await beginProjectTransition();
  const restoreEpoch = persistenceEpoch;
  try {
    await applyCheckpoint(snap);
    assertCurrentCheckpoint(writer, restoreEpoch);
    if (includesVendor) markVendorDirty();
    isTransitioningProject = false;
    persistSuspended = false;
    const restored = await persistOverlayNow();
    if (restored.status !== "persisted") throw new Error(
      restored.status === "failed" ? restored.error : "Could not persist the restored workspace."
    );
    restoredOverlayZip = null;
  } catch (error) {
    assertCurrentCheckpoint(writer, restoreEpoch);
    await beginProjectTransition();
    if (previous) {
      await applyCheckpoint(previous, previousPhp, true);
      restoredOverlayZip = null;
      vendorDirty = false;
      isTransitioningProject = false;
      persistSuspended = false;
    }
    throw error;
  }
}

async function applyCheckpoint(
  snap: PersistedSnapshot, preferredPhp?: "8.3" | "8.4", rebuildRuntime = false,
): Promise<void> {
  baselineInMemory = null;
  baselineUpdatedAt = null;
  // Inspect snapshot composer.json & composer.lock for PHP and Laravel version requirement
  let snapLaravelVersion: "12.x" | "13.x" | undefined;
  let snapPhpVersion = preferredPhp;
  try {
    const rawBytes = snap.zip instanceof ArrayBuffer ? new Uint8Array(snap.zip) : (snap.zip as Uint8Array);
    if (rawBytes && rawBytes.byteLength > 0) {
      const unzipped = unzipSync(rawBytes, { filter: ({ name }) => /^\/*composer\.(json|lock)$/.test(name) });
      const composerEntry = Object.entries(unzipped).find(([p]) => p.replace(/^\/+/, "") === "composer.json");
      if (composerEntry) {
        const composerText = new TextDecoder("utf-8").decode(composerEntry[1]);
        const parsed = JSON.parse(composerText);
        const phpReq = parsed?.require?.php;
        if (phpReq) {
          const target = resolveTargetPhpVersion(phpReq);
          const preferredPatch = preferredPhp === "8.4" ? "8.4.17" : "8.3.30";
          if (target.supported && target.recommendedVersion && (!preferredPhp || !satisfiesPhpVersion(preferredPatch, phpReq))) {
            snapPhpVersion = target.recommendedVersion;
          }
        }
        const laravelReq = parsed?.require?.["laravel/framework"];
        if (laravelReq && String(laravelReq).includes("13")) {
          snapLaravelVersion = "13.x";
        } else if (laravelReq && String(laravelReq).includes("12")) {
          snapLaravelVersion = "12.x";
        }
      }
      const lockEntry = Object.entries(unzipped).find(([p]) => p.replace(/^\/+/, "") === "composer.lock");
      if (lockEntry) {
        try {
          const lockParsed = JSON.parse(new TextDecoder("utf-8").decode(lockEntry[1]));
          const lockedLaravel = lockParsed?.packages?.find((p: any) => p?.name === "laravel/framework");
          if (lockedLaravel?.version) {
            if (lockedLaravel.version.replace(/^v/i, "").startsWith("13.")) {
              snapLaravelVersion = "13.x";
            } else if (lockedLaravel.version.replace(/^v/i, "").startsWith("12.")) {
              snapLaravelVersion = "12.x";
            }
          }
        } catch {}
      }
    }
  } catch {}

  if (snapPhpVersion) await setSettingsPhpVersion(snapPhpVersion);
  await rebootWorkspace({
    clearOverlay: false,
    clearSettings: false,
    targetLaravelVersion: snapLaravelVersion,
    targetPhpVersion: snapPhpVersion || activePhpTargetVersion,
    checkpoint: snap,
    keepTransitionSuspended: true,
    rebuildRuntime,
  });
  sanitizeVendorDirectoryState();
  if (!workspaceRestored || !restoredOverlayZip || !areByteArraysEqual(restoredOverlayZip, new Uint8Array(snap.zip))) {
    throw new Error("The workspace checkpoint could not be restored.");
  }
  await initializeMissingBaseline().catch(() => {});
}

async function deleteSnapshot(name: string): Promise<void> {
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  await checkpointWrite((store, fail) => {
    readCheckpointKeys(store, [ownerKey(n), namedSnapshotKey(n)], fail, (owner, snapshot) => {
      assertManualCheckpoint(n, owner, snapshot);
      store.delete(namedSnapshotKey(n));
      store.delete(`baseline:${n}`);
    });
  });
}

async function copyManualSnapshot(sourceName: string, targetName: string, move: boolean): Promise<void> {
  const source = sanitizeSnapshotName(sourceName);
  const target = sanitizeSnapshotName(targetName);
  if (!source || !target) throw new Error("Source and destination snapshot names are required.");
  if (source === target && move) return;
  await checkpointWrite((store, fail) => {
    readCheckpointKeys(store, [ownerKey(source), namedSnapshotKey(source), ownerKey(target), namedSnapshotKey(target), `baseline:${source}`],
      fail, (sourceOwner, snapshot, targetOwner, existing, baseline) => {
        assertManualCheckpoint(source, sourceOwner, snapshot);
        assertManualCheckpoint(target, targetOwner, existing);
        if (!snapshot) throw new Error(`Snapshot not found: ${source}`);
        if (existing) throw new Error(`A snapshot named "${target}" already exists.`);
        store.put({ ...snapshot, name: target }, namedSnapshotKey(target));
        if (baseline) store.put(baseline, `baseline:${target}`);
        if (move) {
          store.delete(namedSnapshotKey(source));
          store.delete(`baseline:${source}`);
        }
      });
  });
}

async function renameSnapshot(source: string, target: string): Promise<void> {
  await copyManualSnapshot(source, target, true);
}

function duplicateSnapshot(source: string, target: string): Promise<void> {
  return copyManualSnapshot(source, target, false);
}

type ProjectCheckpointAdd = Extract<ProjectCheckpointChange, { kind: "add" }>;

async function duplicateProjectCheckpoint(
  source: { projectId: string; snapshotName: string; sessionId?: string }, change: ProjectCheckpointAdd,
): Promise<void> {
  const { id, snapshotName: target } = change.record;
  const name = sanitizeSnapshotName(source.snapshotName);
  if (!id || id === source.projectId || !name || target !== `proj-snap-${id}`) {
    throw new Error("Invalid project duplication destination.");
  }
  if (source.sessionId) {
    const saved = await persistOverlayNow(source);
    if (saved.status !== "persisted") throw new Error(saved.status === "failed" ? saved.error : "Could not save the source project.");
  }
  const sourceVendor = `proj-vendor-${source.projectId}`;
  const targetVendor = `proj-vendor-${id}`;
  await checkpointWrite((store, fail) => {
    if (source.sessionId) requireCheckpointWriter(store, { ...source, snapshotName: name, sessionId: source.sessionId }, fail, copy);
    else copy();
    function copy() {
      readCheckpointKeys(store, [
        namedSnapshotKey(name), ownerKey(name), writerKey(source.projectId), namedSnapshotKey(sourceVendor),
        writerKey(id), ownerKey(target!), namedSnapshotKey(target!), namedSnapshotKey(targetVendor), `baseline:${name}`,
      ], fail, (snapshot, owner, writer, dependencies, targetWriter, targetOwner, existing, existingVendor, baseline) => {
        if (!snapshot?.zip?.byteLength || writer?.retired || (owner && owner !== source.projectId) ||
            (snapshot.projectId && snapshot.projectId !== source.projectId) ||
            (dependencies?.projectId && dependencies.projectId !== source.projectId)) {
          throw new Error("The source project has no usable checkpoint of its own.");
        }
        if (targetWriter || targetOwner || existing || existingVendor) throw new Error("The destination checkpoint already exists.");
        const updatedAt = new Date().toISOString();
        store.put({ ...snapshot, projectId: id, name: target, updatedAt }, namedSnapshotKey(target!));
        if (dependencies) {
          store.put({ ...dependencies, projectId: id, name: targetVendor, updatedAt }, namedSnapshotKey(targetVendor));
        }
        if (baseline) store.put(baseline, `baseline:${target}`);
        store.put(id, ownerKey(target!));
        store.put(change, changeKey(change));
      });
    }
  });
}

async function deleteProjectCheckpoints(projectId: string, names: string[]): Promise<void> {
  if (!projectId) throw new Error("Project ID is required.");
  const sourceNames = [...new Set(names.map(sanitizeSnapshotName).filter(Boolean))];
  const vendor = `proj-vendor-${projectId}`;
  const change: ProjectCheckpointChange = { kind: "delete", id: crypto.randomUUID(), projectId };
  await checkpointWrite((store, fail) => {
    readCheckpointKeys(store, [
      SNAPSHOT_KEY, OVERLAY_WRITER_KEY, writerKey(projectId), namedSnapshotKey(vendor),
      ...sourceNames.flatMap(name => [ownerKey(name), namedSnapshotKey(name)]),
    ], fail, (overlay, overlayWriter, writer, dependencies, ...claims) => {
      if (writer?.snapshotName && !sourceNames.includes(writer.snapshotName)) {
        throw new Error("The project checkpoint changed. Reopen the project before deleting it.");
      }
      if (dependencies?.projectId && dependencies.projectId !== projectId) throw new Error("The dependencies belong to another project.");
      sourceNames.forEach((name, index) => {
        const owner = claims[index * 2];
        const snapshot = claims[index * 2 + 1];
        if ((owner && owner !== projectId) || (snapshot?.projectId && snapshot.projectId !== projectId)) {
          throw new Error("A checkpoint belongs to another project.");
        }
        store.delete(namedSnapshotKey(name));
        store.delete(`baseline:${name}`);
        store.put(projectId, ownerKey(name));
      });
      store.delete(namedSnapshotKey(vendor));
      store.delete(demoBaselineKey(projectId));
      store.delete(projectCookiesKey(projectId));
      store.delete(projectLoggedOutKey(projectId));
      if (overlay?.projectId === projectId || (!overlay?.projectId && overlayWriter?.projectId === projectId)) store.delete(SNAPSHOT_KEY);
      if (overlayWriter?.projectId === projectId) store.delete(OVERLAY_WRITER_KEY);
      store.put({ retired: true }, writerKey(projectId));
      store.put(change, changeKey(change));
    });
  });
  notifyCheckpointWriterChange(projectId);
}

async function exportSnapshot(name: string): Promise<ArrayBuffer> {
  const n = sanitizeSnapshotName(name);
  if (!n) throw new Error("Snapshot name is required");
  const snap = await idbGetNamedSnapshot(n);
  if (!snap) throw new Error(`Snapshot not found: ${n}`);
  return snap.zip;
}

let isRestoringDependencies = false;

async function restoreDependencies(snapshotName?: string, pristineRuntime = false): Promise<{ ok: boolean; error?: string }> {
  if (isRestoringDependencies) {
    return { ok: false, error: "Dependency restoration is already in progress." };
  }
  isRestoringDependencies = true;
  try {
    await init();
    sanitizeVendorDirectoryState();

    // 1. If dependencies are already installed and complete in the active filesystem, do not block or fail
    const currentCheck: any = validateDependenciesInstalled();
    if (currentCheck.complete) {
      persistVendor = true;
      dependenciesInstalledOnce = true;
      await setPersistVendor(true, true);
      sanitizeComposerAutoloader();
      clearLaravelBootstrapCachePhp();
      if (!persistSuspended && workspaceRestored) {
        await persistOverlayNow();
      }
      await rotatePhpRuntime("dependencies-already-complete");
      await ensureBootstrapped(ORIGIN, { emitReady: true, skipAutoRestore: true });
      emitWorkerLog("info", "Dependencies are already complete in the active workspace filesystem");
      return { ok: true };
    }

    const candidates: Array<{ name: string; zip: ArrayBuffer }> = [];

    // Candidate 1: Dedicated project vendor archive (highest priority, project-isolated)
    const targetProjId = currentOwnerProjectId || (snapshotName && snapshotName.startsWith("proj-snap-") ? snapshotName.slice("proj-snap-".length) : "");
    if (targetProjId) {
      const projVendorSnapName = `proj-vendor-${targetProjId}`;
      const vSnap = await idbGetNamedSnapshot(projVendorSnapName);
      if (vSnap?.zip) candidates.push({ name: projVendorSnapName, zip: vSnap.zip });
    }

    // Candidate 2: Named project snapshot
    if (snapshotName) {
      const sName = sanitizeSnapshotName(snapshotName);
      if (sName) {
        if (currentOwnerProjectId && sName !== currentProjectSnapshotName) {
          throw new Error("A different checkpoint cannot supply dependencies for this project.");
        }
        const snap = await idbGetNamedSnapshot(sName);
        if (snap?.zip) candidates.push({ name: sName, zip: snap.zip });
      }
    }

    // Candidate 3: Active overlay (only if no project context to prevent cross-project contamination)
    if (!targetProjId) {
      const activeSnap = await idbGetSnapshot();
      if (activeSnap?.zip) {
        candidates.push({ name: "active-overlay", zip: activeSnap.zip });
      }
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

        // Inspect candidate vendor metadata to prevent restoring outdated packages over newer installed packages
        let candidateInstalledObj: any = null;
        const candidateInstalledJsonEntry = vendorEntries.find(([p]) => p.replace(/^\/+/, "") === "vendor/composer/installed.json");
        if (candidateInstalledJsonEntry) {
          try {
            const jsonText = new TextDecoder("utf-8").decode(candidateInstalledJsonEntry[1]);
            candidateInstalledObj = JSON.parse(jsonText);
          } catch {}
        }

        let expectedLaravelMajor: string | null = null;
        if (safeIsFile("/workspace/composer.json")) {
          try {
            const compObj = JSON.parse(php.readFileAsText("/workspace/composer.json"));
            const req = compObj?.require?.["laravel/framework"] || compObj?.["require-dev"]?.["laravel/framework"];
            if (typeof req === "string") {
              const m = req.match(/\b(12|13)\b/);
              if (m) expectedLaravelMajor = m[1];
            }
          } catch {}
        }
        if (!expectedLaravelMajor && safeIsFile("/workspace/composer.lock")) {
          try {
            const currentLockObj = JSON.parse(php.readFileAsText("/workspace/composer.lock"));
            const lockedLaravel = currentLockObj?.packages?.find((p: any) => p?.name === "laravel/framework");
            if (lockedLaravel?.version) {
              expectedLaravelMajor = lockedLaravel.version.replace(/^v/i, "").split(".")[0];
            }
          } catch {}
        }
        if (!expectedLaravelMajor) {
          if (requestedTargetLaravelVersion === "13.x" || activeLaravelTargetVersion === "13.x") {
            expectedLaravelMajor = "13";
          } else if (requestedTargetLaravelVersion === "12.x" || activeLaravelTargetVersion === "12.x") {
            expectedLaravelMajor = "12";
          }
        }

        const lockedLaravelMajor = expectedLaravelMajor;
        if (lockedLaravelMajor) {
          // Check candidate installed.json for laravel/framework version match
          if (candidateInstalledObj) {
            const candPkgs = Array.isArray(candidateInstalledObj.packages)
              ? candidateInstalledObj.packages
              : Array.isArray(candidateInstalledObj)
              ? candidateInstalledObj
              : [];
            const candLaravel = candPkgs.find((p: any) => p?.name === "laravel/framework");
            if (candLaravel?.version) {
              const candMajor = candLaravel.version.replace(/^v/i, "").split(".")[0];
              if (candMajor && lockedLaravelMajor && candMajor !== lockedLaravelMajor) {
                emitWorkerLog(
                  "warn",
                  `Skipping snapshot candidate "${candidate.name}": contains laravel/framework v${candLaravel.version}, but locked version is ${lockedLaravelMajor}`
                );
                continue;
              }
            }
          }

          // Verify candidate Middleware.php contains preventRequestForgery for Laravel 13
          if (expectedLaravelMajor === "13") {
            const mwEntry = vendorEntries.find(([p]) =>
              p.replace(/^\/+/, "") === "vendor/laravel/framework/src/Illuminate/Foundation/Configuration/Middleware.php"
            );
            if (mwEntry) {
              const mwText = new TextDecoder("utf-8").decode(mwEntry[1]);
              if (!mwText.includes("preventRequestForgery")) {
                emitWorkerLog(
                  "warn",
                  `Skipping snapshot candidate "${candidate.name}": contains outdated Middleware.php missing preventRequestForgery for Laravel 13`
                );
                continue;
              }
            }

            // Verify candidate Tinker version: must not be Tinker v2 for Laravel 13
            if (candidateInstalledObj) {
              const candPkgs = Array.isArray(candidateInstalledObj.packages)
                ? candidateInstalledObj.packages
                : Array.isArray(candidateInstalledObj)
                ? candidateInstalledObj
                : [];
              const candTinker = candPkgs.find((p: any) => p?.name === "laravel/tinker");
              if (candTinker?.version && String(candTinker.version).replace(/^v/i, "").startsWith("2.")) {
                emitWorkerLog(
                  "warn",
                  `Skipping snapshot candidate "${candidate.name}": contains laravel/tinker v${candTinker.version} incompatible with Laravel 13`
                );
                continue;
              }
            }
          } else if (expectedLaravelMajor === "12") {
            // Verify candidate Tinker version: must not be Tinker v3 for Laravel 12
            if (candidateInstalledObj) {
              const candPkgs = Array.isArray(candidateInstalledObj.packages)
                ? candidateInstalledObj.packages
                : Array.isArray(candidateInstalledObj)
                ? candidateInstalledObj
                : [];
              const candTinker = candPkgs.find((p: any) => p?.name === "laravel/tinker");
              if (candTinker?.version && String(candTinker.version).replace(/^v/i, "").startsWith("3.")) {
                emitWorkerLog(
                  "warn",
                  `Skipping snapshot candidate "${candidate.name}": contains laravel/tinker v${candTinker.version} incompatible with Laravel 12`
                );
                continue;
              }
            }
          }
        }

        emitWorkerLog("info", `Restoring dependencies from snapshot "${candidate.name}" (${vendorEntries.length} files)...`);
        const createdDirs = new Set<string>(["/workspace/vendor"]);
        for (const [rel, data] of vendorEntries) {
          if (!rel || rel.endsWith("/")) continue;
          const cleanRel = rel.replace(/^\/+/, "").replace(/\/+$/, "");
          if (cleanRel === "vendor") {
            if (!safeIsDir("/workspace/vendor")) {
              try { if (php) php.mkdirTree("/workspace/vendor"); } catch {}
            }
            continue;
          }
          const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${cleanRel}`);
          const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
          if (dir && !createdDirs.has(dir)) {
            if (!safeIsDir(dir)) {
              try { if (php) php.mkdirTree(dir); } catch {}
            }
            let cur = dir;
            while (cur && cur !== "/workspace" && cur !== "") {
              createdDirs.add(cur);
              const slash = cur.lastIndexOf("/");
              cur = slash > 0 ? cur.slice(0, slash) : "";
            }
          }
          if (php) php.writeFile(fullPath, data);
        }
        sanitizeVendorDirectoryState();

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
          if (pristineRuntime && candidate.name === `proj-vendor-${currentOwnerProjectId}`) {
            // The new runtime has only run platform checks. It has no old vendor code to invalidate.
            profilePhpEvent("rotation-skipped", "cold-vendor-restore", { version: cachedRuntimePhpVersion });
          } else {
            await rotatePhpRuntime("dependencies-restored");
          }
          await ensureBootstrapped(ORIGIN, { emitReady: true, skipAutoRestore: true });
          emitWorkerLog("info", `Successfully restored dependencies from "${candidate.name}"`);
          return { ok: true };
        }
      } catch (err) {
        emitWorkerLog("warn", `Failed restoring dependencies from candidate "${candidate.name}"`, { error: String(err) });
      }
    }

    // Fallback: restore vendor from base rootfs image corresponding to the locked/required framework version
    try {
      const lockObj = safeIsFile("/workspace/composer.lock") ? (() => {
        try { return JSON.parse(php.readFileAsText("/workspace/composer.lock")); } catch { return null; }
      })() : null;
      const rootJson = safeIsFile("/workspace/composer.json") ? (() => {
        try { return JSON.parse(php.readFileAsText("/workspace/composer.json")); } catch { return null; }
      })() : null;
      const isL13 = Boolean(
        (lockObj?.packages?.some((p: any) => p?.name === "laravel/framework" && String(p.version).replace(/^v/i, "").startsWith("13."))) ||
        (rootJson?.require?.["laravel/framework"] && String(rootJson.require["laravel/framework"]).includes("13"))
      );
      const rootfsUrl = isL13 ? ROOTFS_ZIP_13_URL : ROOTFS_ZIP_URL;
      const rootfsBytes = await fetchZipBytes(rootfsUrl);
      if (rootfsBytes) {
        const unzipped = unzipSync(rootfsBytes);
        const vendorFiles = Object.entries(unzipped).filter(([p]) => p.replace(/^\/+/, "").startsWith("vendor/"));
        if (vendorFiles.length > 0) {
          emitWorkerLog("info", `Restoring dependencies from base image ${rootfsUrl} (${vendorFiles.length} files)...`);
          for (const [rel, data] of vendorFiles) {
            if (!rel || rel.endsWith("/")) continue;
            const cleanRel = rel.replace(/^\/+/, "").replace(/\/+$/, "");
            if (cleanRel === "vendor") {
              if (!safeIsDir("/workspace/vendor")) {
                try { if (php) php.mkdirTree("/workspace/vendor"); } catch {}
              }
              continue;
            }
            const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${cleanRel}`);
            const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
            if (dir && !safeIsDir(dir)) {
              try { if (php) php.mkdirTree(dir); } catch {}
            }
            if (php) php.writeFile(fullPath, data);
          }
          sanitizeVendorDirectoryState();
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
            await ensureBootstrapped(ORIGIN, { emitReady: true, skipAutoRestore: true });
            emitWorkerLog("info", `Successfully restored dependencies from base image ${rootfsUrl}`);
            return { ok: true };
          }
        }
      }
    } catch (fbErr) {
      emitWorkerLog("warn", "Base image dependency restore fallback failed", { error: String(fbErr) });
    }

    const finalCheck: any = validateDependenciesInstalled();
    if (finalCheck.complete) {
      return { ok: true };
    }

    if (finalCheck.phpCompatible === false && finalCheck.phpIncompatibility) {
      return {
        ok: false,
        error: finalCheck.phpIncompatibility.summary || "PHP version incompatibility detected."
      };
    }

    if (finalCheck.missingPackages && finalCheck.missingPackages.length > 0) {
      const missingList = finalCheck.missingPackages.slice(0, 5).join(", ");
      const more = finalCheck.missingPackages.length > 5 ? ` (+${finalCheck.missingPackages.length - 5} more)` : "";
      return {
        ok: false,
        error: `Dependencies incomplete: missing ${missingList}${more}.`
      };
    }

    return { ok: false, error: "No local snapshot found with complete dependencies." };
  } finally {
    isRestoringDependencies = false;
  }
}

async function reset(options?: { laravelVersion?: "12.x" | "13.x" | string; phpVersion?: "8.3" | "8.4" | string }): Promise<void> {
  const normLaravel =
    options?.laravelVersion === "13.x" || String(options?.laravelVersion).includes("13")
      ? "13.x"
      : options?.laravelVersion === "12.x" || String(options?.laravelVersion).includes("12")
      ? "12.x"
      : undefined;
  const normPhp =
    options?.phpVersion === "8.4" || String(options?.phpVersion).includes("8.4")
      ? "8.4"
      : options?.phpVersion === "8.3" || String(options?.phpVersion).includes("8.3")
      ? "8.3"
      : undefined;
  await rebootWorkspace({
    clearOverlay: true,
    clearSettings: true,
    targetLaravelVersion: normLaravel,
    targetPhpVersion: normPhp
  });
}

async function getSetupState(): Promise<any | null> {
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

  // Self-heal: If the baseline map contains only the bootstrap skeleton (<= 25 files)
  // while the workspace contains a full project (> 60 files), treat the baseline as invalid/stale
  // so getChanges / ensureBaseline re-establishes a clean baseline from the current workspace.
  if (Object.keys(map).length <= 25) {
    try {
      const workspaceZip = exportWorkspaceZipBytes({ includeVendor: false });
      const currentUnzipped = unzipSync(workspaceZip);
      const currentCount = Object.keys(currentUnzipped).filter(
        (p) => !p.endsWith("/") && !shouldSkipBaselinePath(`${WORKSPACE_ROOT}/${p.replace(/^\/+/, "")}`, false)
      ).length;
      if (currentCount > 60) {
        emitWorkerLog("info", `Auto-healing stale skeleton baseline: baseline has ${Object.keys(map).length} files, workspace has ${currentCount} files`);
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
  await writeBaseline({ version: 1, zip: buf, updatedAt });
  baselineInMemory = null;
  baselineUpdatedAt = updatedAt;
}

async function initializeMissingBaseline(): Promise<void> {
  if (!await loadBaselineFromIdb()) await setBaseline({ includeVendor: false });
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
            if (isVendorCheckpointPath(f)) markVendorDirty();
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
        if (isVendorCheckpointPath(dst)) markVendorDirty();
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
    if (isVendorCheckpointPath(abs)) markVendorDirty();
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

let stagedPreparedWorkspace: ProjectResumeContext | null = null;

async function stagePreparedWorkspace(
  buffer: ArrayBuffer,
  expected: PreparedWorkspace,
  context: ProjectResumeContext,
  options?: { allowRecovery?: boolean },
): Promise<void> {
  const experiment = import.meta.env.VITE_PLAYGROUND_PREBUILT_EXPERIMENT === "true" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(self.location.hostname);
  const [owner, repo] = expected.repository.split("/");
  if (!experiment && !canActivatePreparedWorkspace({ owner, repo, commitSha: expected.commit }, new URL(ORIGIN))) {
    throw new Error("The prepared workspace does not match the deployment configuration.");
  }
  if (php || initPromise || currentOwnerProjectId) throw new Error("Start the experiment in a fresh browser profile.");
  const existingTargetSnapshot = await idbGetNamedSnapshot(context.snapshotName);
  if (existingTargetSnapshot && !options?.allowRecovery) {
    throw new Error("Existing Playground snapshot already exists for this workspace.");
  }
  if (php || initPromise || currentOwnerProjectId || stagedPreparedWorkspace) throw new Error("The worker is already in use.");
  const start = performance.now();
  const entries = unpackProjectArchive(new Uint8Array(buffer));
  validatePreparedArchive(entries, expected);
  profilePhpEvent("prepared-archive", "extract-and-validate", { durationMs: performance.now() - start });
  stagedPreparedWorkspace = context;
  await beginProjectTransition();
  await setCurrentProject(context.projectId, context.snapshotName, context.sessionId, false, true);
  await importZip(buffer, { mode: "replace", persistVendor: true, phpVersion: expected.php }, entries);
  const platform = await getPhpPlatform();
  const extensions = new Set(platform.extensions.map(name => name.toLowerCase()));
  if (!platform.version.startsWith(expected.php + ".") || expected.extensions.some(name => !extensions.has(name.toLowerCase()))) {
    throw new Error("The PHP runtime does not satisfy the prepared workspace descriptor.");
  }
}

async function discardPreparedWorkspace(context: ProjectResumeContext): Promise<void> {
  if (!stagedPreparedWorkspace) {
    if (currentOwnerProjectId === context.projectId && currentSessionId === context.sessionId) {
      throw new Error("The prepared workspace may already be saved. Reopen it before retrying.");
    }
    return;
  }
  if (context.sessionId !== stagedPreparedWorkspace.sessionId || context.projectId !== stagedPreparedWorkspace.projectId ||
      (currentOwnerProjectId && (currentOwnerProjectId !== context.projectId || currentSessionId !== context.sessionId))) {
    throw new Error("The worker has changed project ownership.");
  }
  requireIdlePhp();
  const discarded = php;
  php = null;
  requestHandler = null;
  initPromise = null;
  status = null;
  workspaceRestored = false;
  dependenciesInstalledOnce = false;
  cookieStore = new HttpCookieStore();
  primedSessionCookies.clear();
  try {
    discarded?.exit();
  } catch (error) {
    emitWorkerLog("warn", "Could not dispose the rejected prepared runtime", { error: String(error) });
  }
  await setCurrentProject("", undefined, undefined, false, true);
  stagedPreparedWorkspace = null;
  isTransitioningProject = false;
  persistSuspended = false;
}

async function commitPreparedWorkspace(
  context: ProjectResumeContext,
  change: ProjectCheckpointAdd,
  options?: { allowRecovery?: boolean },
): Promise<void> {
  if (!stagedPreparedWorkspace || !isTransitioningProject ||
      stagedPreparedWorkspace.projectId !== context.projectId || currentOwnerProjectId !== context.projectId ||
      currentSessionId !== context.sessionId || stagedPreparedWorkspace.sessionId !== context.sessionId ||
      currentProjectSnapshotName !== context.snapshotName || change.record.id !== context.projectId ||
      change.record.snapshotName !== context.snapshotName) {
    throw new Error("The prepared workspace lost its project ownership.");
  }
  const updatedAt = new Date().toISOString();
  profilePhpEvent("archive-start", "prepared-checkpoint", {});
  const vendor = exportVendorZipBytes();
  if (!vendor.count) throw new Error("No prepared dependencies to save.");
  const source = exportOverlayZipBytes({ includeVendor: false });
  const writer: CheckpointWriter = context;
  const epoch = persistenceEpoch;
  const installed = { version: 1, updatedAt, projectId: writer.projectId };
  const snapshot = { ...installed, zip: new Uint8Array(source).buffer };
  const vendorName = `proj-vendor-${writer.projectId}`;
  await checkpointWrite((store, fail) => {
    readCheckpointKeys(store, [namedSnapshotKey(writer.snapshotName)], fail, (existingTargetSnap) => {
      assertCurrentCheckpoint(writer, epoch);
      if (existingTargetSnap && !options?.allowRecovery) {
        throw new Error("Existing Playground snapshot already exists for this workspace.");
      }
      store.put(snapshot, SNAPSHOT_KEY);
      store.put({ ...snapshot, name: writer.snapshotName }, namedSnapshotKey(writer.snapshotName));
      store.put({ ...installed, zip: new Uint8Array(vendor.zip).buffer, name: vendorName }, namedSnapshotKey(vendorName));
      store.put(writer, writerKey(writer.projectId));
      store.put(writer, OVERLAY_WRITER_KEY);
      store.put(writer.projectId, ownerKey(writer.snapshotName));
      store.put(cookieStore.cookies, projectCookiesKey(writer.projectId));
      store.put(change, changeKey(change));
    });
  });
  notifyCheckpointWriterChange(context.projectId);
  await idbPutDemoBaseline({
    version: 1,
    projectId: writer.projectId,
    updatedAt,
    sourceZip: new Uint8Array(source).buffer,
    vendorZip: new Uint8Array(vendor.zip).buffer,
  }).catch(() => {});
  profilePhpEvent("archive-end", "prepared-checkpoint", { sourceBytes: source.byteLength, vendorBytes: vendor.zip.byteLength });
  vendorDirty = false;
  projectHasDependencyArchive = true;
  await setPersistVendor(true, true).catch(error => emitWorkerLog("warn", String(error)));
  stagedPreparedWorkspace = null;
  persistSuspended = false;
  isTransitioningProject = false;
}

type DemoBaselineRecord = {
  version: 1;
  projectId: string;
  updatedAt: string;
  sourceZip: ArrayBuffer;
  vendorZip?: ArrayBuffer;
};

async function idbGetDemoBaseline(projectId: string): Promise<DemoBaselineRecord | null> {
  if (!projectId) return null;
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readonly");
      const req = tx.objectStore(SNAPSHOT_STORE).get(demoBaselineKey(projectId));
      req.onsuccess = () => resolve((req.result as DemoBaselineRecord) ?? null);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
    });
  } finally {
    db.close();
  }
}

async function idbPutDemoBaseline(record: DemoBaselineRecord): Promise<void> {
  if (!record.projectId) return;
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
      tx.objectStore(SNAPSHOT_STORE).put(record, demoBaselineKey(record.projectId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
    });
  } finally {
    db.close();
  }
}

function clearLaravelSessionFiles(): void {
  if (!php || !safeIsDir(LARAVEL_SESSION_DIRECTORY)) return;
  try {
    for (const entry of php.listFiles(LARAVEL_SESSION_DIRECTORY)) {
      if (entry === "." || entry === ".." || entry === ".gitignore" || entry === ".gitkeep") continue;
      const fullPath = `${LARAVEL_SESSION_DIRECTORY}/${entry}`;
      if (safeIsFile(fullPath)) php.unlink(fullPath);
    }
  } catch {}
}

async function saveDemoBaseline(projectId?: string): Promise<{ ok: boolean; error?: string }> {
  const targetId = projectId || currentOwnerProjectId;
  if (!targetId) return { ok: false, error: "No active project." };
  try {
    await init();
    await checkpointSqlite();
    const source = exportOverlayZipBytes({ includeVendor: false });
    const vendor = exportVendorZipBytes();
    await idbPutDemoBaseline({
      version: 1,
      projectId: targetId,
      updatedAt: new Date().toISOString(),
      sourceZip: new Uint8Array(source).buffer,
      vendorZip: vendor.count > 0 ? new Uint8Array(vendor.zip).buffer : undefined,
    });
    return { ok: true };
  } catch (error) {
    if (error instanceof DOMException && error.name === "QuotaExceededError") {
      return { ok: false, error: "Not enough browser storage is available." };
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function hasDemoBaseline(projectId?: string): Promise<boolean> {
  const targetId = projectId || currentOwnerProjectId;
  if (!targetId) return false;
  try {
    const baseline = await idbGetDemoBaseline(targetId);
    return Boolean(baseline && baseline.version === 1 && baseline.sourceZip?.byteLength > 0);
  } catch {
    return false;
  }
}

async function rollbackDemoReset(
  writer: CheckpointWriter,
  restoreEpoch: number,
  previous: PersistedSnapshot | null,
  previousVendor: NamedSnapshot | null,
  previousPhp: "8.3" | "8.4",
  previousCookies: Record<string, string>,
  previousLoggedOut: boolean,
): Promise<void> {
  try {
    assertCurrentCheckpoint(writer, restoreEpoch);
    await beginProjectTransition();
    if (previousVendor) {
      await checkpointWrite((store, fail) => {
        requireCheckpointWriter(store, writer, fail, () => {
          store.put(previousVendor, namedSnapshotKey(`proj-vendor-${writer.projectId}`));
        });
      }).catch(() => {});
    }
    cookieStore = new HttpCookieStore();
    cookieStore.cookies = { ...previousCookies };
    primedSessionCookies.clear();
    await idbPutProjectCookies(writer.projectId, previousCookies).catch(() => {});
    await idbPutProjectLoggedOut(writer.projectId, previousLoggedOut).catch(() => {});
    if (previous) {
      await applyCheckpoint(previous, previousPhp, true);
      restoredOverlayZip = null;
      vendorDirty = false;
    }
  } finally {
    isTransitioningProject = false;
    persistSuspended = false;
  }
}

async function resetDemoFromLocalBaseline(): Promise<{ ok: boolean; reason?: "missing" | "error"; error?: string }> {
  requireIdlePhp();
  if (snapshotRestoreInProgress || projectSelectionInProgress) {
    throw new Error("Wait for the current workspace operation to finish.");
  }
  snapshotRestoreInProgress = true;
  try {
    await Promise.allSettled(previewRequestsInFlight);
    if (initPromise) await initPromise;
    const writer = activeCheckpointWriter();
    if (!writer) return { ok: false, reason: "error", error: "No active workspace owner." };
    const baseline = await idbGetDemoBaseline(writer.projectId);
    if (!baseline || baseline.version !== 1 || !baseline.sourceZip?.byteLength) {
      return { ok: false, reason: "missing" };
    }

    const previous = await readRecoveryCheckpoint();
    const previousVendor = await idbGetNamedSnapshot(`proj-vendor-${writer.projectId}`);
    const previousPhp = activePhpTargetVersion;
    const previousCookies = { ...cookieStore.cookies };
    const previousLoggedOut = await idbGetProjectLoggedOut(writer.projectId);

    await beginProjectTransition();
    const restoreEpoch = persistenceEpoch;
    try {
      if (baseline.vendorZip && baseline.vendorZip.byteLength > 0) {
        const vendorName = `proj-vendor-${writer.projectId}`;
        await checkpointWrite((store, fail) => {
          requireCheckpointWriter(store, writer, fail, () => {
            store.put({
              version: 1,
              updatedAt: baseline.updatedAt,
              projectId: writer.projectId,
              name: vendorName,
              zip: new Uint8Array(baseline.vendorZip!).buffer,
            }, namedSnapshotKey(vendorName));
          });
        });
      }
      cookieStore = new HttpCookieStore();
      primedSessionCookies.clear();
      await idbDeleteProjectCookies(writer.projectId);
      await idbPutProjectLoggedOut(writer.projectId, false);

      await applyCheckpoint({
        version: 1,
        zip: new Uint8Array(baseline.sourceZip).buffer,
        updatedAt: baseline.updatedAt,
        projectId: writer.projectId,
      }, undefined, true);
      assertCurrentCheckpoint(writer, restoreEpoch);
      clearLaravelSessionFiles();
      isTransitioningProject = false;
      persistSuspended = false;
      const restored = await persistOverlayNow();
      if (restored.status !== "persisted") {
        throw new Error(restored.status === "failed" ? restored.error : "Could not persist the restored workspace.");
      }
      restoredOverlayZip = null;
      await setBaseline({ includeVendor: false }).catch(() => {});
      return { ok: true };
    } catch (error) {
      await rollbackDemoReset(writer, restoreEpoch, previous, previousVendor, previousPhp, previousCookies, previousLoggedOut).catch(() => {});
      throw error;
    }
  } finally {
    snapshotRestoreInProgress = false;
  }
}

async function resetDemoFromPreparedArchive(buffer: ArrayBuffer, expected: PreparedWorkspace): Promise<void> {
  requireIdlePhp();
  if (snapshotRestoreInProgress || projectSelectionInProgress) {
    throw new Error("Wait for the current workspace operation to finish.");
  }
  const entries = unpackProjectArchive(new Uint8Array(buffer));
  validatePreparedArchive(entries, expected);

  snapshotRestoreInProgress = true;
  try {
    await Promise.allSettled(previewRequestsInFlight);
    if (initPromise) await initPromise;
    const writer = activeCheckpointWriter();
    if (!writer) throw new Error("No active workspace owner.");

    const previous = await readRecoveryCheckpoint();
    const previousVendor = await idbGetNamedSnapshot(`proj-vendor-${writer.projectId}`);
    const previousPhp = activePhpTargetVersion;
    const previousCookies = { ...cookieStore.cookies };
    const previousLoggedOut = await idbGetProjectLoggedOut(writer.projectId);

    await beginProjectTransition();
    const restoreEpoch = persistenceEpoch;
    try {
      cookieStore = new HttpCookieStore();
      primedSessionCookies.clear();
      await idbDeleteProjectCookies(writer.projectId);
      await idbPutProjectLoggedOut(writer.projectId, false);

      await importZip(buffer, { mode: "replace", persistVendor: true, phpVersion: expected.php }, entries);
      const platform = await getPhpPlatform();
      const extensions = new Set(platform.extensions.map(name => name.toLowerCase()));
      if (!platform.version.startsWith(expected.php + ".") || expected.extensions.some(name => !extensions.has(name.toLowerCase()))) {
        throw new Error("The PHP runtime does not satisfy the prepared workspace descriptor.");
      }
      clearLaravelSessionFiles();

      const updatedAt = new Date().toISOString();
      const vendor = exportVendorZipBytes();
      if (!vendor.count) throw new Error("No prepared dependencies to save.");
      const source = exportOverlayZipBytes({ includeVendor: false });
      const snapshot: PersistedSnapshot = { version: 1, updatedAt, projectId: writer.projectId, zip: new Uint8Array(source).buffer };
      const vendorName = `proj-vendor-${writer.projectId}`;
      await checkpointWrite((store, fail) => {
        requireCheckpointWriter(store, writer, fail, () => {
          assertCurrentCheckpoint(writer, restoreEpoch);
          store.put(snapshot, SNAPSHOT_KEY);
          store.put({ ...snapshot, name: writer.snapshotName }, namedSnapshotKey(writer.snapshotName));
          store.put({ version: 1, updatedAt, projectId: writer.projectId, zip: new Uint8Array(vendor.zip).buffer, name: vendorName }, namedSnapshotKey(vendorName));
          store.put(cookieStore.cookies, projectCookiesKey(writer.projectId));
        });
      });
      vendorDirty = false;
      projectHasDependencyArchive = true;
      await setPersistVendor(true, true).catch(() => {});
      isTransitioningProject = false;
      persistSuspended = false;
      restoredOverlayZip = null;
      await setBaseline({ includeVendor: false }).catch(() => {});
      await idbPutDemoBaseline({
        version: 1,
        projectId: writer.projectId,
        updatedAt,
        sourceZip: new Uint8Array(source).buffer,
        vendorZip: new Uint8Array(vendor.zip).buffer,
      }).catch(() => {});
    } catch (error) {
      await rollbackDemoReset(writer, restoreEpoch, previous, previousVendor, previousPhp, previousCookies, previousLoggedOut).catch(() => {});
      throw error;
    }
  } finally {
    snapshotRestoreInProgress = false;
  }
}

async function importZip(
  buffer: ArrayBuffer,
  options?: { mode?: "merge" | "replace"; persistVendor?: boolean; phpVersion?: "8.3" | "8.4" },
  preparedEntries?: Record<string, Uint8Array>,
): Promise<ZipImportResult> {
  const mode = options?.mode === "replace" ? "replace" : "merge";
  const coldReplacement = mode === "replace" && !php && !initPromise;

  const unzipped = preparedEntries ?? unpackProjectArchive(new Uint8Array(buffer));
  const keys = Object.keys(unzipped);
  const prefix = isProbablyTopDirArchive(keys);

  // Inspect composer.json for PHP runtime requirement
  const composerEntry = Object.entries(unzipped).find(([p]) => {
    const clean = String(p ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    const rel = prefix && clean.startsWith(prefix + "/") ? clean.slice(prefix.length + 1) : clean;
    return rel === "composer.json";
  });
  let phpRequirement: string | undefined;
  if (composerEntry) {
    try {
      const composerText = new TextDecoder("utf-8").decode(composerEntry[1]);
      const parsed = JSON.parse(composerText);
      if (typeof parsed?.require?.php === "string") phpRequirement = parsed.require.php;
    } catch {}
  }
  if (preparedEntries && phpRequirement && !satisfiesPhpVersion(options?.phpVersion === "8.4" ? "8.4.17" : "8.3.30", phpRequirement)) {
    throw new Error("The prepared PHP version does not satisfy composer.json.");
  }
  if (coldReplacement) {
    const configured = options?.phpVersion;
    const configuredPatch = configured === "8.4" ? "8.4.17" : "8.3.30";
    const fallback = phpRequirement ? resolveTargetPhpVersion(phpRequirement).recommendedVersion : undefined;
    const phpVersion = configured && (!phpRequirement || satisfiesPhpVersion(configuredPatch, phpRequirement)) ? configured : fallback;
    await init({ phpVersion });
  } else {
    await init();
  }

  let versionChanged = false;
  const activePatch = activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30";
  if (phpRequirement && !satisfiesPhpVersion(activePatch, phpRequirement)) {
    const target = resolveTargetPhpVersion(phpRequirement);
    if (target.supported && target.recommendedVersion && target.recommendedVersion !== activePhpTargetVersion) {
      emitWorkerLog("info", `Imported project requires PHP ${phpRequirement}; switching runtime to ${target.recommendedVersion}…`);
      activePhpTargetVersion = target.recommendedVersion;
      await setSettingsPhpVersion(target.recommendedVersion);
      versionChanged = true;
    }
  }

  const hasVendorInZip = keys.some((raw) => {
    const p = String(raw ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    return rel.startsWith("vendor/") && !rel.endsWith("/");
  });

  const shouldPersistVendor = options?.persistVendor !== undefined
    ? !!options.persistVendor
    : hasVendorInZip;

  dependenciesInstalledOnce = hasVendorInZip;
  if (hasVendorInZip || (mode === "replace" && projectHasDependencyArchive)) markVendorDirty();
  // Update settings first so persistence behavior matches the imported workspace.
  if (!preparedEntries) await setPersistVendor(shouldPersistVendor, dependenciesInstalledOnce);
  if (mode === "replace") {
    if (!preparedEntries) await idbDeleteSnapshot();
    await clearWorkspaceContents({ keepMarker: true });
  }

  let filesWritten = 0;
  for (const [rawPath, data] of Object.entries(unzipped)) {
    const p = String(rawPath ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!p || p.endsWith("/")) continue;
    if (p.startsWith("__MACOSX/")) continue;
    if (p.endsWith(".DS_Store")) continue;

    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    if (!rel) continue;
    const cleanRel = rel.replace(/^\/+/, "");
    // NEVER write /workspace/vendor as a regular file if encountered as a directory entry
    if (cleanRel === "vendor") {
      if (!safeIsDir("/workspace/vendor")) {
        try { php.mkdirTree("/workspace/vendor"); } catch {}
      }
      continue;
    }

    const fullPath = ensureWorkspacePath(`${WORKSPACE_ROOT}/${cleanRel}`);
    if (shouldSkipImportPath(fullPath, shouldPersistVendor)) continue;
    const dir = fullPath.slice(0, fullPath.lastIndexOf("/"));
    if (dir) php.mkdirTree(dir);
    php.writeFile(fullPath, data);
    filesWritten++;
  }
  const summary = {
    totalZipEntries: keys.length, filesWritten, filesSkipped: keys.length - filesWritten,
    prefixStripped: prefix || null, projectId: currentOwnerProjectId, sessionId: currentSessionId,
  };
  sanitizeVendorDirectoryState();

  // Ensure env/db are in a usable state and status reflects the imported workspace.
  try {
    const marker = `${WORKSPACE_ROOT}/.playground_bootstrapped`;
    if (!php.isFile(marker)) php.writeFile(marker, textEncoder.encode(new Date().toISOString()));
  } catch {
    // ignore
  }
  await ensureBootstrapped(ORIGIN);
  workspaceRestored = true;
  if (preparedEntries) return summary;
  persistSuspended = false;
  isTransitioningProject = false;

  // Save source and any installed dependencies together before restarting PHP.
  try {
    const writer = activeCheckpointWriter();
    const epoch = persistenceEpoch;
    const source = snapshotSource(shouldPersistVendor);
    const revision = vendorRevision;
    const vendor = shouldPersistVendor && !projectHasDependencyArchive ? undefined : snapshotVendor(writer, source.updatedAt);
    await idbPutSnapshot(source, writer, epoch, vendor);
    recordVendorCheckpoint(vendor, revision);
  } catch (err) {
    emitWorkerLog("warn", "Failed to persist explicit overlay snapshot in importZip", { error: String(err) });
  }

  if (versionChanged) {
    emitWorkerLog("info", `Restarting PHP-WASM worker runtime for PHP ${activePhpTargetVersion} after import…`);
    await restartPhpWorker();
  } else if (!coldReplacement) {
    await rotatePhpRuntime(`importZip:${mode}`);
  } else {
    profilePhpEvent("rotation-skipped", "cold-import", { version: cachedRuntimePhpVersion });
  }
  try {
    await setBaseline({ includeVendor: shouldPersistVendor });
  } catch {
    // ignore
  }
  return summary;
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
      if (dir === "/workspace" && name === "vendor" && !php.isDir("/workspace/vendor")) continue;
      if (dir === "/workspace" && name === "node_modules") continue;

      // Always exclude runtime caches, OS metadata, and temporary internal markers (preserving _playground/)
      if (dir === "/workspace" && (name === ".composer" || name === ".cache" || name === ".npm" || name === ".git" || name.startsWith(".playground_"))) continue;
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

  // Intercept `artisan test` to run via reliable in-process testing runner
  // instead of invoking proc_open which fails in browser WebAssembly with code 127.
  if (cleanArgs[0] === "test") {
    const testOpts = parseTestCliArgs(cleanArgs.slice(1));
    const testRes = await runTests(testOpts);
    return {
      exitCode: testRes.exitCode,
      stdout: testRes.stdout,
      stderr: testRes.stderr
    };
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
    // Intercept test runners (vendor/bin/pest, vendor/bin/phpunit)
    // to bypass shebang syntax errors and execute safely in-process.
    const isPest = parsed.scriptPath.includes("pest");
    const isPhpunit = parsed.scriptPath.includes("phpunit");
    if (isPest || isPhpunit) {
      const combinedArgs = [parsed.scriptPath, ...(parsed.scriptArgs || [])];
      const testOpts = parseTestCliArgs(combinedArgs);
      const testRes = await runTests(testOpts);
      return {
        exitCode: testRes.exitCode,
        stdout: testRes.stdout,
        stderr: testRes.stderr
      };
    }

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

function areByteArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

let testsRunning = false;

async function runTests(options: TestRunOptions = {}): Promise<TestExecutionResult> {
  if (testsRunning) {
    return {
      exitCode: 1,
      framework: "unknown",
      summary: { tests: 0, assertions: 0, passed: 0, failed: 0, errors: 0, risky: 0, skipped: 0, duration: 0 },
      cases: [],
      stdout: "",
      stderr: "Another test suite is already executing in this playground.\n",
      isolatedDbUsed: false,
      durationMs: 0
    };
  }

  testsRunning = true;
  const startedAt = performance.now();

  try {
    await init();
    cancelTerminalInput();
    sanitizeComposerAutoloader();

    // 1. Detect testing framework
    const framework = detectTestingFramework((p) => safeIsFile(p) || safeIsDir(p));
    if (framework === "unknown") {
      return {
        exitCode: 1,
        framework: "unknown",
        summary: { tests: 0, assertions: 0, passed: 0, failed: 0, errors: 0, risky: 0, skipped: 0, duration: 0 },
        cases: [],
        stdout: "",
        stderr: "No supported testing runner (Pest or PHPUnit) found in project.\n",
        isolatedDbUsed: false,
        durationMs: Math.round(performance.now() - startedAt)
      };
    }

    // 2. Prepare isolated environment & database
    clearLaravelBootstrapCachePhp();

    const activeDbPath = "/workspace/database/database.sqlite";
    let activeDbOriginalBytes: Uint8Array | null = null;
    let activeDbExisted = false;

    if (safeIsFile(activeDbPath)) {
      activeDbExisted = true;
      try {
        activeDbOriginalBytes = php.readFileAsBuffer(activeDbPath);
      } catch {
        activeDbOriginalBytes = null;
      }
    }

    const isolatedDbPath = options.isolatedDbPath || DEFAULT_ISOLATED_TEST_DB;
    const reportXmlPath = DEFAULT_JUNIT_REPORT_PATH;

    // Ensure storage framework & tmp directories exist
    try {
      if (!php.isDir("/workspace/storage/framework")) {
        php.mkdirTree("/workspace/storage/framework");
      }
      if (!php.isDir("/tmp")) {
        php.mkdirTree("/tmp");
      }
    } catch {
      // ignore
    }

    // Reset previous isolated test database or report file
    try {
      if (safeIsFile(isolatedDbPath)) php.unlink(isolatedDbPath);
    } catch {}
    try {
      if (safeIsFile(reportXmlPath)) php.unlink(reportXmlPath);
    } catch {}

    const hasPhpunitXml = safeIsFile("/workspace/phpunit.xml") || safeIsFile("/workspace/phpunit.xml.dist");

    // Detect if project phpunit.xml specifies an in-memory SQLite database
    let usesInMemoryDb = false;
    try {
      const phpunitXmlContent = safeIsFile("/workspace/phpunit.xml")
        ? php.readFileAsText("/workspace/phpunit.xml")
        : safeIsFile("/workspace/phpunit.xml.dist")
        ? php.readFileAsText("/workspace/phpunit.xml.dist")
        : "";
      usesInMemoryDb = detectInMemoryDatabaseConfig(phpunitXmlContent);
    } catch {
      usesInMemoryDb = false;
    }

    // 3. Build runner arguments & PHP bootstrap code
    const runnerArgv = buildRunnerArguments(framework, options, reportXmlPath, hasPhpunitXml);
    const code = generateTestRunnerPhpCode(framework, runnerArgv, {
      isolatedDbPath,
      reportXmlPath,
      hasPhpunitXml,
      usesInMemoryDb
    });

    const effectiveIni: Record<string, string> = {
      memory_limit: "512M"
    };

    // 4. Run the in-process test runner inside PHP-WASM
    let response: any;
    try {
      response = await withPHPIniValues(php, effectiveIni, () => php.run({ code }));
    } catch (e: any) {
      if (e && e.response) {
        response = e.response;
      } else {
        const exitMatch = String(e?.message || e).match(/exit code (\d+)/i);
        const codeNum = exitMatch ? parseInt(exitMatch[1], 10) : 1;
        response = {
          exitCode: codeNum,
          text: e?.text || "",
          errors: String(e?.message || e)
        };
      }
    }

    const stdout = response?.text || "";
    let stderr = response?.errors || "";
    const exitCode = response?.exitCode ?? 0;

    // Strip @php-wasm wrapper error if present in stderr
    if (stderr.startsWith("PHP.run() failed with exit code")) {
      stderr = "";
    }

    // 5. Read and parse machine-readable JUnit report
    let reportXml = "";
    try {
      if (safeIsFile(reportXmlPath)) {
        reportXml = php.readFileAsText(reportXmlPath) || "";
        php.unlink(reportXmlPath);
      }
    } catch {
      reportXml = "";
    }

    const parsed = reportXml
      ? parseJUnitReportXml(reportXml, stdout, stderr)
      : parseRawTestOutput(stdout, stderr);

    // 6. Guarantee active database was not modified or corrupted
    if (activeDbExisted && activeDbOriginalBytes) {
      if (safeIsFile(activeDbPath)) {
        try {
          const currentBytes = php.readFileAsBuffer(activeDbPath);
          if (
            currentBytes &&
            (currentBytes.byteLength !== activeDbOriginalBytes.byteLength ||
              !areByteArraysEqual(currentBytes, activeDbOriginalBytes))
          ) {
            // Restore active database immediately
            php.writeFile(activeDbPath, activeDbOriginalBytes);
            emitWorkerLog("warn", "Test execution attempted to modify active database; pristine copy restored.");
          }
        } catch {
          php.writeFile(activeDbPath, activeDbOriginalBytes);
        }
      } else {
        php.writeFile(activeDbPath, activeDbOriginalBytes);
      }
    } else if (!activeDbExisted && safeIsFile(activeDbPath)) {
      // Active database did not exist before test; remove if accidentally created
      try {
        php.unlink(activeDbPath);
      } catch {}
    }

    // Clean up temporary isolated database
    try {
      if (safeIsFile(isolatedDbPath)) {
        php.unlink(isolatedDbPath);
      }
    } catch {}

    // IMPORTANT: DO NOT call schedulePersistOverlay()!
    // Tests must not persist any transient disk changes to IndexedDB.

    const durationMs = Math.round(performance.now() - startedAt);

    return {
      exitCode,
      framework,
      summary: parsed.summary,
      cases: parsed.cases,
      stdout,
      stderr,
      isolatedDbUsed: !usesInMemoryDb,
      durationMs
    };
  } finally {
    testsRunning = false;
  }
}

let composerRunning = false;

async function resetComposerLock(): Promise<void> {
  composerRunning = false;
  cancelActiveChildProcesses();
}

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
    sanitizeVendorDirectoryState();
    const ok = await ensureComposerInstalled();
    if (!ok) {
      return { exitCode: 1, stdout: "", stderr: "composer.zip not available" };
    }

    // Preflight extension validation before Composer starts
    const preflight = await verifyRuntimeIntegrity(activePhpTargetVersion);
    if (!preflight.ok) {
      emitWorkerLog("warn", `PHP runtime extension preflight failed before Composer (${preflight.missingExtensions.join(", ")}). Healing runtime…`);
      await restartPhpWorker();
      const retryPreflight = await verifyRuntimeIntegrity(activePhpTargetVersion);
      if (!retryPreflight.ok) {
        return {
          exitCode: 1,
          stdout: "",
          stderr: `Composer execution aborted: PHP runtime is missing required extensions: ${retryPreflight.missingExtensions.join(", ")}. Please restart the playground.\n`
        };
      }
    }

    const targetPlatformPhp = cachedRuntimePhpVersion || (activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30");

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
      // Ensure Composer dependency resolution uses the actual runtime PHP version dynamically
      if (!composerConfig.config.platform) composerConfig.config.platform = {};
      composerConfig.config.platform.php = targetPlatformPhp;
      php.writeFile(composerConfigPath, textEncoder.encode(JSON.stringify(composerConfig, null, 2)));

      // Synchronize composer.json config.platform.php if it contains a stale platform override
      if (safeIsFile("/workspace/composer.json")) {
        try {
          const compJson = JSON.parse(php.readFileAsText("/workspace/composer.json"));
          const currentPlatformPhp = compJson?.config?.platform?.php;
          if (currentPlatformPhp && typeof currentPlatformPhp === "string") {
            const is84 = activePhpTargetVersion === "8.4" || targetPlatformPhp.startsWith("8.4");
            if (is84 && (currentPlatformPhp === "8.3.0" || currentPlatformPhp.startsWith("8.3"))) {
              compJson.config.platform.php = targetPlatformPhp;
              php.writeFile("/workspace/composer.json", textEncoder.encode(JSON.stringify(compJson, null, 4)));
              emitWorkerLog("info", `Updated stale composer.json platform.php override from ${currentPlatformPhp} to ${targetPlatformPhp} for PHP 8.4 runtime`);
            } else if (!is84 && (currentPlatformPhp === "8.4.0" || currentPlatformPhp.startsWith("8.4"))) {
              compJson.config.platform.php = targetPlatformPhp;
              php.writeFile("/workspace/composer.json", textEncoder.encode(JSON.stringify(compJson, null, 4)));
              emitWorkerLog("info", `Updated stale composer.json platform.php override from ${currentPlatformPhp} to ${targetPlatformPhp} for PHP 8.3 runtime`);
            }
          }
        } catch {}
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
    const normalizedArgs = normalizeComposerArguments(command, cleanArgs);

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
putenv('COMPOSER_PLATFORM_PHP=${targetPlatformPhp}');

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
      const action = command === "run-script" ? `${command} ${cleanArgs[1] ?? ""}` : command;
      profilePhpEvent("composer-start", "composer", { action });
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
      profilePhpEvent("composer-end", "composer", { action, exitCode });

      if (exitCode === 0 && isModifyingCommand) {
        clearLaravelBootstrapCachePhp();
        sanitizeComposerAutoloader();

        // Run Laravel package discovery fallback if artisan & autoloader exist and packages.php was not generated
        if (
          safeIsFile("/workspace/artisan") &&
          safeIsFile("/workspace/vendor/autoload.php") &&
          !safeIsFile("/workspace/bootstrap/cache/packages.php")
        ) {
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
        markVendorDirty();
        await persistOverlayNow();
        if (currentOwnerProjectId) {
          try {
            await saveProjectDependencies(currentOwnerProjectId);
          } catch {}
        }
        if (currentProjectSnapshotName) {
          try {
            await saveSnapshot(currentProjectSnapshotName, { includeVendor: true });
          } catch {}
        }
        await rotatePhpRuntime("composer-package-change");
        await ensureBootstrapped(ORIGIN, { emitReady: true, skipAutoRestore: true });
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
    sanitizeVendorDirectoryState();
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

async function readText(path: string, context?: FsOperationContext): Promise<string> {
  if (context?.projectId && currentOwnerProjectId && context.projectId !== currentOwnerProjectId) {
    throw new Error(`[ProjectIsolation] Read rejected: Operation "readText" on "${path}" belongs to project "${context.projectId}", but active workspace is owned by "${currentOwnerProjectId}".`);
  }
  await init();
  verifyFsWriteAccess("readText", path, context);
  return php.readFileAsText(ensureWorkspacePath(path));
}

async function readBinary(path: string, context?: FsOperationContext): Promise<Uint8Array | null> {
  if (context?.projectId && currentOwnerProjectId && context.projectId !== currentOwnerProjectId) {
    throw new Error(`[ProjectIsolation] Read rejected: Operation "readBinary" on "${path}" belongs to project "${context.projectId}", but active workspace is owned by "${currentOwnerProjectId}".`);
  }
  await init();
  verifyFsWriteAccess("readBinary", path, context);
  const abs = ensureWorkspacePath(path);
  if (!php.isFile(abs)) return null;
  return php.readFileAsBuffer(abs) as Uint8Array;
}

async function writeText(path: string, text: string, context?: FsOperationContext): Promise<void> {
  verifyFsWriteAccess("writeText", path, context);
  await init();
  verifyFsWriteAccess("writeText", path, context);
  const abs = ensureWorkspacePath(path);
  if (isVendorCheckpointPath(abs)) markVendorDirty();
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

async function writeBinary(path: string, bytes: Uint8Array, context?: FsOperationContext): Promise<void> {
  verifyFsWriteAccess("writeBinary", path, context);
  await init();
  verifyFsWriteAccess("writeBinary", path, context);
  const abs = ensureWorkspacePath(path);
  if (isVendorCheckpointPath(abs)) markVendorDirty();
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
    const depCheck: any = validateDependenciesInstalled();
    const installedLaravel = safeIsFile("/workspace/vendor/autoload.php") && depCheck.complete;
    const computedStatus: BootstrapStatus = {
      ...status,
      hasProject: checkHasProject(),
      installedLaravel,
      dependenciesComplete: depCheck.complete,
      missingPackages: depCheck.missingPackages,
      dependenciesInstalledOnce: !!dependenciesInstalledOnce,
      phpVersion: cachedRuntimePhpVersion || (activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30"),
      targetPhpVersion: activePhpTargetVersion,
      phpCompatible: depCheck.phpCompatible !== false,
      phpIncompatibility: depCheck.phpIncompatibility ?? null
    };
    status = computedStatus;
    return computedStatus;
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
    baseUrl: BASE_URL,
    phpVersion: cachedRuntimePhpVersion || (activePhpTargetVersion === "8.4" ? "8.4.17" : "8.3.30"),
    targetPhpVersion: activePhpTargetVersion,
    phpCompatible: true,
    phpIncompatibility: null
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

async function setSessionCookie(name: string, value: string): Promise<void> {
  if (!name) return;
  cookieStore.cookies[name] = value;
  primedSessionCookies.add(name);
  if (currentOwnerProjectId && !stagedPreparedWorkspace) {
    await idbPutProjectCookies(currentOwnerProjectId, cookieStore.cookies);
    // Setting an active session cookie clears the logged out flag
    await idbPutProjectLoggedOut(currentOwnerProjectId, false);
  }
}

async function getSessionCookies(): Promise<Record<string, string>> {
  return { ...cookieStore.cookies };
}

async function clearSessionCookies(): Promise<void> {
  cookieStore = new HttpCookieStore();
  primedSessionCookies.clear();
  requestHandler = createRequestHandler();
  if (currentOwnerProjectId) {
    await idbDeleteProjectCookies(currentOwnerProjectId);
  }
}

async function isProjectLoggedOut(): Promise<boolean> {
  if (!currentOwnerProjectId) return false;
  return await idbGetProjectLoggedOut(currentOwnerProjectId);
}

async function setProjectLoggedOut(loggedOut: boolean): Promise<void> {
  if (currentOwnerProjectId) {
    await idbPutProjectLoggedOut(currentOwnerProjectId, loggedOut);
  }
}

async function handlePreviewRequest(req: any) {
  const restart = phpRestartInFlight;
  const previousOwner = currentOwnerProjectId;
  const previousSession = currentSessionId;
  if (restart) await restart.catch(error => { if (!requestHandler) throw error; });
  await (initPromise ?? init());
  const reqProjectId = req?.headers?.["x-playground-project-id"] || req?.headers?.["X-Playground-Project-Id"];
  const switchedDuringRestart = restart && (previousOwner !== currentOwnerProjectId || previousSession !== currentSessionId);
  if (switchedDuringRestart || (reqProjectId && currentOwnerProjectId && reqProjectId !== currentOwnerProjectId)) {
    emitWorkerLog("warn", `Preview request rejected: request project is "${reqProjectId || previousOwner}", active workspace owner is "${currentOwnerProjectId}".`);
    return {
      httpStatusCode: 409,
      headers: {
        "content-type": ["text/plain; charset=utf-8"],
        "cache-control": ["no-cache, no-store"],
        "access-control-allow-origin": ["*"]
      },
      bytes: textEncoder.encode("Preview request belongs to inactive project"),
      errors: "Preview project mismatch"
    };
  }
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
        if (name && !primedSessionCookies.has(name)) {
          cookieStore.cookies[name] = val;
        }
      }
    }
    if (currentOwnerProjectId) {
      idbPutProjectCookies(currentOwnerProjectId, cookieStore.cookies).catch(() => {});
    }
  }

  const reqMethod = (req?.method || "GET").toUpperCase();
  if (reqMethod === "POST") {
    const p = pathname.toLowerCase();
    if (p === "/logout" || p.endsWith("/logout")) {
      if (currentOwnerProjectId) {
        idbPutProjectLoggedOut(currentOwnerProjectId, true).catch(() => {});
      }
    } else if (p === "/login" || p.endsWith("/login")) {
      if (currentOwnerProjectId) {
        idbPutProjectLoggedOut(currentOwnerProjectId, false).catch(() => {});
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

  if (!missingMethodHealAttempted && responseIndicatesUndefinedMethodPreventRequestForgery(res)) {
    missingMethodHealAttempted = true;
    emitWorkerLog("warn", "Detected stale Middleware class in runtime; clearing bootstrap cache and rotating runtime", {
      hint: "Reloading PHP runtime to load fresh Middleware class definitions from vendor."
    });
    clearLaravelBootstrapCachePhp();
    sanitizeComposerAutoloader();
    await rotatePhpRuntime("stale-middleware-method");
    res = await requestHandler!.request(req);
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
  if (res?.headers?.["set-cookie"] && Array.isArray(res.headers["set-cookie"])) {
    for (const sc of res.headers["set-cookie"]) {
      if (typeof sc === "string" && sc.includes("=")) {
        const cookieName = sc.slice(0, sc.indexOf("=")).trim();
        if (cookieName) primedSessionCookies.delete(cookieName);
      }
    }
  }
  if (currentOwnerProjectId && Object.keys(cookieStore.cookies).length > 0) {
    idbPutProjectCookies(currentOwnerProjectId, cookieStore.cookies).catch(() => {});
  }
  return res;
}

const api: ExposedApi = {
  async request(req: any, expectedScope?: string) {
    if ((expectedScope && expectedScope !== SCOPE) || isTransitioningProject || snapshotRestoreInProgress ||
        ((changingPhpRuntime || (currentOwnerProjectId && persistSuspended)) && !phpRestartInFlight)) {
      return {
        httpStatusCode: 409,
        headers: {
          "content-type": ["text/plain; charset=utf-8"],
          "cache-control": ["no-store"],
        },
        bytes: textEncoder.encode("Preview unavailable during workspace restoration"),
        errors: "Workspace transition in progress",
      };
    }
    const request = handlePreviewRequest(req);
    previewRequestsInFlight.add(request);
    try {
      return await request;
    } finally {
      previewRequestsInFlight.delete(request);
    }
  },
  getStatus,
  getPhpPlatform,
  getPreviewUrl,
  getMemoryConfig,
  setMemoryLimit,
  setPhpVersion: version => changePhpRuntime(() => setPhpVersion(version)),
  restartPhpWorker: () => changePhpRuntime(restartPhpWorker, false),
  hasCheckpointOwnership: async () => {
    const writer = activeCheckpointWriter();
    return !writer || await isCheckpointWriterCurrent(writer);
  },
  isPhpBusy: async () => Boolean(activePhpCommands || changingPhpRuntime || phpRestartInFlight || projectSelectionInProgress),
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
  duplicateProjectCheckpoint,
  deleteProjectCheckpoints,
  exportSnapshot,
  setCurrentProject: (id, name, session, requireNew) => setCurrentProject(id, name, session, requireNew),
  getOwnerProjectId,
  beginProjectTransition,
  endProjectTransition,
  readText,
  readBinary,
  writeText,
  writeBinary,
  runPhp: (...args) => runWorkspaceCommand(() => runPhp(...args)),
  runArtisan: (...args) => runWorkspaceCommand(() => runArtisan(...args)),
  runComposer: (...args) => runWorkspaceCommand(() => runComposer(...args)),
  resetComposerLock,
  runTests: (...args) => runWorkspaceCommand(() => runTests(...args)),
  sqliteListTables,
  sqliteQuery: (...args) => runWorkspaceCommand(() => sqliteQuery(...args)),
  importZip: (buffer, options) => changePhpRuntime(() => importZip(buffer, options)),
  stagePreparedWorkspace,
  discardPreparedWorkspace,
  commitPreparedWorkspace,
  saveDemoBaseline,
  hasDemoBaseline,
  resetDemoFromLocalBaseline,
  resetDemoFromPreparedArchive,
  getChanges,
  setBaseline,
  revertPaths,
  getDiffTexts,
  reset: options => changePhpRuntime(() => reset(options)),
  getSetupState,
  saveSetupState,
  clearSetupState,
  exportZip,
  restoreDependencies: name => runWorkspaceCommand(() => restoreDependencies(name)),
  saveProjectDependencies,
  persistOverlayNow,
  ensureAdminerTools,
  submitTerminalInput,
  cancelTerminalInput,
  setSessionCookie,
  getSessionCookies,
  clearSessionCookies,
  isProjectLoggedOut,
  setProjectLoggedOut,
  setNetworkPolicy: async (policy: EffectiveNetworkPolicy | null, projectId?: string) => {
    setWorkerNetworkPolicy(policy, projectId || currentOwnerProjectId || "default");
  },
  getNetworkPolicy: async () => getWorkerNetworkPolicy(),
};

const [setReady] = exposeAPI(api);
setReady();
self.postMessage({ type: "playground/scope", scope: SCOPE, baseUrl: BASE_URL });
