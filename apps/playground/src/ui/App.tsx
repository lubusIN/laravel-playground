import { CHECKPOINT_WRITER_CHANNEL, hasReservedSnapshotPrefix } from "../php/checkpointStore";
import Editor from "@monaco-editor/react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getPlaygroundApi,
  bindTrustedPreview,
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
  getProjectWorkspaceState,
  saveProjectWorkspaceState,
  generateProjectId,
  generateProjectSnapshotName,
  getProjectSnapshotCandidates,
  DEFAULT_PROJECT_ENVIRONMENT,
  syncProjectEnvironment,
  generateGitHubProjectId,
  findMatchingSavedGitHubProject,
  type ProjectRecord,
  type ProjectEnvironment,
  type ProjectId,
  type SnapshotId
} from "./projects/projectService";
import { reconcileProjectCheckpointRecords } from "./projects/projectCheckpointRecords";
import {
  parseGitHubLauncherUrl,
  resolveEffectiveLauncherParams,
  resolveGitHubRepoAndCommit,
  downloadGitHubArchive,
  parseLaravelPlaygroundConfig,
  validateLaravelProjectCompatibility,
  validateSavedProjectSnapshot,
  type GitHubLauncherParams,
  type GitHubRepoResolution,
} from "../setup/githubLauncherService";
import {
  assertRepositoryAllowedInDeployment,
  getDeploymentConfigValidation,
  getDeploymentFeatures,
  isDedicatedDeployment,
  matchesTrustedPreviewRevision,
} from "../setup/deploymentConfig";
import { discoverPlaygroundConfigFromWorkspace } from "../setup/playgroundConfig";
import { canActivatePreparedWorkspace, downloadPreparedWorkspace, fetchPreparedReleaseForReset } from "../setup/prebuiltWorkspace";
import { activatePreparedWorkspace, findCompatibleSavedWorkspace } from "../setup/validatePreparedWorkspace";
import {
  DEFAULT_PLAYGROUND_BRANDING,
  cacheProjectBranding,
  deleteCachedProjectBranding,
  getCachedProjectBranding,
  getDedicatedFastBootBranding,
  readBuildTimeBrandingMetadata,
  resolveBrandingFromWorkspace,
  resolveBrandingFromZip,
  resolveRemoteGitHubBranding,
  type ResolvedBranding,
} from "../setup/brandingService";
import { BrandingProvider } from "./branding/BrandingContext";
import {
  GitHubLauncherView,
  type GitHubLauncherStage,
} from "./components/GitHubLauncherView";
import { ProjectSetupOrchestrator, executeAutoLoginSession } from "../setup/projectSetupOrchestrator";
import { analyzeZipArchive } from "../setup/projectAnalyzer";
import {
  resolveTargetPhpVersion,
  satisfiesPhpVersion
} from "../php/phpVersionCompatibility";
import {
  fileChangeNotifier,
  canonicalizeWorkspacePath,
  isSameOrDescendantWorkspacePath,
  AutoRefreshCoordinator,
  getProjectAutoRefresh,
  setProjectAutoRefresh,
  getProjectAutoBuild,
  setProjectAutoBuild,
  classifyFileChange,
  type FileChangeSource
} from "./preview/autoRefreshService";
import {
  DocumentRevisionTracker,
  evaluateExternalFileUpdate,
  syncMonacoModelContent,
  disposeStaleMonacoModels,
  type EditorBufferEntry,
  type ExternalFileConflict
} from "./editor/documentSyncService";
import { ExternalFileConflictBanner } from "./components/ExternalFileConflictBanner";
import { isExcludedFromTracking } from "../php/trackingExclusions";
import { RemoteToolingModal } from "./components/RemoteToolingModal";
import { KeyboardShortcutsModal } from "./components/KeyboardShortcutsModal";
import { BlueprintModal } from "./components/BlueprintModal";
import { EmailModal } from "./components/EmailModal";
import { SiteSettingsModal } from "./components/SiteSettingsModal";
import {
  NetworkPermissionModal,
  type NetworkPermissionPromptState,
} from "./components/NetworkPermissionModal";
import {
  getProjectNetworkPermission,
  resolveEffectiveNetworkPolicy,
  revokeProjectNetworkPermission,
  setDedicatedNetworkRevoked,
  setProjectNetworkPermission,
  toSwNetworkPolicy,
  type EffectiveNetworkPolicy,
  type NetworkLogEntry,
  type NetworkingConfig,
  type NetworkingMode,
} from "../networking/networkPolicy";
import { DependencyRecoveryCard } from "./components/DependencyRecoveryCard";
import { PreviewErrorCard } from "./components/PreviewErrorCard";
import { ExportModal } from "./components/ExportModal";
import { ApiTesterModal } from "./components/ApiTesterModal";
import {
  ComposerPackagesModal,
  type ComposerPackage,
  type ComposerPreflight,
  type ComposerSearchResult
} from "./components/ComposerPackagesModal";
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
import { ResetDemoModal, type ResetDemoPhase } from "./components/floating/ResetDemoModal";
import { FloatingTerminalCard } from "./components/floating/FloatingTerminalCard";
import { FloatingSiteSettingsCard } from "./components/floating/FloatingSiteSettingsCard";
import { FloatingLogsCard } from "./components/floating/FloatingLogsCard";
import { FloatingDatabaseCard } from "./components/floating/FloatingDatabaseCard";
import { installLaravelMonacoProviders, type LaravelIndex } from "./monaco/laravelIntellisense";
import { installTailwindMonacoProviders } from "./monaco/tailwindIntellisense";
import {
  installEmmetMonaco,
  installHtmlAutoClosingTags,
  languageForPath,
  setupPlaygroundMonaco,
  PLAYGROUND_THEME_NAME
} from "./monaco/playgroundEditorSetup";
import { initMonacoEnvironment } from "./monaco/monacoEnvironment";
import {
  localFolderSync,
  isFileSystemAccessSupported,
  inspectLocalLaravelFolder,
  findProjectForDirectoryHandle,
  removeLocalFolderHandle,
  getLocalFolderHandle,
  type LocalFolderSyncStatus,
  type SyncConflict,
  type SyncListenerState,
  type FolderInspectionResult
} from "./sync/localFolderSyncService";
import { ConflictResolutionModal } from "./components/ConflictResolutionModal";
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
import { nodeRuntime, profileNode, ProjectSyncService } from "../node";

initMonacoEnvironment();

