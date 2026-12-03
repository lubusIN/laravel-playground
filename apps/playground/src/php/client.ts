import { consumeAPI } from "@php-wasm/universal";
import type { ProjectCheckpointChange } from "./checkpointStore";
import type { PreparedWorkspace } from "../setup/prebuiltWorkspace";
import type { TrustedPreviewRevision } from "../setup/deploymentConfig";
import type { ProjectPhpCompatibilityResult } from "./phpVersionCompatibility";
import type {
  TestCaseResult,
  TestSuiteSummary,
  TestExecutionResult,
  TestRunOptions,
  TestingFramework
} from "./testRunner";

export type {
  TestCaseResult,
  TestSuiteSummary,
  TestExecutionResult,
  TestRunOptions,
  TestingFramework,
  ProjectPhpCompatibilityResult
};

export type PlaygroundStatus = {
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

export type FsEntry = { name: string; path: string; type: "file" | "dir" };
export type ArtisanResult = { exitCode: number; stdout: string; stderr: string };

export interface FsOperationContext {
  projectId?: string;
  sessionId?: string;
  operationId?: string;
}

export interface ProjectResumeContext {
  projectId: string;
  sessionId: string;
  snapshotName: string;
  phpVersion?: "8.3" | "8.4";
}

export type OverlayPersistenceResult =
  | { status: "persisted" }
  | { status: "skipped"; reason: "transition" | "unavailable" | "stale" }
  | { status: "failed"; error: string; reason?: "ownership" };

export interface ProjectLifecycleDiagnosticEntry {
  timestamp: number;
  projectId: string;
  sessionId?: string;
  operationId?: string;
  operationType: string;
  filesystemOwner?: string;
  syncOwner?: string;
  runtimeOwner?: string;
  previewOwner?: string;
  status: "started" | "completed" | "rejected" | "failed";
  duration?: number;
  error?: string;
}

export function logProjectLifecycleDiagnostic(entry: ProjectLifecycleDiagnosticEntry): void {
  if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
    try {
      window.dispatchEvent(new CustomEvent("lp:lifecycle-diagnostic", { detail: entry }));
    } catch {}
  }
  if (entry.status === "rejected" || entry.status === "failed") {
    console.warn(
      `[ProjectLifecycleDiagnostic] [${entry.operationType}] status=${entry.status} project=${entry.projectId} session=${entry.sessionId || "-"} fsOwner=${entry.filesystemOwner || "-"} error=${entry.error || "-"}`
    );
  }
}
export interface ZipImportResult {
  totalZipEntries: number;
  filesWritten: number;
  filesSkipped: number;
  prefixStripped: string | null;
  projectId: string;
  sessionId: string;
}

export type LogEntry = {
  ts: string;
  source: "preview" | "sw" | "worker";
  level: "info" | "warn" | "error";
  message: string;
  data?: Record<string, unknown>;
};

export type TerminalPromptEvent = {
  id: string;
  type: string;
  label: string;
  placeholder?: string;
  default?: string | boolean | number | null;
  options?: string[] | Record<string, string> | null;
  multiple?: boolean;
  hidden?: boolean;
  error?: string | null;
  hint?: string | null;
  bufferedOutput?: string | null;
};

export type SearchMatch = {
  path: string;
  line: number;
  column: number;
  lineText: string;
  matchLength?: number;
};

export type SnapshotMeta = {
  name: string;
  updatedAt: string;
  bytes: number;
};

export type PhpPlatform = {
  version: string;
  extensions: string[];
};

export type SqliteQueryResult =
  | {
      ok: true;
      kind: "rows";
      columns: string[];
      rows: Array<Record<string, unknown>>;
      truncated: boolean;
    }
  | {
      ok: true;
      kind: "changes";
      changes: number;
    }
  | {
      ok: false;
      error: string;
      stdout?: string;
      stderr?: string;
    };

export type MemoryConfig = {
  defaultLimit: string;
  configuredLimit: string;
  effectiveLimit: string;
  wasmHeapBytes?: number;
};

