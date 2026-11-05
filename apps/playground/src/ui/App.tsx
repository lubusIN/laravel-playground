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
import { Header } from "./components/Header";
import { QuickSearchPopover } from "./components/QuickSearchPopover";
import { FileExplorer } from "./components/FileExplorer";
import { ImportZipModal } from "./components/ImportZipModal";
import { LogsPanel } from "./components/LogsPanel";
import { ChangesModal } from "./components/ChangesModal";
import { SnapshotsModal, generateDefaultSnapshotName } from "./components/SnapshotsModal";
import { RenameProjectModal } from "./components/RenameProjectModal";
import { DeleteProjectModal } from "./components/DeleteProjectModal";
import { CreateNewProjectModal } from "./components/CreateNewProjectModal";
import { DuplicateProjectModal, DuplicateSuccessModal } from "./components/DuplicateProjectModal";
import {
  WelcomeScreen,
  type AdvancedSetupOptions,
  DEFAULT_ADVANCED_SETUP_OPTIONS
} from "./components/WelcomeScreen";
import {
  WorkspaceInitScreen,
  type LogEntryItem,
  type InitStage,
  type ProgressState
} from "./components/WorkspaceInitScreen";
import {
  loadProjectRecords,
  saveProjectRecords,
  getActiveProjectId,
  setActiveProjectId,
  syncProjectsWithSnapshots,
  getRecentProjects,
  renameProject,
  generateDuplicateName,
  removeProjectRecord,
  getProjectWorkspaceState,
  saveProjectWorkspaceState,
  removeProjectWorkspaceState,
  cloneProjectWorkspaceState,
  generateProjectSnapshotName,
  getProjectSnapshotCandidates,
  STORAGE_KEY_ACTIVE_PROJECT_ID,
  type ProjectRecord,
  type ProjectEnvironment,
  type ProjectId,
  type SnapshotId
} from "./projects/projectService";
import {
  fileChangeNotifier,
  AutoRefreshCoordinator,
  getProjectAutoRefresh,
  setProjectAutoRefresh,
  getProjectAutoBuild,
  setProjectAutoBuild,
  classifyFileChange
} from "./preview/autoRefreshService";
import { isExcludedFromTracking } from "../php/trackingExclusions";
import { RemoteToolingModal } from "./components/RemoteToolingModal";
import { KeyboardShortcutsModal } from "./components/KeyboardShortcutsModal";
import { BlueprintModal } from "./components/BlueprintModal";
import { EmailModal } from "./components/EmailModal";
import { SiteSettingsModal } from "./components/SiteSettingsModal";
import { DependencyRecoveryCard } from "./components/DependencyRecoveryCard";
import { PreviewErrorCard } from "./components/PreviewErrorCard";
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
import { setupPlaygroundMonaco, PLAYGROUND_THEME_NAME } from "./monaco/playgroundEditorSetup";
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
  // Lightweight synchronous check on initial render
  const initialRecords = useMemo(() => loadProjectRecords(), []);
  const initialActiveId = useMemo(() => getActiveProjectId(), []);
  const initialTargetProject = useMemo(() => {
    return (
      (initialActiveId ? initialRecords.find((p) => p.id === initialActiveId) : null) ||
      (initialRecords.length > 0
        ? [...initialRecords].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]
        : null)
    );
  }, [initialRecords, initialActiveId]);
  const initialWsState = useMemo(() => {
    return initialTargetProject ? getProjectWorkspaceState(initialTargetProject.id) : null;
  }, [initialTargetProject]);

  const [api, setApi] = useState<PlaygroundApi | null>(null);
  const [status, setStatus] = useState<PlaygroundStatus | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string>(() => initialWsState?.previewPath || "/");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [terminalHeight, setTerminalHeight] = useState(220);
  const [bottomTab, setBottomTab] = useState<"terminal" | "logs" | "db">("terminal");
  const [terminalInitialCommand, setTerminalInitialCommand] = useState<string>("php artisan route:list");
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
  const [changes, setChanges] = useState<null | {
    baselineReady: boolean;
    trackingUnavailable?: boolean;
    added: string[];
    modified: string[];
    deleted: string[];
  }>(null);
  const changesRequestIdRef = useRef(0);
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

  const [selectedPath, setSelectedPath] = useState<string>(() =>
    initialWsState?.activeFile || "/workspace/routes/web.php"
  );
  const [text, setText] = useState<string>("");
  const [dirty, setDirty] = useState(false);
  const [projectName, setProjectName] = useState<string>(() =>
    initialTargetProject ? initialTargetProject.name : "Laravel"
  );
  const [projectRecords, setProjectRecords] = useState<ProjectRecord[]>(() => initialRecords);
  const [activeProjectId, setActiveProjectIdState] = useState<string | null>(() =>
    initialTargetProject ? initialTargetProject.id : null
  );
  const [renameModalOpen, setRenameModalOpen] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [duplicateModalOpen, setDuplicateModalOpen] = useState(false);
  const [duplicateSourceProject, setDuplicateSourceProject] = useState<ProjectRecord | null>(null);
  const [duplicateError, setDuplicateError] = useState<string | null>(null);
  const [duplicateSuccessProject, setDuplicateSuccessProject] = useState<{ id: string; name: string } | null>(null);
  const [switchStages, setSwitchStages] = useState<InitStage[] | null>(null);
  const [switchProgress, setSwitchProgress] = useState<ProgressState | null>(null);
  const [switchSourceProjectId, setSwitchSourceProjectId] = useState<string | null>(null);
  const isSwitchingProjectRef = useRef(false);
  const [createNewProjectModalOpen, setCreateNewProjectModalOpen] = useState(false);
  const [isDuplicatingProject, setIsDuplicatingProject] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<ProjectRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isDeletingProjectRef = useRef(false);

  // Screen navigation & startup flow state
  const [appScreen, setAppScreen] = useState<"welcome" | "initializing" | "workspace">(() =>
    initialTargetProject ? "initializing" : "welcome"
  );
  const [initActionType, setInitActionType] = useState<"new" | "continue" | "import" | "switch">("continue");
  const [initProjectName, setInitProjectName] = useState<string>(() =>
    initialTargetProject ? initialTargetProject.name : "Laravel"
  );
  const [initLogs, setInitLogs] = useState<LogEntryItem[]>([]);
  const [initError, setInitError] = useState<string | null>(null);
  const [pendingSetupOptions, setPendingSetupOptions] = useState<AdvancedSetupOptions>(DEFAULT_ADVANCED_SETUP_OPTIONS);
  const [importInitialFile, setImportInitialFile] = useState<File | null>(null);

  const [openFiles, setOpenFiles] = useState<string[]>(() =>
    initialWsState?.openFiles && initialWsState.openFiles.length > 0
      ? initialWsState.openFiles
      : ["/workspace/routes/web.php"]
  );

  const startupAutoRestoreRef = useRef(false);

  // Auto-restore project on browser refresh
  useEffect(() => {
    if (startupAutoRestoreRef.current) return;
    startupAutoRestoreRef.current = true;

    const records = loadProjectRecords();
    if (records.length === 0) {
      setAppScreen("welcome");
      return;
    }

    const activeId = getActiveProjectId();
    const targetProject =
      (activeId ? records.find((p) => p.id === activeId) : null) ||
      [...records].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];

    if (targetProject) {
      startInitialization("continue", targetProject);
    } else {
      setAppScreen("welcome");
    }
  }, []);

  // Persist workspace state (open files, active file, preview path) when active project or workspace changes
  useEffect(() => {
    if (!activeProjectId || appScreen !== "workspace") return;
    saveProjectWorkspaceState(activeProjectId, {
      openFiles,
      activeFile: selectedPath,
      previewPath
    });
  }, [activeProjectId, appScreen, openFiles, selectedPath, previewPath]);

  const recentProjects = useMemo(() => {
    return getRecentProjects(projectRecords, activeProjectId || "", 5);
  }, [projectRecords, activeProjectId]);

  const lastProject = useMemo(() => {
    if (recentProjects.length > 0) return recentProjects[0];
    if (projectRecords.length > 0) {
      return [...projectRecords].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
    }
    return null;
  }, [recentProjects, projectRecords]);
  const [quickSearchOpen, setQuickSearchOpen] = useState(false);
  const [quickSearchMode, setQuickSearchMode] = useState<"files" | "code">("files");
  const [keyboardShortcutsOpen, setKeyboardShortcutsOpen] = useState(false);
  const [buildState, setBuildState] = useState<"ready" | "installing" | "building" | "completed" | "failed">("ready");
  const [buildError, setBuildError] = useState<string | null>(null);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(() =>
    getProjectAutoRefresh(activeProjectId || "default")
  );
  const [autoBuildEnabled, setAutoBuildEnabled] = useState<boolean>(() =>
    getProjectAutoBuild(activeProjectId || "default")
  );
  const [assetsStale, setAssetsStale] = useState<boolean>(false);
  const lastPreviewInteractionRef = useRef<number>(0);
  const coordinatorRef = useRef<AutoRefreshCoordinator | null>(null);
  const isBuildingRef = useRef<boolean>(false);
  const [fileBuffers, setFileBuffers] = useState<Record<string, { text: string; dirty: boolean }>>({});
  const dirtyFiles = useMemo(() => {
    const set = new Set<string>();
    if (dirty && selectedPath) set.add(selectedPath);
    for (const [p, buf] of Object.entries(fileBuffers)) {
      if (buf.dirty) set.add(p);
    }
    return set;
  }, [dirty, selectedPath, fileBuffers]);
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
  const lastEditorViewRef = useRef<"code" | "split">("split");

  useEffect(() => {
    if (view === "code" || view === "split") {
      lastEditorViewRef.current = view;
    }
  }, [view]);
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

  function reloadPreviewNow() {
    try {
      const iframe = iframeRef.current;
      if (iframe && iframe.contentWindow) {
        iframe.contentWindow.location.reload();
        setPreviewError(null);
        return;
      }
    } catch {
      // Content window reload unavailable (cross-origin)
    }
    setPreviewError(null);
    setIframeKey((k) => k + 1);
  }

  function schedulePreviewReload() {
    if (previewReloadTimer.current !== null) {
      window.clearTimeout(previewReloadTimer.current);
      previewReloadTimer.current = null;
    }
    previewReloadTimer.current = window.setTimeout(() => {
      previewReloadTimer.current = null;
      reloadPreviewNow();
    }, 250);
  }

  const isUserInteracting = (): boolean => {
    const timeSinceInteraction = Date.now() - lastPreviewInteractionRef.current;
    if (timeSinceInteraction < 3000) return true;

    try {
      const doc = iframeRef.current?.contentDocument;
      if (doc) {
        const activeEl = doc.activeElement;
        if (
          activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.tagName === "SELECT" ||
            (activeEl as HTMLElement).isContentEditable)
        ) {
          return true;
        }
      }
    } catch {
      // Cross-origin fallback
    }

    return false;
  };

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
      (window as any).__lpNodeRuntime = nodeRuntime;
      const p = await a.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);

      a.getPhpPlatform().then(setPhpPlatform).catch(() => {});
      refreshProjectName(a).catch(() => {});
      await loadFile(a, selectedPath);
    } catch (e) {
      setBootError(e instanceof Error ? e.message : String(e));
    }
  }

  async function startInitialization(
    action: "new" | "continue" | "import" | "switch",
    targetProject?: ProjectRecord | null,
    environmentOrOptions?: ProjectEnvironment | AdvancedSetupOptions,
    customName?: string,
    zipFile?: File
  ) {
    setInitActionType(action);
    setInitError(null);
    setBootError(null);
    if (environmentOrOptions && "composerInstall" in environmentOrOptions) {
      setPendingSetupOptions(environmentOrOptions);
    }

    const name = customName?.trim() || (action === "continue" && targetProject ? targetProject.name : "My Laravel Project");
    setInitProjectName(name);

    if (action === "import") {
      if (zipFile) {
        setImportInitialFile(zipFile);
      }
      setImportOpen(true);
      try {
        const a = await getPlaygroundApi();
        setApi(() => a);
        (window as any).__lpApi = a;
        (window as any).__lpNodeRuntime = nodeRuntime;
      } catch (e) {
        setInitError(e instanceof Error ? e.message : String(e));
      }
      return;
    }

    setAppScreen("initializing");

    try {
      const a = await getPlaygroundApi();
      setApi(() => a);
      (window as any).__lpApi = a;
      (window as any).__lpNodeRuntime = nodeRuntime;

      const p = await a.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);
      a.getPhpPlatform().then(setPhpPlatform).catch(() => {});

      if (action === "new") {
        // Safe project preservation: if there's an active project, flush it first
        const currentActiveId = activeProjectId || getActiveProjectId();
        const existingRecords = loadProjectRecords();
        const previousRecord = existingRecords.find((p) => p.id === currentActiveId);
        if (previousRecord) {
          try {
            const snapName = previousRecord.snapshotName || `proj-snap-${previousRecord.id}`;
            await a.saveSnapshot(snapName);
            previousRecord.snapshotName = snapName;
            previousRecord.lastOpenedAt = Date.now();
            saveProjectRecords(existingRecords);
            saveProjectWorkspaceState(previousRecord.id, {
              openFiles,
              activeFile: selectedPath,
              previewPath
            });
          } catch (snapErr) {
            console.warn("Could not checkpoint current project before creating new:", snapErr);
          }
        }

        await a.reset();
        nodeRuntime.cleanProject().catch(() => {});

        const newId = `project-${Date.now()}`;
        const finalName = customName?.trim() || "My Laravel Project";
        const env: ProjectEnvironment =
          environmentOrOptions && "laravelVersion" in environmentOrOptions
            ? environmentOrOptions
            : { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" };

        const newRecord: ProjectRecord = {
          id: newId,
          name: finalName,
          createdAt: Date.now(),
          lastOpenedAt: Date.now(),
          snapshotName: `proj-snap-${newId}`,
          environment: env
        };

        if (env.laravelVersion === "13.x") {
          try {
            const composerText = await a.readText("/workspace/composer.json");
            const composer = JSON.parse(composerText);
            if (composer && typeof composer === "object") {
              composer.require = composer.require || {};
              composer.require["laravel/framework"] = "^13.0";
              composer.require["php"] = "^8.3";
              await a.writeText("/workspace/composer.json", JSON.stringify(composer, null, 4));
            }
          } catch (e) {
            console.warn("Could not configure Laravel 13 composer.json:", e);
          }
        }

        // Run standard initial migrations on the fresh SQLite database
        try {
          await a.runArtisan(["migrate", "--force"]);
        } catch (err) {
          console.warn("Initial migration failed:", err);
        }

        // Checkpoint the fresh project snapshot
        try {
          await a.saveSnapshot(`proj-snap-${newId}`);
        } catch (snapErr) {
          console.warn("Initial snapshot save failed:", snapErr);
        }

        const freshList = loadProjectRecords();
        const updated = [newRecord, ...freshList.filter((rec) => rec.id !== newId)];
        setProjectRecords(updated);
        saveProjectRecords(updated);
        setActiveProjectId(newId);
        setActiveProjectIdState(newId);
        setProjectName(finalName);

        setOpenFiles(["/workspace/routes/web.php"]);
        setSelectedPath("/workspace/routes/web.php");
        setPreviewPath("/");
        saveProjectWorkspaceState(newId, {
          openFiles: ["/workspace/routes/web.php"],
          activeFile: "/workspace/routes/web.php",
          previewPath: "/"
        });

        await loadFile(a, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
        setFilesIndex(null);
        setSearchResults(null);
        setExplorerKey((k) => k + 1);
        setIframeKey((k) => k + 1);
      } else if (action === "continue") {
        const proj = targetProject || lastProject;
        if (proj) {
          const currentActive = activeProjectId || getActiveProjectId();
          if (proj.snapshotName && proj.id !== currentActive) {
            try {
              await a.loadSnapshot(proj.snapshotName);
            } catch (snapErr) {
              console.warn("Snapshot restore failed, continuing with active workspace:", snapErr);
            }
          }

          // On refresh/startup, if dependencies are incomplete, attempt local restoration from snapshot
          try {
            const initStatus = await a.getStatus();
            if (!initStatus.dependenciesComplete && a.restoreDependencies) {
              const snapName = proj.snapshotName || (proj.id ? `proj-snap-${proj.id}` : undefined);
              const res = await a.restoreDependencies(snapName);
              if (res.ok) {
                setStatus(await a.getStatus());
                schedulePreviewReload();
              }
            }
          } catch (autoErr) {
            console.warn("Initial dependency restoration failed:", autoErr);
          }
          const freshList = loadProjectRecords();
          const updated = freshList.map((r) => (r.id === proj.id ? { ...r, lastOpenedAt: Date.now() } : r));
          setProjectRecords(updated);
          saveProjectRecords(updated);
          setActiveProjectId(proj.id);
          setActiveProjectIdState(proj.id);
          setProjectName(proj.name);

          // Restore workspace tab and preview state
          const savedWs = getProjectWorkspaceState(proj.id);
          const targetFile = savedWs?.activeFile || "/workspace/routes/web.php";
          if (savedWs?.openFiles && savedWs.openFiles.length > 0) {
            setOpenFiles(savedWs.openFiles);
          } else {
            setOpenFiles([targetFile]);
          }
          if (savedWs?.previewPath) {
            setPreviewPath(savedWs.previewPath);
          }
          await loadFile(a, targetFile);
        } else {
          await refreshProjectName(a);
          await loadFile(a, selectedPath || "/workspace/routes/web.php");
        }
      }

      setAppScreen("workspace");
    } catch (e) {
      console.error("Initialization failed:", e);
      setInitError(e instanceof Error ? e.message : String(e));
      // In case of new project creation failure, attempt safe rollback to previous project
      if (action === "new") {
        const currentActiveId = activeProjectId || getActiveProjectId();
        const records = loadProjectRecords();
        const prev = records.find((p) => p.id === currentActiveId);
        if (prev) {
          const targetApi = api || (window as any).__lpApi;
          if (targetApi && prev.snapshotName) {
            try {
              await targetApi.loadSnapshot(prev.snapshotName);
              setActiveProjectId(prev.id);
              setActiveProjectIdState(prev.id);
              setProjectName(prev.name);
            } catch (rollErr) {
              console.warn("Rollback failed:", rollErr);
            }
          }
        }
      }
    }
  }

  async function refreshProjectName(targetApi: PlaygroundApi | null = api) {
    if (!targetApi) return;
    try {
      const currentActiveId = activeProjectId || getActiveProjectId();
      const records = loadProjectRecords();
      const existingRecord = records.find((r) => r.id === currentActiveId);
      if (
        existingRecord &&
        existingRecord.name &&
        existingRecord.name !== "Untitled Project" &&
        existingRecord.name !== "Laravel"
      ) {
        setProjectName(existingRecord.name);
        return;
      }

      // 1. Check .env APP_NAME
      try {
        const envText = await targetApi.readText("/workspace/.env");
        const match = envText.match(/^APP_NAME\s*=\s*(.*)$/m);
        if (match && match[1]) {
          const raw = match[1].trim().replace(/^['"]|['"]$/g, "");
          if (raw && raw !== "Laravel" && raw !== "Laravel Playground") {
            setProjectName(raw);
            const { projects, activeProject } = syncProjectsWithSnapshots(records, snapshots, raw, currentActiveId);
            setProjectRecords(projects);
            setActiveProjectIdState(activeProject.id);
            return;
          }
        }
      } catch {
        // ignore
      }

      // 2. Check composer.json name
      try {
        const composerText = await targetApi.readText("/workspace/composer.json");
        const parsed = JSON.parse(composerText);
        if (parsed && typeof parsed.name === "string" && parsed.name) {
          const pkgPart = parsed.name.includes("/") ? parsed.name.split("/")[1] : parsed.name;
          if (pkgPart && pkgPart !== "laravel") {
            const formatted = pkgPart
              .split(/[-_]/)
              .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ");
            setProjectName(formatted);
            const { projects, activeProject } = syncProjectsWithSnapshots(records, snapshots, formatted, currentActiveId);
            setProjectRecords(projects);
            setActiveProjectIdState(activeProject.id);
            return;
          }
        }
      } catch {
        // ignore
      }

      setProjectName("Laravel");
      const { projects, activeProject } = syncProjectsWithSnapshots(records, snapshots, "Laravel", currentActiveId);
      setProjectRecords(projects);
      setActiveProjectIdState(activeProject.id);
    } catch {
      setProjectName("Untitled Project");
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
    if (!api || isDeletingProjectRef.current) return;
    setAutoSaveStatus("saving");
    try {
      await api.writeText(selectedPath, text);
      setDirty(false);
      setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text, dirty: false } }));
      setAutoSaveStatus("saved");

      // Notify centralized file-change notification system
      fileChangeNotifier.notify({
        projectId: activeProjectId || "default",
        path: selectedPath,
        operation: "update",
        source: "editor",
        timestamp: Date.now()
      });

      // Fallback reload if AutoRefreshCoordinator is not mounted
      if (!coordinatorRef.current) {
        schedulePreviewReload();
      }
    } catch {
      setAutoSaveStatus("unsaved");
    }

    // Best-effort: keep IntelliSense hints up-to-date for common Laravel files.
    try {
      if (selectedPath === "/workspace/composer.json" || selectedPath === "/workspace/.env") {
        refreshProjectName(api).catch(() => {});
      }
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

  async function executeBuild(options?: { isAuto?: boolean }): Promise<boolean> {
    if (!api) return false;
    if (isBuildingRef.current || buildState === "building" || buildState === "installing") {
      return false;
    }

    isBuildingRef.current = true;
    setBuildError(null);
    setBuildState("building");

    const isAuto = Boolean(options?.isAuto);
    const prefix = isAuto ? "[AutoBuild]" : "[Build]";

    const emitLog = (chunk: string) => {
      window.dispatchEvent(new CustomEvent("lp:node-output", { detail: { chunk } }));
    };

    emitLog(`\r\n${prefix} Starting frontend asset build (Vite)...\r\n`);

    try {
      if (dirty) {
        await saveFile();
      }

      // Check if node_modules exists to indicate installing state
      const fs = nodeRuntime.isReady() ? nodeRuntime.getFs() : null;
      const hasModules = fs ? await fs.exists("/project/node_modules").catch(() => false) : false;
      if (!hasModules && !isAuto) {
        setBuildState("installing");
      }

      const syncService = new ProjectSyncService(api, nodeRuntime);
      const result = await syncService.build({
        skipInstall: isAuto,
        onOutput: emitLog,
      });

      if (result.success) {
        const currentRec = projectRecords.find((p) => p.id === activeProjectId);
        const snapName = currentRec?.snapshotName || (activeProjectId ? `proj-snap-${activeProjectId}` : undefined);
        if (snapName && api?.saveSnapshot) {
          try {
            await api.saveSnapshot(snapName);
          } catch (snapErr) {
            console.warn("Failed to update snapshot after build:", snapErr);
          }
        }

        setBuildState("completed");
        setAssetsStale(false);
        emitLog(`${prefix} Frontend build completed successfully. Refreshing preview...\r\n`);
        reloadPreviewNow();
        setTimeout(() => setBuildState("ready"), 3000);
        return true;
      } else {
        setBuildState("failed");
        setBuildError(result.error || "Build failed");
        emitLog(`${prefix} Frontend build failed: ${result.error || "Unknown error"}\r\n`);
        setTimeout(() => setBuildState("ready"), 6000);
        return false;
      }
    } catch (err: any) {
      setBuildState("failed");
      const msg = err?.message || String(err);
      setBuildError(msg);
      emitLog(`${prefix} Build error: ${msg}\r\n`);
      setTimeout(() => setBuildState("ready"), 6000);
      return false;
    } finally {
      isBuildingRef.current = false;
    }
  }

  async function handleBuildAssets() {
    await executeBuild({ isAuto: false });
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
      const buf = await api.exportZip({ includeVendor: false, includeSensitive: false });
      const blob = new Blob([buf], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `laravel-playground-clean-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Failed to export clean ZIP: " + (e instanceof Error ? e.message : String(e)));
      throw e;
    }
  }

  async function openFile(path: string, options?: { lineNumber?: number; column?: number }) {
    if (!api) return;
    if (view === "preview") {
      setView(lastEditorViewRef.current || "split");
      setFilesOpen(true);
    }
    // If we have a buffer for it, use it immediately (no async flicker).
    const cached = fileBuffers[path];
    if (cached) {
      setFileBuffers((prev) => ({ ...prev, [selectedPath]: { text, dirty } }));
      setOpenFiles((prev) => (prev.includes(path) ? prev : [...prev, path]));
      setSelectedPath(path);
      setText(cached.text);
      setDirty(cached.dirty);
    } else {
      await loadFile(api, path);
    }

    if (options?.lineNumber) {
      window.setTimeout(() => {
        const editor = editorRef.current;
        if (!editor) return;
        const col = options.column || 1;
        editor.setPosition({ lineNumber: options.lineNumber, column: col });
        editor.revealPositionInCenter({ lineNumber: options.lineNumber, column: col });
        editor.focus();
      }, 50);
    }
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
    await refreshProjectName(api);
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
      refreshChanges().catch(() => {});
    } finally {
      setInstallBusy(false);
    }
  }

  async function exportZip(options?: { includeVendor?: boolean; includeSensitive?: boolean }) {
    if (!api) return;
    try {
      const buffer = await api.exportZip(options);
      const blob = new Blob([buffer], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const isClean = options?.includeVendor === false;
      a.download = isClean
        ? `laravel-playground-clean-${new Date().toISOString().slice(0, 10)}.zip`
        : `laravel-playground-workspace-${new Date().toISOString().slice(0, 10)}.zip`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("Failed to export ZIP: " + (e instanceof Error ? e.message : String(e)));
      throw e;
    }
  }

  async function handleImportComplete(importedFileName?: string) {
    if (!api) return;
    try {
      const records = loadProjectRecords();
      let discoveredName = importedFileName ? importedFileName.replace(/\.zip$/i, "") : "";
      try {
        const envText = await api.readText("/workspace/.env");
        const match = envText.match(/^APP_NAME\s*=\s*(.*)$/m);
        if (match && match[1]) {
          const raw = match[1].trim().replace(/^['"]|['"]$/g, "");
          if (raw && raw !== "Laravel" && raw !== "Laravel Playground") {
            discoveredName = raw;
          }
        }
      } catch {}

      if (!discoveredName) {
        try {
          const compText = await api.readText("/workspace/composer.json");
          const parsed = JSON.parse(compText);
          if (parsed && typeof parsed.name === "string" && parsed.name) {
            const pkgPart = parsed.name.includes("/") ? parsed.name.split("/")[1] : parsed.name;
            if (pkgPart && pkgPart !== "laravel") {
              discoveredName = pkgPart
                .split(/[-_]/)
                .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
                .join(" ");
            }
          }
        } catch {}
      }

      const finalName = discoveredName || "Imported Project";
      const newId = `project-${Date.now()}`;
      const snapName = `proj-snap-${newId}`;

      try {
        await api.saveSnapshot(snapName);
      } catch (snapErr) {
        console.warn("Initial snapshot save for imported project failed:", snapErr);
      }

      const newRecord: ProjectRecord = {
        id: newId,
        name: finalName,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
        snapshotName: snapName,
        environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
      };

      const updated = [newRecord, ...records.filter((rec) => rec.id !== newId)];
      setProjectRecords(updated);
      saveProjectRecords(updated);
      setActiveProjectId(newId);
      setActiveProjectIdState(newId);
      setProjectName(finalName);
      saveProjectWorkspaceState(newId, {
        openFiles: ["/workspace/routes/web.php"],
        activeFile: "/workspace/routes/web.php",
        previewPath: "/"
      });

      const newStatus = await api.getStatus();
      setStatus(newStatus);
      setPreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      schedulePreviewReload();
      setImportOpen(false);
      setImportInitialFile(null);
      setAppScreen("workspace");
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
      refreshChanges().catch(() => {});
    } catch (err) {
      console.warn("handleImportComplete error:", err);
    }
  }

  async function importZip(file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) {
    if (!api) return;
    setImportError(null);
    setImportBusy(true);
    try {
      const buffer = await file.arrayBuffer();
      await api.importZip(buffer, { mode: options.mode, persistVendor: options.persistVendor });

      if (options.mode === "replace") {
        await handleImportComplete(file.name);
      } else {
        await refreshProjectName(api);
        const newStatus = await api.getStatus();
        setStatus(newStatus);
        setPreviewPath("/");
        setFilesIndex(null);
        setSearchResults(null);
        setExplorerKey((k) => k + 1);
        schedulePreviewReload();
        await loadFile(api, "/workspace/routes/web.php");
        refreshChanges().catch(() => {});
        setImportOpen(false);
        setImportInitialFile(null);
        setAppScreen("workspace");
      }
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

  async function saveSnapshot(name?: string) {
    if (!api) return;
    const existingNames = snapshots.map((s) => s.name);
    const n = name?.trim() || generateDefaultSnapshotName(existingNames);
    if (!n) return;

    if (dirty) {
      await saveFile();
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
    handleOpenDuplicateModal();
  }

  function handleOpenDuplicateModal(targetProject?: ProjectRecord) {
    const currentActiveId = activeProjectId || getActiveProjectId();
    const source = targetProject || projectRecords.find((p) => p.id === currentActiveId) || {
      id: currentActiveId || `proj-${Date.now()}`,
      name: projectName,
      lastOpenedAt: Date.now(),
      createdAt: Date.now()
    };
    setDuplicateSourceProject(source);
    setDuplicateError(null);
    setDuplicateSuccessProject(null);
    setDuplicateModalOpen(true);
  }

  async function handleConfirmDuplicate(newName: string): Promise<{ id: string; name: string }> {
    if (!api) throw new Error("Runtime is not initialized.");

    const source = duplicateSourceProject || projectRecords.find((p) => p.id === activeProjectId);
    const isCurrentActive = source ? source.id === activeProjectId : true;

    // 1. If duplicating current active project and dirty, save pending file first
    if (isCurrentActive && dirty) {
      await saveFile();
    }

    setIsDuplicatingProject(true);
    setDuplicateError(null);

    try {
      const snapKey = "snap-" + Date.now();
      const newId = snapKey;

      if (isCurrentActive) {
        await api.saveSnapshot(snapKey);
        if (source?.id) {
          cloneProjectWorkspaceState(source.id, newId);
        }
      } else if (source?.snapshotName && api.duplicateSnapshot) {
        await api.duplicateSnapshot(source.snapshotName, snapKey);
        cloneProjectWorkspaceState(source.id, newId);
      } else if (source?.snapshotName) {
        await api.saveSnapshot(snapKey);
        cloneProjectWorkspaceState(source.id, newId);
      } else {
        await api.saveSnapshot(snapKey);
        if (source?.id) {
          cloneProjectWorkspaceState(source.id, newId);
        }
      }

      const currentRecords = loadProjectRecords();
      const newRecord: ProjectRecord = {
        id: newId,
        name: newName,
        snapshotName: snapKey,
        lastOpenedAt: Date.now(),
        createdAt: Date.now(),
        environment: source?.environment
      };

      const updated = [newRecord, ...currentRecords.filter((p) => p.id !== newId)];
      saveProjectRecords(updated);
      setProjectRecords(updated);
      await refreshSnapshots();

      const created = { id: newRecord.id, name: newName };
      setDuplicateModalOpen(false);
      setDuplicateError(null);
      setDuplicateSuccessProject(created);

      return created;
    } catch (err) {
      console.error("Failed to duplicate project:", err);
      const msg = err instanceof Error ? err.message : "Failed to duplicate project.";
      setDuplicateError(msg);
      throw err;
    } finally {
      setIsDuplicatingProject(false);
    }
  }

  async function handleSwitchProject(targetId: string) {
    if (isSwitchingProjectRef.current) return;
    if (!api) return;
    if (targetId === activeProjectId && appScreen === "workspace") return;

    const allRecords = loadProjectRecords();
    const targetProject = allRecords.find((p) => p.id === targetId) || projectRecords.find((p) => p.id === targetId);
    if (!targetProject) return;

    isSwitchingProjectRef.current = true;
    const previousProjectId = activeProjectId;
    setSwitchSourceProjectId(previousProjectId);

    // Save pending changes before switching
    if (dirty) {
      try {
        await saveFile();
      } catch (saveErr) {
        console.warn("Could not save dirty file before switching:", saveErr);
      }
    }

    // Set screen to initializing with sequential 6 stages
    const initialStages: InitStage[] = [
      { id: "metadata", label: "Load project metadata", status: "running" },
      { id: "runtime", label: "Initialize or prepare PHP runtime when required", status: "pending" },
      { id: "files", label: "Restore project files and database", status: "pending" },
      { id: "dependencies", label: "Restore project-specific dependencies and frontend assets when required", status: "pending" },
      { id: "editor", label: "Prepare Editor and Preview", status: "pending" },
      { id: "workspace", label: "Open workspace", status: "pending" }
    ];
    setSwitchStages(initialStages);
    setSwitchProgress({ label: "Loading project metadata", pct: null, supportingDetail: null });
    setInitActionType("switch");
    setInitProjectName(targetProject.name);
    setInitError(null);
    setAppScreen("initializing");

    let currentStageId = "metadata";

    try {
      // 1. Load project metadata & checkpoint current project
      currentStageId = "metadata";
      const currentRecord = allRecords.find((p) => p.id === previousProjectId);
      if (currentRecord) {
        const snapName = currentRecord.snapshotName || `proj-snap-${currentRecord.id}`;
        try {
          await api.saveSnapshot(snapName);
          currentRecord.snapshotName = snapName;
          currentRecord.lastOpenedAt = Date.now();
          saveProjectWorkspaceState(currentRecord.id, {
            openFiles,
            activeFile: selectedPath,
            previewPath
          });
          saveProjectRecords(allRecords);
        } catch (snapErr) {
          console.warn("Checkpoint before switch warning:", snapErr);
        }
      }

      setSwitchStages((prev) =>
        prev?.map((s) =>
          s.id === "metadata"
            ? { ...s, status: "completed" }
            : s.id === "runtime"
              ? { ...s, status: "running" }
              : s
        ) || null
      );
      setSwitchProgress({ label: "Preparing PHP runtime", pct: null, supportingDetail: null });

      // 2. Initialize or prepare PHP runtime when required
      currentStageId = "runtime";
      await nodeRuntime.cleanProject().catch(() => {});
      await api.getStatus();

      setSwitchStages((prev) =>
        prev?.map((s) =>
          s.id === "runtime"
            ? { ...s, status: "completed" }
            : s.id === "files"
              ? { ...s, status: "running" }
              : s
        ) || null
      );
      setSwitchProgress({ label: "Restoring project files and database", pct: null, supportingDetail: null });

      // 3. Restore project files and database
      currentStageId = "files";
      const existingSnapshots = await api.listSnapshots().catch(() => []);
      const targetSnapCandidate = targetProject.snapshotName || generateProjectSnapshotName(targetProject.id);
      const snapshotExists = existingSnapshots.some((s) => s.name === targetSnapCandidate);

      if (snapshotExists) {
        await api.loadSnapshot(targetSnapCandidate);
      } else {
        // If target snapshot is absent (fresh or deleted), initialize workspace cleanly for target project
        await api.reset();
        await api.saveSnapshot(targetSnapCandidate).catch(() => {});
        targetProject.snapshotName = targetSnapCandidate;
        saveProjectRecords(allRecords);
      }

      setSwitchStages((prev) =>
        prev?.map((s) =>
          s.id === "files"
            ? { ...s, status: "completed" }
            : s.id === "dependencies"
              ? { ...s, status: "running" }
              : s
        ) || null
      );
      setSwitchProgress({ label: "Restoring project dependencies and assets", pct: null, supportingDetail: null });

      // 4. Restore project-specific dependencies and frontend assets when required
      currentStageId = "dependencies";
      try {
        const postLoadStatus = await api.getStatus();
        if (!postLoadStatus.dependenciesComplete && api.restoreDependencies) {
          const snapCandidate = targetProject.snapshotName || generateProjectSnapshotName(targetProject.id);
          const res = await api.restoreDependencies(snapCandidate);
          if (res.ok) {
            setStatus(await api.getStatus());
          }
        }
      } catch (depErr) {
        console.warn("Dependency restoration check warning:", depErr);
      }

      setSwitchStages((prev) =>
        prev?.map((s) =>
          s.id === "dependencies"
            ? { ...s, status: "completed" }
            : s.id === "editor"
              ? { ...s, status: "running" }
              : s
        ) || null
      );
      setSwitchProgress({ label: "Preparing Editor and Preview", pct: null, supportingDetail: null });

      // 5. Prepare Editor and Preview
      currentStageId = "editor";
      targetProject.lastOpenedAt = Date.now();
      setActiveProjectId(targetProject.id);
      setActiveProjectIdState(targetProject.id);
      const updatedRecords = allRecords.map((r) =>
        r.id === targetProject.id ? { ...r, lastOpenedAt: Date.now() } : r
      );
      saveProjectRecords(updatedRecords);
      setProjectRecords(updatedRecords);
      setProjectName(targetProject.name);

      const targetWs = getProjectWorkspaceState(targetProject.id);
      const targetFile = targetWs?.activeFile || "/workspace/routes/web.php";
      if (targetWs?.openFiles && targetWs.openFiles.length > 0) {
        setOpenFiles(targetWs.openFiles);
      } else {
        setOpenFiles([targetFile]);
      }
      if (targetWs?.previewPath) {
        setPreviewPath(targetWs.previewPath);
      } else {
        setPreviewPath("/");
      }
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);
      await loadFile(api, targetFile, { discardCurrentBuffer: true });

      setSwitchStages((prev) =>
        prev?.map((s) =>
          s.id === "editor"
            ? { ...s, status: "completed" }
            : s.id === "workspace"
              ? { ...s, status: "running" }
              : s
        ) || null
      );
      setSwitchProgress({ label: "Opening workspace", pct: 100, supportingDetail: null });

      // 6. Open workspace
      currentStageId = "workspace";
      setSwitchStages((prev) =>
        prev?.map((s) => (s.id === "workspace" ? { ...s, status: "completed" } : s)) || null
      );

      setStatus(await api.getStatus());
      setAppScreen("workspace");
      setSwitchStages(null);
      setSwitchProgress(null);
      schedulePreviewReload();
      refreshChanges().catch(() => {});
    } catch (err) {
      console.error("Failed to switch project:", err);
      // Mark failed stage
      setSwitchStages((prev) =>
        prev?.map((s) => (s.id === currentStageId ? { ...s, status: "failed" } : s)) || null
      );
      setInitError(err instanceof Error ? err.message : "Failed to switch project.");
    } finally {
      isSwitchingProjectRef.current = false;
    }
  }

  function handleRenameProject(newName: string) {
    if (!activeProjectId) return;
    try {
      const { updatedRecords, updatedProject } = renameProject(projectRecords, activeProjectId, newName);
      setProjectRecords(updatedRecords);
      setProjectName(updatedProject.name);
    } catch (err) {
      console.error("Failed to rename project:", err);
      alert(err instanceof Error ? err.message : "Failed to rename project.");
    }
  }

  async function handleDuplicateProject() {
    handleOpenDuplicateModal();
  }

  function handleOpenDeleteModal(targetProject?: ProjectRecord) {
    const currentActiveId = activeProjectId || getActiveProjectId();
    const source = targetProject || projectRecords.find((p) => p.id === currentActiveId) || null;
    setProjectToDelete(source);
    setDeleteError(null);
    setDeleteModalOpen(true);
  }

  async function handleDeleteProject(targetId: string): Promise<void> {
    if (isDeletingProjectRef.current) return;
    if (isSwitchingProjectRef.current) return;

    // 1. Prevent background saves or restore operations for this project
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setAutoSaveStatus("saved");

    const allRecords = loadProjectRecords();
    const targetRecord = allRecords.find((p) => p.id === targetId) || projectRecords.find((p) => p.id === targetId);

    if (!targetRecord) {
      const err = new Error("Project not found or already deleted.");
      setDeleteError(err.message);
      throw err;
    }

    const wasActive = targetRecord.id === activeProjectId;
    if (wasActive) {
      setDirty(false);
    }

    isDeletingProjectRef.current = true;
    setIsDeletingProject(true);
    setDeleteError(null);

    try {
      // 2. Clean up associated snapshots safely & idempotently
      if (api) {
        const snapCandidates = getProjectSnapshotCandidates(targetRecord);

        for (const snapName of snapCandidates) {
          try {
            await api.deleteSnapshot(snapName);
          } catch (snapErr) {
            console.warn(`[DeleteProject] Snapshot cleanup notice for "${snapName}":`, snapErr);
          }
        }
      }

      // 3. Clean up project-specific workspace state and notification state
      removeProjectWorkspaceState(targetRecord.id);
      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(`lp_auto_refresh_${targetRecord.id}`);
        window.localStorage.removeItem(`lp_auto_build_${targetRecord.id}`);
      }
      fileChangeNotifier.clearProject(targetRecord.id);

      // 4. Update the project list
      const remaining = removeProjectRecord(allRecords, targetRecord.id);
      setProjectRecords(remaining);

      // 5. Active project handling
      if (wasActive) {
        if (remaining.length > 0) {
          // Switch to the next most recently opened project
          const nextProject = [...remaining].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0];
          setActiveProjectId(nextProject.id);
          setActiveProjectIdState(nextProject.id);
          setProjectName(nextProject.name);

          if (api) {
            const existingSnapshots = await api.listSnapshots().catch(() => []);
            const nextSnapCandidate = nextProject.snapshotName || generateProjectSnapshotName(nextProject.id);
            const snapExists = existingSnapshots.some((s) => s.name === nextSnapCandidate);

            if (snapExists) {
              await api.loadSnapshot(nextSnapCandidate);
            } else {
              // Safe fallback: reset cleanly for next project and checkpoint fresh
              await api.reset();
              await api.saveSnapshot(nextSnapCandidate).catch(() => {});
              nextProject.snapshotName = nextSnapCandidate;
              saveProjectRecords(remaining);
            }

            await nodeRuntime.cleanProject().catch(() => {});
            setStatus(await api.getStatus());
            const targetWs = getProjectWorkspaceState(nextProject.id);
            const targetFile = targetWs?.activeFile || "/workspace/routes/web.php";
            setOpenFiles(targetWs?.openFiles && targetWs.openFiles.length > 0 ? targetWs.openFiles : [targetFile]);
            setPreviewPath(targetWs?.previewPath || "/");
            setFilesIndex(null);
            setSearchResults(null);
            setExplorerKey((k) => k + 1);
            setIframeKey((k) => k + 1);
            await loadFile(api, targetFile, { discardCurrentBuffer: true, setAsOnlyTab: true });
            refreshChanges().catch(() => {});
            schedulePreviewReload();
          }
        } else {
          // No remaining projects: clear active references and return to Welcome screen
          setActiveProjectIdState(null);
          if (typeof window !== "undefined" && window.localStorage) {
            window.localStorage.removeItem(STORAGE_KEY_ACTIVE_PROJECT_ID);
          }
          if (api) {
            await api.reset();
            await nodeRuntime.cleanProject().catch(() => {});
          }
          setProjectName("Laravel");
          setOpenFiles(["/workspace/routes/web.php"]);
          setSelectedPath("/workspace/routes/web.php");
          setPreviewPath("/");
          setFilesIndex(null);
          setSearchResults(null);
          setExplorerKey((k) => k + 1);
          setIframeKey((k) => k + 1);
          setAppScreen("welcome");
        }
      }

      if (api) {
        await refreshSnapshots().catch(() => {});
      }

      // 6. Complete and close modal
      setDeleteModalOpen(false);
      setProjectToDelete(null);
      setDeleteError(null);
    } catch (err) {
      console.error("Failed to delete project:", err);
      const msg = err instanceof Error ? err.message : "Failed to delete project.";
      setDeleteError(msg);
      throw err;
    } finally {
      setIsDeletingProject(false);
      isDeletingProjectRef.current = false;
    }
  }

  async function handleConfirmDeleteProject() {
    const targetId = projectToDelete?.id || activeProjectId;
    if (!targetId) return;
    try {
      await handleDeleteProject(targetId);
    } catch {
      // Handled and displayed inline via deleteError state
    }
  }

  async function restoreSnapshot(name: string, backupCurrent: boolean = false) {
    if (!api) return;
    setSnapshotsLoading(true);
    try {
      // 1. If backup requested, save current state before restoring
      if (backupCurrent) {
        if (dirty) await saveFile();
        const existingNames = snapshots.map((s) => s.name);
        const backupName = generateDefaultSnapshotName(existingNames);
        await api.saveSnapshot(backupName);
        setSnapshots(await api.listSnapshots());
      } else if (dirty) {
        setDirty(false);
      }

      // 2. Clear any pending node runtime state
      nodeRuntime.cleanProject().catch(() => {});

      // 3. Load snapshot
      await api.loadSnapshot(name);

      // 4. Reload workspace UI & filesystem
      await refreshProjectName(api);
      setStatus(await api.getStatus());
      setPreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);
      setDirty(false);

      // 5. Reload active editor tab
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });

      // 6. Recalculate tracked changes against existing baseline
      refreshChanges().catch(() => {});

      // 7. Refresh snapshots list
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function deleteSnapshot(name: string) {
    if (!api) return;
    setSnapshotsLoading(true);
    try {
      await api.deleteSnapshot(name);
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function renameSnapshot(oldName: string, newName: string) {
    if (!api) return;
    setSnapshotsLoading(true);
    try {
      await api.renameSnapshot(oldName, newName);
      // Update any matching project record
      const rec = projectRecords.find((p) => p.snapshotName === oldName);
      if (rec) {
        rec.snapshotName = newName;
        saveProjectRecords(projectRecords);
      }
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function downloadSnapshot(name: string) {
    if (!api) return;
    const buf = await api.exportSnapshot(name);
    const blob = new Blob([buf], { type: "application/zip" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safeName = name.replace(/[^a-zA-Z0-9_\-\. ]/g, "_").trim() || "snapshot";
    a.download = `${safeName}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function refreshChanges() {
    if (!api) return;
    const reqId = ++changesRequestIdRef.current;
    setChangesError(null);
    setChangesLoading(true);
    try {
      const res = await api.getChanges();
      if (reqId === changesRequestIdRef.current) {
        setChanges(res);
      }
    } catch (e) {
      if (reqId === changesRequestIdRef.current) {
        setChangesError(e instanceof Error ? e.message : String(e));
        setChanges(null);
      }
    } finally {
      if (reqId === changesRequestIdRef.current) {
        setChangesLoading(false);
      }
    }
  }

  async function revertPathsNow(paths: string[]) {
    if (!api) return;
    if (autoSaveStatus === "saving") return;
    const eligiblePaths = paths.filter((p) => !isExcludedFromTracking(p));
    if (eligiblePaths.length === 0) return;
    setChangesError(null);
    setChangesBusy(true);
    try {
      if (eligiblePaths.length > 1) {
        try {
          const snapName = `Pre-revert (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
          await api.saveSnapshot(snapName);
          setSnapshots(await api.listSnapshots());
        } catch {
          // ignore backup snapshot failure
        }
      }

      await api.revertPaths(eligiblePaths);

      setFileBuffers((prev) => {
        const next = { ...prev };
        for (const p of eligiblePaths) {
          if (next[p]) next[p] = { ...next[p], dirty: false };
        }
        return next;
      });

      setExplorerKey((k) => k + 1);
      setFilesIndex(null);
      schedulePreviewReload();
      await refreshChanges();

      if (eligiblePaths.includes(selectedPath) || eligiblePaths.some((p) => selectedPath.startsWith(p + "/"))) {
        await loadFile(api, selectedPath, { discardCurrentBuffer: true }).catch(() => {});
      }
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
    } finally {
      setChangesBusy(false);
    }
  }

  useEffect(() => {
    if (!api) return;
    refreshChanges().catch(() => {});

    let timer: any = null;
    const unsub = fileChangeNotifier.subscribe((change) => {
      if (change.path && isExcludedFromTracking(change.path)) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        refreshChanges().catch(() => {});
      }, 350);
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [api, activeProjectId]);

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
        setInitError((prev) => prev ?? errorText);
      }
      setLogs((prev) => {
        const next = [...prev, detail];
        return next.length > 300 ? next.slice(next.length - 300) : next;
      });
      setInitLogs((prev) => {
        const next = [...prev, detail];
        return next.length > 200 ? next.slice(next.length - 200) : next;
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

  useEffect(() => {
    const pId = activeProjectId || "default";
    setAutoRefreshEnabled(getProjectAutoRefresh(pId));
    setAutoBuildEnabled(getProjectAutoBuild(pId));
    setAssetsStale(false);
  }, [activeProjectId]);

  useEffect(() => {
    if (!api) return;

    const coordinator = new AutoRefreshCoordinator({
      projectId: activeProjectId || "default",
      autoRefreshEnabled,
      autoBuildEnabled,
      onRefresh: () => {
        reloadPreviewNow();
      },
      onBuild: async () => {
        return await executeBuild({ isAuto: true });
      },
      onStaleAssetsChanged: (stale) => {
        setAssetsStale(stale);
      },
      isUserInteracting,
      interactionMaxWaitMs: 8000,
    });

    coordinatorRef.current = coordinator;

    return () => {
      coordinator.destroy();
      coordinatorRef.current = null;
    };
  }, [api, activeProjectId, autoRefreshEnabled, autoBuildEnabled]);

  function handleToggleAutoRefresh(enabled: boolean) {
    setAutoRefreshEnabled(enabled);
    setProjectAutoRefresh(activeProjectId || "default", enabled);
    if (coordinatorRef.current) {
      coordinatorRef.current.updateOptions({ autoRefreshEnabled: enabled });
    }
  }

  function handleToggleAutoBuild(enabled: boolean) {
    setAutoBuildEnabled(enabled);
    setProjectAutoBuild(activeProjectId || "default", enabled);
    if (coordinatorRef.current) {
      coordinatorRef.current.updateOptions({ autoBuildEnabled: enabled });
    }
  }

  async function handleUpgradeFramework(newLaravelVersion: string, newPhpVersion: string) {
    if (!api) return;
    try {
      // 1. Take safety snapshot
      const snapName = `pre-upgrade-${newLaravelVersion.replace(/[^a-zA-Z0-9]/g, "")}-${Date.now()}`;
      try {
        await api.saveSnapshot(snapName);
      } catch (e) {
        console.warn("Safety snapshot failed:", e);
      }

      // 2. Update composer.json in workspace
      try {
        const composerText = await api.readText("/workspace/composer.json");
        const composer = JSON.parse(composerText);
        if (composer && typeof composer === "object") {
          composer.require = composer.require || {};
          composer.require["laravel/framework"] = newLaravelVersion === "13.x" ? "^13.0" : "^12.0";
          if (newLaravelVersion === "13.x") {
            composer.require["php"] = "^8.3";
          }
          await api.writeText("/workspace/composer.json", JSON.stringify(composer, null, 4));
        }
      } catch (err) {
        console.warn("Could not rewrite composer.json:", err);
      }

      // 3. Update project record environment
      if (activeProjectId) {
        const records = loadProjectRecords();
        const updated = records.map((p) => {
          if (p.id === activeProjectId) {
            return {
              ...p,
              environment: {
                laravelVersion: newLaravelVersion,
                phpVersion: newPhpVersion,
                database: (p.environment?.database || "sqlite") as "sqlite"
              }
            };
          }
          return p;
        });
        setProjectRecords(updated);
        saveProjectRecords(updated);
      }

      // 4. Reload preview
      schedulePreviewReload();
    } catch (err) {
      console.error("Upgrade framework failed:", err);
    }
  }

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
      // Global Quick Search (Ctrl/⌘ + K or Ctrl/⌘ + P for files, Ctrl/⌘ + Shift + F for code)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key.toLowerCase() === "k" || e.key.toLowerCase() === "p")) {
        e.preventDefault();
        setQuickSearchMode("files");
        setQuickSearchOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setQuickSearchMode("code");
        setQuickSearchOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty) saveFile().catch(() => {});
        return;
      }
      // Keyboard shortcuts modal (Ctrl/⌘ + /)
      if ((e.ctrlKey || e.metaKey) && e.key === "/") {
        e.preventDefault();
        setKeyboardShortcutsOpen((o) => !o);
        return;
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

  if (appScreen === "welcome") {
    return (
      <>
        <WelcomeScreen
          savedProjects={projectRecords}
          recentProjects={recentProjects}
          lastProject={lastProject}
          onNewProject={(name, env) => {
            startInitialization("new", undefined, env, name);
          }}
          onImportZip={(opts, file) => {
            startInitialization("import", undefined, opts, undefined, file);
          }}
          onOpenProject={(id) => {
            const target = projectRecords.find((p) => p.id === id);
            startInitialization("continue", target);
          }}
          onContinueLast={() => {
            startInitialization("continue", lastProject);
          }}
          onRenameProject={(id, newName) => {
            try {
              const { updatedRecords } = renameProject(projectRecords, id, newName);
              setProjectRecords(updatedRecords);
              if (activeProjectId === id) {
                setProjectName(newName);
              }
            } catch (err) {
              alert(err instanceof Error ? err.message : "Failed to rename project.");
            }
          }}
          onDuplicateProject={(id) => {
            const target = projectRecords.find((p) => p.id === id);
            if (target) {
              handleOpenDuplicateModal(target);
            }
          }}
          onDeleteProject={async (id) => {
            await handleDeleteProject(id);
          }}
        />

        <ImportZipModal
          open={importOpen}
          initialFile={importInitialFile}
          busy={importBusy}
          error={importError}
          api={api}
          nodeRuntime={nodeRuntime}
          onClose={() => {
            if (importBusy) return;
            setImportOpen(false);
            setImportInitialFile(null);
          }}
          onImport={(file, options) => importZip(file, options).catch(() => {})}
          onImportOnly={(file, options) => importZip(file, options).catch(() => {})}
          onSetupComplete={() => {
            handleImportComplete(importInitialFile?.name).catch(() => {});
          }}
        />

        <DuplicateProjectModal
          open={duplicateModalOpen}
          sourceProjectName={duplicateSourceProject?.name || projectName}
          existingNames={projectRecords.map((p) => p.name)}
          isDuplicating={isDuplicatingProject}
          error={duplicateError}
          onClose={() => {
            if (!isDuplicatingProject) {
              setDuplicateModalOpen(false);
              setDuplicateError(null);
            }
          }}
          onDuplicate={handleConfirmDuplicate}
        />

        <DuplicateSuccessModal
          open={Boolean(duplicateSuccessProject)}
          projectName={duplicateSuccessProject?.name || ""}
          projectId={duplicateSuccessProject?.id || ""}
          onClose={() => setDuplicateSuccessProject(null)}
          onOpenProject={(newProjectId) => {
            setDuplicateSuccessProject(null);
            const target = projectRecords.find((p) => p.id === newProjectId);
            if (target) {
              startInitialization("continue", target);
            } else {
              handleSwitchProject(newProjectId);
            }
          }}
        />
      </>
    );
  }

  if (appScreen === "initializing") {
    return (
      <WorkspaceInitScreen
        projectName={initProjectName}
        actionType={initActionType}
        bootStatus={status?.boot ?? (status?.ready ? { phase: "ready", message: "Ready", progress: 1 } : null)}
        logs={initLogs}
        error={initError || bootError}
        customStages={switchStages || undefined}
        customProgressState={switchProgress || undefined}
        backButtonText={initActionType === "switch" && switchSourceProjectId ? "Return to previous project" : undefined}
        onRetry={() => {
          if (initActionType === "switch") {
            const target = projectRecords.find((p) => p.name === initProjectName);
            if (target) {
              handleSwitchProject(target.id);
            }
          } else {
            startInitialization(initActionType, lastProject, pendingSetupOptions, initProjectName);
          }
        }}
        onBackToWelcome={() => {
          if (initActionType === "switch" && switchSourceProjectId) {
            setInitError(null);
            setSwitchStages(null);
            setSwitchProgress(null);
            handleSwitchProject(switchSourceProjectId);
          } else {
            setAppScreen("welcome");
            setInitError(null);
            setSwitchStages(null);
            setSwitchProgress(null);
          }
        }}
      />
    );
  }

  return (
    <>
      <div className="relative flex flex-col h-screen w-screen overflow-hidden bg-slate-950 text-slate-100 font-sans select-none">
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

      {/* Main Full-Width Header (hidden in preview mode for a clean, distraction-free preview) */}
      {view !== "preview" ? (
        <Header
          projectName={projectName}
          filesOpen={filesOpen}
          onToggleSidebar={() => setFilesOpen((open) => !open)}
          onOpenSearch={(mode = "files") => {
            setQuickSearchMode(mode);
            setQuickSearchOpen(true);
          }}
          recentProjects={recentProjects}
          isDuplicating={isDuplicatingProject}
          onSwitchProject={(id) => handleSwitchProject(id).catch(() => {})}
          onOpenSnapshots={() => {
            setSnapshotsOpen(true);
            refreshSnapshots().catch(() => {});
          }}
          onRenameProject={() => setRenameModalOpen(true)}
          onDuplicateProject={() => handleDuplicateProject().catch(() => {})}
          onDeleteProject={() => handleOpenDeleteModal()}
          onOpenWelcome={() => setAppScreen("welcome")}
          onNewProject={() => setCreateNewProjectModalOpen(true)}
          onReset={() => reset().catch(() => {})}
          onOpenImport={() => {
            setImportError(null);
            setImportOpen(true);
          }}
          onOpenExport={() => setExportOpen(true)}
          onOpenSettings={() => setSiteSettingsOpen(true)}
          saveStatus={autoSaveStatus === "saving" ? "saving" : dirty ? "unsaved" : "saved"}
          dirty={dirty}
          onSave={() => {
            if (dirty) saveFile().catch(() => {});
          }}
          changesCount={
            changes
              ? (changes.added?.length ?? 0) + (changes.modified?.length ?? 0) + (changes.deleted?.length ?? 0)
              : 0
          }
          onOpenChanges={() => {
            setChangesOpen(true);
            refreshChanges().catch(() => {});
          }}
          buildState={buildState}
          buildError={buildError}
          assetsStale={assetsStale}
          onBuildAssets={() => handleBuildAssets().catch(() => {})}
          autoRefresh={autoRefreshEnabled}
          autoBuild={autoBuildEnabled}
          onToggleAutoRefresh={() => handleToggleAutoRefresh(!autoRefreshEnabled)}
          onToggleAutoBuild={() => handleToggleAutoBuild(!autoBuildEnabled)}
          onOpenKeyboardShortcuts={() => setKeyboardShortcutsOpen(true)}
          onOpenPackages={() => {
            setActiveFloatingPanel("packages");
            setComposerPackagesError(null);
            setComposerPackagesNotice(null);
            setComposerPreflight(null);
            refreshComposerPackages().catch(() => {});
          }}
          onOpenTerminal={() => {
            setActiveFloatingPanel("terminal");
          }}
          onOpenDatabase={() => {
            setActiveFloatingPanel("database");
          }}
          onOpenLogs={() => {
            setActiveFloatingPanel("logs");
          }}
        />
      ) : null}

      {/* Background Preview & Workspace Area */}
      <div className="relative flex min-h-0 flex-1 w-full overflow-hidden">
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
                ? "fixed top-0 bottom-0 left-0 z-40 w-80 shadow-2xl animate-in slide-in-from-left duration-200"
                : "w-72 shrink-0 border-r border-[#E5E7EB]"
            } bg-white text-[#171717] flex flex-col select-auto`}
          >
            {api ? (
              <FileExplorer
                key={explorerKey}
                api={api}
                selectedPath={selectedPath}
                projectId={activeProjectId || "default"}
                projectName={projectName}
                dirtyFiles={dirtyFiles}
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
                        className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs hover:bg-slate-100"
                        onClick={() => window.location.reload()}
                      >
                        Reload
                      </button>
                      <button
                        className="rounded-lg border border-red-500/40 bg-red-500/20 px-2 py-1 text-xs text-red-700"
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
            <div className={`flex min-h-0 min-w-0 flex-col select-auto ${view === "split" ? "w-1/2 border-r border-[#E5E7EB]" : "flex-1"}`}>
              {/* Tabs bar - Neutral gray theme with top red accent on active tab, h-10 height */}
              <div className="flex h-10 shrink-0 items-stretch justify-between border-b border-[#E5E7EB] bg-[#ECEEF1] text-[#171717] select-none">
                <div className="flex min-w-0 flex-1 items-stretch overflow-x-auto no-scrollbar -mb-px">
                  {openFiles.map((p) => {
                    const name = p.split("/").pop() ?? p;
                    const isActive = p === selectedPath;
                    const buf = fileBuffers[p];
                    const isDirty = isActive ? dirty : Boolean(buf?.dirty);
                    const isCodeFile = p.endsWith(".php") || p.endsWith(".js") || p.endsWith(".ts") || p.endsWith(".json");
                    return (
                      <div
                        key={p}
                        className={`group relative flex h-full shrink-0 items-center gap-2 border-r border-[#E5E7EB] px-3.5 text-[13px] transition cursor-pointer ${
                          isActive
                            ? "bg-white text-[#171717] font-medium border-b border-white z-10"
                            : "bg-transparent text-[#71717A] font-normal hover:bg-[#E4E7EC] hover:text-[#171717] border-b border-[#E5E7EB]"
                        }`}
                        onClick={() => openFile(p).catch(() => {})}
                        title={p}
                      >
                        {/* Red active accent indicator across top of tab (2px Laravel red) */}
                        {isActive ? (
                          <div className="absolute top-0 left-0 right-0 h-[2px] bg-[#FF2D20]" />
                        ) : null}

                        {/* File icon (14px) */}
                        <svg
                          className={`h-3.5 w-3.5 shrink-0 ${isActive ? "text-[#171717]" : "text-[#71717A] group-hover:text-[#171717]"}`}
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

                        {/* File name (truncates gracefully) */}
                        <span className="truncate max-w-[170px] sm:max-w-[200px]">{name}</span>

                        {/* Dirty indicator */}
                        {isDirty ? (
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500 shrink-0" title="Unsaved changes" />
                        ) : null}

                        {/* Close button (14px icon with subtle hover) */}
                        <button
                          className="rounded p-0.5 text-[#71717A] hover:bg-slate-200/70 hover:text-[#171717] transition shrink-0 opacity-70 group-hover:opacity-100"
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

                {loadingFile ? (
                  <div className="flex h-full items-center px-3 border-l border-[#E5E7EB] bg-[#ECEEF1] text-xs text-[#71717A]">
                    loading…
                  </div>
                ) : null}
              </div>

              {/* Monaco Editor (White background & refined playground theme) */}
              <div className="min-h-0 flex-1 bg-white">
                <Editor
                  height="100%"
                  theme={PLAYGROUND_THEME_NAME}
                  language={languageForPath(selectedPath)}
                  path={`lp:${selectedPath}`}
                  value={text}
                  onMount={(editor, monaco) => {
                    editorRef.current = editor;
                    monacoRef.current = monaco;

                    // Apply refined theme, typography, CSS data providers, and Tailwind v4 diagnostic filters
                    setupPlaygroundMonaco(monaco);

                    if (typeof document !== "undefined" && (document as any).fonts?.ready) {
                      (document as any).fonts.ready.then(() => {
                        try {
                          monaco.editor?.remeasureFonts?.();
                          editor?.layout?.();
                        } catch {}
                      });
                    }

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
                    fontFamily: "'JetBrains Mono', 'Fira Code', 'SFMono-Regular', Menlo, Monaco, Consolas, monospace",
                    fontSize: 14,
                    fontWeight: "400",
                    lineHeight: 22,
                    fontLigatures: true,
                    minimap: { enabled: false },
                    wordWrap: "on",
                    tabSize: 4,
                    insertSpaces: true,
                    detectIndentation: true,
                    scrollBeyondLastLine: false,
                    smoothScrolling: true,
                    cursorBlinking: "smooth",
                    cursorSmoothCaretAnimation: "on",
                    renderLineHighlight: "all",
                    renderLineHighlightOnlyWhenFocus: false,
                    quickSuggestions: { other: true, comments: false, strings: true },
                    suggestOnTriggerCharacters: true,
                    padding: { top: 8, bottom: 8 }
                  }}
                />
              </div>
            </div>
          ) : null}

          {/* Preview Container (shown if view is "preview" or "split") */}
          {view !== "code" ? (() => {
            const dependenciesUnavailable = Boolean(
              status?.ready && (status.dependenciesComplete === false || (!status.installedLaravel && (status.hasProject || status.mode === "laravel")))
            );
            return (
              <div
                className={`relative min-h-0 min-w-0 select-auto ${
                  dependenciesUnavailable
                    ? "bg-[#FAFAFA] flex items-center justify-center p-6 overflow-y-auto"
                    : "bg-white"
                } ${view === "split" ? "w-1/2" : "flex-1"}`}
              >
                {dependenciesUnavailable ? (
                  <DependencyRecoveryCard
                    status={status}
                    missingPackages={status?.missingPackages || []}
                    isScenarioA={!status?.dependenciesInstalledOnce}
                    hasLocalSnapshot={Boolean(
                      status?.hasLocalSnapshot ||
                      projectRecords.find((p) => p.id === activeProjectId)?.snapshotName
                    )}
                    onRestoreDependencies={async () => {
                      const currentRec = projectRecords.find((p) => p.id === activeProjectId);
                      const snapName = currentRec?.snapshotName || (activeProjectId ? `proj-snap-${activeProjectId}` : undefined);
                      if (!api?.restoreDependencies) {
                        return { ok: false, error: "Restore API unavailable" };
                      }
                      const res = await api.restoreDependencies(snapName);
                      if (res.ok) {
                        const updatedStatus = await api.getStatus();
                        setStatus(updatedStatus);
                        schedulePreviewReload();
                      }
                      return res;
                    }}
                    onInstallDependencies={() => {
                      setTerminalInitialCommand("composer install");
                      setActiveFloatingPanel("terminal");
                    }}
                    onBackToEditor={() => {
                      setView("code");
                    }}
                  />
                ) : (
                  <>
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
                          const doc = iframeRef.current?.contentDocument;
                          if (doc) {
                            const recordInteraction = () => {
                              lastPreviewInteractionRef.current = Date.now();
                            };
                            doc.addEventListener("input", recordInteraction, { passive: true });
                            doc.addEventListener("keydown", recordInteraction, { passive: true });
                            doc.addEventListener("pointerdown", recordInteraction, { passive: true });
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
                      <div className="absolute inset-0 flex items-center justify-center bg-[#FAFAFA] p-6 overflow-y-auto z-20">
                        <PreviewErrorCard
                          errorText={previewError}
                          onBackToEditor={() => setView("code")}
                          onDismiss={() => setPreviewError(null)}
                          onBuildAssets={async () => {
                            setPreviewError(null);
                            await handleBuildAssets();
                          }}
                          onOpenInNewTab={() => {
                            const href = toPreviewHref(previewPath);
                            if (!href) return;
                            window.open(href, "_blank", "noopener,noreferrer");
                          }}
                          onRestoreDependencies={async () => {
                            const currentRec = projectRecords.find((p) => p.id === activeProjectId);
                            const snapName = currentRec?.snapshotName || (activeProjectId ? `proj-snap-${activeProjectId}` : undefined);
                            if (!api?.restoreDependencies) return;
                            const res = await api.restoreDependencies(snapName);
                            if (res.ok) {
                              const updatedStatus = await api.getStatus();
                              setStatus(updatedStatus);
                              setPreviewError(null);
                              schedulePreviewReload();
                            }
                          }}
                          onInstallDependencies={() => {
                            setPreviewError(null);
                            setTerminalInitialCommand("composer install");
                            setActiveFloatingPanel("terminal");
                          }}
                        />
                      </div>
                    ) : null}
                    {buildState === "building" || buildState === "installing" ? (
                      <div className="absolute bottom-4 right-4 z-20 flex items-center gap-2 rounded-full bg-slate-900/80 px-3 py-1.5 text-xs text-white shadow-lg backdrop-blur pointer-events-none animate-in fade-in slide-in-from-bottom-2 duration-150">
                        <div className="h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />
                        <span>{buildState === "installing" ? "Compiling & installing assets…" : "Compiling assets with Vite…"}</span>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
            );
          })() : null}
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
          initialCommand={terminalInitialCommand}
        />
      ) : null}

      {activeFloatingPanel === "config" || activeFloatingPanel === "site-settings" ? (
        <FloatingSiteSettingsCard
          projectName={projectName}
          onRenameProject={() => {
            setActiveFloatingPanel(null);
            setRenameModalOpen(true);
          }}
          currentLaravelVersion={projectRecords.find((p) => p.id === activeProjectId)?.environment?.laravelVersion ?? "12.x"}
          currentPhpVersion={projectRecords.find((p) => p.id === activeProjectId)?.environment?.phpVersion ?? "8.3"}
          onUpgradeFramework={handleUpgradeFramework}
          status={status}
          phpPlatform={phpPlatform}
          autoRefresh={autoRefreshEnabled}
          onToggleAutoRefresh={handleToggleAutoRefresh}
          autoBuild={autoBuildEnabled}
          onToggleAutoBuild={handleToggleAutoBuild}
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
              return lastEditorViewRef.current || "split";
            }
            // If editor is already opened (split or code), toggle the preview pane:
            // split <-> code. Does NOT kick the user out of the editor back to preview!
            return curr === "split" ? "code" : "split";
          });
        }}
        onSetPreview={() => {
          if (view === "code" || view === "split") {
            lastEditorViewRef.current = view;
          }
          setView("preview");
          setFilesOpen(false);
        }}
        onSetEditor={() => {
          // Restores the previous editor workspace layout (split or code) with files open
          setView(lastEditorViewRef.current || "split");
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
        onNewProject={() => setCreateNewProjectModalOpen(true)}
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

      <QuickSearchPopover
        isOpen={quickSearchOpen}
        initialMode={quickSearchMode}
        projectName={projectName}
        api={api}
        onClose={() => setQuickSearchOpen(false)}
        onOpenFile={(path, options) => {
          openFile(path, options).catch(() => {});
        }}
      />

      <SnapshotsModal
        open={activeFloatingPanel === "playgrounds" || snapshotsOpen}
        snapshots={snapshots}
        loading={snapshotsLoading}
        onClose={() => {
          setActiveFloatingPanel(null);
          setSnapshotsOpen(false);
        }}
        onRefresh={() => refreshSnapshots().catch(() => {})}
        onSave={(name) => saveSnapshot(name)}
        onRestore={(name, backupCurrent) => restoreSnapshot(name, backupCurrent)}
        onDelete={(name) => deleteSnapshot(name)}
        onRename={(oldName, newName) => renameSnapshot(oldName, newName)}
        onDownload={(name) => downloadSnapshot(name)}
      />

      <RenameProjectModal
        open={renameModalOpen}
        currentName={projectName}
        onClose={() => setRenameModalOpen(false)}
        onRename={handleRenameProject}
      />

      <DeleteProjectModal
        open={deleteModalOpen}
        projectName={projectToDelete?.name || projectName}
        isDeleting={isDeletingProject}
        error={deleteError}
        onClose={() => {
          if (!isDeletingProject) {
            setDeleteModalOpen(false);
            setDeleteError(null);
            setProjectToDelete(null);
          }
        }}
        onConfirmDelete={handleConfirmDeleteProject}
      />

      <DuplicateProjectModal
        open={duplicateModalOpen}
        sourceProjectName={duplicateSourceProject?.name || projectName}
        existingNames={projectRecords.map((p) => p.name)}
        isDuplicating={isDuplicatingProject}
        error={duplicateError}
        onClose={() => {
          if (!isDuplicatingProject) {
            setDuplicateModalOpen(false);
            setDuplicateError(null);
          }
        }}
        onDuplicate={handleConfirmDuplicate}
      />

      <DuplicateSuccessModal
        open={Boolean(duplicateSuccessProject)}
        projectName={duplicateSuccessProject?.name || ""}
        projectId={duplicateSuccessProject?.id || ""}
        onClose={() => setDuplicateSuccessProject(null)}
        onOpenProject={(newProjectId) => {
          setDuplicateSuccessProject(null);
          handleSwitchProject(newProjectId);
        }}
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
        dirtyFiles={dirtyFiles}
        onClose={() => {
          if (changesBusy) return;
          setChangesOpen(false);
        }}
        onOpenFile={(p) => openFile(p).catch(() => {})}
        onFetchDiff={async (p) => {
          if (!api) throw new Error("API not available");
          return await api.getDiffTexts(p);
        }}
        onRevertPaths={(paths) => revertPathsNow(paths).catch(() => {})}
        onRevertAll={() => {
          const c = changes;
          if (!c) return;
          const all = [...(c.added ?? []), ...(c.modified ?? []), ...(c.deleted ?? [])];
          revertPathsNow(all).catch(() => {});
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
        onExportFullZip={(opts) => exportZip(opts)}
        onExportCleanZip={() => exportCleanZip()}
      />

      <KeyboardShortcutsModal
        open={keyboardShortcutsOpen}
        onClose={() => setKeyboardShortcutsOpen(false)}
      />

      <CreateNewProjectModal
        open={createNewProjectModalOpen}
        onClose={() => setCreateNewProjectModalOpen(false)}
        onCreate={(name, env) => {
          setCreateNewProjectModalOpen(false);
          startInitialization("new", undefined, env, name);
        }}
      />
    </div>

  {/* Render ImportZipModal once at top level so it never unmounts across status changes */}
  <ImportZipModal
    open={importOpen}
    initialFile={importInitialFile}
    busy={importBusy}
    error={importError}
    api={api}
    nodeRuntime={nodeRuntime}
    onClose={() => {
      if (importBusy) return;
      setImportOpen(false);
      setImportInitialFile(null);
    }}
    onImport={(file, options) => importZip(file, options).catch(() => {})}
    onImportOnly={(file, options) => importZip(file, options).catch(() => {})}
    onSetupComplete={() => {
      handleImportComplete(importInitialFile?.name).catch(() => {});
    }}
  />
</>
  );
}