export function App({ checkpointRecovery = false }: { checkpointRecovery?: boolean } = {}) {
  const deploymentValidation = useMemo(() => getDeploymentConfigValidation(), []);
  const deploymentConfig = deploymentValidation.config;
  const isDedicatedMode = isDedicatedDeployment(deploymentConfig);
  const features = useMemo(() => getDeploymentFeatures(deploymentConfig), [deploymentConfig]);

  const initialDedicatedBranding = useMemo(() => {
    if (!isDedicatedMode || !deploymentValidation.valid) return null;
    return (
      getDedicatedFastBootBranding(deploymentConfig) ||
      readBuildTimeBrandingMetadata(deploymentConfig)
    );
  }, [isDedicatedMode, deploymentValidation.valid, deploymentConfig]);

  const [activeBranding, setActiveBranding] = useState<ResolvedBranding>(() => {
    if (initialDedicatedBranding) {
      return initialDedicatedBranding;
    }
    if (isDedicatedMode && deploymentValidation.valid && deploymentConfig.repository) {
      return {
        ...DEFAULT_PLAYGROUND_BRANDING,
        repoFullName: deploymentConfig.repository.fullName,
        ref: deploymentConfig.ref,
      };
    }
    return DEFAULT_PLAYGROUND_BRANDING;
  });
  const [isResolvingBranding, setIsResolvingBranding] = useState<boolean>(
    () => Boolean(isDedicatedMode && deploymentValidation.valid && !initialDedicatedBranding)
  );

  // Lightweight synchronous check on initial render
  const initialRecords = useMemo(() => loadProjectRecords(), []);
  const initialActiveId = useMemo(() => getActiveProjectId(), []);
  const initialLauncherParams = useMemo(() => {
    if (checkpointRecovery) return null;
    if (!deploymentValidation.valid) return null;
    if (typeof window === "undefined") {
      return isDedicatedMode ? resolveEffectiveLauncherParams("", deploymentConfig) : null;
    }
    return resolveEffectiveLauncherParams(window.location.search, deploymentConfig);
  }, [deploymentValidation.valid, isDedicatedMode, deploymentConfig, checkpointRecovery]);
  const initialTargetProject = useMemo(() => {
    if (checkpointRecovery || isDedicatedMode || initialLauncherParams) return null;
    return (
      (initialActiveId ? initialRecords.find((p) => p.id === initialActiveId) : null) ||
      (initialRecords.length > 0
        ? [...initialRecords].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]
        : null)
    );
  }, [initialRecords, initialActiveId, initialLauncherParams, isDedicatedMode, checkpointRecovery]);
  const initialWsState = useMemo(() => {
    return initialTargetProject ? getProjectWorkspaceState(initialTargetProject.id) : null;
  }, [initialTargetProject]);

  const [api, setApi] = useState<PlaygroundApi | null>(null);
  const [status, setStatus] = useState<PlaygroundStatus | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [previewPath, setPreviewPath] = useState<string>(() => initialWsState?.previewPath || "/");
  const [previewSourcePath, setPreviewSourcePath] = useState(previewPath);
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
  const [resetDemoModalOpen, setResetDemoModalOpen] = useState(false);
  const [resetDemoPhase, setResetDemoPhase] = useState<ResetDemoPhase>("confirm");
  const [resetDemoStepMsg, setResetDemoStepMsg] = useState("Restoring original workspace…");
  const [resetDemoProgress, setResetDemoProgress] = useState<number | null>(null);
  const [resetDemoError, setResetDemoError] = useState<string | null>(null);
  const resetDemoInFlightRef = useRef(false);
  const [hasLocalDemoBaseline, setHasLocalDemoBaseline] = useState(false);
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
  const packagesProjectIdRef = useRef<string | null>(null);
  const refreshComposerSeqRef = useRef<number>(0);
  const isRefreshingComposerRef = useRef<boolean>(false);
  const [composerSearchResults, setComposerSearchResults] = useState<ComposerSearchResult[]>([]);
  const [composerPreflight, setComposerPreflight] = useState<ComposerPreflight | null>(null);
  const [activeComposerOp, setActiveComposerOp] = useState<ComposerOperationState | null>(null);
  const [composerInitialTab, setComposerInitialTab] = useState<"installed" | "search">("installed");
  const [toolingJob, setToolingJob] = useState<ToolingJobView | null>(null);
  const activeToolingJobRef = useRef<{ base: URL; token: string; id: string; kind: ToolingJobKind } | null>(null);

  useEffect(() => {
    const cleanup = onComposerOutput((event) => {
      // Stream output directly to Playground Logs so complete execution logs are available in Logs panel
      const lines = event.chunk.split("\n").map((l) => l.trim()).filter(Boolean);
      for (const line of lines) {
        emitUiLog("info", `Composer: ${line}`);
      }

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
  const [apiTesterOpen, setApiTesterOpen] = useState(false);
  const [autoSaveStatus, setAutoSaveStatus] = useState<"saved" | "saving" | "unsaved" | "failed">("saved");
  const autoSaveTimerRef = useRef<number | null>(null);
  const [activeFloatingPanel, setActiveFloatingPanel] = useState<FloatingPanelKind>(null);
  const [activeRepoNetworking, setActiveRepoNetworking] = useState<NetworkingConfig | null>(null);
  const [networkPermissionRevision, setNetworkPermissionRevision] = useState(0);
  const [networkLogs, setNetworkLogs] = useState<NetworkLogEntry[]>([]);
  const [networkPermissionPrompt, setNetworkPermissionPrompt] =
    useState<NetworkPermissionPromptState | null>(null);
  const promptedNetworkProjectsRef = useRef<Set<string>>(new Set());
  const promptedWriteProjectsRef = useRef<Set<string>>(new Set());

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
  const [switchTargetProjectId, setSwitchTargetProjectId] = useState<string | null>(null);
  const isSwitchingProjectRef = useRef(false);
  const projectSwitchEpochRef = useRef(0);
  const [createNewProjectModalOpen, setCreateNewProjectModalOpen] = useState(false);
  const [isDuplicatingProject, setIsDuplicatingProject] = useState(false);
  const [isDeletingProject, setIsDeletingProject] = useState(false);
  const [projectToDelete, setProjectToDelete] = useState<ProjectRecord | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const isDeletingProjectRef = useRef(false);

  // Screen navigation & startup flow state
  const [appScreen, setAppScreen] = useState<"welcome" | "initializing" | "workspace" | "github-launcher">(() => {
    if (initialLauncherParams) return "github-launcher";
    return initialTargetProject ? "initializing" : "welcome";
  });
  const [initActionType, setInitActionType] = useState<"new" | "continue" | "import" | "switch">("continue");
  const [initProjectName, setInitProjectName] = useState<string>(() =>
    initialTargetProject ? initialTargetProject.name : "Laravel"
  );
  const [initLogs, setInitLogs] = useState<LogEntryItem[]>([]);
  const [initError, setInitError] = useState<string | null>(null);
  const [pendingSetupOptions, setPendingSetupOptions] = useState<AdvancedSetupOptions>(DEFAULT_ADVANCED_SETUP_OPTIONS);
  const [pendingProjectEnv, setPendingProjectEnv] = useState<ProjectEnvironment | null>(null);
  const [isCreatingProject, setIsCreatingProject] = useState(false);
  const isCreatingProjectRef = useRef(false);
  const [importInitialFile, setImportInitialFile] = useState<File | null>(null);

  // GitHub Repository Launcher State
  const [gitHubLauncherParams, setGitHubLauncherParams] = useState<GitHubLauncherParams | null>(initialLauncherParams);
  const [gitHubLauncherResolution, setGitHubLauncherResolution] = useState<GitHubRepoResolution | null>(null);
  const [gitHubLauncherStages, setGitHubLauncherStages] = useState<GitHubLauncherStage[]>(() => [
    { id: "download", label: "Download project", status: "running" },
    { id: "import_files", label: "Import files", status: "pending" },
    { id: "dependencies", label: "Install dependencies", status: "pending" },
    { id: "configure", label: "Configure application", status: "pending" },
    { id: "assets", label: "Build assets", status: "pending" },
    { id: "preview", label: "Start preview", status: "pending" },
  ]);
  const [gitHubLauncherStepMsg, setGitHubLauncherStepMsg] = useState<string>("Resolving repository information...");
  const [gitHubLauncherProgress, setGitHubLauncherProgress] = useState<number | null>(null);
  const [gitHubLauncherError, setGitHubLauncherError] = useState<string | null>(null);
  const [gitHubLauncherLogs, setGitHubLauncherLogs] = useState<string[]>([]);
  const [isReturningVisit, setIsReturningVisit] = useState<boolean>(false);
  const [preparedAbort, setPreparedAbort] = useState<AbortController | null>(null);
  const gitHubLaunchInProgress = useRef(false);

  // Local folder sync state
  const [syncState, setSyncState] = useState<SyncListenerState>(() => localFolderSync.getState());
  const [activeSyncConflict, setActiveSyncConflict] = useState<SyncConflict | null>(null);

  useEffect(() => {
    const unsubscribe = localFolderSync.subscribe((state) => {
      setSyncState(state);
    });
    return unsubscribe;
  }, []);

  const [openFiles, setOpenFiles] = useState<string[]>(() =>
    initialWsState?.openFiles && initialWsState.openFiles.length > 0
      ? initialWsState.openFiles
      : ["/workspace/routes/web.php"]
  );

  const startupAutoRestoreRef = useRef(false);

  // Auto-restore project on browser refresh or launch GitHub repository
  useEffect(() => {
    if (startupAutoRestoreRef.current) return;
    startupAutoRestoreRef.current = true;
    if (checkpointRecovery) return;

    if (!deploymentValidation.valid) {
      return;
    }

    if (isDedicatedMode && typeof window !== "undefined") {
      try {
        const currentUrl = new URL(window.location.href);
        const normalizedPath = currentUrl.pathname.replace(/\/+$/, "");
        if (
          normalizedPath === "/link-generator" ||
          currentUrl.searchParams.has("repo") ||
          currentUrl.searchParams.has("ref") ||
          currentUrl.searchParams.get("page") === "link-generator"
        ) {
          if (normalizedPath === "/link-generator") currentUrl.pathname = "/";
          currentUrl.searchParams.delete("repo");
          currentUrl.searchParams.delete("ref");
          if (currentUrl.searchParams.get("page") === "link-generator") {
            currentUrl.searchParams.delete("page");
          }
          window.history.replaceState({}, "", currentUrl.pathname + currentUrl.search);
        }
      } catch {}
    }

    if (initialLauncherParams) {
      launchGitHubProject(initialLauncherParams);
      return;
    }

    if (isDedicatedMode) {
      return;
    }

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
  }, [initialLauncherParams, checkpointRecovery]);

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
  const buildRequest = useRef(0);
  const composerActionInProgress = useRef(false);
  const fileLoadRequest = useRef(0);
  const [displacedSession, setDisplacedSession] = useState<string | null>(null);

  const [fileBuffers, setFileBuffers] = useState<Record<string, EditorBufferEntry>>({});
  const [externalConflicts, setExternalConflicts] = useState<Record<string, ExternalFileConflict>>({});

  const apiRef = useRef<PlaygroundApi | null>(api);
  apiRef.current = api;
  const activeProjectIdRef = useRef<string | null>(activeProjectId);
  activeProjectIdRef.current = activeProjectId;
  const activeSessionIdRef = useRef<string>(crypto.randomUUID());
  const renderedSession = activeSessionIdRef.current;
  const lostCheckpointOwnership = displacedSession === renderedSession;

  const selectedPathRef = useRef<string>(selectedPath);
  selectedPathRef.current = selectedPath;
  const textRef = useRef<string>(text);
  textRef.current = text;
  const dirtyRef = useRef<boolean>(dirty);
  dirtyRef.current = dirty;
  const openFilesRef = useRef<string[]>(openFiles);
  openFilesRef.current = openFiles;
  const fileBuffersRef = useRef<Record<string, EditorBufferEntry>>(fileBuffers);
  fileBuffersRef.current = fileBuffers;
  const externalConflictsRef = useRef<Record<string, ExternalFileConflict>>(externalConflicts);
  externalConflictsRef.current = externalConflicts;

  const revisionTrackerRef = useRef<DocumentRevisionTracker>(new DocumentRevisionTracker());
  const suppressEditorChangeRef = useRef<boolean>(false);

  function cancelPendingAutoSave() {
    if (autoSaveTimerRef.current) {
      window.clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
  }

  function updateFileBuffers(
    updater: (prev: Record<string, EditorBufferEntry>) => Record<string, EditorBufferEntry>
  ) {
    const next = updater(fileBuffersRef.current);
    fileBuffersRef.current = next;
    setFileBuffers(next);
  }

  function updateExternalConflicts(
    updater: (prev: Record<string, ExternalFileConflict>) => Record<string, ExternalFileConflict>
  ) {
    const next = updater(externalConflictsRef.current);
    externalConflictsRef.current = next;
    setExternalConflicts(next);
  }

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
  const [view, setView] = useState<"preview" | "code" | "split">(() => {
    if (initialLauncherParams?.view) {
      return initialLauncherParams.view === "editor" ? "code" : initialLauncherParams.view === "split" ? "split" : "preview";
    }
    return "preview";
  });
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
  const autoCloseDisposeRef = useRef<null | (() => void)>(null);
  const workspaceMenuRef = useRef<HTMLDivElement | null>(null);
  const laravelIndexRef = useRef<LaravelIndex>({
    views: [],
    routeNames: [],
    envKeys: [],
    configKeys: [],
    classes: []
  });
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const previewDocumentListeners = useRef<AbortController | null>(null);
  const attachPreviewFrame = useCallback((frame: HTMLIFrameElement | null) => {
    previewDocumentListeners.current?.abort();
    iframeRef.current = frame;
  }, []);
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

  const activeTargetRepoFullName = useMemo(() => {
    const rec = projectRecords.find((r) => r.id === activeProjectId);
    if (rec?.gitHubRepo?.owner && rec?.gitHubRepo?.repo) {
      return `${rec.gitHubRepo.owner}/${rec.gitHubRepo.repo}`;
    }
    return deploymentConfig.repository?.fullName ?? undefined;
  }, [projectRecords, activeProjectId, deploymentConfig.repository]);

  const effectiveNetworkPolicy: EffectiveNetworkPolicy = useMemo(
    () =>
      resolveEffectiveNetworkPolicy({
        deploymentConfig,
        repoConfig: activeRepoNetworking,
        projectId: activeProjectId,
        targetRepoFullName: activeTargetRepoFullName,
      }),
    [deploymentConfig, activeRepoNetworking, activeProjectId, activeTargetRepoFullName, networkPermissionRevision]
  );

  useEffect(() => {
    if (!api) return;
    const swPolicy = toSwNetworkPolicy(effectiveNetworkPolicy);
    api.syncSwNetworkPolicy?.(swPolicy);
    api.setNetworkPolicy?.(effectiveNetworkPolicy, activeProjectId ?? undefined).catch(() => {});
  }, [api, effectiveNetworkPolicy, activeProjectId]);

  useEffect(() => {
    if (appScreen !== "workspace" || isDedicatedMode || !activeProjectId) return;
    if (!effectiveNetworkPolicy.needsPermissionPrompt) return;
    if (getProjectNetworkPermission(activeProjectId)) return;
    if (promptedNetworkProjectsRef.current.has(activeProjectId)) return;
    promptedNetworkProjectsRef.current.add(activeProjectId);
    setNetworkPermissionPrompt({
      kind: "access",
      projectId: activeProjectId,
      projectName,
      requestedMode:
        effectiveNetworkPolicy.requestedMode === "restricted" &&
        effectiveNetworkPolicy.requestedOrigins.length > 0
          ? "restricted"
          : "public",
      requestedOrigins: effectiveNetworkPolicy.requestedOrigins,
    });
  }, [appScreen, isDedicatedMode, activeProjectId, projectName, effectiveNetworkPolicy]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onNetworkEvent = (event: Event) => {
      const detail = (event as CustomEvent<NetworkLogEntry>).detail;
      if (!detail || !detail.url) return;
      setNetworkLogs((prev) => [detail, ...prev].slice(0, 50));

      if (!detail.blocked || isDedicatedMode) return;
      const pid = activeProjectIdRef.current || activeProjectId;
      if (!pid) return;

      if (
        (detail.reason === "policy_disabled" || detail.reason === "permission_required") &&
        !getProjectNetworkPermission(pid) &&
        !promptedNetworkProjectsRef.current.has(pid)
      ) {
        promptedNetworkProjectsRef.current.add(pid);
        setNetworkPermissionPrompt({
          kind: "access",
          projectId: pid,
          projectName,
          requestedMode:
            effectiveNetworkPolicy.requestedMode === "restricted" &&
            effectiveNetworkPolicy.requestedOrigins.length > 0
              ? "restricted"
              : "public",
          requestedOrigins: effectiveNetworkPolicy.requestedOrigins,
          sampleUrl: detail.url,
        });
      } else if (
        detail.reason === "write_approval_required" &&
        effectiveNetworkPolicy.approved &&
        !effectiveNetworkPolicy.writeApproved &&
        !promptedWriteProjectsRef.current.has(pid)
      ) {
        promptedWriteProjectsRef.current.add(pid);
        setNetworkPermissionPrompt({
          kind: "write",
          projectId: pid,
          projectName,
          requestedMode: effectiveNetworkPolicy.effectiveMode,
          requestedOrigins: effectiveNetworkPolicy.allowedOrigins,
          method: detail.method,
          sampleUrl: detail.url,
        });
      }
    };

    window.addEventListener("lp:network-event", onNetworkEvent as EventListener);
    return () => {
      window.removeEventListener("lp:network-event", onNetworkEvent as EventListener);
    };
  }, [isDedicatedMode, activeProjectId, projectName, effectiveNetworkPolicy]);

  function handleUpdateNetworkPolicy(update: {
    mode: NetworkingMode;
    allowedOrigins?: string[];
    writeApproved?: boolean;
    remember?: boolean;
  }) {
    const pid = activeProjectIdRef.current || activeProjectId;
    if (isDedicatedMode) {
      if (update.mode === "disabled") {
        setDedicatedNetworkRevoked(true, true);
      } else {
        setDedicatedNetworkRevoked(false, true);
      }
    }
    if (pid) {
      if (update.mode === "disabled") {
        setProjectNetworkPermission({
          projectId: pid,
          mode: "disabled",
          allowedOrigins: [],
          decision: "denied",
          writeApproved: false,
          remember: update.remember ?? true,
        });
      } else {
        setProjectNetworkPermission({
          projectId: pid,
          mode: update.mode,
          allowedOrigins: update.allowedOrigins ?? [],
          decision: "granted",
          writeApproved: Boolean(update.writeApproved),
          remember: update.remember ?? true,
        });
      }
    }
    setNetworkPermissionRevision((v) => v + 1);
    schedulePreviewReload();
  }

  function handleRevokeNetworkPermission() {
    const pid = activeProjectIdRef.current || activeProjectId;
    if (isDedicatedMode) {
      setDedicatedNetworkRevoked(true, true);
    }
    if (pid) {
      revokeProjectNetworkPermission(pid);
    }
    setNetworkPermissionRevision((v) => v + 1);
    schedulePreviewReload();
  }

  function handleRestoreDedicatedNetwork() {
    setDedicatedNetworkRevoked(false, true);
    const pid = activeProjectIdRef.current || activeProjectId;
    if (pid) {
      revokeProjectNetworkPermission(pid);
    }
    setNetworkPermissionRevision((v) => v + 1);
    schedulePreviewReload();
  }

  async function syncWorkspaceConfigAndNetworking(
    targetApi: PlaygroundApi,
    opts?: {
      projectId?: string | null;
      repoFullName?: string;
      preloadedNetworking?: NetworkingConfig | null;
    }
  ) {
    let repoNet: NetworkingConfig | null = opts?.preloadedNetworking ?? null;
    if (!repoNet) {
      const discovered = await discoverPlaygroundConfigFromWorkspace(targetApi).catch(() => null);
      repoNet = discovered?.config?.networking ?? null;
    }
    setActiveRepoNetworking(repoNet);
    const policy = resolveEffectiveNetworkPolicy({
      deploymentConfig,
      repoConfig: repoNet,
      projectId: opts?.projectId ?? activeProjectIdRef.current,
      targetRepoFullName: opts?.repoFullName ?? deploymentConfig.repository?.fullName ?? undefined,
    });
    targetApi.syncSwNetworkPolicy?.(toSwNetworkPolicy(policy));
    await targetApi.setNetworkPolicy?.(policy, opts?.projectId ?? undefined).catch(() => {});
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

  useEffect(() => {
    const onScope = (event: Event) => {
      const url = (event as CustomEvent<{ baseUrl: string }>).detail.baseUrl;
      setPreviewBase(url);
      setPreviewUrl(url + "/");
      setPreviewError(null);
    };
    window.addEventListener("lp:preview-scope", onScope);
    return () => window.removeEventListener("lp:preview-scope", onScope);
  }, []);

  useEffect(() => {
    if (!api || !activeProjectId || appScreen !== "workspace") return;
    const session = renderedSession;
    const check = async () => {
      try {
        if (await api.hasCheckpointOwnership()) return;
        if (activeProjectIdRef.current === activeProjectId && activeSessionIdRef.current === session) {
          cancelPendingAutoSave();
          setDisplacedSession(session);
        }
      } catch {
        // The normal save path still reports a storage failure.
      }
    };
    const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(CHECKPOINT_WRITER_CHANNEL);
    if (channel) channel.onmessage = event => { if (event.data === activeProjectId) void check(); };
    window.addEventListener("focus", check);
    void check();
    return () => {
      channel?.close();
      window.removeEventListener("focus", check);
    };
  }, [api, activeProjectId, appScreen, renderedSession]);

  function unsavedFiles() {
    const buffers = Object.entries(fileBuffersRef.current).filter(([, buffer]) => buffer.dirty);
    const path = canonicalizeWorkspacePath(selectedPathRef.current);
    const files = new Map(buffers.map(([path, buffer]) => [path, buffer.text]));
    if (path && dirtyRef.current) files.set(path, textRef.current);
    return files;
  }

  async function copyUnsavedFiles() {
    const files = unsavedFiles();
    if (!files.size) return;
    try {
      const text = [...files].map(([path, content]) => files.size === 1 ? content : `${path}\n${content}`).join("\n\n");
      await navigator.clipboard.writeText(text);
    } catch {
      window.alert("Clipboard access failed. You can still copy your edits directly from the editor.");
    }
  }

  async function reopenLatestWorkspace() {
    const project = loadProjectRecords().find(record => record.id === activeProjectIdRef.current);
    if (!project) {
      window.alert("This project was deleted. Copy your unsaved files before opening another project.");
      return;
    }
    if (unsavedFiles().size && !window.confirm("Reopen the latest saved workspace and discard the edits in this tab?")) return;
    try { await requireWorkspaceIdle(apiRef.current, true); }
    catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
      return;
    }
    if (isDedicatedMode) window.location.reload();
    else {
      updateFileBuffers(() => ({}));
      updateExternalConflicts(() => ({}));
      selectedPathRef.current = "";
      dirtyRef.current = false;
      setDirty(false);
      await startInitialization("continue", project);
    }
  }

  async function requireWorkspaceIdle(runtime = apiRef.current, allowDiscardingEdits = false) {
    if (!allowDiscardingEdits && lostCheckpointOwnership && unsavedFiles().size) {
      throw new Error("Reopen the saved workspace first. You can copy your unsaved edits before reopening.");
    }
    if (isBuildingRef.current || nodeRuntime.isBusy()) {
      throw new Error("Wait for the active Node command or build to finish.");
    }
    if (composerActionInProgress.current || await runtime?.isPhpBusy()) {
      throw new Error("Wait for the active PHP command or runtime change to finish.");
    }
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
          if (u.pathname === base || u.pathname.startsWith(base + "/")) return u.pathname + u.search + u.hash;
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

  function navigatePreviewPath(path: string) {
    setPreviewSourcePath(path);
    setPreviewPath(path);
  }

  function handlePreviewLoad(frame: HTMLIFrameElement) {
    previewDocumentListeners.current?.abort();
    try {
      const win = frame.contentWindow;
      const doc = frame.contentDocument;
      if (!win || !doc) return;
      const syncPath = () => {
        const base = previewBasePath.current;
        const { pathname, search, hash } = win.location;
        if (base && (pathname === base || pathname.startsWith(base + "/"))) {
          setPreviewPath((pathname.slice(base.length) || "/") + search + hash);
        }
      };
      syncPath();
      const controller = new AbortController();
      previewDocumentListeners.current = controller;
      const { signal } = controller;
      win.addEventListener("popstate", syncPath, { signal });
      win.addEventListener("hashchange", syncPath, { signal });
      doc.addEventListener("livewire:navigated", syncPath, { signal });
      (win as Window & { navigation?: EventTarget }).navigation?.addEventListener("currententrychange", syncPath, { signal });
      const recordInteraction = () => {
        lastPreviewInteractionRef.current = Date.now();
      };
      for (const type of ["input", "keydown", "pointerdown"]) {
        doc.addEventListener(type, recordInteraction, { passive: true, signal });
      }
    } catch {
      // Opaque previews do not expose their location or document.
    } finally {
      detectPreviewError();
    }
  }

  function reloadPreviewNow() {
    try {
      const iframe = iframeRef.current;
      if (iframe && iframe.contentWindow) {
        const currentHref = iframe.contentWindow.location.href;
        if (!currentHref || currentHref === "about:blank") {
          setPreviewError(null);
          return;
        }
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
    const session = activeSessionIdRef.current;
    previewReloadTimer.current = window.setTimeout(() => {
      previewReloadTimer.current = null;
      if (session === activeSessionIdRef.current) reloadPreviewNow();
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
        /exception/i.test(text) ||
        /internal server error/i.test(text) ||
        /500\s*\|\s*server error/i.test(text) ||
        /500\s*server error/i.test(text) ||
        /sqlstate\[/i.test(text) ||
        /no such table/i.test(text);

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
      (window as any).__lpProjectSyncService = ProjectSyncService;
      (window as any).__lpProjectSyncService = ProjectSyncService;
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
    if (isDedicatedMode) {
      console.warn("[DedicatedMode] Standard project initialization and imports are disabled.");
      return;
    }
    if (action !== "import" && appScreen === "workspace") {
      try { await requireWorkspaceIdle(); }
      catch (error) {
        window.alert(error instanceof Error ? error.message : String(error));
        return;
      }
    }
    if (action === "new") {
      if (isCreatingProjectRef.current) {
        console.warn("Project creation is already in progress.");
        return;
      }
      isCreatingProjectRef.current = true;
      setIsCreatingProject(true);
      (window as any).__lpCreatingProject = true;
      if (environmentOrOptions && "laravelVersion" in environmentOrOptions) {
        setPendingProjectEnv(environmentOrOptions);
      }
    }

    setInitActionType(action);
    setInitError(null);
    setBootError(null);
    if (environmentOrOptions && "composerInstall" in environmentOrOptions) {
      setPendingSetupOptions(environmentOrOptions);
    }

    const name = customName?.trim() || (action === "continue" && targetProject ? targetProject.name : "My Laravel Project");
    setInitProjectName(name);
    setInitLogs([
      {
        ts: new Date().toISOString(),
        level: "info",
        message: action === "new" ? `Creating project "${name}"…` : `Starting ${action} initialization…`
      }
    ]);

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
        (window as any).__lpProjectSyncService = ProjectSyncService;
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
      (window as any).__lpProjectSyncService = ProjectSyncService;
      (window as any).__lpProjectSyncService = ProjectSyncService;

      const p = await a.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);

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

        // CRITICAL: Detach local folder sync when creating a new project!
        localFolderSync.detach();

        const env: ProjectEnvironment =
          environmentOrOptions && "laravelVersion" in environmentOrOptions
            ? environmentOrOptions
            : { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" };

        if (env.laravelVersion === "13.x" && (!env.phpVersion || env.phpVersion === "8.3")) {
          env.phpVersion = "8.4";
        }

        const newId = generateProjectId();
        const finalName = customName?.trim() || "My Laravel Project";
        const snapshotName = generateProjectSnapshotName(newId);

        const nextSession = crypto.randomUUID();
        activeSessionIdRef.current = nextSession;
        setActiveProjectId(newId);
        setActiveProjectIdState(newId);
        if (a.setCurrentProject) {
          await a.setCurrentProject(newId, snapshotName, nextSession, true);
        }

        setInitLogs((prev) => [
          ...prev,
          { ts: new Date().toISOString(), level: "info", message: "Resetting workspace environment…" }
        ]);

        await a.reset({ laravelVersion: env.laravelVersion, phpVersion: env.phpVersion as "8.3" | "8.4" });
        a.getPhpPlatform().then(setPhpPlatform).catch(() => {});
        await nodeRuntime.cleanProject();

        const newRecord: ProjectRecord = {
          id: newId,
          name: finalName,
          createdAt: Date.now(),
          lastOpenedAt: Date.now(),
          snapshotName,
          environment: env
        };

        // Persist and verify project record immediately so project identity is preserved
        const freshList = loadProjectRecords();
        const updated = [newRecord, ...freshList.filter((rec) => rec.id !== newId)];
        saveProjectRecords(updated);
        // Verify storage
        const verifiedRecords = loadProjectRecords();
        if (!verifiedRecords.some((r) => r.id === newId)) {
          throw new Error("Failed to verify saved project in browser storage.");
        }
        setProjectRecords(updated);
        setProjectName(finalName);

        try {
          await a.setBaseline({ includeVendor: false });
          await a.saveSnapshot(snapshotName);
        } catch (baseErr) {
          console.warn("Initial baseline save warning:", baseErr);
        }

        setInitLogs((prev) => [
          ...prev,
          { ts: new Date().toISOString(), level: "info", message: `Project record created: ${finalName}` }
        ]);

        // Apply PHP runtime version if requested and supported
        if (a.setPhpVersion && (env.phpVersion === "8.3" || env.phpVersion === "8.4")) {
          try {
            const version = await a.setPhpVersion(env.phpVersion as "8.3" | "8.4");
            if (!version.ok) throw new Error(version.error || "Could not select the requested PHP version.");
            setInitLogs((prev) => [
              ...prev,
              { ts: new Date().toISOString(), level: "info", message: `PHP runtime set to ${env.phpVersion}` }
            ]);
          } catch (phpErr) {
            throw phpErr;
          }
        }

        // Configure composer.json according to environment requirements
        try {
          let composerText = "";
          try {
            composerText = await a.readText("/workspace/composer.json");
          } catch {
            composerText = "";
          }
          if (composerText) {
            const composer = JSON.parse(composerText);
            if (composer && typeof composer === "object") {
              composer.require = composer.require || {};
              if (env.laravelVersion === "13.x") {
                composer.require["laravel/framework"] = "^13.0";
                if (composer.require["laravel/tinker"]) {
                  composer.require["laravel/tinker"] = "^3.0";
                }
              } else {
                composer.require["laravel/framework"] = "^12.0";
                if (composer.require["laravel/tinker"]) {
                  composer.require["laravel/tinker"] = "^2.10.1";
                }
              }
              composer.require["php"] = env.phpVersion === "8.4" ? "^8.4" : "^8.3";

              // Keep config.platform.php synchronized with project's PHP runtime
              if (composer.config?.platform?.php) {
                composer.config.platform.php = env.phpVersion === "8.4" ? "8.4.17" : "8.3.30";
              }

              await a.writeText("/workspace/composer.json", JSON.stringify(composer, null, 4));
            }
          }
        } catch (e) {
          console.warn("Could not configure composer.json:", e);
        }

        // Validate starter template consistency before marking project creation complete
        try {
          const lockRaw = await a.readText("/workspace/composer.lock");
          const lock = JSON.parse(lockRaw);
          const lockedFw = lock?.packages?.find((p: any) => p?.name === "laravel/framework");
          const lockedTinker = lock?.packages?.find((p: any) => p?.name === "laravel/tinker");
          const expectedMajor = env.laravelVersion === "13.x" ? "13" : "12";
          const actualMajor = lockedFw?.version ? String(lockedFw.version).replace(/^v/i, "").split(".")[0] : null;

          if (actualMajor && actualMajor !== expectedMajor) {
            throw new Error(`Starter template mismatch: composer.lock contains Laravel ${lockedFw?.version || "unknown"}, but project requires Laravel ${expectedMajor}.x.`);
          }
          if (env.laravelVersion === "13.x" && lockedTinker?.version && String(lockedTinker.version).startsWith("v2.")) {
            throw new Error(`Starter template mismatch: composer.lock contains outdated Laravel Tinker ${lockedTinker.version} incompatible with Laravel 13.`);
          }
          if (env.laravelVersion === "12.x" && lockedTinker?.version && String(lockedTinker.version).startsWith("v3.")) {
            throw new Error(`Starter template mismatch: composer.lock contains Laravel Tinker ${lockedTinker.version} incompatible with Laravel 12.`);
          }

          const postInitStatus = await a.getStatus();
          if (!postInitStatus.installedLaravel || !postInitStatus.dependenciesComplete) {
            throw new Error(`Starter template dependency validation failed: ${postInitStatus.missingPackages?.join(", ") || "incomplete dependencies"}`);
          }
        } catch (validationErr) {
          console.error("Starter template validation error:", validationErr);
          throw validationErr;
        }

        // Run standard initial migrations on the fresh SQLite database
        try {
          await a.runArtisan(["migrate", "--force"]);
          setInitLogs((prev) => [
            ...prev,
            { ts: new Date().toISOString(), level: "info", message: "Initial database migrations completed" }
          ]);
        } catch (err) {
          console.warn("Initial migration failed:", err);
          setInitLogs((prev) => [
            ...prev,
            { ts: new Date().toISOString(), level: "warn", message: `Database migration notice: ${err instanceof Error ? err.message : String(err)}` }
          ]);
        }

        // Checkpoint the fresh project snapshot
        try {
          await a.saveSnapshot(snapshotName, { includeVendor: true });
        } catch (snapErr) {
          console.warn("Initial snapshot save failed:", snapErr);
        }

        setOpenFiles(["/workspace/routes/web.php"]);
        setSelectedPath("/workspace/routes/web.php");
        navigatePreviewPath("/");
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
      setActiveBranding(DEFAULT_PLAYGROUND_BRANDING);
      } else if (action === "continue") {
        const proj = targetProject || lastProject;
        if (proj) {
          const nextSession = crypto.randomUUID();
          activeSessionIdRef.current = nextSession;
          const snapCandidate = proj.snapshotName || `proj-snap-${proj.id}`;
          await a.beginProjectTransition?.();
          if (a.setCurrentProject) {
            await a.setCurrentProject(proj.id, snapCandidate, nextSession);
          }

          const targetPhp = proj.environment?.phpVersion;
          await a.endProjectTransition({
            projectId: proj.id,
            sessionId: nextSession,
            snapshotName: snapCandidate,
            phpVersion: targetPhp === "8.3" || targetPhp === "8.4" ? targetPhp : undefined,
          });
          a.getPhpPlatform().then(setPhpPlatform).catch(() => {});

          await detectAndSyncProjectEnvironment(proj.id).catch(() => {});
          await syncWorkspaceConfigAndNetworking(a, {
            projectId: proj.id,
            repoFullName: proj.gitHubRepo ? `${proj.gitHubRepo.owner}/${proj.gitHubRepo.repo}` : undefined,
          }).catch(() => {});
          const cachedProjBrand = await getCachedProjectBranding(proj.id).catch(() => null);
          if (cachedProjBrand) {
            setActiveBranding(cachedProjBrand);
          } else {
            resolveBrandingFromWorkspace({
              api: a,
              deploymentConfig,
              projectId: proj.id,
              repoFullName: proj.gitHubRepo ? `${proj.gitHubRepo.owner}/${proj.gitHubRepo.repo}` : undefined,
              ref: proj.gitHubRepo?.ref,
              commitSha: proj.gitHubRepo?.commitSha,
              fallbackProjectName: proj.name,
            })
              .then(setActiveBranding)
              .catch(() => setActiveBranding(DEFAULT_PLAYGROUND_BRANDING));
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
          activeProjectIdRef.current = proj.id;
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
            navigatePreviewPath(savedWs.previewPath);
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
      const errorMsg = e instanceof Error ? e.message : String(e);
      setInitError(errorMsg);
      setInitLogs((prev) => [
        ...prev,
        {
          ts: new Date().toISOString(),
          level: "error",
          message: `Project initialization failed: ${errorMsg}`
        }
      ]);
    } finally {
      if (action === "new") {
        isCreatingProjectRef.current = false;
        setIsCreatingProject(false);
        (window as any).__lpCreatingProject = false;
      }
    }
  }

  async function refreshProjectName(targetApi: PlaygroundApi | null = api) {
    if (!targetApi) return;
    try {
      const currentActiveId = activeProjectId || getActiveProjectId();
      const records = loadProjectRecords();
      const existingRecord = records.find((r) => r.id === currentActiveId);
      const recordedSnapshots = snapshots.filter(snapshot =>
        records.some(record => getProjectSnapshotCandidates(record).some(name => name === snapshot.name)));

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
            const { projects, activeProject } = syncProjectsWithSnapshots(records, recordedSnapshots, raw, currentActiveId);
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
            const { projects, activeProject } = syncProjectsWithSnapshots(records, recordedSnapshots, formatted, currentActiveId);
            setProjectRecords(projects);
            setActiveProjectIdState(activeProject.id);
            return;
          }
        }
      } catch {
        // ignore
      }

      setProjectName("Laravel");
      const { projects, activeProject } = syncProjectsWithSnapshots(records, recordedSnapshots, "Laravel", currentActiveId);
      setProjectRecords(projects);
      setActiveProjectIdState(activeProject.id);
    } catch {
      setProjectName("Untitled Project");
    }
  }

  function refreshLaravelHints(rawPath: string, content: string) {
    const targetPath = canonicalizeWorkspacePath(rawPath);
    try {
      if ((targetPath === "/workspace/composer.json" || targetPath === "/workspace/.env") && apiRef.current) {
        refreshProjectName(apiRef.current).catch(() => {});
      }
      if (targetPath === "/workspace/routes/web.php") {
        laravelIndexRef.current = { ...laravelIndexRef.current, routeNames: extractRouteNames(content) };
      } else if (targetPath === "/workspace/.env") {
        laravelIndexRef.current = { ...laravelIndexRef.current, envKeys: extractEnvKeys(content) };
      } else if (targetPath.startsWith("/workspace/config/") && targetPath.endsWith(".php")) {
        const file = targetPath.split("/").pop()!.replace(/\.php$/, "");
        const nextKeys = extractConfigKeysFromFile(file, content);
        const keepOther = laravelIndexRef.current.configKeys.filter((k) => !k.startsWith(file + "."));
        laravelIndexRef.current = { ...laravelIndexRef.current, configKeys: [...keepOther, ...nextKeys] };
      }
    } catch {
      // ignore
    }
  }

  function applyDiskContentToOpenDocument(rawPath: string, diskText: string) {
    const canonical = canonicalizeWorkspacePath(rawPath);
    const prevRev = fileBuffersRef.current[canonical]?.revision ?? 0;

    updateFileBuffers((prev) => ({
      ...prev,
      [canonical]: {
        text: diskText,
        dirty: false,
        baseDiskText: diskText,
        revision: prevRev + 1
      }
    }));

    if (externalConflictsRef.current[canonical]) {
      updateExternalConflicts((prev) => {
        const { [canonical]: _removed, ...rest } = prev;
        return rest;
      });
    }

    syncMonacoModelContent(
      monacoRef.current,
      editorRef.current,
      canonical,
      diskText,
      (suppressed) => {
        suppressEditorChangeRef.current = suppressed;
      },
      activeProjectIdRef.current || undefined
    );

    if (canonical === canonicalizeWorkspacePath(selectedPathRef.current)) {
      textRef.current = diskText;
      dirtyRef.current = false;
      setText(diskText);
      setDirty(false);
      setAutoSaveStatus("saved");
    }

    refreshLaravelHints(canonical, diskText);
  }

  async function reconcileOpenFilesFromDisk(options: {
    paths: string[];
    forceReload: boolean;
    source: FileChangeSource;
    knownContents?: Map<string, string>;
  }) {
    const currentApi = apiRef.current;
    if (!currentApi) return;
    const sessionId = activeSessionIdRef.current;

    const targetPaths = options.paths.length > 0 ? options.paths : ["/workspace"];
    const candidateSet = new Set<string>([
      ...openFilesRef.current.map(canonicalizeWorkspacePath),
      canonicalizeWorkspacePath(selectedPathRef.current),
      ...Object.keys(fileBuffersRef.current).map(canonicalizeWorkspacePath)
    ]);

    const affected = Array.from(candidateSet).filter((candidate) =>
      targetPaths.some((target) => isSameOrDescendantWorkspacePath(candidate, target))
    );
    if (affected.length === 0) return;

    if (options.forceReload) {
      cancelPendingAutoSave();
      revisionTrackerRef.current.bumpPathsEpoch(affected);
    }

    for (const canonical of affected) {
      let diskExists = true;
      let diskText = "";

      if (options.knownContents?.has(canonical)) {
        diskText = options.knownContents.get(canonical)!;
      } else {
        try {
          diskText = await currentApi.readText(canonical, { sessionId });
        } catch {
          const bin = await currentApi.readBinary(canonical, { sessionId }).catch(() => new Uint8Array());
          if (bin === null) {
            diskExists = false;
          } else {
            continue;
          }
        }
      }

      if (sessionId !== activeSessionIdRef.current) return;
      const isActive = canonical === canonicalizeWorkspacePath(selectedPathRef.current);
      const storedBuf = fileBuffersRef.current[canonical];
      const currentBuf: EditorBufferEntry | undefined = isActive
        ? {
            text: textRef.current,
            dirty: dirtyRef.current,
            baseDiskText: storedBuf?.baseDiskText,
            revision: storedBuf?.revision ?? 0
          }
        : storedBuf;

      const decision = evaluateExternalFileUpdate({
        rawPath: canonical,
        diskExists,
        diskText,
        buffer: currentBuf,
        forceReload: options.forceReload,
        source: options.source
      });

      if (decision.type === "noop") {
        continue;
      }

      if (decision.type === "sync-base") {
        const rev = (storedBuf?.revision ?? 0) + 1;
        updateFileBuffers((prev) => ({
          ...prev,
          [canonical]: {
            text: decision.diskText,
            dirty: false,
            baseDiskText: decision.diskText,
            revision: rev
          }
        }));
        if (isActive) {
          dirtyRef.current = false;
          setDirty(false);
          setAutoSaveStatus("saved");
        }
        continue;
      }

      if (decision.type === "update") {
        applyDiskContentToOpenDocument(canonical, decision.text);
        continue;
      }

      if (decision.type === "conflict") {
        if (isActive) {
          cancelPendingAutoSave();
          setAutoSaveStatus("unsaved");
        }
        updateExternalConflicts((prev) => ({
          ...prev,
          [canonical]: decision.conflict
        }));
        continue;
      }

      if (decision.type === "deleted") {
        updateFileBuffers((prev) => {
          const { [canonical]: _removed, ...rest } = prev;
          return rest;
        });
        if (externalConflictsRef.current[canonical]) {
          updateExternalConflicts((prev) => {
            const { [canonical]: _removed, ...rest } = prev;
            return rest;
          });
        }
        const remaining = openFilesRef.current.filter((p) => canonicalizeWorkspacePath(p) !== canonical);
        openFilesRef.current = remaining;
        setOpenFiles(remaining);
        if (isActive) {
          const fallback = remaining[remaining.length - 1] ?? "/workspace/routes/web.php";
          if (fallback !== canonical) {
            await loadFile(currentApi, fallback, { discardCurrentBuffer: true }).catch(() => {});
          } else {
            textRef.current = "";
            dirtyRef.current = false;
            setText("");
            setDirty(false);
            setAutoSaveStatus("saved");
          }
        }
        disposeStaleMonacoModels(monacoRef.current, remaining, editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
      }
    }
  }

  async function resolveExternalConflict(rawPath: string, choice: "reload" | "keep") {
    const canonical = canonicalizeWorkspacePath(rawPath);
    const conflict = externalConflictsRef.current[canonical];
    if (!conflict) return;

    updateExternalConflicts((prev) => {
      const { [canonical]: _removed, ...rest } = prev;
      return rest;
    });

    if (choice === "reload") {
      cancelPendingAutoSave();
      revisionTrackerRef.current.bumpPathEpoch(canonical);
      if (conflict.kind === "deleted") {
        await reconcileOpenFilesFromDisk({
          paths: [canonical],
          forceReload: true,
          source: conflict.source
        });
      } else {
        let latestDiskText = conflict.diskText;
        if (apiRef.current) {
          try {
            latestDiskText = await apiRef.current.readText(canonical);
          } catch {
            // fallback to snapshot conflict diskText
          }
        }
        applyDiskContentToOpenDocument(canonical, latestDiskText);
      }
      return;
    }

    // choice === "keep": keep editor's unsaved text, update baseDiskText to current disk, mark dirty so user can save
    const rev = (fileBuffersRef.current[canonical]?.revision ?? 0) + 1;
    const editorText =
      canonical === canonicalizeWorkspacePath(selectedPathRef.current)
        ? textRef.current
        : (fileBuffersRef.current[canonical]?.text ?? conflict.editorText);
    updateFileBuffers((prev) => ({
      ...prev,
      [canonical]: {
        text: editorText,
        dirty: true,
        baseDiskText: conflict.diskText,
        revision: rev
      }
    }));
    if (canonical === canonicalizeWorkspacePath(selectedPathRef.current)) {
      dirtyRef.current = true;
      setDirty(true);
      setAutoSaveStatus("unsaved");
    }
  }

  async function loadFile(
    a: PlaygroundApi,
    rawPath: string,
    options?: { discardCurrentBuffer?: boolean; setAsOnlyTab?: boolean }
  ) {
    const sessionId = activeSessionIdRef.current;
    const request = ++fileLoadRequest.current;
    const isCurrent = () => request === fileLoadRequest.current && sessionId === activeSessionIdRef.current;
    const path = canonicalizeWorkspacePath(rawPath);
    const currentSelected = canonicalizeWorkspacePath(selectedPathRef.current);
    setLoadingFile(true);
    try {
      if (!options?.discardCurrentBuffer && currentSelected) {
        const prevEntry = fileBuffersRef.current[currentSelected];
        updateFileBuffers((prev) => ({
          ...prev,
          [currentSelected]: {
            text: textRef.current,
            dirty: dirtyRef.current,
            baseDiskText: prevEntry?.baseDiskText,
            revision: prevEntry?.revision ?? 0
          }
        }));
      }

      if (options?.setAsOnlyTab) {
        openFilesRef.current = [path];
        setOpenFiles([path]);
      } else {
        const nextOpen = openFilesRef.current.includes(path) ? openFilesRef.current : [...openFilesRef.current, path];
        openFilesRef.current = nextOpen;
        setOpenFiles(nextOpen);
      }

      const t = await a.readText(path, { sessionId });
      if (!isCurrent()) return;
      const rev = (fileBuffersRef.current[path]?.revision ?? 0) + 1;

      selectedPathRef.current = path;
      textRef.current = t;
      dirtyRef.current = false;
      setSelectedPath(path);
      setText(t);
      setDirty(false);
      setAutoSaveStatus("saved");

      if (options?.setAsOnlyTab) {
        const nextBuffers: Record<string, EditorBufferEntry> = {
          [path]: { text: t, dirty: false, baseDiskText: t, revision: rev }
        };
        fileBuffersRef.current = nextBuffers;
        setFileBuffers(nextBuffers);
        updateExternalConflicts(() => ({}));
        disposeStaleMonacoModels(monacoRef.current, [path], editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
      } else {
        updateFileBuffers((prev) => ({
          ...prev,
          [path]: { text: t, dirty: false, baseDiskText: t, revision: rev }
        }));
        if (options?.discardCurrentBuffer && externalConflictsRef.current[path]) {
          updateExternalConflicts((prev) => {
            const { [path]: _removed, ...rest } = prev;
            return rest;
          });
        }
      }

      syncMonacoModelContent(
        monacoRef.current,
        editorRef.current,
        path,
        t,
        (suppressed) => {
          suppressEditorChangeRef.current = suppressed;
        },
        activeProjectIdRef.current || undefined
      );
      refreshLaravelHints(path, t);
    } catch {
      if (!isCurrent()) return;
      // Default to public/index.php if the requested file doesn't exist yet.
      const fallback = "/workspace/public/index.php";
      try {
        const t2 = await a.readText(fallback, { sessionId });
        if (!isCurrent()) return;
        const rev = (fileBuffersRef.current[fallback]?.revision ?? 0) + 1;
        if (options?.setAsOnlyTab) {
          openFilesRef.current = [fallback];
          setOpenFiles([fallback]);
        } else {
          const nextOpen = openFilesRef.current.includes(fallback)
            ? openFilesRef.current
            : [...openFilesRef.current, fallback];
          openFilesRef.current = nextOpen;
          setOpenFiles(nextOpen);
        }
        selectedPathRef.current = fallback;
        textRef.current = t2;
        dirtyRef.current = false;
        setSelectedPath(fallback);
        setText(t2);
        setDirty(false);
        setAutoSaveStatus("saved");
        if (options?.setAsOnlyTab) {
          const nextBuffers: Record<string, EditorBufferEntry> = {
            [fallback]: { text: t2, dirty: false, baseDiskText: t2, revision: rev }
          };
          fileBuffersRef.current = nextBuffers;
          setFileBuffers(nextBuffers);
          disposeStaleMonacoModels(monacoRef.current, [fallback], editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
        } else {
          updateFileBuffers((prev) => ({
            ...prev,
            [fallback]: { text: t2, dirty: false, baseDiskText: t2, revision: rev }
          }));
        }
        syncMonacoModelContent(
          monacoRef.current,
          editorRef.current,
          fallback,
          t2,
          (suppressed) => {
            suppressEditorChangeRef.current = suppressed;
          },
          activeProjectIdRef.current || undefined
        );
      } catch {
        // ignore
      }
    } finally {
      if (isCurrent()) setLoadingFile(false);
    }
  }

  async function saveFile(options?: { path?: string; text?: string }) {
    const currentApi = apiRef.current;
    if (!currentApi || isDeletingProjectRef.current) return false;
    if (displacedSession === activeSessionIdRef.current) {
      setAutoSaveStatus("unsaved");
      return false;
    }

    const targetPath = canonicalizeWorkspacePath(options?.path ?? selectedPathRef.current);
    if (externalConflictsRef.current[targetPath]) {
      setAutoSaveStatus("unsaved");
      return false;
    }

    const contentToSave = options?.text ?? textRef.current;
    const token = revisionTrackerRef.current.captureSaveToken(targetPath, activeProjectIdRef.current);

    if (!revisionTrackerRef.current.isSaveTokenValid(token, activeProjectIdRef.current)) {
      return false;
    }

    setAutoSaveStatus("saving");
    const context = {
      projectId: activeProjectIdRef.current || undefined,
      sessionId: activeSessionIdRef.current,
    };
    const savePromise = (async () => {
      try {
        await currentApi.writeText(targetPath, contentToSave, context);
        const checkpoint = await currentApi.persistOverlayNow(context);
        if (checkpoint.status !== "persisted") {
          if (checkpoint.status === "failed" && checkpoint.reason === "ownership" &&
              context.sessionId === activeSessionIdRef.current) {
            cancelPendingAutoSave();
            setDisplacedSession(context.sessionId);
          }
          throw new Error(checkpoint.status === "failed" ? checkpoint.error : checkpoint.reason);
        }

        // If a revert, snapshot restore, or project switch invalidated this save while in flight,
        // do NOT mark the buffer clean or overwrite newer state.
        if (!revisionTrackerRef.current.isSaveTokenValid(token, activeProjectIdRef.current)) {
          return false;
        }

        const stillMatchesActive =
          canonicalizeWorkspacePath(selectedPathRef.current) === targetPath && textRef.current === contentToSave;
        const storedBuf = fileBuffersRef.current[targetPath];
        const stillMatchesBuffer = !storedBuf || storedBuf.text === contentToSave;
        const nextRev = (storedBuf?.revision ?? 0) + 1;

        if (stillMatchesBuffer) {
          updateFileBuffers((prev) => ({
            ...prev,
            [targetPath]: {
              text: contentToSave,
              dirty: false,
              baseDiskText: contentToSave,
              revision: nextRev
            }
          }));
        } else {
          // User continued editing while save was in flight: advance baseDiskText only
          updateFileBuffers((prev) => ({
            ...prev,
            [targetPath]: {
              ...(prev[targetPath] ?? { text: contentToSave, dirty: true }),
              baseDiskText: contentToSave
            }
          }));
        }

        if (stillMatchesActive) {
          dirtyRef.current = false;
          setDirty(false);
          setAutoSaveStatus("saved");
        } else if (canonicalizeWorkspacePath(selectedPathRef.current) === targetPath) {
          setAutoSaveStatus("unsaved");
        }

        fileChangeNotifier.notify({
          projectId: token.projectId || "default",
          path: targetPath,
          operation: "update",
          source: "editor",
          timestamp: Date.now()
        });

        if (localFolderSync.isLinkedForProject(activeProjectId)) {
          localFolderSync
            .writePlaygroundFileToLocal(targetPath, contentToSave, activeProjectId, {
              sessionId: activeSessionIdRef.current,
              api: currentApi
            })
            .catch((err) => {
              console.error("Failed to sync file to local folder:", err);
            });
        }

        if (!coordinatorRef.current) {
          schedulePreviewReload();
        }
        refreshLaravelHints(targetPath, contentToSave);
        return true;
      } catch (error) {
        if (
          revisionTrackerRef.current.isSaveTokenValid(token, activeProjectIdRef.current) &&
          canonicalizeWorkspacePath(selectedPathRef.current) === targetPath
        ) {
          setAutoSaveStatus("failed");
          console.warn("Could not durably save the file:", error);
        }
        return false;
      }
    })();

    revisionTrackerRef.current.trackInFlightSave(targetPath, savePromise.then(() => {}));
    return await savePromise;
  }

  async function executeBuild(options?: { isAuto?: boolean }): Promise<boolean> {
    if (!api || appScreen !== "workspace" || isSwitchingProjectRef.current ||
        importOpen || snapshotsLoading || lostCheckpointOwnership) return false;
    const session = activeSessionIdRef.current;
    if (isBuildingRef.current) {
      return false;
    }

    isBuildingRef.current = true;
    const request = ++buildRequest.current;
    const isCurrent = () => session === activeSessionIdRef.current && request === buildRequest.current;
    setBuildError(null);
    setBuildState("building");

    const isAuto = Boolean(options?.isAuto);
    const prefix = isAuto ? "[AutoBuild]" : "[Build]";

    const emitLog = (chunk: string) => {
      if (isCurrent()) window.dispatchEvent(new CustomEvent("lp:node-output", { detail: { chunk } }));
    };

    emitLog(`\r\n${prefix} Starting frontend asset build (Vite)...\r\n`);

    try {
      if (dirtyRef.current && !await saveFile()) throw new Error("Save the current file before building assets.");
      if (!isCurrent()) return false;

      // Check if node_modules exists to indicate installing state
      const fs = nodeRuntime.isReady() ? nodeRuntime.getFs() : null;
      const hasModules = fs ? await fs.exists("/project/node_modules").catch(() => false) : false;
      if (!hasModules && !isAuto) {
        setBuildState("installing");
      }

      const syncService = new ProjectSyncService(api, nodeRuntime);
      const result = await syncService.build({
        onOutput: emitLog,
      });

      if (!isCurrent()) return false;
      if (result.success) {
        setBuildState("completed");
        setAssetsStale(false);
        emitLog(`${prefix} Frontend build completed successfully. Refreshing preview...\r\n`);
        reloadPreviewNow();
        setTimeout(() => { if (isCurrent()) setBuildState("ready"); }, 3000);
        return true;
      } else {
        setBuildState("failed");
        setBuildError(result.error || "Build failed");
        emitLog(`${prefix} Frontend build failed: ${result.error || "Unknown error"}\r\n`);
        setTimeout(() => { if (isCurrent()) setBuildState("ready"); }, 6000);
        return false;
      }
    } catch (err: any) {
      if (!isCurrent()) return false;
      setBuildState("failed");
      const msg = err?.message || String(err);
      setBuildError(msg);
      emitLog(`${prefix} Build error: ${msg}\r\n`);
      setTimeout(() => { if (isCurrent()) setBuildState("ready"); }, 6000);
      return false;
    } finally {
      isBuildingRef.current = false;
    }
  }

  async function handleBuildAssets() {
    await executeBuild({ isAuto: false });
  }

  useEffect(() => {
    const canonicalSelected = canonicalizeWorkspacePath(selectedPath);
    if (!dirty) {
      setAutoSaveStatus("saved");
      return;
    }
    if (externalConflicts[canonicalSelected]) {
      cancelPendingAutoSave();
      setAutoSaveStatus("unsaved");
      return;
    }
    setAutoSaveStatus("unsaved");
    cancelPendingAutoSave();
    const scheduledPath = canonicalSelected;
    const scheduledText = text;
    autoSaveTimerRef.current = window.setTimeout(async () => {
      autoSaveTimerRef.current = null;
      await saveFile({ path: scheduledPath, text: scheduledText });
    }, 1200);

    return () => {
      cancelPendingAutoSave();
    };
  }, [dirty, text, selectedPath, externalConflicts]);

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

  async function openFile(rawPath: string, options?: { lineNumber?: number; column?: number }) {
    if (!api) return;
    const path = canonicalizeWorkspacePath(rawPath);
    if (view === "preview") {
      setView(lastEditorViewRef.current || "split");
      setFilesOpen(true);
    }
    const prevSelected = canonicalizeWorkspacePath(selectedPathRef.current);
    const cached = fileBuffersRef.current[path];
    if (cached) {
      ++fileLoadRequest.current;
      setLoadingFile(false);
      if (prevSelected && prevSelected !== path) {
        const prevBuf = fileBuffersRef.current[prevSelected];
        updateFileBuffers((prev) => ({
          ...prev,
          [prevSelected]: {
            text: textRef.current,
            dirty: dirtyRef.current,
            baseDiskText: prevBuf?.baseDiskText,
            revision: prevBuf?.revision ?? 0
          }
        }));
      }
      const nextOpen = openFilesRef.current.includes(path) ? openFilesRef.current : [...openFilesRef.current, path];
      openFilesRef.current = nextOpen;
      setOpenFiles(nextOpen);
      selectedPathRef.current = path;
      textRef.current = cached.text;
      dirtyRef.current = cached.dirty;
      setSelectedPath(path);
      setText(cached.text);
      setDirty(cached.dirty);
      setAutoSaveStatus(cached.dirty ? "unsaved" : "saved");

      syncMonacoModelContent(
        monacoRef.current,
        editorRef.current,
        path,
        cached.text,
        (suppressed) => {
          suppressEditorChangeRef.current = suppressed;
        },
        activeProjectIdRef.current || undefined
      );

      // Verify clean buffer against disk asynchronously in case an external tool modified it
      if (!cached.dirty) {
        reconcileOpenFilesFromDisk({ paths: [path], forceReload: false, source: "runtime" }).catch(() => {});
      }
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

  async function closeTab(rawPath: string) {
    const path = canonicalizeWorkspacePath(rawPath);
    const prevOpen = openFilesRef.current;
    const filtered = prevOpen.filter((p) => canonicalizeWorkspacePath(p) !== path);
    const nextOpen = filtered.length ? filtered : prevOpen;
    openFilesRef.current = nextOpen;
    setOpenFiles(nextOpen);

    if (filtered.length > 0) {
      revisionTrackerRef.current.bumpPathEpoch(path);
      updateFileBuffers((prev) => {
        const { [path]: _removed, ...rest } = prev;
        return rest;
      });
      if (externalConflictsRef.current[path]) {
        updateExternalConflicts((prev) => {
          const { [path]: _removed, ...rest } = prev;
          return rest;
        });
      }
      if (path === canonicalizeWorkspacePath(selectedPathRef.current)) {
        cancelPendingAutoSave();
        const idx = prevOpen.findIndex((p) => canonicalizeWorkspacePath(p) === path);
        const fallback = prevOpen[idx - 1] ?? prevOpen[idx + 1] ?? "/workspace/routes/web.php";
        if (fallback && canonicalizeWorkspacePath(fallback) !== path) {
          await openFile(fallback).catch(() => {});
        }
      }
      disposeStaleMonacoModels(monacoRef.current, nextOpen, editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
    }
  }

  async function renameOpenFile(rawFromPath: string, rawToPath: string) {
    if (!api) return;
    const context = {
      projectId: activeProjectIdRef.current || undefined,
      sessionId: activeSessionIdRef.current,
    };
    const fromPath = canonicalizeWorkspacePath(rawFromPath);
    const toPath = canonicalizeWorkspacePath(rawToPath);
    const isFromActive = fromPath === canonicalizeWorkspacePath(selectedPathRef.current);
    if (isFromActive && dirtyRef.current) {
      const ok = confirm("This file has unsaved changes. Save before renaming?");
      if (ok) {
        if (!await saveFile({ path: fromPath, text: textRef.current })) return;
      }
    }
    if (context.sessionId !== activeSessionIdRef.current) return;
    cancelPendingAutoSave();
    revisionTrackerRef.current.bumpPathsEpoch([fromPath, toPath]);
    await api.renamePath(fromPath, toPath, context);
    if (context.sessionId !== activeSessionIdRef.current) return;
    const nextOpen = openFilesRef.current.map((p) => (canonicalizeWorkspacePath(p) === fromPath ? toPath : p));
    openFilesRef.current = nextOpen;
    setOpenFiles(nextOpen);
    updateFileBuffers((prev) => {
      const buf =
        prev[fromPath] ?? (isFromActive ? { text: textRef.current, dirty: dirtyRef.current } : undefined);
      const { [fromPath]: _removed, ...rest } = prev;
      return buf ? { ...rest, [toPath]: buf } : rest;
    });
    if (isFromActive) {
      selectedPathRef.current = toPath;
      setSelectedPath(toPath);
    }
    disposeStaleMonacoModels(monacoRef.current, nextOpen, editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
    setExplorerKey((k) => k + 1);
  }

  async function deleteOpenPath(rawPath: string) {
    if (!api) return;
    const context = {
      projectId: activeProjectIdRef.current || undefined,
      sessionId: activeSessionIdRef.current,
    };
    const path = canonicalizeWorkspacePath(rawPath);
    const isActive = path === canonicalizeWorkspacePath(selectedPathRef.current);
    if (isActive && dirtyRef.current) {
      const ok = confirm("This file has unsaved changes. Delete anyway?");
      if (!ok) return;
    }
    if (context.sessionId !== activeSessionIdRef.current) return;
    cancelPendingAutoSave();
    revisionTrackerRef.current.bumpPathEpoch(path);
    await api.deletePath(path, context);
    if (context.sessionId !== activeSessionIdRef.current) return;
    if (localFolderSync.isLinkedForProject(activeProjectId)) {
      localFolderSync
        .deletePlaygroundFileFromLocal(path, activeProjectId, {
          sessionId: activeSessionIdRef.current,
          api
        })
        .catch((err) => {
          console.error("Failed to delete file from local folder:", err);
        });
    }
    const remaining = openFilesRef.current.filter((p) => canonicalizeWorkspacePath(p) !== path);
    openFilesRef.current = remaining;
    setOpenFiles(remaining);
    updateFileBuffers((prev) => {
      const { [path]: _removed, ...rest } = prev;
      return rest;
    });
    if (externalConflictsRef.current[path]) {
      updateExternalConflicts((prev) => {
        const { [path]: _removed, ...rest } = prev;
        return rest;
      });
    }
    if (isActive) {
      const next = remaining[remaining.length - 1] ?? "/workspace/routes/web.php";
      await openFile(next).catch(() => {});
    }
    disposeStaleMonacoModels(monacoRef.current, remaining, editorRef.current?.getModel?.(), activeProjectIdRef.current || undefined);
    setExplorerKey((k) => k + 1);
  }

  async function reset() {
    if (isDedicatedMode) return;
    if (!api) return;
    try { await requireWorkspaceIdle(api); }
    catch (error) {
      window.alert(error instanceof Error ? error.message : String(error));
      return;
    }
    const installing = !!status && !status.installedLaravel && status.rootfsZipAvailable;
    const msg = installing
      ? "Install base image? This will reset the playground (clears filesystem + DB)."
      : "Reset playground? This clears filesystem + DB.";
    if (!confirm(msg)) return;
    cancelPendingAutoSave();
    revisionTrackerRef.current.bumpWorkspaceEpoch();
    await revisionTrackerRef.current.awaitInFlightSaves();
    updateFileBuffers(() => ({}));
    updateExternalConflicts(() => ({}));
    await api.reset();
    await nodeRuntime.cleanProject();
    setActiveBranding(DEFAULT_PLAYGROUND_BRANDING);
    setActiveRepoNetworking(null);
    setNetworkLogs([]);
    await refreshProjectName(api);
    const s = await api.getStatus();
    setStatus(s);
    const p = await api.getPreviewUrl();
    setPreviewBase(p);
    setPreviewUrl(p);
    navigatePreviewPath("/");
    setQuickOpenOpen(false);
    setFilesIndex(null);
    setIframeKey((k) => k + 1);
    setExplorerKey((k) => k + 1);
    setSearchResults(null);
    await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
    if (monacoRef.current) {
      disposeStaleMonacoModels(
        monacoRef.current,
        [canonicalizeWorkspacePath("/workspace/routes/web.php")],
        editorRef.current?.getModel?.() ?? null
      );
    }
  }

  async function installBaseImage() {
    if (!api) return;
    if (installBusy) return;
    await requireWorkspaceIdle(api);
    setInstallBusy(true);
    try {
      cancelPendingAutoSave();
      revisionTrackerRef.current.bumpWorkspaceEpoch();
      await revisionTrackerRef.current.awaitInFlightSaves();
      updateFileBuffers(() => ({}));
      updateExternalConflicts(() => ({}));
      await api.reset();
      await nodeRuntime.cleanProject();
      const s = await api.getStatus();
      setStatus(s);
      const p = await api.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);
      navigatePreviewPath("/");
      setQuickOpenOpen(false);
      setFilesIndex(null);
      setIframeKey((k) => k + 1);
      setExplorerKey((k) => k + 1);
      setSearchResults(null);
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });
      if (monacoRef.current) {
        disposeStaleMonacoModels(
          monacoRef.current,
          [canonicalizeWorkspacePath("/workspace/routes/web.php")],
          editorRef.current?.getModel?.() ?? null
        );
      }
      refreshChanges().catch(() => {});
    } finally {
      setInstallBusy(false);
    }
  }

  // Register editor callbacks with LocalFolderSync
  useEffect(() => {
    localFolderSync.setEditorHooks({
      getDirtyFile: (path: string) => {
        const canonical = canonicalizeWorkspacePath(path);
        const buf = fileBuffersRef.current[canonical];
        if (buf) {
          return { isDirty: buf.dirty, text: buf.text };
        }
        if (canonical === canonicalizeWorkspacePath(selectedPathRef.current)) {
          return { isDirty: dirtyRef.current, text: textRef.current };
        }
        return { isDirty: false };
      },
      onExternalFileUpdated: (path: string, newText: string) => {
        applyDiskContentToOpenDocument(path, newText);
        schedulePreviewReload();
      },
      onExternalFileDeleted: (path: string) => {
        const canonical = canonicalizeWorkspacePath(path);
        const remaining = openFilesRef.current.filter((p) => canonicalizeWorkspacePath(p) !== canonical);
        openFilesRef.current = remaining;
        setOpenFiles(remaining);
        updateFileBuffers((prev) => {
          const { [canonical]: _removed, ...rest } = prev;
          return rest;
        });
        if (externalConflictsRef.current[canonical]) {
          updateExternalConflicts((prev) => {
            const { [canonical]: _removed, ...rest } = prev;
            return rest;
          });
        }
        if (canonical === canonicalizeWorkspacePath(selectedPathRef.current)) {
          const next = remaining[remaining.length - 1] ?? "/workspace/routes/web.php";
          openFile(next).catch(() => {});
        }
        schedulePreviewReload();
      }
    });
  }, []);

  // Reconnect stored local folder handle on browser refresh or project switch
  useEffect(() => {
    if (!api || !activeProjectId || appScreen !== "workspace") return;
    const currentRecord = projectRecords.find((p) => p.id === activeProjectId);
    if (currentRecord?.projectType === "local-folder") {
      if (localFolderSync.isLinkedForProject(activeProjectId) && localFolderSync.getState().status !== "idle") {
        return;
      }
      localFolderSync.reconnectStoredFolder(activeProjectId, api).catch((err) => {
        console.warn("Could not reconnect local folder sync:", err);
      });
    } else {
      if (localFolderSync.isLinked()) {
        localFolderSync.detach();
      }
    }
  }, [activeProjectId, api, appScreen, projectRecords]);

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

  const importPreppedProjectRef = useRef<{
    projectId: string;
    snapshotName: string;
    previousProjectId: string | null;
  } | null>(null);
  const importCompletedRef = useRef(false);

  async function handlePrepareImport(): Promise<{ projectId: string; snapshotName: string } | null> {
    if (isDedicatedMode) throw new Error("Imports are disabled for this deployment.");
    if (!api) throw new Error("The runtime is not available.");
    try {
      await requireWorkspaceIdle(api);
      const pending = importPreppedProjectRef.current;
      if (pending && (await api.getOwnerProjectId?.())?.projectId === pending.projectId) {
        return { projectId: pending.projectId, snapshotName: pending.snapshotName };
      }
      if (dirtyRef.current && !await saveFile()) throw new Error("Save the current file before importing.");
      // 1. Cancel pending autosave and flush in-flight operations
      cancelPendingAutoSave();
      revisionTrackerRef.current.bumpWorkspaceEpoch();
      await revisionTrackerRef.current.awaitInFlightSaves();

      const previousProjectId = activeProjectIdRef.current || null;
      const currentRecord = loadProjectRecords().find(record => record.id === previousProjectId);
      if (currentRecord && await api.hasCheckpointOwnership()) {
        await api.saveSnapshot(currentRecord.snapshotName || generateProjectSnapshotName(currentRecord.id), { includeVendor: false });
      }
      localFolderSync.detach();

      // 4. Suspend background persistence during transition
      if (api.beginProjectTransition) {
        await api.beginProjectTransition();
      }

      // 5. Generate new isolated project identity
      const newId = generateProjectId();
      const snapshotName = generateProjectSnapshotName(newId);
      const nextSession = crypto.randomUUID();
      importPreppedProjectRef.current = { projectId: newId, snapshotName, previousProjectId };

      // Switch worker project context to the new project before accepting import writes.
      if (api.setCurrentProject) {
        await api.setCurrentProject(newId, snapshotName, nextSession, true);
      }

      activeSessionIdRef.current = nextSession;
      importCompletedRef.current = false;

      return { projectId: newId, snapshotName };
    } catch (err) {
      console.error("handlePrepareImport failed:", err);
      throw err;
    }
  }

  async function handleImportModalClose() {
    setImportOpen(false);
    setImportInitialFile(null);
    if (importCompletedRef.current) {
      importCompletedRef.current = false;
      const preppedId = importPreppedProjectRef.current?.projectId;
      importPreppedProjectRef.current = null;
      setAppScreen("workspace");
      schedulePreviewReload();
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      if (api) {
        await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true }).catch(() => {});
        refreshChanges().catch(() => {});
      }
      fileChangeNotifier.notify({
        projectId: preppedId || activeProjectIdRef.current || "default",
        path: "/workspace",
        operation: "update",
        source: "import",
        timestamp: Date.now()
      });
    } else {
      // Import was cancelled or aborted before completion
      const prepped = importPreppedProjectRef.current;
      importPreppedProjectRef.current = null;
      if (prepped && api) {
        // The import may already have rebound the worker while the UI still shows the previous project.
        await api.deleteProjectCheckpoints(prepped.projectId, [prepped.snapshotName])
          .then(reconcileProjectCheckpointRecords)
          .catch(error => console.warn("Could not discard the interrupted import:", error));
        const previous = loadProjectRecords().find(record => record.id === prepped.previousProjectId);
        if (previous) {
          await startInitialization("continue", previous);
        } else {
          await api.beginProjectTransition?.();
          await api.setCurrentProject?.("");
        }
      }
    }
  }

  async function handleImportComplete(importedFileName?: string, preallocatedProjectId?: string) {
    if (isDedicatedMode || !api) return;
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
      const prepared = importPreppedProjectRef.current;
      const owner = await api.getOwnerProjectId?.();
      if (!prepared || preallocatedProjectId !== prepared.projectId ||
          owner?.projectId !== prepared.projectId || owner.sessionId !== activeSessionIdRef.current) {
        throw new Error("The import workspace no longer owns the active runtime.");
      }
      const { projectId: newId, snapshotName: snapName } = prepared;

      try {
        await api.saveSnapshot(snapName);
      } catch (snapErr) {
        console.warn("Initial snapshot save for imported project failed:", snapErr);
      }
      try {
        if (api.saveProjectDependencies) {
          await api.saveProjectDependencies(newId);
        }
      } catch (depErr) {
        console.warn("Initial dependencies save for imported project failed:", depErr);
      }

      let initialLaravelVersion = "12.x";
      let initialPhpVersion: "8.3" | "8.4" = "8.3";
      try {
        let compText = "";
        try {
          compText = await api.readText("/workspace/composer.json");
        } catch {}
        let lockText = "";
        try {
          lockText = await api.readText("/workspace/composer.lock");
        } catch {}

        if (lockText) {
          const lock = JSON.parse(lockText);
          const fw = lock?.packages?.find((p: any) => p?.name === "laravel/framework");
          if (fw?.version) {
            const raw = String(fw.version).replace(/^v/i, "");
            const major = raw.split(".")[0];
            if (major === "13") initialLaravelVersion = "13.x";
            else if (major === "12") initialLaravelVersion = "12.x";
            else if (major) initialLaravelVersion = `${major}.x`;
          }
        }
        if (compText) {
          const comp = JSON.parse(compText);
          if (comp?.require?.["laravel/framework"]) {
            const constr = String(comp.require["laravel/framework"]);
            if (constr.includes("13")) initialLaravelVersion = "13.x";
            else if (constr.includes("12")) initialLaravelVersion = "12.x";
          }
          if (comp?.require?.["php"]) {
            const target = resolveTargetPhpVersion(comp.require["php"]);
            if (target.supported && target.recommendedVersion) {
              initialPhpVersion = target.recommendedVersion;
            }
          }
        }
      } catch {}

      if (initialPhpVersion === "8.4" && api.setPhpVersion) {
        try {
          const version = await api.setPhpVersion("8.4");
          if (!version.ok) throw new Error(version.error || "Could not select PHP 8.4.");
          api.getPhpPlatform().then(setPhpPlatform).catch(() => {});
        } catch (phpErr) {
          throw phpErr;
        }
      }

      const newRecord: ProjectRecord = {
        id: newId,
        name: finalName,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
        snapshotName: snapName,
        environment: { laravelVersion: initialLaravelVersion, phpVersion: initialPhpVersion, database: "sqlite" }
      };

      const updated = [newRecord, ...records.filter((rec) => rec.id !== newId)];
      saveProjectRecords(updated);
      importCompletedRef.current = true;
      setProjectRecords(updated);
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
      navigatePreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      detectAndSyncProjectEnvironment(newId).catch(() => {});
      syncWorkspaceConfigAndNetworking(api, { projectId: newId }).catch(() => {});
      resolveBrandingFromWorkspace({
        api,
        deploymentConfig,
        projectId: newId,
        fallbackProjectName: finalName,
      })
        .then(setActiveBranding)
        .catch(() => {});
    } catch (err) {
      console.warn("handleImportComplete error:", err);
      throw err;
    }
  }

  useEffect(() => {
    if (!isDedicatedMode && appScreen === "welcome") {
      setActiveBranding(DEFAULT_PLAYGROUND_BRANDING);
      setIsResolvingBranding(false);
    }
  }, [appScreen, isDedicatedMode]);

  async function launchGitHubProject(rawParams: GitHubLauncherParams) {
    if (gitHubLaunchInProgress.current) return;
    bindTrustedPreview(null);
    const hostedTrust = deploymentValidation.valid && deploymentConfig.trustedPreviewOrigin === window.location.origin;
    const params: GitHubLauncherParams =
      isDedicatedMode && deploymentConfig.repository
        ? {
            owner: deploymentConfig.repository.owner,
            repo: deploymentConfig.repository.repo,
            ref: deploymentConfig.ref,
            path: rawParams.path,
            view: rawParams.view,
          }
        : rawParams;
    assertRepositoryAllowedInDeployment(params.owner, params.repo, deploymentConfig);
    gitHubLaunchInProgress.current = true;

    setGitHubLauncherParams(params);
    setGitHubLauncherError(null);
    setGitHubLauncherLogs([]);
    setGitHubLauncherStepMsg("Resolving repository information...");
    setAppScreen("github-launcher");

    const initialStages: GitHubLauncherStage[] = [
      { id: "download", label: "Download project", status: "running" },
      { id: "import_files", label: "Import files", status: "pending" },
      { id: "dependencies", label: "Install dependencies", status: "pending" },
      { id: "configure", label: "Configure application", status: "pending" },
      { id: "assets", label: "Build assets", status: "pending" },
      { id: "preview", label: "Start preview", status: "pending" },
    ];
    setGitHubLauncherStages(initialStages);

    function updateStage(
      id: string,
      status: "pending" | "running" | "completed" | "failed" | "skipped",
      detail?: string | null
    ) {
      setGitHubLauncherStages((prev) =>
        prev.map((s) => {
          if (s.id !== id) return s;
          let nextDetail = detail !== undefined ? (detail ?? undefined) : s.detail;
          if (status === "completed" && detail === undefined) {
            if (nextDetail && (nextDetail.endsWith("...") || nextDetail === "Analyzing...")) {
              nextDetail = undefined;
            }
          }
          return { ...s, status, detail: nextDetail };
        })
      );
    }

    function appendLauncherLog(msg: string) {
      setGitHubLauncherLogs((prev) => [...prev, `[${new Date().toLocaleTimeString()}] ${msg}`]);
    }

    let resolvedBrandingSnapshot: ResolvedBranding | null = null;

    try {
      appendLauncherLog(`Target repository: ${params.owner}/${params.repo}${params.ref ? ` (ref: ${params.ref})` : ""}`);

      const composerProxyBase = (typeof import.meta !== "undefined" && import.meta.env?.VITE_COMPOSER_PROXY_URL)
        ? String(import.meta.env.VITE_COMPOSER_PROXY_URL).replace(/\/+$/, "")
        : "/__composer_proxy__";

      await reconcileProjectCheckpointRecords().catch(() => {});
      let existingRecords = loadProjectRecords();
      const olderProject = existingRecords.find(
        (r) =>
          r.projectType === "github" &&
          r.gitHubRepo?.owner.toLowerCase() === params.owner.toLowerCase() &&
          r.gitHubRepo?.repo.toLowerCase() === params.repo.toLowerCase()
      );

      // 1. Resolve repository and commit BEFORE initializing PHP/Node runtimes
      setGitHubLauncherStepMsg("Resolving repository information...");
      const trackingLatest = deploymentConfig.mode === "dedicated" && deploymentConfig.releaseTracking === "latest";
      const isCommitPin = Boolean(params.ref && /^[a-f0-9]{40}$/i.test(params.ref));
      const isReleaseTagPin = !trackingLatest &&
        Boolean(params.ref) &&
        !isCommitPin &&
        deploymentConfig.mode === "dedicated" &&
        import.meta.env.VITE_PLAYGROUND_PREBUILT_ACTIVATION === "true";
      const requestedRevision = {
        owner: params.owner,
        repo: params.repo,
        commitSha: isCommitPin ? params.ref!.toLowerCase() : "",
        ...(isReleaseTagPin && params.ref ? { releaseTag: params.ref } : {}),
      };
      const savedPreparedProject = (trackingLatest || isReleaseTagPin)
        ? findCompatibleSavedWorkspace(existingRecords, deploymentConfig, params.owner, params.repo)
        : undefined;
      const compatiblePinnedProject = (!trackingLatest && !isReleaseTagPin)
        ? findCompatibleSavedWorkspace(existingRecords, deploymentConfig, params.owner, params.repo) ??
          (!hostedTrust
            ? findMatchingSavedGitHubProject(existingRecords, params.owner, params.repo, params.ref, params.ref) ?? undefined
            : undefined)
        : undefined;
      const hasCompatibleSaved = Boolean(savedPreparedProject || compatiblePinnedProject);
      let tryPrepared = !hasCompatibleSaved && canActivatePreparedWorkspace(requestedRevision, new URL(window.location.href));
      if (hostedTrust && (trackingLatest || isReleaseTagPin) && !savedPreparedProject && !tryPrepared) {
        throw new Error(
          trackingLatest
            ? "Trusted release-tracking mode requires prebuilt activation."
            : "Trusted release-tag mode requires prebuilt activation.",
        );
      }
      // The supplied full SHA also pins source fallback if GitHub metadata is unavailable.
      let resolution: GitHubRepoResolution | null =
        tryPrepared && isCommitPin
          ? { ...requestedRevision, ref: requestedRevision.commitSha, defaultBranch: requestedRevision.commitSha }
          : savedPreparedProject?.gitHubRepo?.commitSha
          ? {
              owner: params.owner,
              repo: params.repo,
              commitSha: savedPreparedProject.gitHubRepo.commitSha,
              ref: savedPreparedProject.gitHubRepo.ref || savedPreparedProject.gitHubRepo.commitSha,
              defaultBranch: savedPreparedProject.gitHubRepo.ref || "main",
              ...(savedPreparedProject.gitHubRepo.verifiedReleaseKey
                ? { verifiedReleaseKey: savedPreparedProject.gitHubRepo.verifiedReleaseKey }
                : {}),
            }
          : null;
      let resolutionError: unknown = null;
      if ((!trackingLatest && !isReleaseTagPin) || !hostedTrust) {
        try {
          resolution ??= await resolveGitHubRepoAndCommit(
            params.owner,
            params.repo,
            params.ref,
            composerProxyBase,
            deploymentConfig
          );
          setGitHubLauncherResolution(resolution);
          appendLauncherLog(`Resolved ${params.owner}/${params.repo} at commit ${resolution.commitSha} (ref: ${resolution.ref})`);
        } catch (resErr) {
          resolutionError = resErr;
        }
      } else if (resolution) {
        setGitHubLauncherResolution(resolution);
      }

      if (resolution && olderProject && olderProject.gitHubRepo?.commitSha && olderProject.gitHubRepo.commitSha !== resolution.commitSha) {
        appendLauncherLog(
          `Detected repository update: local snapshot is at commit ${olderProject.gitHubRepo.commitSha.slice(0, 7)}, remote is at ${resolution.commitSha.slice(0, 7)}. Preparing update...`
        );
      }

      if (hostedTrust && resolution && !matchesTrustedPreviewRevision(deploymentConfig, resolution)) {
        throw new Error("GitHub resolved a revision other than the trusted deployment pin.");
      }
      const pinnedProjectId = hostedTrust && !trackingLatest && !isReleaseTagPin && params.ref
        ? generateGitHubProjectId(params.owner, params.repo, params.ref, params.ref)
        : null;
      let savedProject = savedPreparedProject
        ? savedPreparedProject
        : pinnedProjectId
        ? existingRecords.find((record) => record.projectType === "github" &&
            record.id === pinnedProjectId &&
            record.snapshotName === generateProjectSnapshotName(pinnedProjectId) &&
            matchesTrustedPreviewRevision(deploymentConfig, record.gitHubRepo))
        : resolution
        ? findMatchingSavedGitHubProject(
            existingRecords,
            params.owner,
            params.repo,
            resolution.commitSha,
            resolution.ref
          )
        : findMatchingSavedGitHubProject(
            existingRecords,
            params.owner,
            params.repo,
            undefined,
            params.ref
          );

      if (savedProject) {
        setIsReturningVisit(true);
      }

      // 2. Fetch Playground configuration & resolve/apply branding from the resolved commit
      if (resolution?.commitSha && !tryPrepared) {
        try {
          setGitHubLauncherStepMsg("Loading application branding...");
          resolvedBrandingSnapshot = await resolveRemoteGitHubBranding({
            owner: params.owner,
            repo: params.repo,
            commitSha: resolution.commitSha,
            ref: resolution.ref,
            deploymentConfig,
            proxyBase: composerProxyBase,
            projectId: savedProject?.id,
          });
          setActiveBranding(resolvedBrandingSnapshot);
          for (const warnMsg of resolvedBrandingSnapshot.warnings) {
            appendLauncherLog(`[Branding] ${warnMsg}`);
          }
        } catch (brandErr) {
          console.warn("Early branding resolution notice:", brandErr);
        } finally {
          setIsResolvingBranding(false);
        }
      } else {
        // Offline / fallback returning check: apply cached project branding if available
        if (savedProject?.id) {
          const cachedOffline = await getCachedProjectBranding(savedProject.id).catch(() => null);
          if (cachedOffline) {
            resolvedBrandingSnapshot = cachedOffline;
            setActiveBranding(cachedOffline);
          }
        }
        setIsResolvingBranding(false);
      }

      // 3. Initialize Playground PHP/Node API runtime
      setGitHubLauncherStepMsg("Initializing runtime environment...");
      const activeApi = await getPlaygroundApi();
      setApi(() => activeApi);
      (window as any).__lpApi = activeApi;
      (window as any).__lpNodeRuntime = nodeRuntime;
      (window as any).__lpProjectSyncService = ProjectSyncService;

      // Ensure previewBase and previewUrl are initialized for preview routing
      const p = await activeApi.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);

      let prepared: Awaited<ReturnType<typeof activatePreparedWorkspace>> = null;
      let recoverProjectId: string | undefined;
      if (!tryPrepared && savedProject?.snapshotName && canActivatePreparedWorkspace(requestedRevision, new URL(window.location.href))) {
        const snapValid = await validateSavedProjectSnapshot(activeApi, savedProject.snapshotName);
        if (!snapValid) {
          appendLauncherLog("Saved workspace snapshot is incomplete; recovering from approved prebuilt release...");
          tryPrepared = true;
          recoverProjectId = savedProject.id;
          if (trackingLatest || isReleaseTagPin) {
            resolution = null;
          }
        }
      }
      if (tryPrepared) {
        const controller = new AbortController();
        let preparedFailureMessage: string | null = null;
        setPreparedAbort(controller);
        setGitHubLauncherStepMsg("Checking for an approved workspace…");
        try {
          prepared = await activatePreparedWorkspace(activeApi, requestedRevision, window.location.origin, controller.signal,
            (bytes, total) => {
              setGitHubLauncherStepMsg(`Downloading prepared workspace (${Math.floor(bytes / total * 100)}%)`);
              setGitHubLauncherProgress(bytes / total * 100);
            },
            () => {
              setPreparedAbort(null);
              updateStage("download", "completed");
              updateStage("import_files", "running");
              setGitHubLauncherStepMsg("Restoring and verifying the prepared workspace…");
              setGitHubLauncherProgress(null);
            },
            error => {
              const msg = error instanceof Error ? error.message : String(error);
              preparedFailureMessage = msg;
              appendLauncherLog(`Prepared workspace skipped: ${msg}`);
            },
            { recoverProjectId },
          );
        } finally {
          setPreparedAbort(null);
          setGitHubLauncherProgress(null);
        }
        // Replay committed metadata before considering source setup, including commits made in another tab.
        await reconcileProjectCheckpointRecords();
        existingRecords = loadProjectRecords();
        savedProject = prepared?.record ?? (recoverProjectId
          ? null
          : (trackingLatest || isReleaseTagPin)
          ? findCompatibleSavedWorkspace(existingRecords, deploymentConfig, params.owner, params.repo) ?? null
          : findMatchingSavedGitHubProject(
              existingRecords,
              params.owner,
              params.repo,
              requestedRevision.commitSha,
              requestedRevision.commitSha
            ));
        const resolvedCommit = savedProject?.gitHubRepo?.commitSha;
        if (!resolution && resolvedCommit && /^[a-f0-9]{40}$/i.test(resolvedCommit)) {
          resolution = {
            owner: params.owner,
            repo: params.repo,
            commitSha: resolvedCommit,
            ref: savedProject?.gitHubRepo?.ref || resolvedCommit,
            defaultBranch: savedProject?.gitHubRepo?.ref || resolvedCommit,
            ...(savedProject?.gitHubRepo?.verifiedReleaseKey
              ? { verifiedReleaseKey: savedProject.gitHubRepo.verifiedReleaseKey }
              : {}),
          };
          setGitHubLauncherResolution(resolution);
        }
        if (hostedTrust && resolution && !matchesTrustedPreviewRevision(deploymentConfig, resolution)) {
          throw new Error("GitHub resolved a revision other than the trusted deployment pin.");
        }
        if (hostedTrust && (trackingLatest || isReleaseTagPin) && !resolution) {
          throw new Error(preparedFailureMessage || "No approved prebuilt release is available for this trusted deployment.");
        }
        if (!prepared && !savedProject) setGitHubLauncherStages(initialStages);
      }

      if (!resolution) {
        if (savedProject && savedProject.snapshotName) {
          const hasValidSnap = await validateSavedProjectSnapshot(activeApi, savedProject.snapshotName);
          if (hasValidSnap) {
            appendLauncherLog("GitHub repository check temporarily unavailable; restoring compatible saved workspace...");
            resolution = {
              owner: params.owner,
              repo: params.repo,
              ref: savedProject.gitHubRepo?.ref || params.ref || "main",
              commitSha: savedProject.gitHubRepo?.commitSha || savedProject.gitHubRepo?.ref || "cached",
              defaultBranch: savedProject.gitHubRepo?.ref || "main",
            };
            setGitHubLauncherResolution(resolution);
          } else {
            throw resolutionError instanceof Error ? resolutionError : new Error(String(resolutionError));
          }
        } else {
          throw resolutionError instanceof Error ? resolutionError : new Error(String(resolutionError));
        }
      }

      if (savedProject && savedProject.snapshotName) {
        const hasValidSnap = prepared !== null || await validateSavedProjectSnapshot(activeApi, savedProject.snapshotName);
        if (hasValidSnap) {
          appendLauncherLog(prepared ? "Activated approved prepared workspace." :
            `Found valid saved workspace for ${params.owner}/${params.repo} (${savedProject.snapshotName}). Restoring...`);
          setIsReturningVisit(!prepared);

          const returningStages: GitHubLauncherStage[] = [
            { id: "restore_project", label: "Restore project", status: "running", detail: "Snapshot" },
            { id: "preview", label: "Start preview", status: "pending" }
          ];
          setGitHubLauncherStages(returningStages);
          setGitHubLauncherStepMsg(prepared ? "Opening prepared workspace…" : "Restoring saved project...");

          if (prepared && !await activeApi.hasCheckpointOwnership()) {
            throw new Error("A newer tab opened the prepared workspace. Reopen the saved workspace.");
          }
          // Clean workspace transition
          cancelPendingAutoSave();
          localFolderSync.detach();
          const nextSession = prepared?.context.sessionId ?? crypto.randomUUID();
          activeSessionIdRef.current = nextSession;
          if (prepared) {
            await activeApi.setBaseline({ includeVendor: false }).catch(() => {});
          } else {
            await activeApi.beginProjectTransition?.();
            await activeApi.setCurrentProject?.(savedProject.id, savedProject.snapshotName, nextSession);
            const targetPhp = savedProject.environment?.phpVersion;
            await activeApi.endProjectTransition?.({
              projectId: savedProject.id,
              sessionId: nextSession,
              snapshotName: savedProject.snapshotName,
              phpVersion: targetPhp === "8.3" || targetPhp === "8.4" ? targetPhp : undefined,
            });
          }
          activeApi.getPhpPlatform().then(setPhpPlatform).catch(() => {});

          // Restore dependencies if incomplete
          try {
            const postLoadStatus = await activeApi.getStatus();
            if (!postLoadStatus.dependenciesComplete && activeApi.restoreDependencies) {
              const snapCandidate = savedProject.snapshotName || generateProjectSnapshotName(savedProject.id);
              const res = await activeApi.restoreDependencies(snapCandidate);
              if (res.ok) {
                setStatus(await activeApi.getStatus());
              }
            }
          } catch (depErr) {
            console.warn("Returning visit dependency restoration warning:", depErr);
          }

          activeProjectIdRef.current = savedProject.id;
          setActiveProjectId(savedProject.id);
          setActiveProjectIdState(savedProject.id);
          setProjectName(savedProject.name);

          const effectivePath = params.path || savedProject.gitHubRepo?.targetPath || "/";
          navigatePreviewPath(effectivePath);

          // Restore workspace tab and load file into editor
          const savedWs = getProjectWorkspaceState(savedProject.id);
          let targetFile = canonicalizeWorkspacePath(savedWs?.activeFile || "/workspace/routes/web.php");
          try {
            await activeApi.readText(targetFile);
          } catch {
            targetFile = "/workspace/routes/web.php";
          }

          const nextOpenFiles =
            savedWs?.openFiles && savedWs.openFiles.length > 0
              ? savedWs.openFiles.map((f) => canonicalizeWorkspacePath(f))
              : [targetFile];
          openFilesRef.current = nextOpenFiles;
          setOpenFiles(nextOpenFiles);
          setSelectedPath(targetFile);

          saveProjectWorkspaceState(savedProject.id, {
            openFiles: nextOpenFiles,
            activeFile: targetFile,
            previewPath: effectivePath,
          });

          // Update last opened timestamp
          const updatedRecords = loadProjectRecords().map((r) =>
            r.id === savedProject.id ? { ...r, lastOpenedAt: Date.now() } : r
          );
          setProjectRecords(updatedRecords);
          saveProjectRecords(updatedRecords);

          setFilesIndex(null);
          setSearchResults(null);
          setExplorerKey((k) => k + 1);

          // Load active file into editor buffers and Monaco
          await loadFile(activeApi, targetFile, { discardCurrentBuffer: true });
          if (monacoRef.current) {
            disposeStaleMonacoModels(monacoRef.current, nextOpenFiles, editorRef.current?.getModel?.() ?? null, savedProject.id);
          }


          // Await Service Worker readiness before activating workspace screen
          if (typeof navigator !== "undefined" && "serviceWorker" in navigator && !navigator.serviceWorker.controller) {
            await Promise.race([
              new Promise<void>((resolve) => {
                const onCtrl = () => {
                  navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
                  resolve();
                };
                navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
              }),
              navigator.serviceWorker.ready.then(() => {}),
              new Promise<void>((resolve) => setTimeout(resolve, 2000))
            ]);
          }

          // Verify runtime status is ready
          const finalStatus = await activeApi.getStatus();
          setStatus(finalStatus);

          // Discover repository configuration with standard precedence (_playground/config.json -> playground.json -> legacy)
          const parsedPlaygroundCfg = prepared?.config ?? (await discoverPlaygroundConfigFromWorkspace(activeApi).catch(() => null))?.config ?? null;
          const loginCfg = parsedPlaygroundCfg?.login ?? null;
          await syncWorkspaceConfigAndNetworking(activeApi, {
            projectId: savedProject.id,
            repoFullName: `${params.owner}/${params.repo}`,
            preloadedNetworking: resolvedBrandingSnapshot?.repoNetworking ?? parsedPlaygroundCfg?.networking ?? null,
          }).catch(() => {});
          setIframeKey((k) => k + 1);

          if (!resolvedBrandingSnapshot || resolvedBrandingSnapshot.source === "default") {
            const wsBranding = await resolveBrandingFromWorkspace({
              api: activeApi,
              deploymentConfig,
              projectId: savedProject.id,
              repoFullName: `${params.owner}/${params.repo}`,
              ref: resolution.ref,
              commitSha: resolution.commitSha,
              fallbackProjectName: savedProject.name,
            }).catch(() => null);
            if (wsBranding) {
              setActiveBranding(wsBranding);
            }
          }

          if (!params.view && parsedPlaygroundCfg?.preview?.view) {
            const pv = parsedPlaygroundCfg.preview.view;
            setView(pv === "editor" ? "code" : pv === "split" ? "split" : "preview");
          }

          if (!prepared && loginCfg && loginCfg.enabled !== false && loginCfg.strategy === "session") {
            try {
              const hasLoggedOut = activeApi.isProjectLoggedOut ? await activeApi.isProjectLoggedOut() : false;
              if (!hasLoggedOut) {
                appendLauncherLog("Priming automated session login for returning visit...");
                await executeAutoLoginSession(activeApi, loginCfg);
              }
            } catch (authErr) {
              console.warn("Returning visit auto-login warning:", authErr);
            }
          }

          updateStage("preview", "completed");
          if (hostedTrust) bindTrustedPreview({
            ...resolution,
            ...(savedProject.gitHubRepo?.verifiedReleaseKey ? { verifiedReleaseKey: savedProject.gitHubRepo.verifiedReleaseKey } : {}),
            projectId: savedProject.id,
            sessionId: nextSession,
          });
          setAppScreen("workspace");
          refreshChanges().catch(() => {});
          appendLauncherLog(`${prepared ? "Prepared workspace" : "Returning visit"} ready. Opening preview at ${effectivePath}`);
          return;
        }
      }

      // 4. FIRST VISIT: Download repository archive
      setIsReturningVisit(false);
      updateStage("download", "running");
      setGitHubLauncherStepMsg("Downloading repository archive...");
      appendLauncherLog(`Downloading archive from GitHub for ${params.owner}/${params.repo} @ ${resolution.commitSha}...`);

      const zipBuffer = await downloadGitHubArchive(
        params.owner,
        params.repo,
        resolution.commitSha || resolution.ref,
        composerProxyBase,
        (bytes) => {
          const mb = (bytes / (1024 * 1024)).toFixed(1);
          setGitHubLauncherStepMsg(`Downloading repository archive... (${mb} MB)`);
          updateStage("download", "running", `${mb} MB`);
        },
        deploymentConfig
      );
      updateStage("download", "completed", `${(zipBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB`);
      appendLauncherLog(`Downloaded ${(zipBuffer.byteLength / 1024).toFixed(1)} KB archive successfully.`);

      // 5. Inspect .laravel-playground.json and analyze archive
      updateStage("import_files", "running", "Analyzing...");
      setGitHubLauncherStepMsg("Analyzing project requirements...");
      const config = parseLaravelPlaygroundConfig(zipBuffer);
      if (config) {
        appendLauncherLog(`Found .laravel-playground.json (PHP: ${config.php || "auto"}, EntryRoute: ${config.entryRoute || "/"})`);
      }

      const analysis = await analyzeZipArchive(zipBuffer, { runtimePhpVersion: config?.php });
      if (config?.php) {
        analysis.targetPhpVersion = config.php;
      }
      const compat = validateLaravelProjectCompatibility(analysis, config);
      if (!compat.compatible) {
        throw new Error(compat.error || "Repository is not compatible with Playground for Laravel.");
      }
      appendLauncherLog(`Project analysis complete: Laravel detected, PHP target: ${analysis.targetPhpVersion || "8.3"}`);

      // 6. Prepare clean project identity & workspace transition
      const newProjectId = isDedicatedMode
        ? generateGitHubProjectId(params.owner, params.repo, resolution.ref, resolution.commitSha)
        : generateProjectId();
      const snapshotName = generateProjectSnapshotName(newProjectId);
      const nextSession = crypto.randomUUID();
      activeSessionIdRef.current = nextSession;

      // Checkpoint previous project and transition worker
      cancelPendingAutoSave();
      localFolderSync.detach();
      if (activeApi.beginProjectTransition) {
        await activeApi.beginProjectTransition();
      }
      if (activeApi.setCurrentProject) {
        await activeApi.setCurrentProject(newProjectId, snapshotName, nextSession, true);
      }

      // 7. Execute ProjectSetupOrchestrator
      const targetPhp = config?.php || analysis.targetPhpVersion || analysis.phpCompatibility?.recommendedRuntime || "8.3";

      const orch = new ProjectSetupOrchestrator({
        api: activeApi,
        nodeRuntime,
        analysis,
        fileBuffer: zipBuffer,
        importMode: "replace",
        persistVendor: true,
        useSqliteForRemote: true,
        runSeeders: config?.database?.seed ?? (analysis.availableSeeders && analysis.availableSeeders.length > 0 ? true : false),
        selectedSeeder: config?.database?.seeder || analysis.availableSeeders?.[0] || "DatabaseSeeder",
        onStepChange: (_updatedSteps, activeStep) => {
          if (activeStep) {
            setGitHubLauncherStepMsg(activeStep.label);
            if (activeStep.id === "import_files") {
              updateStage("import_files", "running");
            } else if (activeStep.id === "composer_install") {
              updateStage("import_files", "completed");
              updateStage("dependencies", "running");
            } else if (activeStep.id === "prepare_env") {
              updateStage("import_files", "completed");
              if (isDedicatedMode) {
                updateStage("dependencies", "running");
              } else {
                updateStage("dependencies", "completed");
                updateStage("configure", "running");
              }
            } else if (activeStep.id === "database_setup") {
              updateStage("import_files", "completed");
              if (isDedicatedMode) {
                updateStage("dependencies", "running");
              } else {
                updateStage("dependencies", "completed");
                updateStage("configure", "running");
              }
            } else if (
              activeStep.id === "database_migrate" ||
              activeStep.id === "database_seed" ||
              activeStep.id.startsWith("composer_script_") ||
              activeStep.id.startsWith("artisan_")
            ) {
              updateStage("import_files", "completed");
              updateStage("dependencies", "completed");
              updateStage("configure", "running");
            } else if (
              activeStep.id === "npm_install" ||
              activeStep.id === "frontend_build" ||
              activeStep.id === "filament_assets" ||
              activeStep.id.startsWith("storage_link_")
            ) {
              updateStage("import_files", "completed");
              updateStage("dependencies", "completed");
              setGitHubLauncherStages((prev) =>
                prev.map((s) => {
                  if (s.id === "configure") {
                    return {
                      ...s,
                      status: s.status === "running" ? "completed" : s.status === "pending" ? "skipped" : s.status,
                    };
                  }
                  if (s.id === "assets") {
                    return { ...s, status: "running" };
                  }
                  return s;
                })
              );
            } else if (activeStep.id === "prepare_preview") {
              setGitHubLauncherStages((prev) =>
                prev.map((s) => {
                  if (s.id === "dependencies" && (s.status === "running" || s.status === "pending")) {
                    return { ...s, status: s.status === "running" ? "completed" : "skipped" };
                  }
                  if (s.id === "configure") {
                    return {
                      ...s,
                      status: s.status === "running" ? "completed" : s.status === "pending" ? "skipped" : s.status,
                    };
                  }
                  if (s.id === "assets") {
                    return {
                      ...s,
                      status: s.status === "running" ? "completed" : s.status === "pending" ? "skipped" : s.status,
                    };
                  }
                  if (s.id === "preview") {
                    return { ...s, status: "running" };
                  }
                  return s;
                })
              );
            }
          }
        },
        onLogChunk: (_stepId, chunk) => {
          const lines = chunk.split("\n").map((l) => l.trim()).filter(Boolean);
          for (const line of lines) {
            appendLauncherLog(line);
          }
        }
      });

      const res = await orch.runAll();
      if (!res.success) {
        throw new Error(res.error || "Setup failed during execution.");
      }
      activeApi.getPhpPlatform().then(setPhpPlatform).catch(() => {});

      // 8. Apply custom env from .laravel-playground.json if present
      if (config?.env && Object.keys(config.env).length > 0) {
        try {
          let envContent = await activeApi.readText("/workspace/.env").catch(() => "");
          for (const [k, v] of Object.entries(config.env)) {
            const regex = new RegExp(`^${k}=.*$`, "m");
            if (regex.test(envContent)) {
              envContent = envContent.replace(regex, `${k}=${v}`);
            } else {
              envContent += `\n${k}=${v}`;
            }
          }
          await activeApi.writeText("/workspace/.env", envContent);
          appendLauncherLog("Applied custom environment variables from .laravel-playground.json");
        } catch (envErr) {
          console.warn("Failed to apply custom config env:", envErr);
        }
      }

      // 9. Checkpoint fresh snapshot and project dependencies
      updateStage("preview", "running");
      setGitHubLauncherStepMsg("Saving workspace snapshot...");
      const expectedOwner = { projectId: newProjectId, sessionId: nextSession };
      const ownsWorkspace = async () => {
        const owner = await activeApi.getOwnerProjectId?.();
        return owner?.projectId === expectedOwner.projectId && owner.sessionId === expectedOwner.sessionId;
      };
      const canReleaseNode = isDedicatedMode && nodeRuntime.isReady() && await orch.hasFinishedFrontendSetup() &&
        await ownsWorkspace().catch(() => false);
      const snapshotSaved = await activeApi.saveSnapshot(snapshotName, { includeVendor: true }).then(() => true, () => false);
      let dependenciesSaved = false;
      if (activeApi.saveProjectDependencies) {
        dependenciesSaved = await activeApi.saveProjectDependencies(newProjectId).then(result => result.ok, () => false);
      }
      try {
        await activeApi.setBaseline({ includeVendor: false });
      } catch (baseErr) {
        console.warn("Launcher baseline save warning:", baseErr);
      }
      await activeApi.saveDemoBaseline?.(newProjectId).catch(() => {});

      // 10. Register project record & workspace state
      const configuredPath =
        analysis.playgroundConfig?.preview?.path ||
        (analysis.playgroundConfig?.login?.strategy === "route" ? analysis.playgroundConfig.login.path : undefined) ||
        config?.entryRoute ||
        config?.defaultPath;
      const effectivePath = params.path || configuredPath || "/";
      const newRecord: ProjectRecord = {
        id: newProjectId,
        name: analysis.playgroundConfig?.name?.trim() || `${params.owner}/${params.repo}`,
        snapshotName,
        lastOpenedAt: Date.now(),
        createdAt: Date.now(),
        projectType: "github",
        environment: {
          laravelVersion: "12.x",
          phpVersion: targetPhp,
          database: "sqlite"
        },
        gitHubRepo: {
          owner: params.owner,
          repo: params.repo,
          ref: resolution.ref,
          commitSha: resolution.commitSha,
          targetPath: effectivePath
        }
      };

      const currentStored = loadProjectRecords();
      const updatedRecords = [newRecord, ...currentStored.filter((r) => r.id !== newProjectId)];
      saveProjectRecords(updatedRecords);
      setProjectRecords(updatedRecords);
      activeProjectIdRef.current = newProjectId;
      setActiveProjectId(newProjectId);
      setActiveProjectIdState(newProjectId);
      setProjectName(newRecord.name);

      if (resolvedBrandingSnapshot) {
        await cacheProjectBranding(newProjectId, resolvedBrandingSnapshot).catch(() => {});
      } else {
        const zipBranding = await resolveBrandingFromZip({
          zipBuffer,
          deploymentConfig,
          projectId: newProjectId,
          repoFullName: `${params.owner}/${params.repo}`,
          ref: resolution.ref,
          commitSha: resolution.commitSha,
          fallbackProjectName: newRecord.name,
        }).catch(() => null);
        if (zipBranding) {
          setActiveBranding(zipBranding);
        }
      }

      let targetFile = "/workspace/routes/web.php";
      try {
        await activeApi.readText(targetFile);
      } catch {
        try {
          const allF = await activeApi.allFiles();
          const candidate = allF.find((f) => !f.includes("/vendor/") && !f.includes("/.git/"));
          if (candidate) targetFile = candidate;
        } catch {}
      }

      const nextOpenFiles = [targetFile];
      openFilesRef.current = nextOpenFiles;
      setOpenFiles(nextOpenFiles);
      setSelectedPath(targetFile);
      navigatePreviewPath(effectivePath);
      const targetView = params.view || analysis.playgroundConfig?.preview?.view;
      if (targetView) {
        setView(targetView === "editor" ? "code" : targetView === "split" ? "split" : "preview");
      }

      saveProjectWorkspaceState(newProjectId, {
        openFiles: nextOpenFiles,
        activeFile: targetFile,
        previewPath: effectivePath
      });

      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);

      await loadFile(activeApi, targetFile, { discardCurrentBuffer: true });
      if (monacoRef.current) {
        disposeStaleMonacoModels(monacoRef.current, nextOpenFiles, editorRef.current?.getModel?.() ?? null, newProjectId);
      }


      // Await Service Worker readiness before activating workspace screen
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator && !navigator.serviceWorker.controller) {
        await Promise.race([
          new Promise<void>((resolve) => {
            const onCtrl = () => {
              navigator.serviceWorker.removeEventListener("controllerchange", onCtrl);
              resolve();
            };
            navigator.serviceWorker.addEventListener("controllerchange", onCtrl);
          }),
          navigator.serviceWorker.ready.then(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, 2000))
        ]);
      }

      await syncWorkspaceConfigAndNetworking(activeApi, {
        projectId: newProjectId,
        repoFullName: `${params.owner}/${params.repo}`,
        preloadedNetworking: analysis.playgroundConfig?.networking ?? resolvedBrandingSnapshot?.repoNetworking ?? null,
      }).catch(() => {});
      setIframeKey((k) => k + 1);

      const finalStatus = await activeApi.getStatus();
      setStatus(finalStatus);

      if (isDedicatedMode && nodeRuntime.isReady()) {
        const stillOwnsWorkspace = await ownsWorkspace().catch(() => false);
        const released = canReleaseNode && snapshotSaved && dependenciesSaved && stillOwnsWorkspace && await nodeRuntime.dispose();
        profileNode("setup-release", { canReleaseNode, snapshotSaved, dependenciesSaved, stillOwnsWorkspace, released });
      }

      updateStage("preview", "completed");
      appendLauncherLog(`Setup completed successfully! Opening preview at ${effectivePath}`);

      // 11. Transition to Workspace Screen
      if (hostedTrust) bindTrustedPreview({ ...resolution, projectId: newProjectId, sessionId: nextSession });
      setAppScreen("workspace");
      refreshChanges().catch(() => {});
    } catch (err: any) {
      setIsResolvingBranding(false);
      console.error("[GitHubLauncher] Setup failed:", err);
      const errMsg = err?.message || String(err);
      setGitHubLauncherError(errMsg);
      setGitHubLauncherStages((prev) =>
        prev.map((s) => (s.status === "running" ? { ...s, status: "failed" } : s))
      );
      appendLauncherLog(`[error] Setup aborted: ${errMsg}`);
    } finally {
      gitHubLaunchInProgress.current = false;
    }
  }

  async function importZip(file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) {
    if (isDedicatedMode) return;
    if (!api) return;
    setImportError(null);
    setImportBusy(true);
    try {
      let prepResult: { projectId: string; snapshotName: string } | null = null;
      if (options.mode === "replace") {
        prepResult = await handlePrepareImport();
      }
      cancelPendingAutoSave();
      revisionTrackerRef.current.bumpWorkspaceEpoch();
      await revisionTrackerRef.current.awaitInFlightSaves();

      const buffer = await file.arrayBuffer();
      await api.importZip(buffer, { mode: options.mode, persistVendor: options.persistVendor });

      if (options.mode === "replace") {
        await handleImportComplete(file.name, prepResult?.projectId);
        await handleImportModalClose();
      } else {
        await refreshProjectName(api);
        const newStatus = await api.getStatus();
        setStatus(newStatus);
        navigatePreviewPath("/");
        setFilesIndex(null);
        setSearchResults(null);
        setExplorerKey((k) => k + 1);
        schedulePreviewReload();
        await reconcileOpenFilesFromDisk({ paths: ["/workspace"], forceReload: false, source: "import" });
        fileChangeNotifier.notify({
          projectId: activeProjectIdRef.current || "default",
          path: "/workspace",
          operation: "update",
          source: "import",
          timestamp: Date.now()
        });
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
      navigatePreviewPath("/");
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

  async function refreshComposerPackages(options?: { force?: boolean }) {
    if (!api || appScreen !== "workspace") {
      if (composerPackagesOpen || activeFloatingPanel === "packages") {
        setComposerPackagesLoading(true);
      }
      return;
    }

    if (isRefreshingComposerRef.current && !options?.force) {
      return;
    }

    const currentProject = activeProjectIdRef.current;
    const seq = ++refreshComposerSeqRef.current;
    isRefreshingComposerRef.current = true;

    const hasDataForCurrentProject = packagesProjectIdRef.current === currentProject && composerPackages.length > 0;
    if (!hasDataForCurrentProject || options?.force) {
      setComposerPackagesLoading(true);
    }
    setComposerPackagesError(null);

    try {
      let composerText: string;
      try {
        composerText = await api.readText("/workspace/composer.json");
      } catch (err) {
        throw new Error("Failed to read composer.json: " + (err instanceof Error ? err.message : String(err)));
      }

      let lockText: string;
      try {
        lockText = await api.readText("/workspace/composer.lock");
      } catch (err) {
        throw new Error("composer.lock is missing or unreadable: " + (err instanceof Error ? err.message : String(err)));
      }

      if (seq !== refreshComposerSeqRef.current || activeProjectIdRef.current !== currentProject) {
        return;
      }

      let composer: {
        require?: Record<string, string>;
        "require-dev"?: Record<string, string>;
      };
      try {
        composer = JSON.parse(composerText);
      } catch (err) {
        throw new Error("Invalid composer.json syntax: " + (err instanceof Error ? err.message : String(err)));
      }

      let lock: {
        packages?: Array<Record<string, unknown>>;
        "packages-dev"?: Array<Record<string, unknown>>;
      };
      try {
        lock = JSON.parse(lockText);
      } catch (err) {
        throw new Error("Invalid composer.lock syntax: " + (err instanceof Error ? err.message : String(err)));
      }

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

      if (seq !== refreshComposerSeqRef.current || activeProjectIdRef.current !== currentProject) {
        return;
      }

      setComposerPackages(packages);
      packagesProjectIdRef.current = currentProject;
      setComposerPackagesError(null);
    } catch (error) {
      if (seq !== refreshComposerSeqRef.current || activeProjectIdRef.current !== currentProject) {
        return;
      }
      if (packagesProjectIdRef.current !== currentProject) {
        setComposerPackages([]);
      }
      setComposerPackagesError(error instanceof Error ? error.message : String(error));
    } finally {
      if (seq === refreshComposerSeqRef.current) {
        isRefreshingComposerRef.current = false;
        setComposerPackagesLoading(false);
      }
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
    if (!api || isSwitchingProjectRef.current || importPreppedProjectRef.current || lostCheckpointOwnership) return;
    if (composerActionInProgress.current) {
      setComposerPackagesOpen(true);
      return;
    }

    composerActionInProgress.current = true;
    const session = activeSessionIdRef.current;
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

    let snapshotName = "";
    try {
      if (dirtyRef.current && !await saveFile()) throw new Error("Save the current file before changing packages.");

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
      if (session !== activeSessionIdRef.current) return;
      if (res.exitCode !== 0) {
        throw new Error(res.stderr || res.stdout || `Composer exited with code ${res.exitCode}`);
      }

      // Automatically remove completed progress UI
      setActiveComposerOp(null);

      setStatus(await api.getStatus());
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((key) => key + 1);
      schedulePreviewReload();
      await reconcileOpenFilesFromDisk({
        paths: ["/workspace/composer.json", "/workspace/composer.lock"],
        forceReload: true,
        source: "runtime"
      });
      fileChangeNotifier.notify({
        projectId: activeProjectIdRef.current || "default",
        path: "/workspace/composer.json",
        operation: "update",
        source: "runtime",
        forceReload: true,
        paths: ["/workspace/composer.json", "/workspace/composer.lock"],
        timestamp: Date.now()
      });
      await refreshComposerPackages({ force: true });
      setComposerPreflight(null);
      const verb = action === "require" ? "installed" : action === "remove" ? "removed" : "updated";
      const pkgLabel = packageName === "*" ? "all packages" : packageName;
      setComposerPackagesNotice(`Package ${pkgLabel} ${verb} successfully.`);
      setTimeout(() => {
        setComposerPackagesNotice((curr) => {
          if (curr?.includes(pkgLabel)) return null;
          return curr;
        });
      }, 4000);
      emitUiLog("info", `Composer: ${verb} ${packageName} completed successfully`, { snapshot: snapshotName });
    } catch (error) {
      if (session !== activeSessionIdRef.current) return;
      const message = error instanceof Error ? error.message : String(error);
      const diagnosis = diagnoseComposerError(message, "", 1);

      if (snapshotName) {
        try {
          cancelPendingAutoSave();
          revisionTrackerRef.current.bumpWorkspaceEpoch();
          await revisionTrackerRef.current.awaitInFlightSaves();
          await api.loadSnapshot(snapshotName);
          setStatus(await api.getStatus());
          setFilesIndex(null);
          setExplorerKey((key) => key + 1);
          schedulePreviewReload();
          await reconcileOpenFilesFromDisk({ paths: ["/workspace"], forceReload: true, source: "snapshot" });
          fileChangeNotifier.notify({
            projectId: activeProjectIdRef.current || "default",
            path: "/workspace",
            operation: "update",
            source: "snapshot",
            forceReload: true,
            timestamp: Date.now()
          });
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
      composerActionInProgress.current = false;
      if (session === activeSessionIdRef.current) setComposerPackagesBusy(false);
    }
  }

  const isComposerModalOpen = composerPackagesOpen || activeFloatingPanel === "packages";

  // Automatically refresh Composer packages whenever the modal is open and the active project is ready
  useEffect(() => {
    if (!isComposerModalOpen) return;
    if (!api || appScreen !== "workspace") {
      setComposerPackagesLoading(true);
      return;
    }
    refreshComposerPackages().catch(() => {});
  }, [isComposerModalOpen, Boolean(api), appScreen, activeProjectId]);

  // Invalidate cached packages if active project changes
  useEffect(() => {
    if (packagesProjectIdRef.current !== null && packagesProjectIdRef.current !== activeProjectId) {
      packagesProjectIdRef.current = null;
      setComposerPackages([]);
      setComposerPackagesError(null);
      if (isComposerModalOpen) {
        setComposerPackagesLoading(true);
        refreshComposerPackages({ force: true }).catch(() => {});
      }
    }
  }, [activeProjectId, isComposerModalOpen]);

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
      assertManualSnapshotName(n);
      await api.saveSnapshot(n, { manual: true });
      setSnapshots(await api.listSnapshots());
    } finally {
      setSnapshotsLoading(false);
    }
  }

  async function duplicateCurrent() {
    handleOpenDuplicateModal();
  }

  function handleOpenDuplicateModal(targetProject?: ProjectRecord) {
    if (isDedicatedMode) return;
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
    if (isDedicatedMode) throw new Error("Project duplication is disabled in dedicated deployment mode.");
    if (!api) throw new Error("Runtime is not initialized.");

    const source = duplicateSourceProject || loadProjectRecords().find(record => record.id === activeProjectIdRef.current);
    if (!source || !loadProjectRecords().some(record => record.id === source.id)) throw new Error("Source project not found.");
    const isCurrentActive = source.id === activeProjectIdRef.current;
    if (isCurrentActive && dirtyRef.current && !await saveFile()) {
      throw new Error("Save the current file before duplicating this project.");
    }

    setIsDuplicatingProject(true);
    setDuplicateError(null);

    try {
      const newId = generateProjectId();
      const createdAt = Date.now();
      const newRecord: ProjectRecord = {
        id: newId,
        name: newName,
        snapshotName: generateProjectSnapshotName(newId),
        lastOpenedAt: createdAt,
        createdAt,
        environment: source.environment,
      };
      await api.duplicateProjectCheckpoint({
        projectId: source.id,
        snapshotName: source.snapshotName || generateProjectSnapshotName(source.id),
        sessionId: isCurrentActive ? activeSessionIdRef.current : undefined,
      }, {
        id: crypto.randomUUID(), kind: "add", record: newRecord,
        workspace: isCurrentActive ? { openFiles, activeFile: selectedPath, previewPath } : getProjectWorkspaceState(source.id) ?? undefined,
      });
      await reconcileProjectCheckpointRecords();
      setProjectRecords(loadProjectRecords());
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
    if (isSwitchingProjectRef.current || importPreppedProjectRef.current || isDeletingProjectRef.current) return;
    if (lostCheckpointOwnership && unsavedFiles().size) {
      window.alert("Copy your unsaved files before leaving this workspace.");
      return;
    }
    const release = isBuildingRef.current ? null : nodeRuntime.reserveProjectSwitch();
    if (!release) {
      window.alert("Wait for the active Node command or build to finish before switching projects.");
      return;
    }
    try {
      if (composerActionInProgress.current || await apiRef.current?.isPhpBusy()) {
        window.alert("Wait for the active PHP command or runtime change to finish before switching projects.");
        return;
      }
      await switchProject(targetId);
    } finally {
      release();
    }
  }

  async function switchProject(targetId: string) {
    if (isDedicatedMode) return;
    if (isSwitchingProjectRef.current) return;
    if (!api) return;
    if (targetId === activeProjectId && appScreen === "workspace") return;

    const allRecords = loadProjectRecords();
    const targetProject = allRecords.find((p) => p.id === targetId);
    if (!targetProject) return;

    isSwitchingProjectRef.current = true;
    const switchEpoch = ++projectSwitchEpochRef.current;
    const previousProjectId = activeProjectId;
    setSwitchSourceProjectId(previousProjectId);
    setSwitchTargetProjectId(targetId);

    // 1. Save pending changes under CURRENT valid session ID before transition starts
    cancelPendingAutoSave();
    if (dirtyRef.current) {
      try {
        if (!await saveFile()) throw new Error("The current project has an unsaved file.");
      } catch (saveErr) {
        console.error("Could not save dirty file before switching projects:", saveErr);
        isSwitchingProjectRef.current = false;
        setInitError("Could not save unsaved changes before switching. Project switch aborted to protect your work.");
        return;
      }
    }
    const editor = editorRef.current;
    editor?.updateOptions({ readOnly: true });
    if (unsavedFiles().size) {
      editor?.updateOptions({ readOnly: false });
      isSwitchingProjectRef.current = false;
      window.alert("Save the other unsaved files before switching projects.");
      return;
    }
    revisionTrackerRef.current.bumpWorkspaceEpoch();
    await revisionTrackerRef.current.awaitInFlightSaves();

    let currentStageId = "metadata";
    let transitionStarted = false;
    try {
      // 2. Checkpoint previous project source files before switching
      const previousOwner = await api.getOwnerProjectId?.();
      const currentRecord = appScreen === "workspace" && previousOwner?.sessionId === activeSessionIdRef.current
        ? allRecords.find(record => record.id === previousProjectId && record.id === previousOwner.projectId)
        : undefined;
      if (currentRecord && await api.hasCheckpointOwnership()) {
        const snapName = currentRecord.snapshotName || generateProjectSnapshotName(currentRecord.id);
        await api.saveSnapshot(snapName, { includeVendor: false });
        saveProjectWorkspaceState(currentRecord.id, { openFiles, activeFile: selectedPath, previewPath });
      }

      // 3. Suspend background persistence and lock transition in worker
      await api.beginProjectTransition?.();
      transitionStarted = true;

      // 4. Now activate next session ID for the incoming project
      const nextSessionId = crypto.randomUUID();
      activeSessionIdRef.current = nextSessionId;

      updateFileBuffers(() => ({}));
      updateExternalConflicts(() => ({}));
      localFolderSync.detach();

      // Reset UI state synchronously so stale editor, explorer, and preview state is never visible during transition
      setOpenFiles([]);
      openFilesRef.current = [];
      setSelectedPath("");
      selectedPathRef.current = "";
      setText("");
      textRef.current = "";
      setDirty(false);
      dirtyRef.current = false;
      setFilesIndex(null);
      setSearchResults(null);
      setActiveFloatingPanel(null);
      setApiTesterOpen(false);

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

      // 1. Load project metadata
      currentStageId = "metadata";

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
      await nodeRuntime.cleanProject();
      const requestedPhp = targetProject.environment?.phpVersion;
      const targetPhp = requestedPhp === "8.3" || requestedPhp === "8.4" ? requestedPhp : undefined;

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

      if (api.setCurrentProject) {
        await api.setCurrentProject(targetProject.id, targetSnapCandidate, nextSessionId);
      }

      if (snapshotExists) {
        await api.endProjectTransition({
          projectId: targetProject.id, snapshotName: targetSnapCandidate, sessionId: nextSessionId, phpVersion: targetPhp,
        });
        api.getPhpPlatform().then(setPhpPlatform).catch(() => {});
      } else if (targetProject.projectType === "local-folder") {
        const stored = await getLocalFolderHandle(targetProject.id).catch(() => null);
        if (!stored || !stored.handle) {
          throw new Error(
            `Cannot restore project "${targetProject.name}": snapshot is missing and local folder handle is not available. Please re-open the folder.`
          );
        }

        // Check permission without user prompt (since we are in an async chain)
        let hasPermission = false;
        try {
          const q = await (stored.handle as any).queryPermission({ mode: "readwrite" });
          hasPermission = q === "granted";
        } catch {
          hasPermission = false;
        }

        if (hasPermission) {
          setSwitchProgress({ label: "Restoring files from local folder", pct: null, supportingDetail: null });
          await localFolderSync.attachFolder(targetProject.id, stored.handle, api, {
            folderName: stored.folderName || stored.handle.name,
            skipInitialImport: false
          });
          const allFiles = await api.allFiles().catch(() => []);
          const userFiles = allFiles.filter((f) => !f.includes("/vendor/") && !f.includes("/.git/"));
          if (userFiles.length === 0) {
            throw new Error(`Folder import completed but no project files were found in "${stored.folderName}".`);
          }
          await api.saveSnapshot(targetSnapCandidate, { includeVendor: false });
          await api.endProjectTransition({
            projectId: targetProject.id, snapshotName: targetSnapCandidate, sessionId: nextSessionId, phpVersion: targetPhp,
          });
          targetProject.snapshotName = targetSnapCandidate;
        } else {
          // Fail into recoverable error state so user can grant permission via UI without destroying project
          throw new Error(
            `Folder permission needed to restore project "${targetProject.name}". Please grant permission from the header or re-open the folder.`
          );
        }
      } else {
        // Standard project with missing snapshot: fail into recoverable error
        throw new Error(
          `Snapshot "${targetSnapCandidate}" for project "${targetProject.name}" was not found in browser storage. Cannot restore project without snapshot.`
        );
      }
      await detectAndSyncProjectEnvironment(targetProject.id);
      await syncWorkspaceConfigAndNetworking(api, {
        projectId: targetProject.id,
        repoFullName: targetProject.gitHubRepo
          ? `${targetProject.gitHubRepo.owner}/${targetProject.gitHubRepo.repo}`
          : undefined,
      }).catch(() => {});
      setNetworkLogs([]);

      const cachedSwitchBrand = await getCachedProjectBranding(targetProject.id).catch(() => null);
      if (cachedSwitchBrand) {
        setActiveBranding(cachedSwitchBrand);
      } else {
        const resolvedSwitchBrand = await resolveBrandingFromWorkspace({
          api,
          deploymentConfig,
          projectId: targetProject.id,
          repoFullName: targetProject.gitHubRepo
            ? `${targetProject.gitHubRepo.owner}/${targetProject.gitHubRepo.repo}`
            : undefined,
          ref: targetProject.gitHubRepo?.ref,
          commitSha: targetProject.gitHubRepo?.commitSha,
          fallbackProjectName: targetProject.name,
        }).catch(() => DEFAULT_PLAYGROUND_BRANDING);
        setActiveBranding(resolvedSwitchBrand);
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
            schedulePreviewReload();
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
      if (api.getOwnerProjectId) {
        const owner = await api.getOwnerProjectId();
        if (owner.projectId !== targetProject.id) {
          throw new Error(
            `Workspace activation blocked: Worker filesystem owner mismatch. Expected "${targetProject.id}", but filesystem is owned by "${owner.projectId}".`
          );
        }
        if (owner.sessionId !== nextSessionId) {
          throw new Error(
            `Workspace activation blocked: Session mismatch. Expected "${nextSessionId}", but filesystem session is "${owner.sessionId}".`
          );
        }
      }

      const latestRecords = loadProjectRecords();
      if (!latestRecords.some(record => record.id === targetProject.id)) throw new Error("This project was deleted during activation.");
      const updatedRecords = latestRecords.map(record => record.id === targetProject.id
        ? { ...record, snapshotName: targetProject.snapshotName, lastOpenedAt: Date.now() }
        : record);
      setActiveProjectId(targetProject.id);
      setActiveProjectIdState(targetProject.id);
      activeProjectIdRef.current = targetProject.id;
      saveProjectRecords(updatedRecords);
      setProjectRecords(updatedRecords);
      setProjectName(targetProject.name);

      const targetWs = getProjectWorkspaceState(targetProject.id);
      const targetFile = canonicalizeWorkspacePath(targetWs?.activeFile || "/workspace/routes/web.php");
      const nextOpenFiles =
        targetWs?.openFiles && targetWs.openFiles.length > 0
          ? targetWs.openFiles.map((f) => canonicalizeWorkspacePath(f))
          : [targetFile];
      openFilesRef.current = nextOpenFiles;
      setOpenFiles(nextOpenFiles);
      if (targetWs?.previewPath) {
        navigatePreviewPath(targetWs.previewPath);
      } else {
        navigatePreviewPath("/");
      }
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);
      await loadFile(api, targetFile, { discardCurrentBuffer: true });
      if (monacoRef.current) {
        disposeStaleMonacoModels(monacoRef.current, nextOpenFiles, editorRef.current?.getModel?.() ?? null, targetProject.id);
      }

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

      if (targetProject.projectType === "local-folder") {
        localFolderSync.reconnectStoredFolder(targetProject.id, api).catch((err) => {
          console.warn("Could not reconnect local folder sync:", err);
        });
      }
    } catch (err) {
      if (projectSwitchEpochRef.current !== switchEpoch) return;
      console.error("Failed to switch project:", err);
      const message = err instanceof Error ? err.message : "Failed to switch project.";
      if (!transitionStarted) {
        window.alert(message);
        return;
      }
      setInitActionType("switch");
      setInitProjectName(targetProject.name);
      setAppScreen("initializing");
      // Mark failed stage
      setSwitchStages((prev) =>
        prev?.map((s) => (s.id === currentStageId ? { ...s, status: "failed" } : s)) || null
      );
      setInitError(message);
    } finally {
      if (projectSwitchEpochRef.current === switchEpoch) {
        editor?.updateOptions({ readOnly: false });
        if (editorRef.current !== editor) editorRef.current?.updateOptions({ readOnly: false });
        isSwitchingProjectRef.current = false;
      }
    }
  }

  function handleRenameProject(newName: string) {
    if (isDedicatedMode) return;
    if (!activeProjectId) return;
    try {
      const { updatedRecords, updatedProject } = renameProject(loadProjectRecords(), activeProjectId, newName);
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
    if (isDedicatedMode) return;
    const currentActiveId = activeProjectId || getActiveProjectId();
    const source = targetProject || projectRecords.find((p) => p.id === currentActiveId) || null;
    setProjectToDelete(source);
    setDeleteError(null);
    setDeleteModalOpen(true);
  }

  async function handleDeleteProject(targetId: string): Promise<void> {
    if (isDedicatedMode) return;
    if (isDeletingProjectRef.current) return;
    if (isSwitchingProjectRef.current) return;
    if (targetId === activeProjectIdRef.current) await requireWorkspaceIdle();

    const allRecords = loadProjectRecords();
    const targetRecord = allRecords.find((p) => p.id === targetId);

    if (!targetRecord) {
      const err = new Error("Project not found or already deleted.");
      setDeleteError(err.message);
      throw err;
    }

    const wasActive = targetRecord.id === (activeProjectIdRef.current || getActiveProjectId());

    isDeletingProjectRef.current = true;
    setIsDeletingProject(true);
    setDeleteError(null);

    try {
      const checkpoints = getProjectSnapshotCandidates(targetRecord);
      if (allRecords.some(record => record.id !== targetId &&
          getProjectSnapshotCandidates(record).some(name => checkpoints.includes(name)))) {
        throw new Error("Another project uses this checkpoint name. The shared checkpoint was kept.");
      }
      const runtime = api || await getPlaygroundApi();
      await runtime.deleteProjectCheckpoints(targetId, checkpoints);
      await reconcileProjectCheckpointRecords();

      if (typeof window !== "undefined" && window.localStorage) {
        window.localStorage.removeItem(`lp_auto_refresh_${targetRecord.id}`);
        window.localStorage.removeItem(`lp_auto_build_${targetRecord.id}`);
      }
      fileChangeNotifier.clearProject(targetRecord.id);
      removeLocalFolderHandle(targetRecord.id).catch(() => {});
      deleteCachedProjectBranding(targetRecord.id).catch(() => {});
      revokeProjectNetworkPermission(targetRecord.id);
      promptedNetworkProjectsRef.current.delete(targetRecord.id);
      promptedWriteProjectsRef.current.delete(targetRecord.id);
      setNetworkPermissionRevision((v) => v + 1);
      if (wasActive && localFolderSync.isLinked()) {
        localFolderSync.detach();
      }

      const remaining = loadProjectRecords();
      setProjectRecords(remaining);
      if (wasActive) {
        await runtime.beginProjectTransition?.();
        cancelPendingAutoSave();
        revisionTrackerRef.current.bumpWorkspaceEpoch();
        await revisionTrackerRef.current.awaitInFlightSaves();
        dirtyRef.current = false;
        setDirty(false);
        updateFileBuffers(() => ({}));
        updateExternalConflicts(() => ({}));
        await nodeRuntime.cleanProject();

        const nextProject = getRecentProjects(remaining, "")[0];
        if (nextProject) {
          await startInitialization("continue", nextProject);
        } else {
          await runtime.setCurrentProject?.("");
          setActiveBranding(DEFAULT_PLAYGROUND_BRANDING);
          setActiveRepoNetworking(null);
          setNetworkLogs([]);
          activeProjectIdRef.current = null;
          setActiveProjectIdState(null);
          setProjectName("Laravel");
          setOpenFiles(["/workspace/routes/web.php"]);
          setSelectedPath("/workspace/routes/web.php");
          navigatePreviewPath("/");
          setFilesIndex(null);
          setSearchResults(null);
          setExplorerKey((k) => k + 1);
          setIframeKey((k) => k + 1);
          setAppScreen("welcome");
        }
      }
      await refreshSnapshots().catch(() => {});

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
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : "Failed to delete project.");
    }
  }

  async function startLocalFolderProject(
    handle: FileSystemDirectoryHandle,
    folderName: string,
    inspection: FolderInspectionResult
  ) {
    setInitActionType("new");
    setInitError(null);
    setBootError(null);
    setInitProjectName(folderName);
    setInitLogs([
      {
        ts: new Date().toISOString(),
        level: "info",
        message: `Connecting local folder "${folderName}"…`
      }
    ]);
    setAppScreen("initializing");

    try {
      const a = await getPlaygroundApi();
      setApi(() => a);
      (window as any).__lpApi = a;
      (window as any).__lpNodeRuntime = nodeRuntime;
      (window as any).__lpProjectSyncService = ProjectSyncService;

      const p = await a.getPreviewUrl();
      setPreviewBase(p);
      setPreviewUrl(p);
      a.getPhpPlatform().then(setPhpPlatform).catch(() => {});

      // Safe project preservation: if there's an active project, flush it first
      const currentActiveId = activeProjectId || getActiveProjectId();
      const existingRecords = loadProjectRecords();
      const previousRecord = existingRecords.find((rec) => rec.id === currentActiveId);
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
          console.warn("Could not checkpoint current project before opening local folder:", snapErr);
        }
      }

      localFolderSync.detach();

      const newId = generateProjectId();
      const snapshotName = generateProjectSnapshotName(newId);
      const nextSession = crypto.randomUUID();
      activeSessionIdRef.current = nextSession;
      setActiveProjectId(newId);
      setActiveProjectIdState(newId);
      if (a.setCurrentProject) {
        await a.setCurrentProject(newId, snapshotName, nextSession, true);
      }

      setInitLogs((prev) => [
        ...prev,
        { ts: new Date().toISOString(), level: "info", message: "Resetting workspace environment…" }
      ]);

      const targetPhp = inspection.targetPhpVersion || "8.3";
      await a.reset({ laravelVersion: "12.x", phpVersion: targetPhp });
      await nodeRuntime.cleanProject();

      const newRecord: ProjectRecord = {
        id: newId,
        name: folderName,
        createdAt: Date.now(),
        lastOpenedAt: Date.now(),
        snapshotName,
        projectType: "local-folder",
        localFolderName: folderName,
        environment: {
          laravelVersion: "12.x",
          phpVersion: targetPhp,
          database: "sqlite"
        }
      };

      const freshList = loadProjectRecords();
      const updated = [newRecord, ...freshList.filter((rec) => rec.id !== newId)];
      saveProjectRecords(updated);
      setProjectRecords(updated);
      setProjectName(folderName);

      setInitLogs((prev) => [
        ...prev,
        { ts: new Date().toISOString(), level: "info", message: "Importing files from local folder…" }
      ]);

      const attachResult = await localFolderSync.attachFolder(newId, handle, a, {
        folderName
      });

      setInitLogs((prev) => [
        ...prev,
        {
          ts: new Date().toISOString(),
          level: "info",
          message: `Imported ${attachResult.importedCount} files from "${folderName}".`
        }
      ]);

      // Set clean baseline so imported files are tracked from this checkpoint (prevents false change noise)
      try {
        await a.setBaseline({ includeVendor: false });
      } catch (baseErr) {
        console.warn("Baseline setup warning:", baseErr);
      }

      // Checkpoint the imported local folder project
      try {
        await a.saveSnapshot(snapshotName);
      } catch (snapErr) {
        console.warn("Initial local folder snapshot checkpoint warning:", snapErr);
      }

      // Determine initial open file
      let defaultFile = "/workspace/routes/web.php";
      try {
        await a.readText("/workspace/routes/web.php");
      } catch {
        try {
          const files = await a.allFiles();
          const candidate = files.find((f) => !f.includes("/vendor/") && !f.includes("/.git/"));
          if (candidate) {
            defaultFile = candidate;
          }
        } catch {
          // fallback to default
        }
      }

      setOpenFiles([defaultFile]);
      setSelectedPath(defaultFile);
      navigatePreviewPath("/");
      saveProjectWorkspaceState(newId, {
        openFiles: [defaultFile],
        activeFile: defaultFile,
        previewPath: "/"
      });

      await loadFile(a, defaultFile, { discardCurrentBuffer: true, setAsOnlyTab: true });
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);

      const s = await a.getStatus();
      setStatus(s);
      syncWorkspaceConfigAndNetworking(a, { projectId: newId }).catch(() => {});
      resolveBrandingFromWorkspace({
        api: a,
        deploymentConfig,
        projectId: newId,
        fallbackProjectName: folderName,
      })
        .then(setActiveBranding)
        .catch(() => setActiveBranding(DEFAULT_PLAYGROUND_BRANDING));
      setAppScreen("workspace");
    } catch (err: any) {
      console.error("Failed to start local folder project:", err);
      setInitError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleOpenLocalFolder() {
    if (isDedicatedMode) return;
    if (!isFileSystemAccessSupported()) {
      alert(
        "Local Folder Sync requires the File System Access API, which is supported in Chromium-based browsers (Google Chrome, Microsoft Edge, Brave, Arc, Opera)."
      );
      return;
    }
    try {
      const handle = await (window as any).showDirectoryPicker({ mode: "readwrite" });
      if (!handle) return;

      const existingRecords = loadProjectRecords();
      const existingProject = await findProjectForDirectoryHandle(handle, existingRecords);
      if (existingProject) {
        await handleSwitchProject(existingProject.id);
        return;
      }

      const inspection = await inspectLocalLaravelFolder(handle);
      if (!inspection.isLaravel) {
        const warning = !inspection.hasArtisan
          ? "missing artisan"
          : !inspection.hasComposerJson
            ? "missing composer.json"
            : "missing standard Laravel directories";
        const proceed = confirm(
          `"${handle.name}" does not appear to be a standard Laravel project (${warning}).\n\nDo you want to open and sync it anyway?`
        );
        if (!proceed) return;
      }

      await startLocalFolderProject(handle, handle.name, inspection);
    } catch (err: any) {
      if (err?.name === "AbortError") {
        return;
      }
      console.error("Failed to open local folder:", err);
      alert(`Failed to open local folder: ${err?.message || String(err)}`);
    }
  }

  function handleDisconnectLocalFolder() {
    const ok = confirm(
      `Disconnect local folder sync for "${localFolderSync.getFolderName() || "this project"}"?\n\nThe project will remain in the Playground as an independent project.`
    );
    if (!ok) return;
    localFolderSync.disconnect();
    if (activeProjectId) {
      const records = loadProjectRecords();
      const updated = records.map((r) =>
        r.id === activeProjectId ? { ...r, projectType: "standard" as const, localFolderName: undefined } : r
      );
      saveProjectRecords(updated);
      setProjectRecords(updated);
    }
  }

  function handleResolveConflict() {
    const currentConflicts = localFolderSync.getState().conflicts;
    if (currentConflicts.length > 0) {
      setActiveSyncConflict(currentConflicts[0]);
    }
  }

  function assertManualSnapshotName(name: string): void {
    const normalized = (value: string) => value.trim().replace(/\s+/g, " ").slice(0, 80);
    const snapshotName = normalized(name);
    if (hasReservedSnapshotPrefix(snapshotName)) throw new Error("Snapshot names cannot start with proj-snap- or proj-vendor-.");
    if (loadProjectRecords().some(record => getProjectSnapshotCandidates(record).some(candidate => normalized(candidate) === snapshotName))) {
      throw new Error("This checkpoint belongs to a project. Use the project controls to manage it.");
    }
  }

  async function restoreSnapshot(name: string, backupCurrent: boolean = false) {
    if (!api) return;
    assertManualSnapshotName(name);
    await requireWorkspaceIdle(api);
    setSnapshotsLoading(true);
    const editor = editorRef.current;
    editor?.updateOptions({ readOnly: true });
    try {
      cancelPendingAutoSave();

      // 1. If backup requested, save current state before restoring
      if (backupCurrent) {
        if ((dirtyRef.current && !await saveFile()) || unsavedFiles().size) {
          throw new Error("Save or resolve your unsaved files before backing up and restoring this snapshot.");
        }
        const existingNames = snapshots.map((s) => s.name);
        const backupName = generateDefaultSnapshotName(existingNames);
        await api.saveSnapshot(backupName);
        setSnapshots(await api.listSnapshots());
      }

      // Invalidate any pending/in-flight saves before restoring snapshot onto disk
      revisionTrackerRef.current.bumpWorkspaceEpoch();
      await revisionTrackerRef.current.awaitInFlightSaves();

      // 2. Clear any pending node runtime state
      await nodeRuntime.cleanProject();

      // 3. Load snapshot
      await api.loadSnapshot(name);

      // Re-bump epoch after async restore in case edits occurred mid-restore
      revisionTrackerRef.current.bumpWorkspaceEpoch();
      updateExternalConflicts(() => ({}));

      // 4. Reload workspace UI & filesystem
      await refreshProjectName(api);
      setStatus(await api.getStatus());
      navigatePreviewPath("/");
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setIframeKey((k) => k + 1);
      dirtyRef.current = false;
      setDirty(false);

      // 5. Reload active editor tab & purge stale closed buffers/Monaco models
      await loadFile(api, "/workspace/routes/web.php", { discardCurrentBuffer: true, setAsOnlyTab: true });

      fileChangeNotifier.notify({
        projectId: activeProjectIdRef.current || "default",
        path: "/workspace",
        operation: "update",
        source: "snapshot",
        forceReload: true,
        timestamp: Date.now()
      });

      // 6. Recalculate tracked changes against existing baseline
      refreshChanges().catch(() => {});

      // 7. Refresh snapshots list
      setSnapshots(await api.listSnapshots());
    } finally {
      editor?.updateOptions({ readOnly: false });
      setSnapshotsLoading(false);
    }
  }

  async function deleteSnapshot(name: string) {
    if (!api) return;
    setSnapshotsLoading(true);
    try {
      assertManualSnapshotName(name);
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
      assertManualSnapshotName(oldName);
      assertManualSnapshotName(newName);
      await api.renameSnapshot(oldName, newName);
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
    const eligiblePaths = paths.filter((p) => !isExcludedFromTracking(p));
    if (eligiblePaths.length === 0) return;

    const canonicalEligible = Array.from(new Set(eligiblePaths.map(canonicalizeWorkspacePath)));
    cancelPendingAutoSave();
    revisionTrackerRef.current.bumpPathsEpoch(canonicalEligible);

    setChangesError(null);
    setChangesBusy(true);
    try {
      // Wait for any in-flight autosave on affected paths so revert executes after it and cannot be overwritten
      await revisionTrackerRef.current.awaitInFlightSaves(canonicalEligible);

      if (canonicalEligible.length > 1) {
        try {
          const snapName = `Pre-revert (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`;
          await api.saveSnapshot(snapName);
          setSnapshots(await api.listSnapshots());
        } catch {
          // ignore backup snapshot failure
        }
      }

      await api.revertPaths(canonicalEligible);
      revisionTrackerRef.current.bumpPathsEpoch(canonicalEligible);

      // Reconcile all open tabs (active + inactive), Monaco models, dirty flags, and conflicts immediately
      await reconcileOpenFilesFromDisk({
        paths: canonicalEligible,
        forceReload: true,
        source: "revert"
      });

      const projId = activeProjectIdRef.current || "default";
      const ts = Date.now();
      for (const p of canonicalEligible) {
        fileChangeNotifier.notify({
          projectId: projId,
          path: p,
          operation: "update",
          source: "revert",
          forceReload: true,
          timestamp: ts
        });
      }

      setExplorerKey((k) => k + 1);
      setFilesIndex(null);
      schedulePreviewReload();
      await refreshChanges();
    } catch (e) {
      setChangesError(e instanceof Error ? e.message : String(e));
    } finally {
      setChangesBusy(false);
    }
  }

  useEffect(() => {
    if (!api || appScreen !== "workspace" || !activeProjectId) {
      setHasLocalDemoBaseline(false);
      return;
    }
    let cancelled = false;
    api.hasDemoBaseline?.(activeProjectId)
      .then((exists) => {
        if (!cancelled) setHasLocalDemoBaseline(Boolean(exists));
      })
      .catch(() => {
        if (!cancelled) setHasLocalDemoBaseline(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, appScreen, activeProjectId]);

  const activeResetProjectRecord =
    projectRecords.find((r) => r.id === activeProjectId) ||
    loadProjectRecords().find((r) => r.id === activeProjectId);
  const hasRestorableVerifiedRelease = Boolean(
    activeResetProjectRecord?.gitHubRepo?.verifiedReleaseKey ||
    (activeResetProjectRecord?.gitHubRepo?.owner &&
      activeResetProjectRecord?.gitHubRepo?.repo &&
      typeof window !== "undefined" &&
      canActivatePreparedWorkspace(
        {
          owner: activeResetProjectRecord.gitHubRepo.owner,
          repo: activeResetProjectRecord.gitHubRepo.repo,
          commitSha: activeResetProjectRecord.gitHubRepo.commitSha || "",
          releaseTag:
            activeResetProjectRecord.gitHubRepo.verifiedReleaseKey ||
            (!/^[a-f0-9]{40}$/i.test(deploymentConfig.ref ?? "") ? deploymentConfig.ref : undefined),
          verifiedReleaseKey: activeResetProjectRecord.gitHubRepo.verifiedReleaseKey,
        },
        new URL(window.location.href)
      ))
  );
  const hasRestorableGitHubSource = Boolean(
    activeResetProjectRecord?.projectType === "github" &&
    activeResetProjectRecord.gitHubRepo?.owner &&
    activeResetProjectRecord.gitHubRepo?.repo &&
    (activeResetProjectRecord.gitHubRepo?.commitSha || activeResetProjectRecord.gitHubRepo?.ref)
  );
  const canResetWorkspace = Boolean(
    isDedicatedMode
      ? (hasLocalDemoBaseline || hasRestorableVerifiedRelease || hasRestorableGitHubSource || deploymentConfig.repository)
      : (hasLocalDemoBaseline || hasRestorableVerifiedRelease || hasRestorableGitHubSource)
  );
  const resetActionLabel = isDedicatedMode ? "Reset demo" : "Reset project";

  function handleOpenResetDemo() {
    if (!canResetWorkspace) return;
    if (resetDemoInFlightRef.current) {
      setResetDemoModalOpen(true);
      return;
    }
    setResetDemoPhase("confirm");
    setResetDemoError(null);
    setResetDemoProgress(null);
    setResetDemoStepMsg("Restoring original workspace…");
    setResetDemoModalOpen(true);
  }

  async function handleConfirmResetDemo() {
    if (!canResetWorkspace || !api || resetDemoInFlightRef.current) return;
    resetDemoInFlightRef.current = true;
    setResetDemoPhase("resetting");
    setResetDemoError(null);
    setResetDemoProgress(null);
    setResetDemoStepMsg("Restoring original workspace…");

    cancelPendingAutoSave();
    localFolderSync.detach();

    try {
      const currentRecord =
        loadProjectRecords().find((r) => r.id === activeProjectIdRef.current) ||
        projectRecords.find((r) => r.id === activeProjectIdRef.current);

      const localResult = await api.resetDemoFromLocalBaseline?.();
      if (!localResult || !localResult.ok) {
        if (localResult?.reason === "error") {
          throw new Error(localResult.error || "Could not restore the local demo workspace.");
        }

        const repoOwner = currentRecord?.gitHubRepo?.owner || deploymentConfig.repository?.owner;
        const repoName = currentRecord?.gitHubRepo?.repo || deploymentConfig.repository?.repo;
        const commitSha = currentRecord?.gitHubRepo?.commitSha || "";
        const verifiedReleaseKey = currentRecord?.gitHubRepo?.verifiedReleaseKey;
        if (!repoOwner || !repoName) {
          throw new Error("Cannot identify the application repository to restore.");
        }

        const revision = {
          owner: repoOwner,
          repo: repoName,
          commitSha,
          releaseTag:
            verifiedReleaseKey ||
            (!/^[a-f0-9]{40}$/i.test(deploymentConfig.ref ?? "") ? deploymentConfig.ref : undefined),
          verifiedReleaseKey,
        };

        const usePrebuilt =
          Boolean(verifiedReleaseKey) ||
          canActivatePreparedWorkspace(revision, new URL(window.location.href));

        if (usePrebuilt) {
          setResetDemoStepMsg("Retrieving original release…");
          const controller = new AbortController();
          const downloadSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(65_000)]);
          const { release, url } = await fetchPreparedReleaseForReset(
            revision,
            window.location.origin,
            downloadSignal
          );
          setResetDemoProgress(0);
          const zip = await downloadPreparedWorkspace(release, url, downloadSignal, (bytes) => {
            setResetDemoStepMsg(`Downloading release (${Math.floor((bytes / release.archive.bytes) * 100)}%)`);
            setResetDemoProgress((bytes / release.archive.bytes) * 100);
          });
          setResetDemoProgress(null);
          setResetDemoStepMsg("Verifying and restoring workspace…");
          await api.resetDemoFromPreparedArchive!(zip, release);
        } else {
          const targetRef = commitSha || currentRecord?.gitHubRepo?.ref || deploymentConfig.ref;
          if (!targetRef) {
            throw new Error("Cannot determine the source revision to restore.");
          }
          setResetDemoStepMsg("Downloading original source archive…");
          const composerProxyBase = (typeof import.meta !== "undefined" && import.meta.env?.VITE_COMPOSER_PROXY_URL)
            ? String(import.meta.env.VITE_COMPOSER_PROXY_URL).replace(/\/+$/, "")
            : "/__composer_proxy__";
          const zipBuffer = await downloadGitHubArchive(
            repoOwner,
            repoName,
            targetRef,
            composerProxyBase,
            undefined,
            deploymentConfig
          );
          const config = parseLaravelPlaygroundConfig(zipBuffer);
          const analysis = await analyzeZipArchive(zipBuffer, { runtimePhpVersion: config?.php });
          if (config?.php) {
            analysis.targetPhpVersion = config.php;
          }
          const compat = validateLaravelProjectCompatibility(analysis, config);
          if (!compat.compatible) {
            throw new Error(compat.error || "Repository is not compatible with Playground for Laravel.");
          }

          setResetDemoStepMsg("Rebuilding workspace…");
          await api.clearSessionCookies?.();
          await api.setProjectLoggedOut?.(false);

          const orch = new ProjectSetupOrchestrator({
            api,
            nodeRuntime,
            analysis,
            fileBuffer: zipBuffer,
            importMode: "replace",
            persistVendor: true,
            useSqliteForRemote: true,
            runSeeders:
              config?.database?.seed ??
              (analysis.availableSeeders && analysis.availableSeeders.length > 0 ? true : false),
            selectedSeeder:
              config?.database?.seeder || analysis.availableSeeders?.[0] || "DatabaseSeeder",
            onStepChange: (_steps, activeStep) => {
              if (activeStep) setResetDemoStepMsg(activeStep.label);
            },
          });
          const res = await orch.runAll();
          if (!res.success) {
            throw new Error(res.error || "Workspace rebuild failed.");
          }
          if (config?.env && Object.keys(config.env).length > 0) {
            let envContent = await api.readText("/workspace/.env").catch(() => "");
            for (const [k, v] of Object.entries(config.env)) {
              const regex = new RegExp(`^${k}=.*$`, "m");
              if (regex.test(envContent)) {
                envContent = envContent.replace(regex, `${k}=${v}`);
              } else {
                envContent += `\n${k}=${v}`;
              }
            }
            await api.writeText("/workspace/.env", envContent);
          }

          const projId = currentRecord?.id || activeProjectIdRef.current || "default";
          const snapName = currentRecord?.snapshotName || generateProjectSnapshotName(projId);
          await api.saveSnapshot(snapName, { includeVendor: true });
          if (projId !== "default" && api.saveProjectDependencies) {
            await api.saveProjectDependencies(projId).catch(() => {});
          }
          await api.setBaseline({ includeVendor: false }).catch(() => {});
          await api.saveDemoBaseline?.(projId).catch(() => {});
        }
      }

      setResetDemoStepMsg("Signing in…");
      const discovered = await discoverPlaygroundConfigFromWorkspace(api).catch(() => null);
      const parsedCfg = discovered?.config ?? null;
      const loginCfg = parsedCfg?.login ?? null;
      if (loginCfg && loginCfg.enabled !== false && loginCfg.strategy === "session") {
        const auth = await executeAutoLoginSession(api, loginCfg);
        if (!auth.success) {
          throw new Error(auth.error || "Configured auto-login failed after reset.");
        }
      }

      const initialPreviewPath =
        parsedCfg?.preview?.path ||
        (parsedCfg?.login?.strategy === "route" ? parsedCfg.login.path : undefined) ||
        currentRecord?.gitHubRepo?.targetPath ||
        "/";

      const projId = currentRecord?.id || activeProjectIdRef.current || "default";
      let targetFile = "/workspace/routes/web.php";
      try {
        await api.readText(targetFile);
      } catch {
        try {
          const allF = await api.allFiles();
          const candidate = allF.find((f) => !f.includes("/vendor/") && !f.includes("/.git/"));
          if (candidate) targetFile = candidate;
        } catch {}
      }

      openFilesRef.current = [targetFile];
      setOpenFiles([targetFile]);
      setSelectedPath(targetFile);
      await loadFile(api, targetFile, { discardCurrentBuffer: true });
      if (monacoRef.current) {
        disposeStaleMonacoModels(
          monacoRef.current,
          [targetFile],
          editorRef.current?.getModel?.() ?? null,
          projId
        );
      }

      saveProjectWorkspaceState(projId, {
        openFiles: [targetFile],
        activeFile: targetFile,
        previewPath: initialPreviewPath,
      });

      setPreviewError(null);
      navigatePreviewPath(initialPreviewPath);
      setIframeKey((k) => k + 1);
      setFilesIndex(null);
      setSearchResults(null);
      setExplorerKey((k) => k + 1);
      setStatus(await api.getStatus());
      refreshChanges().catch(() => {});
      setHasLocalDemoBaseline(true);
      setActiveFloatingPanel(null);
      setResetDemoModalOpen(false);
      setResetDemoPhase("confirm");
      setResetDemoProgress(null);
    } catch (err) {
      setResetDemoProgress(null);
      setResetDemoError(err instanceof Error ? err.message : String(err));
      setResetDemoPhase("error");
    } finally {
      resetDemoInFlightRef.current = false;
    }
  }

  useEffect(() => {
    // Change tracking reads the PHP filesystem, which is prepared by the project operation.
    if (!api || appScreen !== "workspace") return;
    refreshChanges().catch(() => {});

    let timer: any = null;
    const unsub = fileChangeNotifier.subscribe((change) => {
      if (change.path && isExcludedFromTracking(change.path)) return;

      const currentProj = activeProjectIdRef.current || "default";
      if (change.source !== "editor" && (!change.projectId || change.projectId === currentProj)) {
        const targetPaths = change.paths && change.paths.length > 0 ? change.paths : [change.path];
        const knownContents =
          change.content !== undefined && change.forceReload
            ? new Map([[canonicalizeWorkspacePath(change.path), change.content]])
            : undefined;
        reconcileOpenFilesFromDisk({
          paths: targetPaths,
          forceReload: Boolean(change.forceReload),
          source: change.source,
          knownContents
        }).catch(() => {});
      }

      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        refreshChanges().catch(() => {});
      }, 350);
    });

    return () => {
      if (timer) clearTimeout(timer);
      unsub();
    };
  }, [api, activeProjectId, appScreen]);

  useEffect(() => {
    const onActive = (e: Event) => {
      const detail = (e as CustomEvent).detail as any;
      if (detail && typeof detail.scriptURL === "string") {
        setSwPingUrl(detail.scriptURL || "active");
      }
    };
    const onController = () => {
      if (typeof navigator !== "undefined" && navigator.serviceWorker?.controller) {
        const url = String((navigator.serviceWorker.controller as any).scriptURL ?? "");
        setSwPingUrl(url || "active");
      }
    };
    window.addEventListener("lp:sw-active", onActive as any);
    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("controllerchange", onController);
    }
    return () => {
      window.removeEventListener("lp:sw-active", onActive as any);
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("controllerchange", onController);
      }
    };
  }, []);

  useEffect(() => {
    const onLog = (e: Event) => {
      const detail = (e as CustomEvent).detail as any;
      if (!detail || typeof detail.ts !== "string" || typeof detail.message !== "string") return;
      if (detail && detail.source === "worker" && detail.level === "error") {
        if (!detail.message.startsWith("Laravel preview response HTTP")) {
          const errorText =
            typeof detail.data?.error === "string" && detail.data.error ? `${detail.message}: ${detail.data.error}` : String(detail.message);
          setBootError((prev) => prev ?? errorText);
          setInitError((prev) => prev ?? errorText);
        }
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
    if (!api || appScreen !== "workspace") return;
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
  }, [api, appScreen]);

  useEffect(() => {
    if (!api) return;
    if (!status?.installedLaravel) return;
    if (filesIndex) return;
    let current = true;
    api.allFiles()
      .then(paths => { if (current) setFilesIndex(paths); })
      .catch(() => { if (current) setFilesIndex([]); });
    return () => { current = false; };
  }, [api, filesIndex, status?.installedLaravel, renderedSession]);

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
  }, [api, activeProjectId, appScreen, autoRefreshEnabled, autoBuildEnabled, importOpen, snapshotsLoading, lostCheckpointOwnership]);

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

  async function detectAndSyncProjectEnvironment(targetId: string): Promise<void> {
    if (!api) return;
    try {
      let compText = "";
      try {
        compText = await api.readText("/workspace/composer.json");
      } catch {}
      let lockText = "";
      try {
        lockText = await api.readText("/workspace/composer.lock");
      } catch {}

      let detectedLaravel: string | undefined;
      let detectedPhp: "8.3" | "8.4" | undefined;

      if (lockText) {
        try {
          const lock = JSON.parse(lockText);
          const fw = lock?.packages?.find((p: any) => p?.name === "laravel/framework");
          if (fw?.version) {
            const raw = String(fw.version).replace(/^v/i, "");
            const major = raw.split(".")[0];
            if (major === "13") detectedLaravel = "13.x";
            else if (major === "12") detectedLaravel = "12.x";
            else if (major) detectedLaravel = `${major}.x`;
          }
        } catch {}
      }

      if (!detectedLaravel && compText) {
        try {
          const comp = JSON.parse(compText);
          if (comp?.require?.["laravel/framework"]) {
            const constr = String(comp.require["laravel/framework"]);
            if (constr.includes("13")) detectedLaravel = "13.x";
            else if (constr.includes("12")) detectedLaravel = "12.x";
          }
        } catch {}
      }

      if (compText) {
        try {
          const comp = JSON.parse(compText);
          const phpReq = comp?.require?.["php"];
          if (phpReq) {
            const allRecs = loadProjectRecords();
            const currentRec = allRecs.find((p) => p.id === targetId);
            const currentPhp = currentRec?.environment?.phpVersion || "8.3";
            const satisfiesCurrent = currentPhp === "8.4"
              ? satisfiesPhpVersion("8.4.17", phpReq)
              : satisfiesPhpVersion("8.3.30", phpReq);
            if (!satisfiesCurrent) {
              const res = resolveTargetPhpVersion(phpReq);
              if (res.supported && res.recommendedVersion) {
                detectedPhp = res.recommendedVersion;
              }
            }
          }
        } catch {}
      }

      if (detectedLaravel || detectedPhp) {
        const records = loadProjectRecords();
        let changedAny = false;
        const updated = records.map((rec) => {
          if (rec.id === targetId) {
            const { updatedRecord, changed } = syncProjectEnvironment(rec, {
              laravelVersion: detectedLaravel,
              phpVersion: detectedPhp
            });
            if (changed) {
              changedAny = true;
              return updatedRecord;
            }
          }
          return rec;
        });
        if (changedAny) {
          saveProjectRecords(updated);
          setProjectRecords(updated);
        }
      }
    } catch (err) {
      console.warn("Could not sync project environment:", err);
    }
  }

  async function handleSwitchPhpVersion(targetVersion: "8.3" | "8.4"): Promise<void> {
    if (!api || !api.setPhpVersion) {
      throw new Error("Playground runtime API is not available.");
    }
    if (targetVersion !== "8.3" && targetVersion !== "8.4") {
      throw new Error(`Unsupported PHP version: ${targetVersion}`);
    }

    cancelPendingAutoSave();
    if (dirtyRef.current) {
      try {
        await saveFile();
      } catch (saveErr) {
        console.warn("Could not save dirty file before switching PHP runtime:", saveErr);
      }
    }
    revisionTrackerRef.current.bumpWorkspaceEpoch();
    await revisionTrackerRef.current.awaitInFlightSaves();

    const res = await api.setPhpVersion(targetVersion);
    if (!res.ok) {
      throw new Error(res.error || `Failed to switch PHP runtime to PHP ${targetVersion}.`);
    }

    const currentId = activeProjectId || getActiveProjectId();
    if (currentId) {
      const records = loadProjectRecords();
      const updated = records.map((rec) => {
        if (rec.id === currentId) {
          return {
            ...rec,
            environment: {
              ...(rec.environment || DEFAULT_PROJECT_ENVIRONMENT),
              phpVersion: targetVersion
            }
          };
        }
        return rec;
      });
      saveProjectRecords(updated);
      setProjectRecords(updated);
    }

    try {
      const [newPlatform, newStatus] = await Promise.all([
        api.getPhpPlatform().catch(() => null),
        api.getStatus().catch(() => null)
      ]);
      if (newPlatform) setPhpPlatform(newPlatform);
      if (newStatus) setStatus(newStatus);
    } catch {
      const s = await api.getStatus().catch(() => null);
      if (s) setStatus(s);
    }

    if (currentId) {
      await detectAndSyncProjectEnvironment(currentId);
    }

    schedulePreviewReload();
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
            if (composer.require["laravel/tinker"]) {
              composer.require["laravel/tinker"] = "^3.0";
            }
          } else {
            if (composer.require["laravel/tinker"]) {
              composer.require["laravel/tinker"] = "^2.10.1";
            }
          }
          composer.require["php"] = newLaravelVersion === "13.x" || newPhpVersion === "8.4" ? "^8.4" : "^8.3";
          if (composer.config?.platform?.php) {
            composer.config.platform.php = newPhpVersion === "8.4" || newLaravelVersion === "13.x" ? "8.4.17" : "8.3.30";
          }
          await api.writeText("/workspace/composer.json", JSON.stringify(composer, null, 4));
        }
      } catch (err) {
        console.warn("Could not rewrite composer.json:", err);
      }

      // 3. Switch PHP runtime if version changed
      if (newPhpVersion && (newPhpVersion === "8.3" || newPhpVersion === "8.4")) {
        try {
          await handleSwitchPhpVersion(newPhpVersion as "8.3" | "8.4");
        } catch (phpErr) {
          console.warn("Could not switch PHP version during upgrade:", phpErr);
        }
      }

      // 4. Update project record environment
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

      // 5. Reload preview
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
    let current = true;
    api.allFiles()
      .then(paths => { if (current) setFilesIndex(paths); })
      .catch(() => { if (current) setFilesIndex([]); });
    return () => { current = false; };
  }, [api, filesIndex, quickOpenOpen, renderedSession]);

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

  useEffect(() => {
    if (view === "code") setPreviewSourcePath(previewPath);
  }, [view, previewPath]);

  const previewSource = swControlled ? toPreviewHref(previewSourcePath) : null;

  useEffect(() => {
    if (!swControlled) return;
    syncPreviewOutboundAllowlist(remoteToolingConfig);
    api?.syncSwNetworkPolicy?.(toSwNetworkPolicy(effectiveNetworkPolicy));
  }, [remoteToolingConfig, swControlled, api, effectiveNetworkPolicy]);

  // Immediate preview error listener from Service Worker / PHP request bridge:
  // Shows PreviewErrorCard instantly upon HTTP 500 response without waiting for iframe DOM rendering.
  useEffect(() => {
    const handlePreviewError = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const text = (detail.body || detail.errors || `Internal Server Error (HTTP ${detail.status})`).trim();
      setPreviewError(text);
    };

    const handlePreviewSuccess = () => {
      setPreviewError(null);
    };

    window.addEventListener("lp:preview-error", handlePreviewError);
    window.addEventListener("lp:preview-success", handlePreviewSuccess);
    return () => {
      window.removeEventListener("lp:preview-error", handlePreviewError);
      window.removeEventListener("lp:preview-success", handlePreviewSuccess);
    };
  }, []);

  const renderActiveScreen = () => {
    if (!deploymentValidation.valid) {
      return (
        <div
          data-testid="deployment-config-error"
          className="min-h-screen bg-white flex flex-col items-center justify-center p-4 text-zinc-900 font-sans"
        >
          <div className="w-full max-w-[520px] rounded-xl border border-red-200 bg-white p-6 shadow-xs text-left">
            <h1 className="text-base font-semibold text-red-900">
              Invalid Playground Deployment Configuration
            </h1>
            <p className="mt-1.5 text-xs text-zinc-600 leading-relaxed">
              The environment configuration for this Playground deployment failed validation.
            </p>
            <ul className="mt-3 space-y-1.5 rounded-lg border border-red-100 bg-red-50/70 p-3 text-xs font-mono text-red-800 list-disc list-inside">
              {deploymentValidation.errors.map((errMsg, idx) => (
                <li key={idx}>{errMsg}</li>
              ))}
            </ul>
          </div>
        </div>
      );
    }

    if (appScreen === "github-launcher" && gitHubLauncherParams) {
      return (
        <GitHubLauncherView
          owner={gitHubLauncherParams.owner}
          repo={gitHubLauncherParams.repo}
          projectName={gitHubLauncherParams.repo}
          refName={gitHubLauncherParams.ref || gitHubLauncherResolution?.defaultBranch}
          commitSha={gitHubLauncherResolution?.commitSha}
          targetPath={gitHubLauncherParams.path || (gitHubLauncherResolution ? "/" : undefined)}
          isReturningVisit={isReturningVisit}
          dedicatedMode={isDedicatedMode}
          brandingResolving={isResolvingBranding}
          stages={gitHubLauncherStages}
          currentStepMessage={gitHubLauncherStepMsg}
          progressPct={gitHubLauncherProgress}
          error={gitHubLauncherError}
          logs={gitHubLauncherLogs}
          onUseSource={preparedAbort ? () => {
            preparedAbort.abort();
            setPreparedAbort(null);
          } : undefined}
          onRetry={() => {
            if (gitHubLauncherParams) {
              launchGitHubProject(gitHubLauncherParams);
            }
          }}
          onBackToPlayground={() => {
            if (isDedicatedMode && gitHubLauncherParams) {
              launchGitHubProject(gitHubLauncherParams);
              return;
            }
            setAppScreen("welcome");
            setGitHubLauncherError(null);
          }}
        />
      );
    }

    if (appScreen === "welcome" && !isDedicatedMode) {
      return (
        <>
          <WelcomeScreen
            savedProjects={projectRecords}
            recentProjects={recentProjects}
            lastProject={lastProject}
            onNewProject={(name, env) => {
              return startInitialization("new", undefined, env, name);
            }}
            onImportZip={(opts, file) => {
              startInitialization("import", undefined, opts, undefined, file);
            }}
            onOpenLocalFolder={handleOpenLocalFolder}
            onOpenProject={(id) => {
              const target = projectRecords.find((p) => p.id === id);
              startInitialization("continue", target);
            }}
            onContinueLast={() => {
              startInitialization("continue", lastProject);
            }}
            onRenameProject={(id, newName) => {
              try {
                const { updatedRecords } = renameProject(loadProjectRecords(), id, newName);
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
              handleImportModalClose();
            }}
            onPrepareImport={handlePrepareImport}
            onImport={(file, options) => importZip(file, options).catch(() => {})}
            onImportOnly={(file, options) => importZip(file, options).catch(() => {})}
            onSetupComplete={(file, projectId) => handleImportComplete(file?.name || importInitialFile?.name, projectId)}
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
              const targetId = switchTargetProjectId || projectRecords.find((p) => p.name === initProjectName)?.id;
              if (targetId) {
                handleSwitchProject(targetId);
              }
            } else if (initActionType === "new") {
              startInitialization("new", null, pendingProjectEnv || undefined, initProjectName);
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
      <h1 className="sr-only">Playground for Laravel</h1>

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
          features={features}
          filesOpen={filesOpen}
          onToggleSidebar={() => setFilesOpen((open) => !open)}
          onOpenSearch={(mode = "files") => {
            setQuickSearchMode(mode);
            setQuickSearchOpen(true);
          }}
          recentProjects={features.switchProject ? recentProjects : []}
          isDuplicating={isDuplicatingProject}
          onSwitchProject={features.switchProject ? (id) => handleSwitchProject(id).catch(() => {}) : undefined}
          onOpenSnapshots={() => {
            if (!features.snapshots) return;
            setSnapshotsOpen(true);
            refreshSnapshots().catch(() => {});
          }}
          onRenameProject={() => {
            if (features.renameProject) setRenameModalOpen(true);
          }}
          onDuplicateProject={() => {
            if (features.duplicateProject) handleDuplicateProject().catch(() => {});
          }}
          onDeleteProject={() => {
            if (features.deleteProject) handleOpenDeleteModal();
          }}
          onOpenWelcome={features.createProject ? () => setAppScreen("welcome") : undefined}
          onNewProject={features.createProject ? () => setCreateNewProjectModalOpen(true) : undefined}
          onOpenLocalFolder={features.localFolderSync ? handleOpenLocalFolder : undefined}
          isLocalFolder={Boolean(
            localFolderSync.isLinkedForProject(activeProjectId) ||
            projectRecords.find((p) => p.id === activeProjectId)?.projectType === "local-folder"
          )}
          localFolderName={
            localFolderSync.getFolderName() ||
            projectRecords.find((p) => p.id === activeProjectId)?.localFolderName ||
            projectRecords.find((p) => p.id === activeProjectId)?.name ||
            "Linked Folder"
          }
          syncStatus={syncState.status}
          isSyncPaused={syncState.isPaused}
          onSyncNow={() => {
            if (api) localFolderSync.syncLocalToPlayground(api, activeProjectId).catch(() => {});
          }}
          onTogglePauseSync={() => localFolderSync.togglePause()}
          onDisconnectLocalFolder={handleDisconnectLocalFolder}
          onResolveConflict={handleResolveConflict}
          onRequestPermission={() => {
            if (api) localFolderSync.requestPermission(api).catch(() => {});
          }}
          onReset={features.createProject ? () => reset().catch(() => {}) : undefined}
          onOpenImport={
            features.importProject
              ? () => {
                  setImportError(null);
                  setImportOpen(true);
                }
              : undefined
          }
          onOpenExport={features.exportProject ? () => setExportOpen(true) : undefined}
          onOpenSettings={features.configSettings ? () => setSiteSettingsOpen(true) : undefined}
          saveStatus={autoSaveStatus === "saving" || autoSaveStatus === "failed" ? autoSaveStatus : dirty ? "unsaved" : "saved"}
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
            if (!features.changesAndDiff) return;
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
          onOpenPackages={
            features.packages
              ? () => {
                  setComposerPackagesOpen(true);
                  setActiveFloatingPanel("packages");
                  setComposerPackagesError(null);
                  setComposerPackagesNotice(null);
                  setComposerPreflight(null);
                  refreshComposerPackages().catch(() => {});
                }
              : undefined
          }
          activeComposerOp={activeComposerOp}
          composerDialogOpen={composerPackagesOpen || activeFloatingPanel === "packages"}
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

      {lostCheckpointOwnership ? (
        <div role="alert" className="flex flex-wrap items-center gap-3 bg-amber-50 px-4 py-2 text-sm text-amber-950">
          <span>Another tab took over saving for this workspace. Edits in this tab are unsaved.</span>
          <button type="button" className="underline" onClick={() => void copyUnsavedFiles()}>Copy unsaved edits</button>
          <button type="button" className="underline" onClick={() => void reopenLatestWorkspace()}>Reopen saved workspace</button>
        </div>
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
                sessionId={renderedSession}
                projectName={projectName}
                dirtyFiles={dirtyFiles}
                onSelectFile={(p) => { if (renderedSession === activeSessionIdRef.current) void openFile(p).catch(() => {}); }}
                onFsChanged={() => { if (renderedSession === activeSessionIdRef.current) setFilesIndex(null); }}
                onRenamePath={async (fromPath, toPath) => {
                  if (renderedSession !== activeSessionIdRef.current) throw new Error("This file belongs to an inactive workspace.");
                  await renameOpenFile(fromPath, toPath);
                }}
                onDeletePath={async (path) => {
                  if (renderedSession !== activeSessionIdRef.current) throw new Error("This file belongs to an inactive workspace.");
                  await deleteOpenPath(path);
                }}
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
                    const canonical = canonicalizeWorkspacePath(p);
                    const name = canonical.split("/").pop() ?? canonical;
                    const isActive = canonical === canonicalizeWorkspacePath(selectedPath);
                    const buf = fileBuffers[canonical] ?? fileBuffers[p];
                    const isDirty = isActive ? dirty : Boolean(buf?.dirty);
                    const isCodeFile = canonical.endsWith(".php") || canonical.endsWith(".js") || canonical.endsWith(".ts") || canonical.endsWith(".json");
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

              <ExternalFileConflictBanner
                conflict={externalConflicts[canonicalizeWorkspacePath(selectedPath)] ?? null}
                onReloadFromDisk={(p) => {
                  resolveExternalConflict(p, "reload").catch(() => {});
                }}
                onKeepEditorChanges={(p) => {
                  resolveExternalConflict(p, "keep").catch(() => {});
                }}
              />
              {/* Monaco Editor (White background & refined playground theme) */}
              <div className="min-h-0 flex-1 bg-white">
                <Editor
                  height="100%"
                  theme={PLAYGROUND_THEME_NAME}
                  language={languageForPath(selectedPath)}
                  path={`lp:${activeProjectId || "default"}:${canonicalizeWorkspacePath(selectedPath)}`}
                  value={text}
                  onMount={(editor, monaco) => {
                    editorRef.current = editor;
                    if (isSwitchingProjectRef.current) editor.updateOptions({ readOnly: true });
                    monacoRef.current = monaco;
                    (window as any).__lpEditor = editor;
                    (window as any).__lpMonaco = monaco;

                    // Configure theme, language services (HTML, CSS/SCSS/LESS, JS/TS, JSON), and Tailwind v4 diagnostics
                    setupPlaygroundMonaco(monaco);

                    // Attach auto-closing HTML/Blade tag handler for this editor instance
                    autoCloseDisposeRef.current?.();
                    autoCloseDisposeRef.current = installHtmlAutoClosingTags(editor, monaco);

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
                        const disposeEmmet = installEmmetMonaco(monaco);
                        monacoDisposeRef.current = () => {
                          try {
                            disposeEmmet();
                          } finally {
                            try {
                              disposeTailwind();
                            } finally {
                              disposeLaravel();
                            }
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
                    if (suppressEditorChangeRef.current) {
                      return;
                    }
                    const nextText = v ?? "";
                    const currentPath = canonicalizeWorkspacePath(selectedPathRef.current);
                    const prevBuf = fileBuffersRef.current[currentPath] ?? fileBuffersRef.current[selectedPathRef.current];
                    const isStillDirty = prevBuf?.baseDiskText === undefined ? true : nextText !== prevBuf.baseDiskText;
                    textRef.current = nextText;
                    dirtyRef.current = isStillDirty;
                    setText(nextText);
                    setDirty(isStillDirty);
                    updateFileBuffers((prev) => {
                      const existing = prev[currentPath] ?? prev[selectedPathRef.current];
                      return {
                        ...prev,
                        [currentPath]: {
                          ...existing,
                          text: nextText,
                          dirty: isStillDirty,
                          revision: (existing?.revision ?? 0) + 1,
                        },
                      };
                    });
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
                    linkedEditing: true,
                    autoClosingBrackets: "always",
                    autoClosingQuotes: "always",
                    autoClosingOvertype: "always",
                    autoClosingDelete: "always",
                    tabCompletion: "on",
                    snippetSuggestions: "inline",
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
                    onSwitchPhpVersion={handleSwitchPhpVersion}
                    onBackToEditor={() => {
                      setView("code");
                    }}
                  />
                ) : (
                  <>
                    <iframe
                      key={iframeKey}
                      ref={attachPreviewFrame}
                      className="h-full w-full bg-white border-0"
                      src={previewSource ?? "about:blank"}
                      title="preview"
                      onLoad={(event) => handlePreviewLoad(event.currentTarget)}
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
          key={renderedSession}
          api={api}
          projectId={activeProjectId || "default"}
          onClose={() => setActiveFloatingPanel(null)}
          onReloadPreview={async () => {
            if (renderedSession !== activeSessionIdRef.current) return;
            schedulePreviewReload();
            if (api) {
              const freshStatus = await api.getStatus();
              if (renderedSession === activeSessionIdRef.current) setStatus(freshStatus);
            }
          }}
          onOpenFile={(p, l) => openFile(p, l ? { lineNumber: l } : undefined).catch(() => {})}
          initialCommand={terminalInitialCommand}
        />
      ) : null}

      {features.configSettings && (activeFloatingPanel === "config" || activeFloatingPanel === "site-settings") ? (
        <FloatingSiteSettingsCard
          projectName={projectName}
          onRenameProject={
            features.renameProject
              ? () => {
                  setActiveFloatingPanel(null);
                  setRenameModalOpen(true);
                }
              : undefined
          }
          currentLaravelVersion={projectRecords.find((p) => p.id === activeProjectId)?.environment?.laravelVersion ?? "12.x"}
          currentPhpVersion={projectRecords.find((p) => p.id === activeProjectId)?.environment?.phpVersion ?? "8.3"}
          onUpgradeFramework={handleUpgradeFramework}
          status={status}
          phpPlatform={phpPlatform}
          autoRefresh={autoRefreshEnabled}
          onToggleAutoRefresh={handleToggleAutoRefresh}
          autoBuild={autoBuildEnabled}
          onToggleAutoBuild={handleToggleAutoBuild}
          networkPolicy={effectiveNetworkPolicy}
          isDedicatedMode={isDedicatedMode}
          onRevokeNetworkPermission={handleRevokeNetworkPermission}
          onOpenNetworkSettings={() => {
            setActiveFloatingPanel(null);
            setSiteSettingsOpen(true);
          }}
          onClose={() => setActiveFloatingPanel(null)}
          onApply={async (params) => {
            if (params.phpVersion && (params.phpVersion === "8.3" || params.phpVersion === "8.4")) {
              const currentPhp = projectRecords.find((p) => p.id === activeProjectId)?.environment?.phpVersion ?? "8.3";
              if (params.phpVersion !== currentPhp) {
                await handleSwitchPhpVersion(params.phpVersion as "8.3" | "8.4");
              }
            }
            if (params.networkMode || typeof params.allowNetwork === "boolean") {
              handleUpdateNetworkPolicy({
                mode: params.networkMode ?? (params.allowNetwork ? "public" : "disabled"),
                allowedOrigins: params.networkAllowedOrigins,
                writeApproved: params.networkWriteApproved,
                remember: true,
              });
            } else {
              schedulePreviewReload();
            }
          }}
          onReset={features.createProject ? () => reset().catch(() => {}) : undefined}
          onClearData={() => clearPlaygroundData().catch(() => {})}
          onOpenComposer={
            features.packages
              ? () => {
                  setActiveFloatingPanel(null);
                  setComposerPackagesError(null);
                  setComposerPackagesNotice(null);
                  setComposerPreflight(null);
                  setComposerPackagesOpen(true);
                  refreshComposerPackages().catch(() => {});
                }
              : undefined
          }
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
        features={features}
        previewPath={previewPath}
        activeComposerOp={activeComposerOp}
        onNavigate={(path) => {
          const href = toPreviewHref(path);
          if (!href) return;
          setPreviewError(null);
          if (href === previewSource && iframeRef.current) {
            // A link inside the frame can leave the original src unchanged.
            const frame = iframeRef.current;
            try {
              if (frame.contentWindow?.location.href === new URL(href, window.location.href).href) return;
            } catch {
              // An opaque frame's location cannot be read.
            }
            frame.src = href;
          }
          navigatePreviewPath(path.trim() || "/");
        }}
        onReload={reloadPreviewNow}
        autoSaveStatus={autoSaveStatus}
        dirty={dirty}
        onSave={() => {
          if (dirty) saveFile().catch(() => {});
        }}
        view={view}
        onToggleLayout={() => {
          if (!features.codeEditor && !features.splitView) return;
          setView((curr) => {
            if (curr === "preview") {
              setFilesOpen(true);
              return (features.splitView ? lastEditorViewRef.current || "split" : "code");
            }
            if (!features.splitView) {
              return "code";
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
          if (!features.codeEditor) return;
          // Restores the previous editor workspace layout (split or code) with files open
          setView(features.splitView ? (lastEditorViewRef.current || "split") : "code");
          setFilesOpen(true);
        }}
        activePanel={activeFloatingPanel}
        setActivePanel={(panelOrUpdater) => {
          setActiveFloatingPanel((prev) => {
            const nextPanel = typeof panelOrUpdater === "function" ? panelOrUpdater(prev) : panelOrUpdater;
            if (nextPanel === "playgrounds" && !features.snapshots) return prev;
            if ((nextPanel === "config" || nextPanel === "site-settings") && !features.configSettings) return prev;
            if (nextPanel === "packages" && !features.packages) return prev;
            if (nextPanel === "api-tester" && !features.apiTester) return prev;
            if (nextPanel === "export" && !features.exportProject) return prev;
            if (nextPanel === "terminal" && !features.terminal) return prev;
            if (nextPanel === "database" && !features.database) return prev;
            if (nextPanel === "logs" && !features.logs) return prev;
            if (nextPanel === "packages") {
              setComposerPackagesError(null);
              setComposerPackagesNotice(null);
              setComposerPreflight(null);
            }
            if (nextPanel && view === "preview") setFilesOpen(false);
            return nextPanel;
          });
        }}
        onNewProject={features.createProject ? () => setCreateNewProjectModalOpen(true) : undefined}
        onOpenLocalFolder={features.localFolderSync ? handleOpenLocalFolder : undefined}
        onResetDemo={canResetWorkspace ? handleOpenResetDemo : undefined}
        resetDemoInProgress={resetDemoPhase === "resetting"}
        resetDemoLabel={resetActionLabel}
        onReset={() => {
          if (features.createProject) reset().catch(() => {});
        }}
        onDuplicate={() => {
          if (features.duplicateProject) duplicateCurrent().catch(() => {});
        }}
        onOpenImport={() => {
          if (!features.importProject) return;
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

      {canResetWorkspace ? (
        <ResetDemoModal
          open={resetDemoModalOpen}
          phase={resetDemoPhase}
          stepMessage={resetDemoStepMsg}
          progressPercent={resetDemoProgress}
          errorMessage={resetDemoError}
          resetLabel={resetActionLabel}
          onConfirm={() => {
            handleConfirmResetDemo().catch(() => {});
          }}
          onCancel={() => {
            if (resetDemoInFlightRef.current) return;
            setResetDemoModalOpen(false);
            setResetDemoError(null);
            setResetDemoPhase("confirm");
          }}
        />
      ) : null}

      <QuickSearchPopover
        isOpen={quickSearchOpen}
        initialMode={quickSearchMode}
        projectName={projectName}
        api={api}
        fileBuffers={fileBuffers}
        onFileContentChanged={(path, newText) => applyDiskContentToOpenDocument(path, newText)}
        onClose={() => setQuickSearchOpen(false)}
        onOpenFile={(path, options) => {
          openFile(path, options).catch(() => {});
        }}
      />

      {features.snapshots ? (
        <SnapshotsModal
          open={activeFloatingPanel === "playgrounds" || snapshotsOpen}
          snapshots={snapshots.filter(snapshot =>
            !snapshot.name.startsWith("proj-snap-") && !snapshot.name.startsWith("proj-vendor-") &&
            !projectRecords.some(record => getProjectSnapshotCandidates(record).some(name => name === snapshot.name))
          )}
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
      ) : null}

      {features.renameProject ? (
        <RenameProjectModal
          open={renameModalOpen}
          currentName={projectName}
          onClose={() => setRenameModalOpen(false)}
          onRename={handleRenameProject}
        />
      ) : null}

      {features.deleteProject ? (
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
      ) : null}

      {features.duplicateProject ? (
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
      ) : null}

      {features.duplicateProject ? (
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
      ) : null}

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
        open={isComposerModalOpen}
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
        onOpenActiveOperation={() => {
          setComposerPackagesOpen(true);
        }}
        onClose={() => {
          setComposerPackagesOpen(false);
          setActiveFloatingPanel((curr) => (curr === "packages" ? null : curr));
        }}
        onDismissOperation={() => {
          setActiveComposerOp(null);
        }}
        onOpenLogs={() => {
          setActiveFloatingPanel("logs");
        }}
        onClearNotice={() => {
          setComposerPackagesNotice(null);
        }}
        onRetryOperation={() => {
          if (!activeComposerOp) return;
          const op = activeComposerOp;
          const action = op.type === "install" ? "require" : op.type === "remove" ? "remove" : "update";
          runComposerPackageAction(action, op.packageName, op.constraint || "", op.dev || false).catch(() => {});
        }}
        onCancelOperation={toolingJob ? () => cancelActiveToolingJob().catch(() => {}) : undefined}
        onRefresh={() => refreshComposerPackages({ force: true }).catch(() => {})}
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
        open={features.configSettings && siteSettingsOpen}
        status={status}
        phpPlatform={phpPlatform}
        swControlled={swControlled}
        swStale={swStale}
        swActiveByPing={swActiveByPing}
        networkPolicy={effectiveNetworkPolicy}
        networkLogs={networkLogs}
        isDedicatedMode={isDedicatedMode}
        onUpdateNetworkPolicy={handleUpdateNetworkPolicy}
        onRevokeNetworkPermission={handleRevokeNetworkPermission}
        onRestoreDedicatedNetwork={handleRestoreDedicatedNetwork}
        onClose={() => setSiteSettingsOpen(false)}
        onOpenComposer={() => {
          if (!features.packages) return;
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
        onReset={features.createProject ? () => reset().catch(() => {}) : undefined}
        onClearData={() => clearPlaygroundData().catch(() => {})}
      />

      <ExportModal
        open={features.exportProject && (activeFloatingPanel === "export" || exportOpen)}
        busy={changesBusy}
        onClose={() => {
          setActiveFloatingPanel(null);
          setExportOpen(false);
        }}
        onExportFullZip={(opts) => exportZip(opts)}
        onExportCleanZip={() => exportCleanZip()}
      />

      <NetworkPermissionModal
        prompt={networkPermissionPrompt}
        onAllowAccess={({ mode, allowedOrigins, remember }) => {
          const targetProjectId = networkPermissionPrompt?.projectId || activeProjectId;
          setNetworkPermissionPrompt(null);
          if (targetProjectId) {
            setProjectNetworkPermission({
              projectId: targetProjectId,
              mode,
              allowedOrigins,
              decision: "granted",
              writeApproved: false,
              remember,
            });
            setNetworkPermissionRevision((v) => v + 1);
            schedulePreviewReload();
          }
        }}
        onDenyAccess={(remember) => {
          const targetProjectId = networkPermissionPrompt?.projectId || activeProjectId;
          setNetworkPermissionPrompt(null);
          if (targetProjectId) {
            setProjectNetworkPermission({
              projectId: targetProjectId,
              mode: "disabled",
              allowedOrigins: [],
              decision: "denied",
              writeApproved: false,
              remember,
            });
            setNetworkPermissionRevision((v) => v + 1);
          }
        }}
        onAllowWrite={(remember) => {
          const targetProjectId = networkPermissionPrompt?.projectId || activeProjectId;
          const prev = networkPermissionPrompt;
          setNetworkPermissionPrompt(null);
          if (targetProjectId && prev) {
            setProjectNetworkPermission({
              projectId: targetProjectId,
              mode: prev.requestedMode === "restricted" ? "restricted" : "public",
              allowedOrigins: prev.requestedOrigins,
              decision: "granted",
              writeApproved: true,
              remember,
            });
            setNetworkPermissionRevision((v) => v + 1);
          }
        }}
        onDenyWrite={() => {
          setNetworkPermissionPrompt(null);
        }}
      />

      <ApiTesterModal
        open={features.apiTester && (activeFloatingPanel === "api-tester" || apiTesterOpen)}
        api={api}
        projectId={activeProjectId || undefined}
        onClose={() => {
          setActiveFloatingPanel((curr) => (curr === "api-tester" ? null : curr));
          setApiTesterOpen(false);
        }}
      />

      <KeyboardShortcutsModal
        open={keyboardShortcutsOpen}
        onClose={() => setKeyboardShortcutsOpen(false)}
      />

      {features.createProject ? (
        <CreateNewProjectModal
          open={createNewProjectModalOpen}
          onClose={() => setCreateNewProjectModalOpen(false)}
          onCreate={async (name, env) => {
            setCreateNewProjectModalOpen(false);
            await startInitialization("new", undefined, env, name);
          }}
        />
      ) : null}

      <ConflictResolutionModal
        conflict={activeSyncConflict}
        onResolve={async (choice) => {
          if (!activeSyncConflict || !api) return;
          const conf = activeSyncConflict;
          await localFolderSync.resolveConflict(conf.relativePath, choice, api);
          const remaining = localFolderSync.getState().conflicts;
          if (remaining.length > 0) {
            setActiveSyncConflict(remaining[0]);
          } else {
            setActiveSyncConflict(null);
          }
        }}
        onClose={() => setActiveSyncConflict(null)}
      />
    </div>

  {/* Render ImportZipModal once at top level so it never unmounts across status changes */}
  {features.importProject ? (
    <ImportZipModal
      open={importOpen}
      initialFile={importInitialFile}
      busy={importBusy}
      error={importError}
      api={api}
      nodeRuntime={nodeRuntime}
      onClose={() => {
        if (importBusy) return;
        handleImportModalClose();
      }}
      onPrepareImport={handlePrepareImport}
      onImport={(file, options) => importZip(file, options).catch(() => {})}
      onImportOnly={(file, options) => importZip(file, options).catch(() => {})}
      onSetupComplete={(file, projectId) => handleImportComplete(file?.name || importInitialFile?.name, projectId)}
    />
  ) : null}
</>
    );
  };

  return (
    <BrandingProvider branding={activeBranding} resolving={isResolvingBranding}>
      {checkpointRecovery && (
        <div role="alert" className="fixed inset-x-0 top-0 z-50 bg-amber-100 px-4 py-2 text-center text-sm text-amber-950">
          A saved project update is pending. Check browser storage access, then{" "}
          <button type="button" className="underline" onClick={() => window.location.reload()}>retry recovery</button>.
        </div>
      )}
      {(!checkpointRecovery || !isDedicatedMode) && renderActiveScreen()}
    </BrandingProvider>
  );
}