export type SetMemoryResult = {
  success: boolean;
  memoryLimit: string;
  error?: string;
};

export type PlaygroundApi = {
  getStatus(): Promise<PlaygroundStatus>;
  getPhpPlatform(): Promise<PhpPlatform>;
  getPreviewUrl(): Promise<string>;
  getMemoryConfig?(): Promise<MemoryConfig>;
  setMemoryLimit?(limit: string): Promise<SetMemoryResult>;
  setPhpVersion?(version: "8.3" | "8.4"): Promise<{ ok: boolean; version: string; error?: string }>;
  restartPhpWorker?(): Promise<void>;
  list(path: string, context?: FsOperationContext): Promise<FsEntry[]>;
  allFiles(): Promise<string[]>;
  listVendorFrontendFiles?(): Promise<string[]>;
  searchText(
    query: string,
    options?: {
      caseSensitive?: boolean;
      wholeWord?: boolean;
      isRegex?: boolean;
      includeVendor?: boolean;
      targetPath?: string;
    }
  ): Promise<SearchMatch[]>;
  mkdir(path: string, context?: FsOperationContext): Promise<void>;
  deletePath(path: string, context?: FsOperationContext): Promise<void>;
  renamePath(fromPath: string, toPath: string, context?: FsOperationContext): Promise<void>;
  readText(path: string, context?: FsOperationContext): Promise<string>;
  readBinary(path: string, context?: FsOperationContext): Promise<Uint8Array | null>;
  writeText(path: string, text: string, context?: FsOperationContext): Promise<void>;
  writeBinary(path: string, bytes: Uint8Array, context?: FsOperationContext): Promise<void>;
  runPhp(args: string[]): Promise<ArtisanResult>;
  runArtisan(args: string[], options?: { iniSettings?: Record<string, string> }): Promise<ArtisanResult>;
  runComposer(args: string[]): Promise<ArtisanResult>;
  resetComposerLock?(): Promise<void>;
  runTests?(options?: TestRunOptions): Promise<TestExecutionResult>;
  submitTerminalInput(promptId: string, value: any): Promise<void>;
  cancelTerminalInput(promptId?: string): Promise<void>;
  sqliteListTables(): Promise<string[]>;
  sqliteQuery(sql: string, options?: { maxRows?: number }): Promise<SqliteQueryResult>;
  importZip(buffer: ArrayBuffer, options?: { mode?: "merge" | "replace"; persistVendor?: boolean; context?: FsOperationContext; phpVersion?: "8.3" | "8.4" }): Promise<ZipImportResult>;
  stagePreparedWorkspace(buffer: ArrayBuffer, expected: PreparedWorkspace, context: ProjectResumeContext, options?: { allowRecovery?: boolean }): Promise<void>;
  discardPreparedWorkspace(context: ProjectResumeContext): Promise<void>;
  commitPreparedWorkspace(context: ProjectResumeContext, change: Extract<ProjectCheckpointChange, { kind: "add" }>, options?: { allowRecovery?: boolean }): Promise<void>;
  saveDemoBaseline?(projectId?: string): Promise<{ ok: boolean; error?: string }>;
  hasDemoBaseline?(projectId?: string): Promise<boolean>;
  resetDemoFromLocalBaseline?(): Promise<{ ok: boolean; reason?: "missing" | "error"; error?: string }>;
  resetDemoFromPreparedArchive?(buffer: ArrayBuffer, expected: PreparedWorkspace): Promise<void>;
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
  listSnapshots(): Promise<SnapshotMeta[]>;
  saveSnapshot(name: string, options?: { includeVendor?: boolean; manual?: boolean }): Promise<void>;
  loadSnapshot(name: string): Promise<void>;
  deleteSnapshot(name: string): Promise<void>;
  renameSnapshot(oldName: string, newName: string): Promise<void>;
  duplicateSnapshot?(sourceName: string, targetName: string): Promise<void>;
  duplicateProjectCheckpoint(source: { projectId: string; snapshotName: string; sessionId?: string }, change: Extract<ProjectCheckpointChange, { kind: "add" }>): Promise<void>;
  deleteProjectCheckpoints(projectId: string, names: string[]): Promise<void>;
  exportSnapshot(name: string): Promise<ArrayBuffer>;
  setCurrentProject?(projectId: string, snapshotName?: string, sessionId?: string, requireNew?: boolean): Promise<void>;
  getOwnerProjectId?(): Promise<{ projectId: string; sessionId: string }>;
  beginProjectTransition?(): Promise<void>;
  endProjectTransition(context: ProjectResumeContext): Promise<void>;
  reset(options?: { laravelVersion?: "12.x" | "13.x" | string; phpVersion?: "8.3" | "8.4" | string }): Promise<void>;
  getSetupState(): Promise<any | null>;
  saveSetupState(state: any): Promise<void>;
  clearSetupState(): Promise<void>;
  exportZip(options?: { includeVendor?: boolean; includeSensitive?: boolean }): Promise<ArrayBuffer>;
  restoreDependencies?(snapshotName?: string): Promise<{ ok: boolean; error?: string }>;
  saveProjectDependencies?(projectId?: string): Promise<{ ok: boolean; count?: number; error?: string }>;
  persistOverlayNow(context?: FsOperationContext): Promise<OverlayPersistenceResult>;
  request(req: unknown, scope?: string): Promise<unknown>;
  hasCheckpointOwnership(): Promise<boolean>;
  isPhpBusy(): Promise<boolean>;
  ensureAdminerTools?(): Promise<boolean>;
  setSessionCookie?(name: string, value: string): Promise<void>;
  getSessionCookies?(): Promise<Record<string, string>>;
  clearSessionCookies?(): Promise<void>;
  isProjectLoggedOut?(): Promise<boolean>;
  setProjectLoggedOut?(loggedOut: boolean): Promise<void>;
  setNetworkPolicy?(policy: any, projectId?: string): Promise<void>;
  getNetworkPolicy?(): Promise<any>;
  syncSwNetworkPolicy?(swPolicy: any): void;
};

