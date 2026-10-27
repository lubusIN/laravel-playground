import Editor from "@monaco-editor/react";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  getPlaygroundApi,
  type PhpPlatform,
  type PlaygroundApi,
  type PlaygroundStatus,
  type SearchMatch,
  type SnapshotMeta,
  onComposerOutput,
} from "../php/client";
import { FileExplorer } from "./components/FileExplorer";
import { ImportZipModal } from "./components/ImportZipModal";
import { LogsPanel } from "./components/LogsPanel";
import { ChangesModal } from "./components/ChangesModal";
import { DiffModal } from "./components/DiffModal";
import { SnapshotsModal } from "./components/SnapshotsModal";
import { RemoteToolingModal } from "./components/RemoteToolingModal";
import { BlueprintModal } from "./components/BlueprintModal";
import { EmailModal } from "./components/EmailModal";
import { SiteSettingsModal } from "./components/SiteSettingsModal";
import { ExportModal } from "./components/ExportModal";
import {
  ComposerPackagesModal,
  type ComposerPackage,
  type ComposerPreflight,
  type ComposerSearchResult
} from "./components/ComposerPackagesModal";
import { ComposerInstallModal } from "./components/ComposerInstallModal";
import {
  type ComposerOperationState,
  type ComposerOperationType,
  parseComposerStage,
  parseLockOperations,
  parseCurrentAction,
  diagnoseComposerError,
} from "./composer/composer-output-parser";
import { Terminal } from "./components/Terminal";
import { DbPanel } from "./components/DbPanel";
import {
  FloatingDock,
  type FloatingPanelKind
} from "./components/floating/FloatingDock";
import { FloatingTerminalCard } from "./components/floating/FloatingTerminalCard";
import { FloatingSiteSettingsCard } from "./components/floating/FloatingSiteSettingsCard";
import { FloatingLogsCard } from "./components/floating/FloatingLogsCard";
import { FloatingDatabaseCard } from "./components/floating/FloatingDatabaseCard";
import { installLaravelMonacoProviders, type LaravelIndex } from "./monaco/laravelIntellisense";
import { installTailwindMonacoProviders } from "./monaco/tailwindIntellisense";
import type { RemoteToolingConfig, ToolingCacheStats } from "./remoteTooling/types";
import { loadRemoteToolingConfig, saveRemoteToolingConfig } from "./remoteTooling/storage";
import {
  cancelToolingJob,
  createToolingJob,
  downloadToolingArtifact,
  streamToolingJob,
  ToolingRequestError,
  type ToolingJobEvent,
  type ToolingJobKind,
  type ToolingJobView
} from "./remoteTooling/jobs";
import { nodeRuntime, ProjectSyncService } from "../node";

function languageForPath(path: string): string {
  if (path.endsWith(".blade.php")) return "html";
  if (path.endsWith(".php")) return "php";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".ts") || path.endsWith(".tsx")) return "typescript";
  if (path.endsWith(".css")) return "css";
  return "plaintext";
}