type TrustedWorkspace = TrustedPreviewRevision & { projectId: string; sessionId: string };
let trustedWorkspace: TrustedWorkspace | null = null;

export function bindTrustedPreview(binding: TrustedWorkspace | null): void {
  trustedWorkspace = binding;
}

let apiPromise: Promise<PlaygroundApi> | null = null;
let scopeValue: string | null = null;
let bridgeInstalled = false;
let connectionToken: string | null = null;
let connectedScope: string | null = null;
let connectedControllerScriptUrl: string | null = null;
let lastConnectAttemptAt = 0;
let reconnectTimerId: number | null = null;
let latestSwNetworkPolicy: any = null;

function emitNetworkEvent(entry: any) {
  try {
    window.dispatchEvent(new CustomEvent("lp:network-event", { detail: entry }));
  } catch {
    // ignore
  }
}

function makeToken(): string {
  try {
    return crypto.randomUUID();
  } catch {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
}

function emitLog(entry: LogEntry) {
  try {
    console.log(`[Worker Log] [${entry.level}] ${entry.message}`, entry.data ?? "");
    window.dispatchEvent(new CustomEvent("lp:log", { detail: entry }));
  } catch {
    // ignore
  }
}

function emitStatus(status: PlaygroundStatus) {
  try {
    window.dispatchEvent(new CustomEvent("lp:status", { detail: status }));
  } catch {
    // ignore
  }
}

export function getPlaygroundApi(): Promise<PlaygroundApi> {
  if (!apiPromise) {
    apiPromise = create().catch(error => {
      apiPromise = null;
      throw error;
    });
  }
  return apiPromise;
}

async function create(): Promise<PlaygroundApi> {
  if (!connectionToken) connectionToken = makeToken();

  const resolveServiceWorkerTarget = async (): Promise<ServiceWorker | null> => {
    if (!("serviceWorker" in navigator)) return null;
    if (navigator.serviceWorker.controller) return navigator.serviceWorker.controller;
    try {
      const reg = await navigator.serviceWorker.ready;
      return navigator.serviceWorker.controller ?? reg?.active ?? null;
    } catch {
      return null;
    }
  };

  const connectToServiceWorker = async (options?: { force?: boolean }) => {
    if (!connectionToken) return;
    if (!scopeValue) return;
    if (!("serviceWorker" in navigator)) return;

    const target = await resolveServiceWorkerTarget();
    if (!target) return;

    const force = !!options?.force;
    const scriptUrl = typeof (target as any)?.scriptURL === "string" ? (target as any).scriptURL : "";
    if (!force && connectedScope === scopeValue && connectedControllerScriptUrl && connectedControllerScriptUrl === scriptUrl) return;

    const now = Date.now();
    if (!force && now - lastConnectAttemptAt < 500) return;
    lastConnectAttemptAt = now;
    try {
      target.postMessage({ type: "playground/connect", scope: scopeValue, token: connectionToken });
      if (latestSwNetworkPolicy) {
        target.postMessage({
          type: "playground/config",
          scope: scopeValue,
          networkPolicy: latestSwNetworkPolicy,
        });
      }
    } catch {
      // ignore
    }
  };

  const promptListeners = new Set<(prompt: TerminalPromptEvent) => void>();
  const composerOutputListeners = new Set<(event: ComposerOutputEvent) => void>();
  const worker = new Worker(new URL("./worker-thread.ts", import.meta.url), { type: "module" });
  const api = consumeAPI<PlaygroundApi>(worker as any);
  try {
    // Module failures arrive on the Worker rather than on its RPC channel.
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        worker.removeEventListener("message", onMessage);
        worker.removeEventListener("error", onError);
      };
      const onMessage = (event: MessageEvent) => {
        if (event.data?.type !== "playground/scope") return;
        scopeValue = event.data.scope;
        cleanup();
        resolve();
      };
      const onError = (event: ErrorEvent) => {
        cleanup();
        reject(new Error(event.message || "Could not start the PHP worker. Retry to load it again."));
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", onError);
    });
  } catch (error) {
    worker.terminate();
    throw error;
  }
  worker.addEventListener("message", (event) => {
    const data = event.data as any;
    if (data && data.type === "playground/log" && data.entry) {
      emitLog(data.entry as LogEntry);
      return;
    }
    if (data && data.type === "playground/network-event" && data.entry) {
      emitNetworkEvent(data.entry);
      return;
    }
    if (data && data.type === "playground/status" && data.status) {
      emitStatus(data.status as PlaygroundStatus);
      return;
    }
    if (data && data.type === "playground/init-error") {
      emitLog({
        ts: new Date().toISOString(),
        source: "worker",
        level: "error",
        message: "Worker init failed",
        data: { error: String((data as any).error ?? "") }
      });
      return;
    }
    if (data && data.type === "playground/scope" && typeof data.scope === "string") {
      const previous = scopeValue;
      scopeValue = data.scope;
      if (previous && previous !== scopeValue) {
        const target = navigator.serviceWorker?.controller;
        target?.postMessage({ type: "playground/disconnect", scope: previous, token: connectionToken });
        connectedScope = null;
        latestSwNetworkPolicy = null;
      }
      window.dispatchEvent(new CustomEvent("lp:preview-scope", { detail: data }));
      connectToServiceWorker({ force: true }).catch(() => {});
      return;
    }
    if (data && data.type === "playground/terminal-prompt" && data.prompt) {
      const prompt = data.prompt as TerminalPromptEvent;
      console.log("[Client] Terminal prompt received from worker:", prompt);
      promptListeners.forEach((fn) => {
        try {
          fn(prompt);
        } catch (e) {
          console.error("Error in terminal prompt listener:", e);
        }
      });
      try {
        window.dispatchEvent(new CustomEvent("lp:terminal-prompt", { detail: prompt }));
      } catch {
        // ignore
      }
      return;
    }
    if (data && data.type === "playground/composer-output" && data.data) {
      const output = data.data as ComposerOutputEvent;
      composerOutputListeners.forEach((fn) => {
        try {
          fn(output);
        } catch (e) {
          console.error("Error in composer output listener:", e);
        }
      });
      try {
        window.dispatchEvent(new CustomEvent("lp:composer-output", { detail: output }));
      } catch {
        // ignore
      }
      return;
    }
  });
  (api as any).syncSwNetworkPolicy = (swPolicy: any) => {
    latestSwNetworkPolicy = swPolicy;
    const policyScope = scopeValue;
    const postToTarget = (target: ServiceWorker | null | undefined) => {
      if (!target || policyScope !== scopeValue || latestSwNetworkPolicy !== swPolicy) return;
      try {
        target.postMessage({
          type: "playground/config",
          ...(policyScope ? { scope: policyScope } : {}),
          networkPolicy: swPolicy,
        });
      } catch {
        // ignore
      }
    };
    const ctrl = navigator.serviceWorker?.controller;
    if (ctrl) {
      postToTarget(ctrl);
    } else if ("serviceWorker" in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => postToTarget(navigator.serviceWorker.controller ?? reg?.active))
        .catch(() => {});
    }
  };
  (api as any).onTerminalPrompt = (listener: (prompt: TerminalPromptEvent) => void) => {
    promptListeners.add(listener);
    return () => {
      promptListeners.delete(listener);
    };
  };
  (api as any).onComposerOutput = (listener: (event: ComposerOutputEvent) => void) => {
    composerOutputListeners.add(listener);
    return () => {
      composerOutputListeners.delete(listener);
    };
  };

  // Bridge SW -> PHP Worker request messages.
  // Installed before service worker registration so early lifecycle events are not missed.
  if (!bridgeInstalled && "serviceWorker" in navigator) {
    bridgeInstalled = true;
    navigator.serviceWorker.addEventListener("message", async (event) => {
      const data = event.data as any;
      if (data && data.type === "playground/sw-active") {
        window.dispatchEvent(new CustomEvent("lp:sw-active", { detail: data }));
        connectToServiceWorker().catch(() => {});
        return;
      }
      if (data && data.type === "playground/connected") {
        // Best-effort; SW stores the mapping.
        const scope = typeof data.scope === "string" ? data.scope : "";
        if (scope !== scopeValue) return;
        connectedScope = scope;
        const ctrl = navigator.serviceWorker.controller as any;
        connectedControllerScriptUrl = typeof ctrl?.scriptURL === "string" ? ctrl.scriptURL : connectedControllerScriptUrl;
        return;
      }
      if (data && data.type === "playground/need-connect") {
        const scope = typeof data.scope === "string" ? data.scope : "";
        if (scope && scopeValue && scope === scopeValue) {
          connectToServiceWorker({ force: true }).catch(() => {});
        } else {
          connectToServiceWorker().catch(() => {});
        }
        return;
      }
      if (data && data.type === "playground/log" && data.entry) {
        emitLog(data.entry as LogEntry);
        return;
      }
      if (data && data.type === "playground/network-event" && data.entry) {
        emitNetworkEvent(data.entry);
        return;
      }
      if (!data || data.type !== "playground/request" || !data.requestId || !data.req) return;
      if (!connectionToken || data.token !== connectionToken) return;
      const requestScope = data.scope;
      const target = event.source ?? navigator.serviceWorker.controller;
      const respond = (response: unknown, trustedPreviewRevision?: TrustedPreviewRevision) => {
        target?.postMessage({
          type: "playground/response", requestId: String(data.requestId), scope: requestScope,
          token: connectionToken, response, trustedPreviewRevision,
        });
      };
      const rejectRetiredScope = () => respond({
        httpStatusCode: 409,
        headers: { "content-type": ["text/plain; charset=utf-8"], "cache-control": ["no-store"] },
        bytes: new TextEncoder().encode("This preview belongs to an inactive workspace."),
      });
      if (!scopeValue || requestScope !== scopeValue) {
        rejectRetiredScope();
        return;
      }

      try {
        const started = performance.now();
        const binding = trustedWorkspace;
        let result = await (api as any).request(data.req, requestScope);
        if (requestScope !== scopeValue) {
          rejectRetiredScope();
          return;
        }
        if (result && typeof (result as any).toRawData === "function") {
          result = (result as any).toRawData();
        }
        const elapsed = Math.max(0, Math.round(performance.now() - started));
        try {
          const req = data.req;
          const url = typeof req?.url === "string" ? new URL(req.url) : null;
          const methodLabel = typeof req?.method === "string" ? req.method : "GET";
          const status = typeof result?.httpStatusCode === "number" ? result.httpStatusCode : undefined;
          const bytesLen =
            result?.bytes && typeof result.bytes?.byteLength === "number"
              ? result.bytes.byteLength
              : Array.isArray(result?.bytes)
                ? result.bytes.length
                : undefined;
          const errors = typeof result?.errors === "string" && result.errors.trim().length ? result.errors.trim() : "";
          const level: LogEntry["level"] =
            status && status >= 500 ? "error" : status && status >= 400 ? "warn" : errors ? "warn" : "info";

          emitLog({
            ts: new Date().toISOString(),
            source: "preview",
            level,
            message: `${methodLabel} ${url ? url.pathname + url.search : ""} → ${status ?? "?"} (${elapsed}ms)`,
            data: {
              method: methodLabel,
              url: url?.toString(),
              status,
              ms: elapsed,
              bytes: bytesLen,
              errors: errors ? errors.slice(0, 2000) : undefined
            }
          });

          if (status && status >= 500) {
            let errorBody = "";
            try {
              if (result?.bytes) {
                const u8 = result.bytes instanceof Uint8Array ? result.bytes : new Uint8Array(result.bytes);
                errorBody = new TextDecoder("utf-8", { fatal: false }).decode(u8);
              }
            } catch {}
            try {
              window.dispatchEvent(
                new CustomEvent("lp:preview-error", {
                  detail: {
                    status,
                    url: url?.toString(),
                    body: errorBody,
                    errors: errors || undefined
                  }
                })
              );
            } catch {}
          } else if (status && status < 400) {
            try {
              window.dispatchEvent(
                new CustomEvent("lp:preview-success", {
                  detail: {
                    status,
                    url: url?.toString()
                  }
                })
              );
            } catch {}
          }
        } catch {
          // ignore
        }
        const owner = binding && binding === trustedWorkspace
          ? await (api as PlaygroundApi).getOwnerProjectId?.().catch(() => null)
          : null;
        const trustedPreviewRevision = binding === trustedWorkspace &&
          owner && binding && owner.projectId === binding.projectId && owner.sessionId === binding.sessionId
          ? {
              owner: binding.owner,
              repo: binding.repo,
              commitSha: binding.commitSha,
              ...(binding.verifiedReleaseKey ? { verifiedReleaseKey: binding.verifiedReleaseKey } : {}),
            }
          : undefined;
        if (requestScope === scopeValue) respond(result, trustedPreviewRevision);
        else rejectRetiredScope();
      } catch (e) {
        if (requestScope !== scopeValue) {
          rejectRetiredScope();
          return;
        }
        const msg = String(e);
        try {
          window.dispatchEvent(
            new CustomEvent("lp:preview-error", {
              detail: {
                status: 500,
                url: typeof data.req?.url === "string" ? data.req.url : undefined,
                body: msg,
                errors: msg
              }
            })
          );
        } catch {}
        const hint =
          msg.includes("function signature mismatch")
            ? [
                msg,
                "",
                "[hint] This usually means your installed @php-wasm packages are out of sync.",
                "Fix:",
                "1) Stop dev server",
                "2) corepack pnpm install --no-frozen-lockfile",
                "3) Delete Vite cache: rm -rf node_modules/.vite",
                "4) Reload the app (or click Clear Data on the error screen)"
              ].join("\n")
            : msg;
        emitLog({
          ts: new Date().toISOString(),
          source: "preview",
          level: "error",
          message: `request handler crashed: ${msg}`,
          data: { error: msg }
        });
        respond({
          httpStatusCode: 500,
          headers: { "content-type": ["text/plain; charset=utf-8"] },
          bytes: new TextEncoder().encode(hint),
        });
      }
    });
  }

  // Service worker register (manual; no workbox-window).
  if ("serviceWorker" in navigator) {
    const swUrl = import.meta.env.DEV ? "/sw-dev.js" : "/sw.js";
    try {
      const sendPing = async () => {
        try {
          if (!("serviceWorker" in navigator)) return;
          const ctrl = navigator.serviceWorker.controller;
          if (ctrl) {
            ctrl.postMessage({ type: "playground/ping" });
            return;
          }
          const reg = await navigator.serviceWorker.ready.catch(() => null);
          const target = navigator.serviceWorker.controller ?? reg?.active;
          target?.postMessage({ type: "playground/ping" });
        } catch {
          // ignore
        }
      };

      // Set up controllerchange listener BEFORE register so early claims on first load are never missed
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        connectedScope = null;
        connectedControllerScriptUrl = null;
        sendPing();
        connectToServiceWorker({ force: true }).catch(() => {});
        try {
          const scriptURL = navigator.serviceWorker.controller?.scriptURL ?? "";
          window.dispatchEvent(
            new CustomEvent("lp:sw-active", {
              detail: { scriptURL: scriptURL || "active" }
            })
          );
        } catch {
          // ignore
        }
      });

      // Dev safety: unregister any old SWs controlling "/" before registering ours.
      if (import.meta.env.DEV) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(
          regs.map(async (r) => {
            const scope = r.scope ?? "";
            const script =
              (r.active as any)?.scriptURL ??
              (r.installing as any)?.scriptURL ??
              (r.waiting as any)?.scriptURL ??
              "";
            if (scope === `${location.origin}/` && !String(script).endsWith("/sw-dev.js")) {
              await r.unregister();
            }
          })
        );
      }

      const register = async () => {
        const reg = await navigator.serviceWorker.register(swUrl, { type: "module", scope: "/" });
        // Best effort update.
        reg.update().catch(() => {});
        return reg;
      };

      try {
        await register();
      } catch (e) {
        if (import.meta.env.DEV) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(
            regs.map(async (r) => {
              // Unregister anything controlling "/" that's not our dev SW.
              const scope = r.scope ?? "";
              const script = (r.active as any)?.scriptURL ?? (r.installing as any)?.scriptURL ?? (r.waiting as any)?.scriptURL ?? "";
              if (scope === `${location.origin}/` && !script.endsWith("/sw-dev.js")) {
                await r.unregister();
              }
            })
          );
          await register();
        } else {
          throw e;
        }
      }

      // Smooth initial controller handoff without browser reload:
      // If controller is not yet active, await controllerchange or readiness
      if (!navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const onCtrl = () => {
              navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
              resolve();
            };
            navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
          }),
          navigator.serviceWorker.ready.then(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 1500))
        ]);
      }

      sendPing();
      connectToServiceWorker({ force: true }).catch(() => {});

      // SW can be terminated/restarted by the browser. Keep the scope connection warm so
      // preview requests don't intermittently 503 with "runtime not connected".
      if (reconnectTimerId === null) {
        reconnectTimerId = window.setInterval(() => {
          connectToServiceWorker().catch(() => {});
        }, 4_000);
      }
    } catch (swErr) {
      console.warn("[Playground] Service Worker registration failed:", swErr);
    }
  }

  return api as unknown as PlaygroundApi;
}

export function onTerminalPrompt(listener: (prompt: TerminalPromptEvent) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail) listener(detail);
  };
  window.addEventListener("lp:terminal-prompt", handler);
  return () => window.removeEventListener("lp:terminal-prompt", handler);
}

export interface ComposerOutputEvent {
  stream: "stdout" | "stderr";
  chunk: string;
  timestamp: number;
}

export function onComposerOutput(listener: (event: ComposerOutputEvent) => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (e: Event) => {
    const detail = (e as CustomEvent).detail;
    if (detail) listener(detail);
  };
  window.addEventListener("lp:composer-output", handler);
  return () => window.removeEventListener("lp:composer-output", handler);
}