export function App() {
  const [api, setApi] = useState<PlaygroundApi | null>(null);
  const [status, setStatus] = useState<PlaygroundStatus | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string>("/");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(220);
  const [bottomTab, setBottomTab] = useState<"terminal" | "logs" | "db">("terminal");
  const [logs, setLogs] = useState<Array<import("../php/client").LogEntry>>([]);
  const [logsErrorsOnly, setLogsErrorsOnly] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [snapshotsLoading, setSnapshotsLoading] = useState(false);
  const [snapshots, setSnapshots] = useState<SnapshotMeta[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [changesOpen, setChangesOpen] = useState(false);
  const [changesLoading, setChangesLoading] = useState(false);
  const [changesBusy, setChangesBusy] = useState(false);
  const [changesError, setChangesError] = useState<string | null>(null);
  const [changes, setChanges] = useState<null | { baselineReady: boolean; added: string[]; modified: string[]; deleted: string[] }>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [diffError, setDiffError] = useState<string | null>(null);
  const [diffNote, setDiffNote] = useState<string | undefined>(undefined);
  const [diffPath, setDiffPath] = useState<string>("");
  const [diffBaseline, setDiffBaseline] = useState<string | null>(null);
  const [diffCurrent, setDiffCurrent] = useState<string | null>(null);
  const [bootVisible, setBootVisible] = useState(false);
  const [installBusy, setInstallBusy] = useState(false);
  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [remoteToolingOpen, setRemoteToolingOpen] = useState(false);
  const [remoteToolingBusy, setRemoteToolingBusy] = useState(false);
  const [remoteToolingError, setRemoteToolingError] = useState<string | null>(null);
  const [remoteToolingNotice, setRemoteToolingNotice] = useState<string | null>(null);
  const [remoteToolingConnected, setRemoteToolingConnected] = useState(false);
  const [toolingCache, setToolingCache] = useState<ToolingCacheStats | null>(null);
  const [toolingCacheBusy, setToolingCacheBusy] = useState(false);
  const [remoteToolingConfig, setRemoteToolingConfig] = useState<RemoteToolingConfig>(() => loadRemoteToolingConfig());
  const remoteToolingSessionRef = useRef<{ origin: string; token: string } | null>(null);
  const [composerPackagesOpen, setComposerPackagesOpen] = useState(false);
  const [composerPackagesLoading, setComposerPackagesLoading] = useState(false);
  const [composerPackagesBusy, setComposerPackagesBusy] = useState(false);
  const [composerPackagesError, setComposerPackagesError] = useState<string | null>(null);
  const [composerPackagesNotice, setComposerPackagesNotice] = useState<string | null>(null);
  const [composerPackages, setComposerPackages] = useState<ComposerPackage[]>([]);
  const [composerSearchResults, setComposerSearchResults] = useState<ComposerSearchResult[]>([]);
  const [composerPreflight, setComposerPreflight] = useState<ComposerPreflight | null>(null);
  const [activeComposerOp, setActiveComposerOp] = useState<ComposerOperationState | null>(null);
  const [composerInstallModalOpen, setComposerInstallModalOpen] = useState(false);
  const [composerInitialTab, setComposerInitialTab] = useState<"installed" | "search">("installed");
  const [toolingJob, setToolingJob] = useState<ToolingJobView | null>(null);
  const activeToolingJobRef = useRef<{ base: URL; token: string; id: string; kind: ToolingJobKind } | null>(null);

  useEffect(() => {
    const cleanup = onComposerOutput((event) => {
      setActiveComposerOp((prev) => {
        if (!prev || prev.status !== "running") return prev;

        const newLogs = [...prev.logs, event.chunk];
        const combinedLogs = newLogs.join("\n");
        const nextStage = parseComposerStage(combinedLogs, prev.stage);
        const lockOps = parseLockOperations(combinedLogs) || prev.lockOperations;
        const currentAction = parseCurrentAction(combinedLogs) || prev.currentAction;

        let stageMsg = prev.stageMessage;
        if (nextStage === "preparing") stageMsg = "Preparing package requirements…";
        else if (nextStage === "resolving") stageMsg = "Resolving dependencies from Packagist…";
        else if (nextStage === "downloading") stageMsg = "Downloading package archives…";
        else if (nextStage === "installing") stageMsg = "Installing packages to vendor…";
        else if (nextStage === "generating") stageMsg = "Generating optimized autoload files…";

        return {
          ...prev,
          logs: newLogs,
          stage: nextStage,
          stageMessage: stageMsg,
          lockOperations: lockOps,
          currentAction,
        };
      });
    });
    return cleanup;
  }, []);

  const [phpPlatform, setPhpPlatform] = useState<PhpPlatform | null>(null);
  const [blueprintOpen, setBlueprintOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);
  const [siteSettingsOpen, setSiteSettingsOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"saved" | "saving" | "unsaved">("saved");
  const autoSaveTimerRef = useRef<number | null>(null);
  const [activeFloatingPanel, setActiveFloatingPanel] = useState<FloatingPanelKind>(null);

  const [selectedPath, setSelectedPath] = useState<string>("/workspace/routes/web.php");
  const [text, setText] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [buildState, setBuildState] = useState<"ready" | "installing" | "building" | "completed" | "failed">("ready");
  const [buildError, setBuildError] = useState<string | null>(null);
  const [openFiles, setOpenFiles] = useState<string[]>(["/workspace/routes/web.php"]);
  const [fileBuffers, setFileBuffers] = useState<Record<string, { text: string; dirty: boolean }>>({});
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState("");
  const [filesIndex, setFilesIndex] = useState<string[] | null>(null);
  const [quickOpenSelected, setQuickOpenSelected] = useState(0);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<SearchMatch[] | null>(null);
  const [searchSelected, setSearchSelected] = useState(0);
  const [iframeKey, setIframeKey] = useState<number>(0);
  const [explorerKey, setExplorerKey] = useState<number>(0);
  const [loadingFile, setLoadingFile] = useState(false);
  const [view, setView] = useState<"preview" | "code" | "split">("preview");
  const [swPingUrl, setSwPingUrl] = useState<string>("");
  const [filesOpen, setFilesOpen] = useState<boolean>(false);

  const editorRef = useRef<any>(null);
  const monacoRef = useRef<any>(null);
  const monacoDisposeRef = useRef<null | (() => void)>(null);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const laravelIndexRef = useRef<LaravelIndex>({
    views: [],
    routeNames: [],
    envKeys: [],
    configKeys: [],
    classes: []
  });
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const quickOpenRef = useRef<HTMLInputElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const previewReloadTimer = useRef<number | null>(null);
  const searchTimer = useRef<number | null>(null);

  const previewBase = useRef<string>("");
  const previewBasePath = useRef<string>("");

  function emitUiLog(level: "info" | "warn" | "error", message: string, data?: Record<string, unknown>) {
    setLogs((prev) => {
      const next = [
        ...prev,
        {
          ts: new Date().toISOString(),
          source: "worker" as const,
          level,
          message,
          data: data ?? undefined
        }
      ];
      return next.length > 300 ? next.slice(next.length - 300) : next;
    });
  }

  function applyToolingJobEvent(event: ToolingJobEvent) {
    setToolingJob((current) => {
      if (!current) return current;
      if (event.type === "log") {
        const prefix = event.stream === "stderr" ? "[stderr] " : "";
        const logs = `${current.logs}${prefix}${event.chunk ?? ""}`;
        return { ...current, updatedAt: event.at, logs: logs.slice(-200_000) };
      }
      return {
        ...current,
        status: event.status ?? current.status,
        phase: event.phase ?? current.phase,
        message: event.message ?? current.message,
        progress: event.progress ?? current.progress,
        updatedAt: event.at,
        error: event.error === undefined ? current.error : event.error,
        artifactReady: event.type === "done" && event.status === "succeeded" ? true : current.artifactReady
      };
    });
  }

  async function executeToolingJob(
    kind: ToolingJobKind,
    base: URL,
    token: string,
    workspaceZip: ArrayBuffer,
    headers: Record<string, string> = {}
  ): Promise<ArrayBuffer> {
    if (activeToolingJobRef.current) throw new Error("Another tooling job is already running.");
    const now = new Date().toISOString();
    activeToolingJobRef.current = { base, token, id: "", kind };
    setToolingJob({
      id: "",
      kind,
      status: "queued",
      phase: "uploading",
      message: "Uploading workspace",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      error: null,
      artifactReady: false,
      logs: ""
    });

    try {
      const job = await createToolingJob(base, token, kind, workspaceZip, headers);
      activeToolingJobRef.current = { base, token, id: job.id, kind };
      setToolingJob({ ...job, logs: "" });
      let completed: ToolingJobEvent | null = null;
      let lastSequence = 0;
      for (let attempt = 0; attempt < 3 && !completed; attempt += 1) {
        try {
          completed = await streamToolingJob(base, token, job.id, (event) => {
            if (event.seq <= lastSequence) return;
            lastSequence = event.seq;
            applyToolingJobEvent(event);
          });
        } catch (error) {
          if (error instanceof ToolingRequestError && error.status === 401) throw error;
          if (attempt === 2) throw error;
          await new Promise((resolve) => window.setTimeout(resolve, 500 * (attempt + 1)));
        }
      }
      if (!completed) throw new Error("Tooling job did not complete.");
      if (completed.status !== "succeeded") {
        throw new Error(completed.status === "cancelled" ? "Job cancelled" : completed.error || completed.message || "Tooling job failed");
      }
      return await downloadToolingArtifact(base, token, job.id);
    } catch (error) {
      if (error instanceof ToolingRequestError && error.status === 401) {
        remoteToolingSessionRef.current = null;
        setRemoteToolingConnected(false);
      }
      setToolingJob((current) => current && (current.status === "queued" || current.status === "running")
        ? {
            ...current,
            status: error instanceof Error && error.message === "Job cancelled" ? "cancelled" : "failed",
            phase: error instanceof Error && error.message === "Job cancelled" ? "cancelled" : "failed",
            message: error instanceof Error ? error.message : String(error),
            error: error instanceof Error && error.message === "Job cancelled" ? null : error instanceof Error ? error.message : String(error),
            updatedAt: new Date().toISOString()
          }
        : current);
      throw error;
    } finally {
      activeToolingJobRef.current = null;
    }
  }

  async function cancelActiveToolingJob() {
    const active = activeToolingJobRef.current;
    if (!active?.id) return;
    setToolingJob((current) => current ? { ...current, phase: "cancelling", message: "Stopping the active process" } : current);
    try {
      await cancelToolingJob(active.base, active.token, active.id);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (active.kind === "composer") setComposerPackagesError(message);
      else setRemoteToolingError(message);
    }
  }

  function syncPreviewOutboundAllowlist(cfg: RemoteToolingConfig) {
    const allowed: string[] = [];
    if (cfg.allowPreviewOutbound) {
      try {
        const origin = new URL(cfg.url).origin;
        if (origin && origin !== "null") allowed.push(origin);
      } catch {
        // ignore
      }
    }
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: "playground/config", previewOutboundAllowlist: allowed });
    } catch {
      // ignore
    }
  }

  async function clearPlaygroundData() {
    try {
      await new Promise<void>((resolve) => {
        const req = indexedDB.deleteDatabase("laravel-playground");
        req.onsuccess = () => resolve();
        req.onerror = () => resolve();
        req.onblocked = () => resolve();
      });
    } catch {
      // ignore
    }

    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore
    }

    try {
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
    } catch {
      // ignore
    }

    window.location.reload();
  }

  function setPreviewBase(url: string) {
    previewBase.current = url.replace(/\/+$/, "");
    try {
      previewBasePath.current = new URL(url).pathname.replace(/\/+$/, "");
    } catch {
      previewBasePath.current = "";
    }
  }

  function toPreviewHref(input: string): string | null {
    if (!previewUrl) return null;
    const raw = input.trim();
    const basePath =
      previewBasePath.current ||
      (previewBase.current
        ? (() => {
            try {
              return new URL(previewBase.current, window.location.origin).pathname.replace(/\/+$/, "");
            } catch {
              return "";
            }
          })()
        : "");
    const base = basePath || previewBase.current;
    if (!base) return previewUrl;

    if (!raw) return `${base}/`;

    // Allow pasting a full URL; normalize to a relative path.
    if (/^https?:\/\//i.test(raw)) {
      try {
        const u = new URL(raw);
        if (u.origin === window.location.origin) {
          const path = u.pathname + u.search + u.hash;
          return `${base}${path.startsWith("/") ? "" : "/"}${path}`;
        }
      } catch {
        // ignore
      }
    }

    const normalized = raw.startsWith("/") ? raw : `/${raw}`;
    return `${base}${normalized}`;
  }

  function schedulePreviewReload() {
    if (previewReloadTimer.current !== null) {
      window.clearTimeout(previewReloadTimer.current);
      previewReloadTimer.current = null;
    }
    previewReloadTimer.current = window.setTimeout(() => {
      previewReloadTimer.current = null;
      setPreviewError(null);
      setIframeKey((k) => k + 1);
    }, 250);
  }

  function detectPreviewError() {
    try {
      const doc = iframeRef.current?.contentDocument;
      if (!doc) {
        setPreviewError(null);
        return;
      }
      const text = (doc.body?.innerText || doc.documentElement?.innerText || "").trim();
      if (!text) {
        setPreviewError(null);
        return;
      }

      const looksLikeError =
        /composer detected issues/i.test(text) ||
        /fatal error/i.test(text) ||
        /uncaught/i.test(text) ||
        /stack trace/i.test(text) ||
        /whoops/i.test(text) ||
        /illuminate\\|symfony\\component\\errorhandler/i.test(text) ||
        /exception/i.test(text);

      if (!looksLikeError) {
        setPreviewError(null);
        return;
      }

      const clipped = text.length > 20000 ? text.slice(0, 20000) + "\n\n…(truncated)" : text;
      setPreviewError(clipped);
    } catch {
      setPreviewError(null);
    }
  }

  async function bootstrap() {
    setBootError(null);
    try {
      const a = await getPlaygroundApi();
      setApi(() => a);
      (window as any).__lpApi = a;
      const p = await a.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);

      a.getPhpPlatform().then(setPhpPlatform).catch(() => {});
      await loadFile(a, selectedPath);
    } catch (e) {
      setBootError(e instanceof Error ? e.message : String(e));
    }
  }

  async function loadFile(
    a: PlaygroundApi,
    path: string,
    options?: { discardCurrentBuffer?: boolean; setAsOnlyTab?: boolean }
  ) {
    setLoadingFile(true);
    try {
      if (!options?.discardCurrentBuffer) {
        // Persist current buffer before switching.
        setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text, dirty } }));
      }

      if (options?.setAsOnlyTab) setOpenFiles([path]);
      else setOpenFiles((prev) => (prev.includes(path) ? prev : [...prev, path]));
      const t = await a.readText(path);
      setSelectedPath(path);
      setText(t);
      setDirty(false);
      if (options?.setAsOnlyTab) setFileBuffers({ [path]: { text: t, dirty: false } });
      else setFileBuffers((prev) => ({ ...prev, [path]: { text: t, dirty: false } }));
    } catch {
      // Default to public/index.php if the requested file doesn't exist yet.
      const fallback = "/workspace/public/index.php";
      try {
        const t2 = await a.readText(fallback);
        if (options?.setAsOnlyTab) setOpenFiles([fallback]);
        else setOpenFiles((prev) => (prev.includes(fallback) ? prev : [...prev, fallback]));
        setSelectedPath(fallback);
        setText(t2);
        setDirty(false);
        if (options?.setAsOnlyTab) setFileBuffers({ [fallback]: { text: t2, dirty: false } });
        else setFileBuffers((prev) => ({ ...prev, [fallback]: { text: t2, dirty: false } }));
      } catch {
        // ignore
      }
    } finally {
      setLoadingFile(false);
    }
  }

  async function saveFile() {
    if (!api) return;
    setAutoSaveStatus("saving");
    try {
      await api.writeText(selectedPath, text);
      setDirty(false);
      setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text, dirty: false } }));
      schedulePreviewReload();
      setAutoSaveStatus("saved");
    } catch {
      setAutoSaveStatus("unsaved");
    }

    // Best-effort: keep IntelliSense hints up-to-date for common Laravel files.
    try {
      if (selectedPath === "/workspace/routes/web.php") {
        laravelIndexRef.current = { ...laravelIndexRef.current, routeNames: extractRouteNames(text) };
      } else if (selectedPath === "/workspace/.env") {
        laravelIndexRef.current = { ...laravelIndexRef.current, envKeys: extractEnvKeys(text) };
      } else if (selectedPath.startsWith("/workspace/config/") && selectedPath.endsWith(".php")) {
        const file = selectedPath.split("/").pop()!.replace(/\.php$/, "");
        const nextKeys = extractConfigKeysFromFile(file, text);
        const keepOther = laravelIndexRef.current.configKeys.filter((k) => !k.startsWith(file + "."));
        laravelIndexRef.current = { ...laravelIndexRef.current, configKeys: [...keepOther, ...nextKeys] };
      }
    } catch {
      // ignore
    }
  }

  async function handleBuildAssets() {
    if (!api) return;
    if (buildState === "building" || buildState === "installing") return;

    setBuildError(null);
    setBuildState("building");

    try {
      if (dirty) {
        await saveFile();
      }

      // Check if node_modules exists to indicate installing state
      const fs = nodeRuntime.isReady() ? nodeRuntime.getFs() : null;
      const hasModules = fs ? await fs.exists("/project/node_modules").catch(() => false) : false;
      if (!hasModules) {
        setBuildState("installing");
      }

      const syncService = new ProjectSyncService(api, nodeRuntime);
      const result = await syncService.build({
        onOutput: (chunk) => {
          window.dispatchEvent(new CustomEvent("lp:node-output", { detail: { chunk } }));
        },
      });

      if (result.success) {
        setBuildState("completed");
        schedulePreviewReload();
        setTimeout(() => setBuildState("ready"), 3500);
      } else {
        setBuildState("failed");
        setBuildError(result.error || "Build failed");
        setTimeout(() => setBuildState("ready"), 6000);
      }
    } catch (err: any) {
      setBuildState("failed");
      setBuildError(err?.message || String(err));
      setTimeout(() => setBuildState("ready"), 6000);
    }
  }

  useEffect(() => {
    if (!dirty) {
      setAutoSaveStatus("saved");
      return;
    }
    setAutoSaveStatus("unsaved");
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = window.setTimeout(async () => {
      setAutoSaveStatus("saving");
      try {
        await saveFile();
      } catch {
        setAutoSaveStatus("unsaved");
      }
    }, 1200);

    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, text, selectedPath]);

  async function exportCleanZip() {
    if (!api) return;
    try {
      const buf = await api.exportZip({ includeVendor: false });
      const blob = new Blob([buf], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `laravel-playground-clean-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Failed to export clean ZIP: " + (e instanceof Error ? e.message : String(e)));
    }
  }

  async function openFile(path: string) {
    if (!api) return;
    if (view === "preview") setView("split");
    // If we have a buffer for it, use it immediately (no async flicker).
    const cached = fileBuffers[path];
    if (cached) {
      setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text, dirty } }));
      setOpenFiles((prev) => (prev.includes(path) ? prev : [...prev, path]));
      setSelectedPath(path);
      setText(cached.text);
      setDirty(cached.dirty);
      return;
    }
    await loadFile(api, path);
  }

  function jumpToMatch(match: SearchMatch) {
    openFile(match.path)
      .then(() => {
        window.setTimeout(() => {
          const editor = editorRef.current;
          if (!editor) return;
          const length = Math.max(1, searchQuery.trim().length);
          editor.setPosition({ lineNumber: match.line, column: match.column });
          editor.revealPositionInCenter({ lineNumber: match.line, column: match.column });
          editor.setSelection({
            startLineNumber: match.line,
            startColumn: match.column,
            endLineNumber: match.line,
            endColumn: match.column + length
          });
          editor.focus();
        }, 0);
      })
      .catch(() => {});
  }

  async function closeTab(path: string) {
    setOpenFiles((prev) => {
      const next = prev.filter((p) => p !== path);
      return next.length ? next : prev;
    });
    setFileBuffers((prev) => {
      const { [path]: _removed, ...rest } = prev;
      return rest;
    });
    if (path === selectedPath) {
      const idx = openFiles.indexOf(path);
      const fallback = openFiles[idx - 1] ?? openFiles[idx + 1] ?? "/workspace/routes/web.php";
      if (fallback && fallback !== path) openFile(fallback).catch(() => {});
    }
  }

  async function renameOpenFile(fromPath: string, toPath: string) {
    if (!api) return;
    if (fromPath === selectedPath && dirty) {
      const ok = confirm("This file has unsaved changes. Save before renaming?");
      if (ok) {
        await api.writeText(selectedPath, text);
        setDirty(false);
      }
    }
    await api.renamePath(fromPath, toPath);
    setOpenFiles((prev) => prev.map((p) => (p === fromPath ? toPath : p)));
    setFileBuffers((prev) => {
      const buf = prev[fromPath] ?? (fromPath === selectedPath ? { text, dirty } : undefined);
      const { [fromPath]: _removed, ...rest } = prev;
      return buf ? { ...rest, [toPath]: buf } : rest;
    });
    if (selectedPath === fromPath) {
      setSelectedPath(toPath);
    }
    setExplorerKey((k) => k + 1);
  }

  async function deleteOpenPath(path: string) {
    if (!api) return;
    if (path === selectedPath && dirty) {
      const ok = confirm("This file has unsaved changes. Delete anyway?");
      if (!ok) return;
    }
    await api.deletePath(path);
    setOpenFiles((prev) => prev.filter((p) => p !== path));
    setFileBuffers((prev) => {
      const { [path]: _removed, ...rest } = prev;
      return rest;
    });
    if (selectedPath === path) {
      const remaining = openFiles.filter((p) => p !== path);
      const next = remaining[remaining.length - 1] ?? "/workspace/routes/web.php";
      openFile(next).catch(() => {});
    }
    setExplorerKey((k) => k + 1);
  }

  async function reset() {
    if (!api) return;
    const installing = !!status && !status.installedLaravel && status.rootfsZipAvailable;
    const msg = installing
      ? "Install base image? This will reset the playground (clears filesystem + DB)."
      : "Reset playground? This clears filesystem + DB.";
    if (!confirm(msg)) return;
    await api.reset();
    nodeRuntime.cleanProject().catch(() => {});
    const s = await api.getStatus();
    setStatus(s);
    const p = await api.getPreviewUrl();
    setPreviewBase(p);
    setPreviewUrl(p);
    setPreviewPath("/");
    setQuickOpenOpen(false);
    setFilesIndex(null);
    setIframeKey((k) => k + 1);
    setExplorerKey((k) => k + 1);
    setSearchResults(null);
    await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
  }

  async function installBaseImage() {
    if (!api) return;
    if (installBusy) return;
    setInstallBusy(true);
    try {
      await api.reset();
      nodeRuntime.cleanProject().catch(() => {});
      const s = await api.getStatus();
      setStatus(s);
      const p = await api.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);
      setPreviewPath("/");
      setQuickOpenOpen(false);
      setFilesIndex(null);
      setIframeKey((k) => k + 1);
      setExplorerKey((k) => k + 1);
      setSearchResults(null);
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
    } finally {
      setInstallBusy(false);
    }
  }

  async function exportZip() {
    if (!api) return;
    const buffer = await api.exportZip();
    const blob = new Blob([buffer], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "laravel-playground-workspace.zip";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importZip(file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) {
    if (!api) return;
    setImportError(null);
    setImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      await api.importZip(buffer, { mode: options.mode, persistVendor: options.persistVendor });

      setStatus(await api.getStatus());
      setPreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      schedulePreviewReload();

      if (options.mode === "replace") {
        setDirty(false);
        await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
      } else {
        await loadFile(api, "/workspace/routes/web.php");
      }
      setImportOpen(false);
    } catch (e) {
      setImportError(e instanceof Error ? e.message : String(e));
    } finally {
      setImportBusy(false);
    }
  }

  function saveRemoteTooling(next: RemoteToolingConfig) {
    const previousOrigin = (() => {
      try {
        return remoteToolingConfig.url ? new URL(remoteToolingConfig.url).origin : "";
      } catch {
        return "";
      }
    })();
    const nextOrigin = (() => {
      try {
        return next.url ? new URL(next.url).origin : "";
      } catch {
        return "";
      }
    })();
    if (previousOrigin !== nextOrigin) {
      remoteToolingSessionRef.current = null;
      setRemoteToolingConnected(false);
      setToolingCache(null);
    }
    setRemoteToolingConfig(next);
    saveRemoteToolingConfig(next);
    syncPreviewOutboundAllowlist(next);
    setRemoteToolingNotice(null);
    emitUiLog("info", "Local companion settings saved", {
      toolingOrigin: (() => {
        try {
          return next.url ? new URL(next.url).origin : "";
        } catch {
          return "";
        }
      })(),
      allowPreviewOutbound: next.allowPreviewOutbound
    });
  }

  async function connectLocalCompanion(
    next: RemoteToolingConfig,
    options: { force?: boolean } = {}
  ): Promise<{ base: URL; token: string }> {
    const base = new URL(next.url);
    const existing = remoteToolingSessionRef.current;
    if (!options.force && existing?.origin === base.origin) return { base, token: existing.token };
    if (!next.token.trim()) throw new Error("Enter the pairing code shown by the local companion.");

    const pairUrl = new URL("/v1/pair", base).toString();
    const pairResponse = await fetch(pairUrl, {
      method: "POST",
      headers: { Authorization: `Bearer ${next.token.trim()}` }
    });
    if (!pairResponse.ok) {
      const body = (await pairResponse.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error || `Pairing failed (${pairResponse.status})`);
    }
    const body = (await pairResponse.json()) as { token?: string };
    if (!body.token) throw new Error("Companion returned an invalid pairing response.");
    remoteToolingSessionRef.current = { origin: base.origin, token: body.token };
    setRemoteToolingConnected(true);
    return { base, token: body.token };
  }

  async function testRemoteTooling(next: RemoteToolingConfig) {
    setRemoteToolingError(null);
    setRemoteToolingNotice(null);
    setRemoteToolingBusy(true);
    try {
      saveRemoteTooling(next);
      const { base, token } = await connectLocalCompanion(next, { force: true });
      const healthUrl = new URL("/v1/health", base).toString();
      const res = await fetch(healthUrl, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Health check failed (${res.status})`);
      }
      const body = (await res.json().catch(() => null)) as any;
      setToolingCache(body?.cache ?? null);
      setRemoteToolingNotice(`Connected: ${base.origin}${body?.version ? ` (v${body.version})` : ""}`);
      emitUiLog("info", "Local companion is connected", { url: base.origin, version: body?.version });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setRemoteToolingError(msg);
      setRemoteToolingConnected(false);
      remoteToolingSessionRef.current = null;
      emitUiLog("error", "Local companion connection failed", { error: msg });
    } finally {
      setRemoteToolingBusy(false);
    }
  }

  async function remoteBuild(next: RemoteToolingConfig) {
    if (!api) return;
    setRemoteToolingError(null);
    setRemoteToolingNotice(null);
    setRemoteToolingBusy(true);
    try {
      saveRemoteTooling(next);
      const { base, token } = await connectLocalCompanion(next);

      emitUiLog("info", "Local build: exporting workspace zip…");
      const workspaceZip = await api.exportZip({ includeVendor: false });
      emitUiLog("info", "Local build: sending workspace…", { bytes: workspaceZip.byteLength });
      const artifact = await executeToolingJob("build", base, token, workspaceZip);
      emitUiLog("info", "Local build: applying artifacts…", { bytes: artifact.byteLength });
      await api.importZip(artifact, { mode: "merge", persistVendor: true });

      setStatus(await api.getStatus());
      setPreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      schedulePreviewReload();

      setRemoteToolingNotice(`Build applied from ${base.origin}`);
      emitUiLog("info", "Local build applied", { toolingOrigin: base.origin });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg === "Job cancelled") {
        setRemoteToolingNotice("Build cancelled. The workspace was not changed.");
        emitUiLog("warn", "Local build cancelled");
      } else {
        setRemoteToolingError(msg);
        emitUiLog("error", "Local build failed", { error: msg });
      }
    } finally {
      setRemoteToolingBusy(false);
    }
  }

  async function manageToolingCache(clear = false) {
    setRemoteToolingError(null);
    setRemoteToolingNotice(null);
    setToolingCacheBusy(true);
    try {
      const { base, token } = connectedCompanion();
      const response = await fetch(new URL("/v1/cache", base), {
        method: clear ? "DELETE" : "GET",
        headers: { Authorization: `Bearer ${token}` }
      });
      if (response.status === 401) {
        remoteToolingSessionRef.current = null;
        setRemoteToolingConnected(false);
      }
      if (!response.ok) throw await responseError(response, "Cache request failed");
      const body = (await response.json()) as { cache?: ToolingCacheStats };
      if (!body.cache) throw new Error("Companion returned an invalid cache response.");
      setToolingCache(body.cache);
      if (clear) setRemoteToolingNotice("Download cache cleared. Workspace files and installed packages are unchanged.");
    } catch (error) {
      setRemoteToolingError(error instanceof Error ? error.message : String(error));
    } finally {
      setToolingCacheBusy(false);
    }
  }

  async function responseError(response: Response, fallback: string): Promise<Error> {
    const text = await response.text().catch(() => "");
    try {
      const body = JSON.parse(text) as { error?: string };
      if (body?.error) return new Error(body.error);
    } catch {}
    return new Error(text || `${fallback} (${response.status})`);
  }

  function connectedCompanion(): { base: URL; token: string } {
    const session = remoteToolingSessionRef.current;
    const base = new URL(remoteToolingConfig.url);
    if (!session || session.origin !== base.origin) {
      throw new Error("Connect the Local Companion before managing Composer packages.");
    }
    return { base, token: session.token };
  }

  async function refreshComposerPackages() {
    if (!api) return;
    setComposerPackagesError(null);
    setComposerPackagesLoading(true);
    try {
      const [composerText, lockText] = await Promise.all([
        api.readText("/workspace/composer.json"),
        api.readText("/workspace/composer.lock").catch(() => '{"packages":[],"packages-dev":[]}')
      ]);
      const composer = JSON.parse(composerText) as {
        require?: Record<string, string>;
        "require-dev"?: Record<string, string>;
      };
      const lock = JSON.parse(lockText) as {
        packages?: Array<Record<string, unknown>>;
        "packages-dev"?: Array<Record<string, unknown>>;
      };
      const direct = new Set(Object.keys(composer.require ?? {}).filter((name) => name !== "php" && !name.startsWith("ext-")));
      const directDev = new Set(Object.keys(composer["require-dev"] ?? {}).filter((name) => !name.startsWith("ext-")));
      const normalize = (item: Record<string, unknown>, dev: boolean): ComposerPackage | null => {
        const name = typeof item.name === "string" ? item.name : "";
        if (!name) return null;
        const rawLicense = item.license;
        const license = Array.isArray(rawLicense)
          ? rawLicense.filter((value): value is string => typeof value === "string")
          : typeof rawLicense === "string"
            ? [rawLicense]
            : [];
        return {
          name,
          version: typeof item.version === "string" ? item.version : "",
          description: typeof item.description === "string" ? item.description : "",
          direct: direct.has(name) || directDev.has(name),
          dev: directDev.has(name) || dev,
          license
        };
      };
      const packages = [
        ...(lock.packages ?? []).map((item) => normalize(item, false)),
        ...(lock["packages-dev"] ?? []).map((item) => normalize(item, true))
      ].filter((item): item is ComposerPackage => item !== null);
      packages.sort((left, right) => Number(right.direct) - Number(left.direct) || left.name.localeCompare(right.name));
      setComposerPackages(packages);
    } catch (error) {
      setComposerPackages([]);
      setComposerPackagesError(error instanceof Error ? error.message : String(error));
    } finally {
      setComposerPackagesLoading(false);
    }
  }

  async function searchComposerPackages(query: string) {
    setComposerPackagesError(null);
    setComposerPackagesNotice(null);
    setComposerPackagesLoading(true);
    try {
      const q = encodeURIComponent(query.trim());
      const directUrl = `https://packagist.org/search.json?q=${q}&per_page=20`;
      const composerProxyBase = (typeof import.meta !== "undefined" && import.meta.env?.VITE_COMPOSER_PROXY_URL)
        ? String(import.meta.env.VITE_COMPOSER_PROXY_URL).replace(/\/+$/, "")
        : null;

      let results: ComposerSearchResult[] | null = null;

      // 1. Try explicit external proxy if configured
      if (composerProxyBase) {
        try {
          const proxiedUrl = `${composerProxyBase}?url=${encodeURIComponent(directUrl)}`;
          const response = await fetch(proxiedUrl);
          const ct = (response.headers.get("content-type") || "").toLowerCase();
          if (response.ok && ct.includes("application/json")) {
            const body = (await response.json()) as { results?: ComposerSearchResult[] };
            if (Array.isArray(body?.results)) results = body.results;
          }
        } catch {
          // Fall through to direct
        }
      }

      // 2. Try direct Packagist search (Packagist search API natively supports CORS)
      if (!results) {
        try {
          const directRes = await fetch(directUrl);
          const ct = (directRes.headers.get("content-type") || "").toLowerCase();
          if (directRes.ok && ct.includes("application/json")) {
            const body = (await directRes.json()) as { results?: ComposerSearchResult[] };
            if (Array.isArray(body?.results)) results = body.results;
          }
        } catch {
          // Fall through to local proxy
        }
      }

      // 3. Fallback to local proxy /__composer_proxy__
      if (!results) {
        const proxiedUrl = `/__composer_proxy__?url=${encodeURIComponent(directUrl)}`;
        const response = await fetch(proxiedUrl);
        const ct = (response.headers.get("content-type") || "").toLowerCase();
        if (!response.ok || !ct.includes("application/json")) {
          throw new Error("Could not search Packagist. Please check your internet connection.");
        }
        const body = (await response.json()) as { results?: ComposerSearchResult[] };
        if (Array.isArray(body?.results)) results = body.results;
      }

      setComposerSearchResults(results || []);
    } catch (error) {
      setComposerSearchResults([]);
      setComposerPackagesError(error instanceof Error ? error.message : String(error));
    } finally {
      setComposerPackagesLoading(false);
    }
  }

  async function preflightComposerPackage(packageName: string, constraint: string, dev: boolean) {
    if (!api) return;
    setComposerPackagesError(null);
    setComposerPackagesNotice(null);
    setComposerPreflight(null);
    setComposerPackagesBusy(true);
    try {
      const platform = await api.getPhpPlatform();
      const availableExts = new Set(platform.extensions.map((e) => e.toLowerCase()));
      const composerProxyBase = (typeof import.meta !== "undefined" && import.meta.env?.VITE_COMPOSER_PROXY_URL)
        ? String(import.meta.env.VITE_COMPOSER_PROXY_URL).replace(/\/+$/, "")
        : "/__composer_proxy__";
      const metaUrl = `${composerProxyBase}?url=${encodeURIComponent(`https://repo.packagist.org/p2/${packageName}.json`)}`;
      const response = await fetch(metaUrl);
      const ct = (response.headers.get("content-type") || "").toLowerCase();
      if (!response.ok || !ct.includes("application/json")) {
        if (ct.includes("text/html")) {
          throw new Error(`Composer proxy at "${composerProxyBase}" returned HTML instead of package JSON. Please ensure Cloudflare Pages Function is deployed or VITE_COMPOSER_PROXY_URL is set.`);
        }
        throw new Error(`Could not load package metadata for ${packageName} (HTTP ${response.status})`);
      }
      const data = await response.json();
      const versionsList = data?.packages?.[packageName] || [];
      let targetVersionObj: any = null;
      if (Array.isArray(versionsList) && versionsList.length > 0) {
        const stableVersions = versionsList.filter((v: any) => !v.version?.includes("dev") && !v.version_normalized?.includes("dev"));
        targetVersionObj = stableVersions[0] || versionsList[0];
      }

      const requires = targetVersionObj?.require || {};
      const requiredExtensions: Array<{ name: string; constraints: string[] }> = [];
      const missingExtensions: string[] = [];
      const warnings: string[] = [];
      const errors: string[] = [];

      for (const [reqName, reqConstraint] of Object.entries(requires)) {
        if (reqName.startsWith("ext-")) {
          const extName = reqName.replace(/^ext-/, "").toLowerCase();
          requiredExtensions.push({ name: extName, constraints: [String(reqConstraint)] });
          if (!availableExts.has(extName)) {
            missingExtensions.push(extName);
          }
        }
      }

      if (missingExtensions.length > 0) {
        errors.push(`Required PHP extension(s) missing in browser WASM: ${missingExtensions.join(", ")}`);
      }

      const compatible = errors.length === 0 && missingExtensions.length === 0;

      const result: ComposerPreflight = {
        packageName,
        constraint: constraint.trim() || targetVersionObj?.version || "*",
        dev,
        compatible,
        selectedVersion: targetVersionObj?.version || null,
        phpVersion: platform.version,
        requiredExtensions,
        missingExtensions,
        warnings,
        errors,
        output: { stdout: "", stderr: "" }
      };

      setComposerPreflight(result);
      emitUiLog(compatible ? "info" : "warn", `Composer compatibility check ${compatible ? "passed" : "failed"}: ${packageName}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setComposerPackagesError(message);
      emitUiLog("error", "Composer check failed", { package: packageName, error: message });
    } finally {
      setComposerPackagesBusy(false);
    }
  }

  async function runComposerPackageAction(
    action: "require" | "remove" | "update",
    packageName: string,
    constraint: string,
    dev: boolean
  ) {
    if (!api) return;
    if (activeComposerOp?.status === "running") {
      setComposerInstallModalOpen(true);
      return;
    }

    setComposerPackagesError(null);
    setComposerPackagesNotice(null);
    setComposerPackagesBusy(true);

    const opType: ComposerOperationType = action === "require" ? "install" : action === "remove" ? "remove" : "update";
    const initialOp: ComposerOperationState = {
      id: `composer-op-${Date.now()}`,
      type: opType,
      packageName,
      constraint: constraint.trim() || undefined,
      dev,
      status: "running",
      stage: "preparing",
      stageMessage:
        action === "remove"
          ? `Preparing to remove ${packageName}…`
          : action === "update"
          ? (packageName === "*" ? "Preparing to update all packages…" : `Preparing to update ${packageName}…`)
          : `Preparing to install ${packageName}…`,
      logs: [
        `$ composer ${action === "require" ? "require" : action === "remove" ? "remove" : "update"} ${packageName === "*" ? "" : packageName}${constraint.trim() ? `:${constraint.trim()}` : ""}${dev ? " --dev" : ""}`.trim(),
      ],
      startedAt: Date.now(),
    };

    setActiveComposerOp(initialOp);
    setComposerInstallModalOpen(true);

    let snapshotName = "";
    try {
      if (dirty) await saveFile();

      snapshotName = `composer-before-${Date.now()}`;
      emitUiLog("info", `Composer: creating snapshot ${snapshotName}`);
      await api.saveSnapshot(snapshotName, { includeVendor: false });

      emitUiLog("info", `Composer: executing ${action} ${packageName} in browser Web Worker…`);

      let args: string[] = [];
      if (action === "require") {
        const spec = constraint.trim() ? `${packageName}:${constraint.trim()}` : packageName;
        args = ["require", spec, "--prefer-dist", "--no-plugins", "--no-scripts", "--no-interaction", "--update-no-dev"];
        if (dev) args.push("--dev");
      } else if (action === "remove") {
        args = ["remove", packageName, "--no-plugins", "--no-scripts", "--no-interaction", "--update-no-dev"];
        if (dev) args.push("--dev");
      } else {
        // update
        if (packageName === "*") {
          args = ["update", "--prefer-dist", "--no-plugins", "--no-scripts", "--no-interaction", "--update-no-dev"];
        } else {
          args = ["update", packageName, "--prefer-dist", "--no-plugins", "--no-scripts", "--no-interaction", "--update-no-dev"];
          if (dev) args.push("--dev");
        }
      }

      const res = await api.runComposer(args);
      if (res.exitCode !== 0) {
        throw new Error(res.stderr || res.stdout || `Composer exited with code ${res.exitCode}`);
      }

      setActiveComposerOp((prev) => {
        if (!prev) return prev;
        const verb = action === "require" ? "installed" : action === "remove" ? "removed" : "updated";
        const successMsg = `✓ Package ${packageName === "*" ? "all packages" : packageName} ${verb} successfully`;
        return {
          ...prev,
          status: "completed",
          stage: "completed",
          stageMessage: `Package ${verb} successfully`,
          logs: [...prev.logs, "", successMsg],
          finishedAt: Date.now(),
        };
      });

      setStatus(await api.getStatus());
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((key) => key + 1);
      schedulePreviewReload();
      if (selectedPath === "/workspace/composer.json" || selectedPath === "/workspace/composer.lock") {
        await loadFile(api, selectedPath, { discardCurrentBuffer: true });
      }
      await refreshComposerPackages();
      setComposerPreflight(null);
      const verb = action === "require" ? "Installed" : action === "remove" ? "Removed" : "Updated";
      setComposerPackagesNotice(`${verb} ${packageName === "*" ? "all packages" : packageName} successfully in browser.`);
      emitUiLog("info", `Composer: ${verb.toLowerCase()} ${packageName}`, { snapshot: snapshotName });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const diagnosis = diagnoseComposerError(message, "", 1);

      if (snapshotName) {
        try {
          await api.loadSnapshot(snapshotName);
          setStatus(await api.getStatus());
          setFilesIndex(null);
          setExplorerKey((key) => key + 1);
          schedulePreviewReload();
          await loadFile(api, selectedPath, { discardCurrentBuffer: true }).catch(() => {});
        } catch {
          // ignore
        }
      }

      setActiveComposerOp((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          status: "failed",
          stage: "failed",
          stageMessage: diagnosis.title,
          diagnosis,
          logs: [...prev.logs, "", `✗ Operation failed: ${diagnosis.title}`],
          finishedAt: Date.now(),
        };
      });

      setComposerPackagesError(message);
      emitUiLog("error", `Composer ${action} failed`, { package: packageName, error: message });
    } finally {
      setComposerPackagesBusy(false);
    }
  }

  async function refreshSnapshots() {
    if (!api) return;
    setSnapshotsLoading(true);
    try {
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function saveSnapshot(name: string) {
    if (!api) return;
    const n = name.trim();
    if (!n) return;
    if (snapshots.some((s) => s.name === n)) {
      if (!confirm(`Overwrite snapshot "${n}"?`)) return;
    }
    setSnapshotsLoading(true);
    try {
      await api.saveSnapshot(n);
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function duplicateCurrent() {
    if (!api) return;
    if (dirty) await saveFile();
    const list = await api.listSnapshots();
    let baseName = "Playground Copy";
    let candidate = baseName;
    let counter = 1;
    while (list.some((s) => s.name.toLowerCase() === candidate.toLowerCase())) {
      counter++;
      candidate = `${baseName} ${counter}`;
    }
    const name = window.prompt("Enter a name for the duplicated playground snapshot:", candidate);
    if (!name || !name.trim()) return;
    await saveSnapshot(name.trim());
    setActiveFloatingPanel("playgrounds");
  }

  async function restoreSnapshot(name: string) {
    if (!api) return;
    if (dirty) {
      const ok = confirm("You have unsaved changes. Restoring a snapshot will discard them. Continue?");
      if (!ok) return;
    } else {
      const ok = confirm(`Restore snapshot "${name}"? This will reset the workspace to that saved state.`);
      if (!ok) return;
    }
    setSnapshotsLoading(true);
    try {
      await api.loadSnapshot(name);
      setStatus(await api.getStatus());
      setPreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function deleteSnapshot(name: string) {
    if (!api) return;
    if (!confirm(`Delete snapshot "${name}"?`)) return;
    setSnapshotsLoading(true);
    try {
      await api.deleteSnapshot(name);
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function refreshChanges() {
    if (!api) return;
    setChangesError(null);
    setChangesLoading(true);
    try {
      setChanges(await api.getChanges());
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
      setChanges(null);
    } finally {
      setChangesLoading(false);
    }
  }

  async function setBaselineNow() {
    if (!api) return;
    setChangesError(null);
    setChangesBusy(true);
    try {
      await api.setBaseline();
      setChanges(await api.getChanges());
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
    } finally {
      setChangesBusy(false);
    }
  }

  async function revertPathsNow(paths: string[]) {
    if (!api) return;
    setChangesError(null);
    setChangesBusy(true);
    try {
      await api.revertPaths(paths);
      setExplorerKey((k) => k + 1);
      setFilesIndex(null);
      schedulePreviewReload();
      setChanges(await api.getChanges());
      // If the currently open file was reverted/deleted, refresh its contents.
      if (paths.includes(selectedPath) || paths.some((p) => selectedPath.startsWith(p + "/"))) {
        await loadFile(api, selectedPath).catch(() => {});
      }
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
    } finally {
      setChangesBusy(false);
    }
  }

  async function viewDiff(path: string) {
    if (!api) return;
    setDiffError(null);
    setDiffNote(undefined);
    setDiffPath(path);
    setDiffBaseline(null);
    setDiffCurrent(null);
    setDiffOpen(true);
    setDiffLoading(true);
    try {
      const res = await api.getDiffTexts(path);
      setDiffBaseline(res.baseline);
      setDiffCurrent(res.current);
      setDiffNote(res.note);
    } catch (e) {
      setDiffError(e instanceof Error ? e.message : String(e));
    } finally {
      setDiffLoading(false);
    }
  }

  useEffect(() => {
    bootstrap().catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onActive = (e: Event) => {
      const detail = (e as CustomEvent).detail as any;
      if (detail && typeof detail.scriptURL === "string") setSwPingUrl(detail.scriptURL);
    };
    window.addEventListener("lp:sw-active", onActive as any);
    return () => window.removeEventListener("lp:sw-active", onActive as any);
  }, []);

  useEffect(() => {
    const onLog = (e: Event) => {
      const detail = (e as CustomEvent).detail as any;
      if (!detail || typeof detail.ts !== "string" || typeof detail.message !== "string") return;
      if (detail && detail.source === "worker" && detail.level === "error") {
        const errorText =
          typeof detail.data?.error === "string" && detail.data.error ? `${detail.message}: ${detail.data.error}` : String(detail.message);
        setBootError((prev) => prev ?? errorText);
      }
      setLogs((prev) => {
        const next = [...prev, detail];
        return next.length > 300 ? next.slice(next.length - 300) : next;
      });
    };
    window.addEventListener("lp:log", onLog as any);
    return () => window.removeEventListener("lp:log", onLog as any);
  }, []);

  useEffect(() => {
    const onStatus = (e: Event) => {
      const detail = (e as CustomEvent).detail as any;
      if (!detail || typeof detail.ready !== "boolean") return;
      setStatus(detail);
    };
    window.addEventListener("lp:status", onStatus as any);
    return () => window.removeEventListener("lp:status", onStatus as any);
  }, []);

  useEffect(() => {
    if (!workspaceMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const el = workspaceMenuRef.current;
      if (!el) return;
      if (e.target instanceof Node && el.contains(e.target)) return;
      setWorkspaceMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setWorkspaceMenuOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [workspaceMenuOpen]);

  useEffect(() => {
    const phase = status?.boot?.phase ?? "";
    const shouldShow = !!phase && phase !== "ready";
    if (!shouldShow) {
      setBootVisible(false);
      return;
    }
    const t = window.setTimeout(() => setBootVisible(true), 250);
    return () => window.clearTimeout(t);
  }, [status?.boot?.phase]);

  useEffect(() => {
    if (!api) return;
    let cancelled = false;

    const poll = async () => {
      try {
        const s = await api.getStatus();
        if (cancelled) return;
        setStatus((prev) => prev ?? s);
        if (!s.ready) self.setTimeout(poll, 500);
      } catch (e) {
        if (cancelled) return;
        setBootError(e instanceof Error ? e.message : String(e));
      }
    };

    poll().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api]);

  useEffect(() => {
    if (!api) return;
    if (!status?.installedLaravel) return;
    if (filesIndex) return;
    api
      .allFiles()
      .then((paths) => setFilesIndex(paths))
      .catch(() => setFilesIndex([]));
  }, [api, filesIndex, status?.installedLaravel]);

  useEffect(() => {
    if (!api) return;
    if (!status?.installedLaravel) return;
    if (!filesIndex) return;
    let cancelled = false;
    (async () => {
      const viewNames = extractViewNames(filesIndex);
      const [envText, routesText] = await Promise.all([
        api.readText("/workspace/.env").catch(() => ""),
        api.readText("/workspace/routes/web.php").catch(() => "")
      ]);

      const configPaths = filesIndex.filter((p) => p.startsWith("/workspace/config/") && p.endsWith(".php")).slice(0, 40);
      const configTexts = await Promise.all(
        configPaths.map(async (p) => {
          try {
            return [p, await api.readText(p)] as const;
          } catch {
            return null;
          }
        })
      );

      const configKeys: string[] = [];
      for (const item of configTexts) {
        if (!item) continue;
        const [p, t] = item;
        const file = p.split("/").pop()!.replace(/\\.php$/, "");
        configKeys.push(...extractConfigKeysFromFile(file, t));
      }

      // Light-weight app class indexing for import suggestions.
      const appPaths = filesIndex.filter((p) => p.startsWith("/workspace/app/") && p.endsWith(".php")).slice(0, 120);
      const appTexts = await Promise.all(
        appPaths.map(async (p) => {
          try {
            return await api.readText(p);
          } catch {
            return "";
          }
        })
      );
      const classes = extractAppClasses(appTexts);

      if (cancelled) return;
      laravelIndexRef.current = {
        views: viewNames,
        envKeys: extractEnvKeys(envText),
        routeNames: extractRouteNames(routesText),
        configKeys: Array.from(new Set(configKeys)).sort(),
        classes
      };
    })().catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [api, filesIndex, status?.installedLaravel]);

  function extractViewNames(paths: string[]): string[] {
    const out: string[] = [];
    for (const p of paths) {
      if (!p.startsWith("/workspace/resources/views/")) continue;
      if (!p.endsWith(".blade.php")) continue;
      const rel = p.slice("/workspace/resources/views/".length);
      const noExt = rel.replace(/\\.blade\\.php$/, "");
      const name = noExt
        .split("/")
        .filter(Boolean)
        .join(".")
        .replace(/^\\.+|\\.+$/g, "");
      if (name) out.push(name);
    }
    return Array.from(new Set(out)).sort((a, b) => a.localeCompare(b));
  }

  function extractEnvKeys(envText: string): string[] {
    const out: string[] = [];
    for (const line of String(envText ?? "").split(/\\r?\\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const m = /^([A-Z0-9_]+)\\s*=/.exec(trimmed);
      if (m) out.push(m[1]!);
    }
    return Array.from(new Set(out)).sort((a, b) => a.localeCompare(b));
  }

  function extractRouteNames(routesText: string): string[] {
    const out: string[] = [];
    const src = String(routesText ?? "");
    const re1 = /->name\\(\\s*['"]([^'"]+)['"]\\s*\\)/g;
    const re2 = /\\bname\\(\\s*['"]([^'"]+)['"]\\s*\\)/g;
    for (const re of [re1, re2]) {
      let m: RegExpExecArray | null = null;
      // eslint-disable-next-line no-cond-assign
      while ((m = re.exec(src))) {
        const v = String(m[1] ?? "").trim();
        if (v) out.push(v);
      }
    }
    return Array.from(new Set(out)).sort((a, b) => a.localeCompare(b));
  }

  function extractConfigKeysFromFile(file: string, phpText: string): string[] {
    const out: string[] = [];
    const src = String(phpText ?? "");
    const re = /['"]([A-Za-z0-9_\\-\\.]+)['"]\\s*=>/g;
    let m: RegExpExecArray | null = null;
    // eslint-disable-next-line no-cond-assign
    while ((m = re.exec(src))) {
      const key = String(m[1] ?? "").trim();
      if (!key) continue;
      // Avoid noisy numeric / wildcard keys.
      if (/^\\d+$/.test(key)) continue;
      if (key.includes("*")) continue;
      out.push(`${file}.${key}`);
      if (out.length > 500) break;
    }
    return out;
  }

  function extractAppClasses(phpTexts: string[]): string[] {
    const out: string[] = [];
    for (const t of phpTexts) {
      const src = String(t ?? "");
      const ns = /\\bnamespace\\s+([^;]+);/.exec(src)?.[1]?.trim() ?? "";
      const classRe = /\\b(class|interface|trait|enum)\\s+([A-Za-z_][A-Za-z0-9_]*)/g;
      let m: RegExpExecArray | null = null;
      // eslint-disable-next-line no-cond-assign
      while ((m = classRe.exec(src))) {
        const name = String(m[2] ?? "").trim();
        if (!name) continue;
        const fqcn = ns ? `${ns}\\\\${name}` : name;
        out.push(fqcn);
      }
    }
    return Array.from(new Set(out)).sort((a, b) => a.localeCompare(b));
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // VSCode-like toggle Files sidebar (Ctrl/⌘ + B).
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setFilesOpen((v) => !v);
        return;
      }
      // VSCode-like toggle terminal (Ctrl/⌘ + `).
      if ((e.ctrlKey || e.metaKey) && e.key === "`") {
        e.preventDefault();
        setActiveFloatingPanel((v) => (v === "terminal" ? null : "terminal"));
        return;
      }
      if (e.key === "Escape" && activeFloatingPanel !== null) {
        e.preventDefault();
        setActiveFloatingPanel(null);
        return;
      }
      // VSCode-like Quick Open (Ctrl/⌘ + P).
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setQuickOpenOpen(true);
        setQuickOpenQuery("");
        setQuickOpenSelected(0);
        return;
      }
      // VSCode-like Search in Files (Ctrl/⌘ + Shift + F).
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setSearchOpen(true);
        setSearchQuery("");
        setSearchSelected(0);
        setSearchResults(null);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) saveFile().catch(() => {});
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dirty, selectedPath, text, activeFloatingPanel]);

  useEffect(() => {
    try {
      localStorage.removeItem("lp_files_open");
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    // Monaco doesn't always relayout on parent flex size changes (e.g. collapsing the Files sidebar).
    // Trigger a layout on the next frames so the editor doesn't overflow the viewport.
    const editor = editorRef.current;
    if (!editor || typeof editor.layout !== "function") return;
    const raf1 = requestAnimationFrame(() => {
      try {
        editor.layout();
      } catch {
        // ignore
      }
      const raf2 = requestAnimationFrame(() => {
        try {
          editor.layout();
        } catch {
          // ignore
        }
      });
      return () => cancelAnimationFrame(raf2);
    });
    return () => cancelAnimationFrame(raf1);
  }, [filesOpen, terminalOpen, terminalHeight, view]);

  useEffect(() => {
    if (!quickOpenOpen) return;
    self.setTimeout(() => quickOpenRef.current?.focus(), 0);
    if (!api || filesIndex) return;
    api
      .allFiles()
      .then((paths) => setFilesIndex(paths))
      .catch(() => setFilesIndex([]));
  }, [api, filesIndex, quickOpenOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    self.setTimeout(() => searchRef.current?.focus(), 0);
  }, [searchOpen]);

  useEffect(() => {
    if (!searchOpen) return;
    if (!api) return;

    if (searchTimer.current !== null) {
      window.clearTimeout(searchTimer.current);
      searchTimer.current = null;
    }

    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }

    setSearchResults((prev) => prev ?? []);
    searchTimer.current = window.setTimeout(() => {
      searchTimer.current = null;
      api
        .searchText(q)
        .then((res) => {
          setSearchResults(res);
          setSearchSelected(0);
        })
        .catch(() => setSearchResults([]));
    }, 200);
  }, [api, searchOpen, searchQuery]);

  const quickOpenResults = useMemo(() => {
    const all = filesIndex ?? [];
    const q = quickOpenQuery.trim().toLowerCase();
    if (!q) return all.slice(0, 200);
    const hits = all.filter((p) => p.toLowerCase().includes(q));
    return hits.slice(0, 200);
  }, [filesIndex, quickOpenQuery]);

  const swControllerUrl =
    typeof navigator !== "undefined" && navigator.serviceWorker?.controller
      ? String((navigator.serviceWorker.controller as any).scriptURL ?? "")
      : "";
  const swActiveByPing = !!swPingUrl;
  const swControlled =
    typeof navigator !== "undefined" &&
    (!!navigator.serviceWorker?.controller || swActiveByPing) &&
    (!import.meta.env.DEV || !swControllerUrl || swControllerUrl.endsWith("/sw-dev.js"));
  const swStale = import.meta.env.DEV && !!navigator.serviceWorker?.controller && !!swControllerUrl && !swControllerUrl.endsWith("/sw-dev.js");

  const prevSwControlledRef = useRef(swControlled);
  useEffect(() => {
    if (!prevSwControlledRef.current && swControlled && previewUrl) {
      setIframeKey((k) => k + 1);
    }
    prevSwControlledRef.current = swControlled;
  }, [swControlled, previewUrl]);

  useEffect(() => {
    if (!swControlled) return;
    syncPreviewOutboundAllowlist(remoteToolingConfig);
  }, [remoteToolingConfig, swControlled]);

  const bootPhase = status?.boot?.phase ?? (status?.ready ? "ready" : "");
  const bootMessage = status?.boot?.message ?? (!status ? "Booting…" : status.ready ? "Ready" : "Booting…");
  const bootProgress = status?.boot?.progress ?? null;
  const showBootScreen = !bootError && (!status || !status.ready || (bootPhase && bootPhase !== "ready"));
  const showInstallScreen = !bootError && !!status && status.ready && !status.installedLaravel;

  if (bootError) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-bg text-slate-900">
        <div className="w-full max-w-[680px] rounded-lg border border-border bg-panel p-5 shadow-xl">
          <div className="text-sm font-semibold">
            <span className="text-brand">Laravel</span> Playground
          </div>
          <div className="mt-3 text-xs text-muted">Runtime error</div>
          <pre className="mono mt-2 max-h-[50vh] overflow-auto rounded-md border border-border bg-black/5 p-3 text-xs leading-5 text-slate-800">
            {bootError}
          </pre>
          <div className="mt-4 flex items-center gap-2">
            <button
              className="rounded-md border border-border bg-black/5 px-3 py-2 text-xs hover:border-slate-300"
              onClick={() => window.location.reload()}
            >
              Reload
            </button>
            <button
              className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 hover:border-red-500/50"
              onClick={() => clearPlaygroundData()}
              title="Deletes IndexedDB state, CacheStorage, and unregisters the Service Worker"
            >
              Clear Data
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (showBootScreen) {
    const pct = typeof bootProgress === "number" ? Math.round(bootProgress * 100) : null;
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-bg text-slate-900">
        <div className="w-full max-w-[520px] px-5">
          <div className="text-center text-sm font-semibold">
            <span className="text-brand">Laravel</span> Playground
          </div>
          <div className="mt-3 text-center text-xs text-muted">{bootVisible ? bootMessage : "Booting…"}</div>
          <div className="mt-5 h-1 w-full overflow-hidden rounded-full bg-black/10">
            <div className="h-1 bg-brand" style={{ width: pct !== null ? `${Math.max(2, Math.min(100, pct))}%` : "35%" }} />
          </div>
          <div className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted">
            <span>Preparing base image and workspace…</span>
            {pct !== null ? <span>{pct}%</span> : <span>…</span>}
          </div>
        </div>
      </div>
    );
  }

  if (showInstallScreen) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-bg text-slate-900">
        <div className="w-full max-w-[640px] rounded-lg border border-border bg-panel p-5 shadow-xl">
          <div className="text-sm font-semibold">
            <span className="text-brand">Laravel</span> Playground
          </div>
          {status?.rootfsZipAvailable ? (
            <>
              <div className="mt-2 text-xs text-muted">Base image is available. Install it to start Laravel.</div>
              <div className="mt-4 flex items-center gap-2">
                <button
                  className="rounded-md border border-brand/60 bg-brand px-3 py-2 text-xs text-white hover:bg-brand/90 disabled:opacity-50"
                  onClick={() => installBaseImage().catch(() => {})}
                  disabled={installBusy}
                >
                  {installBusy ? "Installing…" : "Install"}
                </button>
                <button
                  className="rounded-md border border-border bg-black/5 px-3 py-2 text-xs hover:border-slate-300 disabled:opacity-50"
                  onClick={() => setImportOpen(true)}
                  disabled={installBusy}
                  title="Import a locally built Laravel ZIP (including vendor/) instead of installing the base image"
                >
                  Import ZIP
                </button>
                <button
                  className="rounded-md border border-border bg-black/5 px-3 py-2 text-xs hover:border-slate-300"
                  onClick={() => window.location.reload()}
                  disabled={installBusy}
                >
                  Reload
                </button>
              </div>
              <div className="mt-3 text-[11px] text-muted">This resets filesystem + DB. After install, the full editor UI loads.</div>
            </>
          ) : (
            <>
              <div className="mt-2 text-xs text-muted">Base image is missing. Build `rootfs.zip` and reload.</div>
              <div className="mono mt-3 rounded-md border border-border bg-black/5 px-3 py-2 text-xs">corepack pnpm base-image</div>
              <div className="mt-4 flex items-center gap-2">
                <button
                  className="rounded-md border border-border bg-black/5 px-3 py-2 text-xs hover:border-slate-300"
                  onClick={() => window.location.reload()}
                >
                  Reload
                </button>
                <button
                  className="rounded-md border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-700 hover:border-red-500/50"
                  onClick={() => clearPlaygroundData()}
                >
                  Clear Data
                </button>
              </div>
            </>
          )}
        </div>
        <ImportZipModal
          open={importOpen}
          busy={importBusy}
          error={importError}
          onClose={() => {
            if (importBusy) return;
            setImportOpen(false);
          }}
          onImport={(file, options) => importZip(file, options).catch(() => {})}
        />
      </div>
    );
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 font-sans select-none">
      {/* Accessible heading for smoke test and screen readers */}
      <h1 className="sr-only">Laravel Playground</h1>

      {/* SW Warning if not controlled */}
      {!swControlled ? (
        <div className="fixed top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 rounded-xl border border-amber-500/40 bg-amber-950/90 px-4 py-2 text-xs text-amber-200 shadow-xl backdrop-blur-md">
          <div>
            {swStale
              ? "A different Service Worker is controlling this page. Preview won’t work until it’s replaced."
              : "Service Worker isn’t controlling this page yet. Preview won’t work until you reload once."}
          </div>
          <button
            className="rounded-lg border border-amber-500/50 bg-amber-500/20 px-2.5 py-1 text-xs font-medium hover:border-amber-400 text-white"
            onClick={() => window.location.reload()}
          >
            Reload
          </button>
        </div>
      ) : null}

      {/* Background Preview & Workspace Area */}
      <div className="absolute inset-0 flex h-full w-full">
        {/* Backdrop for preview mode files drawer */}
        {filesOpen && view === "preview" ? (
          <div
            className="fixed inset-0 z-30 bg-black/40 backdrop-blur-[2px] transition-opacity animate-in fade-in duration-150"
            onClick={() => setFilesOpen(false)}
          />
        ) : null}

        {/* File Explorer (Drawer in preview mode, or sidebar in code/split mode) */}
        {filesOpen ? (
          <div
            className={`${
              view === "preview"
                ? "fixed inset-y-0 left-0 z-40 w-80 shadow-2xl animate-in slide-in-from-left duration-200"
                : "w-72 shrink-0 border-r border-slate-200"
            } bg-[#f8f9fa] text-slate-800 flex flex-col select-auto`}
          >
            {api ? (
              <FileExplorer
                key={explorerKey}
                api={api}
                selectedPath={selectedPath}
                onSelectFile={(p) => openFile(p).catch(() => {})}
                onFsChanged={() => setFilesIndex(null)}
                onRenamePath={(fromPath, toPath) => renameOpenFile(fromPath, toPath)}
                onDeletePath={(path) => deleteOpenPath(path)}
                onCollapse={() => setFilesOpen(false)}
                onOpenChanges={() => {
                  setChangesOpen(true);
                  refreshChanges().catch(() => {});
                }}
              />
            ) : (
              <div className="p-4 text-xs text-slate-500">
                <div>Booting runtime…</div>
                {bootError ? (
                  <div className="mt-2 rounded-lg border border-red-500/30 bg-red-50 p-2 text-xs text-red-700">
                    <div className="font-semibold">Runtime error</div>
                    <div className="mono break-words text-[11px] mt-1">{bootError}</div>
                    <div className="mt-2 flex gap-2">
                      <button
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                        onClick={() => window.location.reload()}
                      >
                        Reload
                      </button>
                      <button
                        className="rounded border border-red-500/40 bg-red-500/20 px-2 py-1 text-xs text-red-700"
                        onClick={() => clearPlaygroundData()}
                      >
                        Clear Data
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {/* Center / Editor / Preview */}
        <div className="flex min-h-0 min-w-0 flex-1">
          {/* Code Editor (if view is "code" or "split") */}
          {view !== "preview" ? (
            <div className={`flex min-h-0 min-w-0 flex-col select-auto ${view === "split" ? "w-1/2 border-r border-slate-200" : "flex-1"}`}>
              {/* Tabs bar - Light theme with top red accent on active tab, h-9 height */}
              <div className="flex h-9 shrink-0 items-stretch justify-between border-b border-slate-200 bg-[#f1f3f5] text-slate-700 select-none">
                <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar">
                  {openFiles.map((p) => {
                    const name = p.split("/").pop() ?? p;
                    const isActive = p === selectedPath;
                    const buf = fileBuffers[p];
                    const isDirty = isActive ? dirty : Boolean(buf?.dirty);
                    const isCodeFile = p.endsWith(".php") || p.endsWith(".js") || p.endsWith(".ts") || p.endsWith(".json");
                    return (
                      <div
                        key={p}
                        className={`group relative flex h-full shrink-0 items-center gap-2 border-r border-slate-200 px-3.5 text-xs transition cursor-pointer ${
                          isActive
                            ? "bg-white text-slate-900 font-medium shadow-2xs"
                            : "bg-[#e9ecef] text-slate-600 hover:bg-[#dee2e6] hover:text-slate-900"
                        }`}
                        onClick={() => openFile(p).catch(() => {})}
                        title={p}
                      >
                        {/* Red active accent indicator across top of tab */}
                        {isActive ? (
                          <div className="absolute top-0 left-0 right-0 h-[2px] bg-[#ff2d20]" />
                        ) : null}

                        {/* File icon */}
                        <svg
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-slate-700" : "text-slate-400 group-hover:text-slate-600"}`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                        >
                          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                          <polyline points="14 2 14 8 20 8" />
                          {isCodeFile ? (
                            <>
                              <line x1="16" y1="13" x2="8" y2="13" />
                              <line x1="16" y1="17" x2="8" y2="17" />
                            </>
                          ) : null}
                        </svg>

                        {/* File name */}
                        <span className="truncate max-w-[170px]">{name}</span>

                        {/* Dirty indicator */}
                        {isDirty ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" title="Unsaved changes" />
                        ) : null}

                        {/* Close button */}
                        <button
                          className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 transition shrink-0 opacity-70 group-hover:opacity-100"
                          onClick={(e) => {
                            e.stopPropagation();
                            closeTab(p).catch(() => {});
                          }}
                          aria-label={`Close ${name}`}
                          title="Close tab"
                        >
                          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                          </svg>
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="flex h-full items-center gap-2 px-3 border-l border-slate-200 bg-[#f1f3f5]">
                  {loadingFile ? <span className="text-xs text-slate-500">loading…</span> : null}
                  <button
                    className="flex items-center gap-1.5 rounded-xl border border-slate-300/80 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 hover:border-slate-400 transition shadow-2xs"
                    title="View tracked changes and diffs against baseline"
                    onClick={() => {
                      setChangesOpen(true);
                      refreshChanges().catch(() => {});
                    }}
                  >
                    <svg className="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="currentColor">
                      <path fillRule="evenodd" d="M15.97 2.47a.75.75 0 0 1 1.06 0l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H7.5a.75.75 0 0 1 0-1.5h11.69l-3.22-3.22a.75.75 0 0 1 0-1.06Zm-7.94 9a.75.75 0 0 1 0 1.06l-3.22 3.22H16.5a.75.75 0 0 1 0 1.5H4.81l3.22 3.22a.75.75 0 1 1-1.06 1.06l-4.5-4.5a.75.75 0 0 1 0-1.06l4.5-4.5a.75.75 0 0 1 1.06 0Z" clipRule="evenodd" />
                    </svg>
                    <span>Changes</span>
                    {changes && ((changes.added?.length ?? 0) + (changes.modified?.length ?? 0) + (changes.deleted?.length ?? 0)) > 0 ? (
                      <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-red-100 px-1 text-[10px] font-bold text-red-600">
                        {(changes.added?.length ?? 0) + (changes.modified?.length ?? 0) + (changes.deleted?.length ?? 0)}
                      </span>
                    ) : null}
                  </button>
                  <button
                    className={`rounded-xl border px-2.5 py-1 text-xs transition ${
                      dirty
                        ? "border-red-500/50 bg-[#ff2d20] text-white font-medium hover:bg-red-500 shadow-sm"
                        : "border-slate-300 bg-white text-slate-600 hover:bg-slate-100 shadow-2xs"
                    }`}
                    onClick={() => saveFile().catch(() => {})}
                    disabled={!dirty}
                  >
                    Save
                  </button>
                  <button
                    className={`flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-medium transition shadow-2xs ${
                      buildState === "installing" || buildState === "building"
                        ? "border-amber-400 bg-amber-50 text-amber-700 animate-pulse"
                        : buildState === "completed"
                        ? "border-emerald-500/50 bg-emerald-50 text-emerald-700"
                        : buildState === "failed"
                        ? "border-red-400 bg-red-50 text-red-600"
                        : "border-slate-300/80 bg-white text-slate-700 hover:bg-slate-100 hover:border-slate-400"
                    }`}
                    title={
                      buildState === "failed" && buildError
                        ? `Build failed: ${buildError}. Click to retry.`
                        : "Build frontend assets with Vite & Vivari"
                    }
                    onClick={() => handleBuildAssets().catch(() => {})}
                    disabled={buildState === "building" || buildState === "installing"}
                  >
                    {buildState === "building" || buildState === "installing" ? (
                      <svg className="h-3.5 w-3.5 animate-spin text-amber-600" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                      </svg>
                    ) : buildState === "completed" ? (
                      <svg className="h-3.5 w-3.5 text-emerald-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                    ) : buildState === "failed" ? (
                      <svg className="h-3.5 w-3.5 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
                      </svg>
                    ) : (
                      <svg className="h-3.5 w-3.5 text-slate-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
                      </svg>
                    )}
                    <span>
                      {buildState === "installing"
                        ? "Installing..."
                        : buildState === "building"
                        ? "Building..."
                        : buildState === "completed"
                        ? "Built"
                        : buildState === "failed"
                        ? "Build failed"
                        : "Build Assets"}
                    </span>
                  </button>
                </div>
              </div>

              {/* Monaco Editor (White background & official vs light theme) */}
              <div className="min-h-0 flex-1 bg-white">
                <Editor
                  height="100%"
                  theme="vs"
                  language={languageForPath(selectedPath)}
                  path={`lp:${selectedPath}`}
                  value={text}
                  onMount={(editor, monaco) => {
                    editorRef.current = editor;
                    monacoRef.current = monaco;
                    if (!monacoDisposeRef.current) {
                      const install = () => {
                        const disposeLaravel = installLaravelMonacoProviders(monaco, () => laravelIndexRef.current);
                        const disposeTailwind = installTailwindMonacoProviders(monaco);
                        monacoDisposeRef.current = () => {
                          try {
                            disposeTailwind();
                          } finally {
                            disposeLaravel();
                          }
                        };
                      };

                      const hasPhp = (() => {
                        try {
                          return (monaco.languages.getLanguages?.() ?? []).some((l: any) => l?.id === "php");
                        } catch {
                          return false;
                        }
                      })();
                      if (hasPhp) {
                        install();
                      } else {
                        void import("monaco-editor/esm/vs/basic-languages/php/php.contribution")
                          .catch(() => {})
                          .finally(() => install());
                      }
                    }
                  }}
                  onChange={(v) => {
                    setText(v ?? "");
                    setDirty(true);
                    setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text: v ?? "", dirty: true } }));
                  }}
                  options={{
                    fontSize: 13,
                    minimap: { enabled: false },
                    wordWrap: "on",
                    quickSuggestions: { other: true, comments: false, strings: true },
                    suggestOnTriggerCharacters: true
                  }}
                />
              </div>
            </div>
          ) : null}

          {/* Preview Iframe (shown if view is "preview" or "split") */}
          {view !== "code" ? (
            <div className={`relative min-h-0 min-w-0 bg-white select-auto ${view === "split" ? "w-1/2" : "flex-1"}`}>
              <iframe
                key={iframeKey}
                ref={iframeRef}
                className="h-full w-full bg-white border-0"
                src={swControlled && toPreviewHref(previewPath) ? toPreviewHref(previewPath)! : (previewUrl ?? "about:blank")}
                title="preview"
                onLoad={() => {
                  try {
                    const w = iframeRef.current?.contentWindow;
                    if (!w) return;
                    const loc = w.location;
                    const path = loc.pathname + loc.search + loc.hash;
                    const basePath = previewBasePath.current;
                    if (basePath && path.startsWith(basePath)) {
                      const rel = path.slice(basePath.length) || "/";
                      setPreviewPath(rel.startsWith("/") ? rel : `/${rel}`);
                    }
                  } catch {
                    // ignore
                  } finally {
                    detectPreviewError();
                  }
                }}
              />
              {!swControlled ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/40 text-slate-700 backdrop-blur-[2px] z-10 transition-opacity">
                  <div className="flex items-center gap-2.5 rounded-full bg-white/95 px-4 py-2 shadow-lg ring-1 ring-black/5 text-xs font-medium text-slate-800">
                    <div className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-slate-300 border-t-slate-700" />
                    <span>Connecting Service Worker runtime…</span>
                  </div>
                </div>
              ) : null}
              {previewError ? (
                <div className="absolute inset-0 flex flex-col bg-white/95 p-4 text-slate-900 backdrop-blur z-20">
                  <div className="mb-2 flex items-center justify-between">
                    <div className="text-sm font-semibold">Preview error</div>
                    <div className="flex items-center gap-2">
                      <button
                        className="rounded-lg border border-red-300 bg-red-50 text-red-700 px-2.5 py-1 text-xs hover:bg-red-100 font-medium"
                        onClick={() => {
                          setPreviewError(null);
                          reset().catch(() => {});
                        }}
                        title="Reset the workspace to fresh base image"
                      >
                        Reset Playground
                      </button>
                      <button
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50"
                        onClick={() => {
                          const href = toPreviewHref(previewPath);
                          if (!href) return;
                          window.open(href, "_blank", "noopener,noreferrer");
                        }}
                      >
                        Open
                      </button>
                      <button
                        className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs hover:bg-slate-50"
                        onClick={() => setPreviewError(null)}
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                  <pre className="mono min-h-0 flex-1 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs leading-5 text-slate-800">
                    {previewError}
                  </pre>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {/* Backdrop overlay when a floating panel is active */}
      {activeFloatingPanel !== null ? (
        <div
          className="fixed inset-0 z-30 bg-black/25 backdrop-blur-[1.5px] transition-opacity"
          onClick={() => setActiveFloatingPanel(null)}
        />
      ) : null}

      {/* Floating Cards (positioned directly above FloatingDock) */}
      {activeFloatingPanel === "terminal" ? (
        <FloatingTerminalCard
          api={api}
          onClose={() => setActiveFloatingPanel(null)}
          onReloadPreview={() => schedulePreviewReload()}
        />
      ) : null}

      {activeFloatingPanel === "config" || activeFloatingPanel === "site-settings" ? (
        <FloatingSiteSettingsCard
          status={status}
          phpPlatform={phpPlatform}
          onClose={() => setActiveFloatingPanel(null)}
          onApply={() => {
            schedulePreviewReload();
          }}
          onReset={() => reset().catch(() => {})}
          onClearData={() => clearPlaygroundData().catch(() => {})}
          onOpenComposer={() => {
            setActiveFloatingPanel(null);
            setComposerPackagesError(null);
            setComposerPackagesNotice(null);
            setComposerPreflight(null);
            setComposerPackagesOpen(true);
            refreshComposerPackages().catch(() => {});
          }}
          onOpenCompanion={() => {
            setActiveFloatingPanel(null);
            setRemoteToolingError(null);
            setRemoteToolingOpen(true);
          }}
        />
      ) : null}

      {activeFloatingPanel === "logs" ? (
        <FloatingLogsCard
          logs={logs}
          onClose={() => setActiveFloatingPanel(null)}
          onClear={() => setLogs([])}
        />
      ) : null}

      {activeFloatingPanel === "database" && api ? (
        <FloatingDatabaseCard
          api={api}
          onClose={() => setActiveFloatingPanel(null)}
          previewUrl={previewUrl}
        />
      ) : null}

      {/* Floating Dock at bottom center */}
      <FloatingDock
        previewPath={previewPath}
        setPreviewPath={setPreviewPath}
        onNavigate={() => {
          const href = toPreviewHref(previewPath);
          if (!href) return;
          setPreviewError(null);
          setIframeKey((k) => k + 1);
          if (iframeRef.current) iframeRef.current.src = href;
        }}
        onReload={() => {
          const href = toPreviewHref(previewPath);
          setPreviewError(null);
          setIframeKey((k) => k + 1);
          if (iframeRef.current && href) iframeRef.current.src = href;
        }}
        autoSaveStatus={autoSaveStatus}
        dirty={dirty}
        onSave={() => {
          if (dirty) saveFile().catch(() => {});
        }}
        view={view}
        onToggleLayout={() => {
          setView((curr) => {
            if (curr === "preview") {
              setFilesOpen(true);
              return "split";
            }
            // If editor is already opened (split or code), toggle the preview pane:
            // split <-> code. Does NOT kick the user out of the editor back to preview!
            return curr === "split" ? "code" : "split";
          });
        }}
        onSetPreview={() => {
          setView("preview");
          setFilesOpen(false);
        }}
        onSetEditor={() => {
          // Always ensures editor is open in split view with files, never closes back to preview!
          setView("split");
          setFilesOpen(true);
        }}
        activePanel={activeFloatingPanel}
        setActivePanel={(panel) => {
          setActiveFloatingPanel(panel);
          if (panel === "packages") {
            setComposerPackagesError(null);
            setComposerPackagesNotice(null);
            setComposerPreflight(null);
            refreshComposerPackages().catch(() => {});
          }
          if (panel && view === "preview") setFilesOpen(false);
        }}
        onReset={() => reset().catch(() => {})}
        onDuplicate={() => duplicateCurrent().catch(() => {})}
        onOpenImport={() => {
          setImportError(null);
          setImportOpen(true);
        }}
        filesOpen={filesOpen}
        onToggleFiles={() => {
          setFilesOpen((v) => {
            const next = !v;
            if (next && view === "preview") setActiveFloatingPanel(null);
            return next;
          });
        }}
      />

      {quickOpenOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/20 p-4"
          onMouseDown={() => setQuickOpenOpen(false)}
        >
          <div
            className="mt-12 w-full max-w-[760px] overflow-hidden rounded-lg border border-border bg-panel shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-border px-3 py-2">
              <input
                ref={quickOpenRef}
                className="mono w-full rounded-md border border-border bg-black/5 px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand/60"
                placeholder="Go to file… (Ctrl/⌘+P)"
                value={quickOpenQuery}
                onChange={(e) => {
                  setQuickOpenQuery(e.target.value);
                  setQuickOpenSelected(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setQuickOpenOpen(false);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setQuickOpenSelected((i) => Math.min(i + 1, Math.max(0, quickOpenResults.length - 1)));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setQuickOpenSelected((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const pick = quickOpenResults[quickOpenSelected];
                    if (!pick) return;
                    openFile(pick).catch(() => {});
                    setQuickOpenOpen(false);
                  }
                }}
              />
              <div className="mt-1 text-[11px] text-muted">
                {filesIndex ? `${quickOpenResults.length} results` : "Indexing files…"}
              </div>
            </div>
            <div className="max-h-[420px] overflow-auto px-2 py-2">
              {quickOpenResults.map((p, idx) => (
                <div
                  key={p}
                  className={`mono cursor-pointer rounded px-2 py-1 text-xs ${
                    idx === quickOpenSelected ? "bg-black/10" : "hover:bg-black/5"
                  }`}
                  onMouseEnter={() => setQuickOpenSelected(idx)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    openFile(p).catch(() => {});
                    setQuickOpenOpen(false);
                  }}
                  title={p}
                >
                  {p.replace("/workspace/", "")}
                </div>
              ))}
              {!quickOpenResults.length ? <div className="px-2 py-2 text-xs text-muted">No matches.</div> : null}
            </div>
          </div>
        </div>
      ) : null}

      {searchOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-900/20 p-4"
          onMouseDown={() => setSearchOpen(false)}
        >
          <div
            className="mt-12 w-full max-w-[860px] overflow-hidden rounded-lg border border-border bg-panel shadow-xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-border px-3 py-2">
              <input
                ref={searchRef}
                className="mono w-full rounded-md border border-border bg-black/5 px-3 py-2 text-sm text-slate-900 outline-none focus:border-brand/60"
                placeholder="Search… (Ctrl/⌘+Shift+F)"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setSearchSelected(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    setSearchOpen(false);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    const max = Math.max(0, (searchResults?.length ?? 0) - 1);
                    setSearchSelected((i) => Math.min(i + 1, max));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setSearchSelected((i) => Math.max(i - 1, 0));
                  } else if (e.key === "Enter") {
                    e.preventDefault();
                    const pick = searchResults?.[searchSelected];
                    if (!pick) return;
                    jumpToMatch(pick);
                    setSearchOpen(false);
                  }
                }}
              />
              <div className="mt-1 flex items-center justify-between text-[11px] text-muted">
                <div>
                  {searchResults === null
                    ? "Type to search. (Skips vendor/, node_modules/, cache.)"
                    : `${searchResults.length} matches`}
                </div>
                <button
                  className="rounded-md border border-border bg-black/5 px-2 py-1 text-[11px] hover:border-slate-300"
                  onClick={() => setSearchOpen(false)}
                >
                  Close
                </button>
              </div>
            </div>
            <div className="max-h-[520px] overflow-auto px-2 py-2">
              {searchResults && searchResults.length ? (
                searchResults.map((m, idx) => (
                  <div
                    key={`${m.path}:${m.line}:${m.column}:${idx}`}
                    className={`cursor-pointer rounded px-2 py-2 ${idx === searchSelected ? "bg-black/10" : "hover:bg-black/5"}`}
                    onMouseEnter={() => setSearchSelected(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      jumpToMatch(m);
                      setSearchOpen(false);
                    }}
                    title={m.path}
                  >
                    <div className="mono flex items-center justify-between text-xs">
                      <span className="truncate">{m.path.replace("/workspace/", "")}</span>
                      <span className="ml-3 shrink-0 text-muted">
                        {m.line}:{m.column}
                      </span>
                    </div>
                    <div className="mono mt-1 truncate text-[11px] text-muted">{m.lineText}</div>
                  </div>
                ))
              ) : searchResults ? (
                <div className="px-2 py-3 text-xs text-muted">No matches.</div>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      <SnapshotsModal
        open={activeFloatingPanel === "playgrounds" || snapshotsOpen}
        snapshots={snapshots}
        loading={snapshotsLoading}
        onClose={() => {
          setActiveFloatingPanel(null);
          setSnapshotsOpen(false);
        }}
        onRefresh={() => refreshSnapshots().catch(() => {})}
        onSave={(name) => saveSnapshot(name).catch(() => {})}
        onRestore={(name) => restoreSnapshot(name).catch(() => {})}
        onDelete={(name) => deleteSnapshot(name).catch(() => {})}
      />

      <ImportZipModal
        open={importOpen}
        busy={importBusy}
        error={importError}
        onClose={() => {
          if (importBusy) return;
          setImportOpen(false);
        }}
        onImport={(file, options) => importZip(file, options).catch(() => {})}
      />

      <RemoteToolingModal
        open={remoteToolingOpen}
        busy={remoteToolingBusy}
        error={remoteToolingError}
        notice={remoteToolingNotice}
        connected={remoteToolingConnected}
        job={toolingJob?.kind === "build" ? toolingJob : null}
        cache={toolingCache}
        cacheBusy={toolingCacheBusy}
        onRefreshCache={() => manageToolingCache().catch(() => {})}
        onClearCache={() => manageToolingCache(true).catch(() => {})}
        config={remoteToolingConfig}
        onClose={() => {
          if (remoteToolingBusy) return;
          setRemoteToolingOpen(false);
        }}
        onSave={(next) => saveRemoteTooling(next)}
        onTest={(next) => testRemoteTooling(next).catch(() => {})}
        onBuild={(next) => remoteBuild(next).catch(() => {})}
        onCancelJob={() => cancelActiveToolingJob().catch(() => {})}
      />

      <ComposerPackagesModal
        open={composerPackagesOpen || activeFloatingPanel === "packages"}
        connected={true}
        installed={composerPackages}
        searchResults={composerSearchResults}
        loading={composerPackagesLoading}
        busy={composerPackagesBusy}
        error={composerPackagesError}
        notice={composerPackagesNotice}
        preflight={composerPreflight}
        job={null}
        activeOperation={activeComposerOp}
        initialTab={composerInitialTab}
        onOpenActiveOperation={() => setComposerInstallModalOpen(true)}
        onClose={() => {
          if (composerPackagesBusy) return;
          setComposerPackagesOpen(false);
          setActiveFloatingPanel((curr) => (curr === "packages" ? null : curr));
        }}
        onRefresh={() => refreshComposerPackages().catch(() => {})}
        onConnect={() => {}}
        onSearch={(query) => searchComposerPackages(query).catch(() => {})}
        onPreflight={(packageName, constraint, dev) => preflightComposerPackage(packageName, constraint, dev).catch(() => {})}
        onClearPreflight={() => setComposerPreflight(null)}
        onRequire={(packageName, constraint, dev) => runComposerPackageAction("require", packageName, constraint, dev).catch(() => {})}
        onUpdate={(packageName, dev) => runComposerPackageAction("update", packageName, "", dev).catch(() => {})}
        onUpdateAll={() => runComposerPackageAction("update", "*", "", false).catch(() => {})}
        onRemove={(packageName, dev) => runComposerPackageAction("remove", packageName, "", dev).catch(() => {})}
        onCancelJob={() => cancelActiveToolingJob().catch(() => {})}
      />

      <ComposerInstallModal
        open={composerInstallModalOpen}
        operation={activeComposerOp}
        onClose={() => {
          setComposerInstallModalOpen(false);
          if (activeComposerOp?.status !== "running") {
            setActiveComposerOp(null);
          }
        }}
        onRetry={() => {
          if (!activeComposerOp) return;
          const op = activeComposerOp;
          const action = op.type === "install" ? "require" : op.type === "remove" ? "remove" : "update";
          runComposerPackageAction(action, op.packageName, op.constraint || "", op.dev || false).catch(() => {});
        }}
        onViewInstalled={() => {
          setComposerInstallModalOpen(false);
          setActiveComposerOp(null);
          setComposerInitialTab("installed");
          setComposerPackagesOpen(true);
          refreshComposerPackages().catch(() => {});
        }}
      />

      <ChangesModal
        open={changesOpen}
        loading={changesLoading}
        busy={changesBusy}
        error={changesError}
        changes={changes}
        onClose={() => {
          if (changesBusy) return;
          setChangesOpen(false);
        }}
        onRefresh={() => refreshChanges().catch(() => {})}
        onOpenFile={(p) => openFile(p).catch(() => {})}
        onViewDiff={(p) => viewDiff(p).catch(() => {})}
        onRevertPaths={(paths) => revertPathsNow(paths).catch(() => {})}
        onRevertAll={() => {
          const c = changes;
          if (!c) return;
          const all = [...(c.added ?? []), ...(c.modified ?? []), ...(c.deleted ?? [])];
          revertPathsNow(all).catch(() => {});
        }}
        onSetBaseline={() => setBaselineNow().catch(() => {})}
      />

      <DiffModal
        open={diffOpen}
        title={diffPath ? diffPath.replace("/workspace/", "") : "Diff"}
        language={diffPath ? languageForPath(diffPath) : "plaintext"}
        baseline={diffBaseline}
        current={diffCurrent}
        note={diffNote}
        loading={diffLoading}
        error={diffError}
        onClose={() => {
          if (diffLoading) return;
          setDiffOpen(false);
        }}
      />

      <BlueprintModal
        open={activeFloatingPanel === "blueprint" || blueprintOpen}
        api={api}
        status={status}
        onClose={() => {
          setActiveFloatingPanel(null);
          setBlueprintOpen(false);
        }}
      />

      <EmailModal
        open={activeFloatingPanel === "email" || emailOpen}
        api={api}
        onClose={() => {
          setActiveFloatingPanel(null);
          setEmailOpen(false);
        }}
      />

      <SiteSettingsModal
        open={siteSettingsOpen}
        status={status}
        phpPlatform={phpPlatform}
        swControlled={swControlled}
        swStale={swStale}
        swActiveByPing={swActiveByPing}
        onClose={() => setSiteSettingsOpen(false)}
        onOpenComposer={() => {
          setComposerPackagesError(null);
          setComposerPackagesNotice(null);
          setComposerPreflight(null);
          setComposerPackagesOpen(true);
          refreshComposerPackages().catch(() => {});
        }}
        onOpenCompanion={() => {
          setRemoteToolingError(null);
          setRemoteToolingOpen(true);
        }}
        onReset={() => reset().catch(() => {})}
        onClearData={() => clearPlaygroundData().catch(() => {})}
      />

      <ExportModal
        open={activeFloatingPanel === "export" || exportOpen}
        busy={changesBusy}
        onClose={() => {
          setActiveFloatingPanel(null);
          setExportOpen(false);
        }}
        onExportFullZip={() => exportZip().catch(() => {})}
        onExportCleanZip={() => exportCleanZip().catch(() => {})}
      />
    </div>
  );
}
