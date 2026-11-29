import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PlaygroundApi } from "../../php/client";
import { MAX_PROJECT_ARCHIVE_BYTES } from "../../setup/projectArchive";
import { nodeRuntime as defaultNodeRuntime, type NodeRuntimeManager } from "../../node/nodeRuntime";
import { analyzeZipArchive, getStepDisplayLabel } from "../../setup/projectAnalyzer";
import { ProjectSetupOrchestrator } from "../../setup/projectSetupOrchestrator";
import { getPersistedSetupState } from "../../setup/setupPersistence";
import type { ProjectAnalysis, SetupStep, SetupStepStatus } from "../../setup/types";
import { diagnoseComposerError } from "../composer/composer-output-parser";
import { generateProjectId, generateProjectSnapshotName } from "../projects/projectService";
import { ModalTitle } from "./ModalTitle";

export type ModalStage = "select" | "analyzing" | "ready" | "running" | "completed" | "failed";

export interface ImportZipModalProps {
  open: boolean;
  initialFile?: File | null;
  initialStage?: ModalStage;
  initialAnalysis?: ProjectAnalysis | null;
  initialSteps?: SetupStep[];
  busy?: boolean;
  error?: string | null;
  api?: PlaygroundApi | null;
  nodeRuntime?: NodeRuntimeManager;
  onClose: () => void;
  onImport?: (file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) => void;
  onImportOnly?: (file: File, options: { mode: "merge" | "replace"; persistVendor: boolean }) => void;
  onPrepareImport?: (file: File) => Promise<{ projectId: string; snapshotName?: string } | null>;
  onSetupComplete?: (file?: File, projectId?: string) => void | Promise<void>;
}

export function ImportZipModal({
  open,
  initialFile = null,
  initialStage,
  initialAnalysis = null,
  initialSteps = [],
  busy = false,
  error: externalError = null,
  api = null,
  nodeRuntime = defaultNodeRuntime,
  onClose,
  onImport,
  onImportOnly,
  onPrepareImport,
  onSetupComplete,
}: ImportZipModalProps) {
  const [stage, setStage] = useState<ModalStage>(initialStage ?? "select");
  const [file, setFile] = useState<File | null>(null);
  const [fileBuffer, setFileBuffer] = useState<ArrayBuffer | null>(null);
  const [analysis, setAnalysis] = useState<ProjectAnalysis | null>(initialAnalysis);
  const [mode, setMode] = useState<"merge" | "replace">("replace");
  const [persistVendor, setPersistVendor] = useState(true);
  const [showLogs, setShowLogs] = useState(false);
  const [useSqliteForRemote, setUseSqliteForRemote] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [steps, setSteps] = useState<SetupStep[]>(initialSteps);
  const [currentStep, setCurrentStep] = useState<SetupStep | null>(null);
  const [orchestrator, setOrchestrator] = useState<ProjectSetupOrchestrator | null>(null);

  // Database Seeding State
  const [runSeeders, setRunSeeders] = useState(false);
  const [selectedSeeder, setSelectedSeeder] = useState("DatabaseSeeder");
  const [seederMemoryLimit, setSeederMemoryLimit] = useState("");
  const [isSeeding, setIsSeeding] = useState(false);
  const [seedResult, setSeedResult] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // Success view refinement states
  const [showSetupDetails, setShowSetupDetails] = useState(false);
  const [showSeederList, setShowSeederList] = useState(false);
  const [confirmReseed, setConfirmReseed] = useState(false);
  const [manualSeedSuccess, setManualSeedSuccess] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const logTerminalRef = useRef<HTMLDivElement | null>(null);
  const prevOpenRef = useRef(false);
  const importedProjectIdRef = useRef<string | null>(null);
  const fileSelection = useRef(0);

  // Reset state only when transitioning from closed to open
  useEffect(() => {
    if (open && !prevOpenRef.current) {
      setStage(initialStage ?? "select");
      setFile(null);
      setFileBuffer(null);
      setAnalysis(initialAnalysis ?? null);
      setMode("replace");
      setPersistVendor(true);
      setShowLogs(false);
      setUseSqliteForRemote(true);
      setError(null);
      setSteps(initialSteps ?? []);
      setCurrentStep(null);
      setOrchestrator(null);
      setRunSeeders(false);
      setSelectedSeeder("DatabaseSeeder");
      setSeederMemoryLimit("");
      setIsSeeding(false);
      setSeedResult(null);
      setIsDragging(false);
      setShowSetupDetails(false);
      setShowSeederList(false);
      setConfirmReseed(false);
      setManualSeedSuccess(false);
      importedProjectIdRef.current = null;
      if (initialFile) {
        handleFileChange(initialFile);
      } else if (!initialStage) {
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    }
    if (!open) ++fileSelection.current;
    prevOpenRef.current = open;
  }, [open, initialFile, initialStage, initialAnalysis, initialSteps]);

  // Handle external errors
  useEffect(() => {
    if (externalError) {
      setError(externalError);
    }
  }, [externalError]);

  // Auto-scroll logs
  useEffect(() => {
    if (!logTerminalRef.current) return;
    logTerminalRef.current.scrollTop = logTerminalRef.current.scrollHeight;
  }, [steps, showLogs]);

  // Handle file selection and analysis
  const handleFileChange = async (selectedFile: File | null) => {
    const selection = ++fileSelection.current;
    setFileBuffer(null);
    setAnalysis(null);
    if (!selectedFile) {
      setFile(null);
      setStage("select");
      return;
    }

    setFile(selectedFile);
    setStage("analyzing");
    setError(null);

    try {
      if (selectedFile.size > MAX_PROJECT_ARCHIVE_BYTES) {
        throw new Error("Project ZIP exceeds the 64 MiB download limit.");
      }
      const buffer = await selectedFile.arrayBuffer();
      const result = await analyzeZipArchive(buffer);
      if (selection !== fileSelection.current) return;
      setFileBuffer(buffer);
      setAnalysis(result);
      const shouldPreselectSeeders = Boolean(
        result.hasSeeders && !result.hasExistingDatabase && !result.isRemoteDatabase
      );
      setRunSeeders(shouldPreselectSeeders);
      if (result.availableSeeders && result.availableSeeders.length > 0) {
        setSelectedSeeder(result.availableSeeders[0]);
      } else {
        setSelectedSeeder("DatabaseSeeder");
      }
      setStage("ready");
    } catch (err: any) {
      if (selection !== fileSelection.current) return;
      setFile(null);
      console.error("[ImportZipModal] Analysis failed:", err);
      setError(`Failed to inspect ZIP file: ${err?.message || String(err)}`);
      setStage("select");
    }
  };

  // Perform "Import Only"
  const handleImportOnly = () => {
    if (!file) return;
    const handler = onImportOnly || onImport;
    if (handler) {
      handler(file, { mode, persistVendor });
    }
  };

  // Perform "Import & Set Up"
  const handleImportAndSetUp = async () => {
    if (!file) {
      inputRef.current?.click();
      return;
    }

    let activeApi = api;
    if (!activeApi) {
      try {
        const { getPlaygroundApi } = await import("../../php/client");
        activeApi = await getPlaygroundApi();
      } catch (err: any) {
        console.error("[ImportZipModal] getPlaygroundApi failed:", err);
        setError(`Playground runtime error: ${err?.message || String(err)}`);
        return;
      }
    }
    if (!activeApi) {
      setError("Playground runtime is not available.");
      return;
    }

    let buf = fileBuffer;
    if (!buf && file) {
      try {
        buf = await file.arrayBuffer();
        setFileBuffer(buf);
      } catch (err: any) {
        console.error("[ImportZipModal] Failed to read file buffer:", err);
        setError(`Failed to read ZIP file: ${err?.message || String(err)}`);
        return;
      }
    }

    let currentAnalysis = analysis;
    if (!currentAnalysis && buf) {
      try {
        setStage("analyzing");
        currentAnalysis = await analyzeZipArchive(buf);
        setAnalysis(currentAnalysis);
      } catch (err: any) {
        console.error("[ImportZipModal] Archive analysis failed:", err);
        setError(`Failed to inspect ZIP archive: ${err?.message || String(err)}`);
        setStage("select");
        return;
      }
    }

    if (!currentAnalysis || !buf) {
      setError("Please select a valid Laravel project ZIP archive.");
      setStage("select");
      return;
    }

    let importedProjectId: string | undefined;
    if (onPrepareImport) {
      try {
        const prep = await onPrepareImport(file);
        if (!prep) throw new Error("Could not establish ownership of the import workspace.");
        importedProjectId = prep.projectId;
      } catch (prepErr: any) {
        console.error("[ImportZipModal] onPrepareImport failed:", prepErr);
        setError(`Failed to initialize import workspace: ${prepErr?.message || String(prepErr)}`);
        setStage("failed");
        return;
      }
    } else if (activeApi.setCurrentProject) {
      try {
        const newId = generateProjectId();
        const snap = generateProjectSnapshotName(newId);
        const sess = crypto.randomUUID();
        await activeApi.setCurrentProject(newId, snap, sess);
        importedProjectId = newId;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStage("failed");
        return;
      }
    }

    importedProjectIdRef.current = importedProjectId || null;

    setError(null);
    setStage("running");

    const savedState = await getPersistedSetupState(activeApi).catch(() => null);

    const orch = new ProjectSetupOrchestrator({
      api: activeApi,
      nodeRuntime,
      analysis: currentAnalysis,
      fileBuffer: buf ?? undefined,
      importMode: mode,
      persistVendor,
      useSqliteForRemote,
      runSeeders,
      selectedSeeder,
      seederMemoryLimit: seederMemoryLimit || undefined,
      memoryRequirements: savedState?.memoryRequirements,
      onStepChange: (updatedSteps, activeStep) => {
        setSteps(updatedSteps);
        setCurrentStep(activeStep);
      },
    });

    setOrchestrator(orch);
    setSteps(orch.getSteps());

    try {
      const result = await orch.runAll();
      if (result.success) {
        await finishSetup(file, importedProjectId);
      } else {
        setStage("failed");
        setError(result.error || "Setup failed");
      }
    } catch (err: any) {
      console.error("[ImportZipModal] Orchestrator exception:", err);
      setStage("failed");
      setError(err?.message || "Setup failed with an unexpected error");
    }
  };

  async function finishSetup(selectedFile?: File, projectId?: string) {
    try {
      if (onPrepareImport && !projectId) throw new Error("Prepare the import workspace before finishing setup.");
      await onSetupComplete?.(selectedFile, projectId);
      setStage("completed");
      return true;
    } catch (error) {
      setStage("failed");
      setError(error instanceof Error ? error.message : String(error));
      return false;
    }
  }

  // Retry a failed step
  const handleRetry = async () => {
    if (!orchestrator) {
      await handleImportAndSetUp();
      return;
    }
    const failedStep = steps.find((s) => s.status === "failed");
    setError(null);
    setStage("running");
    if (!failedStep) {
      await finishSetup(file ?? undefined, importedProjectIdRef.current || undefined);
      return;
    }

    const result = await orchestrator.retryStep(failedStep.id);
    if (result.success) {
      await finishSetup(file ?? undefined, importedProjectIdRef.current || undefined);
    } else {
      setStage("failed");
      setError(result.error || "Step retry failed");
    }
  };

  // Retry database seeder with optional snapshot restoration
  const handleRetrySeeder = async (restoreSnapshot: boolean = true) => {
    if (!orchestrator) return;
    setError(null);
    setStage("running");

    if (restoreSnapshot) {
      await orchestrator.restoreSeedSnapshot().catch(() => {});
    }
    if (seederMemoryLimit) {
      orchestrator.setSeederMemoryLimit(seederMemoryLimit);
    }

    const result = await orchestrator.retryStep("database_seed");
    if (result.success) {
      await finishSetup(file ?? undefined, importedProjectIdRef.current || undefined);
    } else {
      setStage("failed");
      setError(result.error || "Seeder retry failed");
    }
  };

  // Skip a step and continue remaining setup
  const handleSkipStep = async (stepId: string) => {
    if (!orchestrator) return;
    setError(null);
    setStage("running");

    const result = await orchestrator.skipStep(stepId);
    if (result.success) {
      await finishSetup(file ?? undefined, importedProjectIdRef.current || undefined);
    } else {
      setStage("failed");
      setError(result.error || "Step skipped, but subsequent step failed");
    }
  };

  // Optional Seeder Execution
  const handleRunSeeders = async () => {
    if (!orchestrator) return;
    setIsSeeding(true);
    setSeedResult(null);
    try {
      const res = await orchestrator.runSeeders(selectedSeeder);
      if (res.exitCode === 0) {
        setSeedResult("Database seeders completed successfully.");
        setManualSeedSuccess(true);
        setSteps((prev) =>
          prev.map((s) =>
            s.id === "database_seed"
              ? { ...s, status: "completed" as const, error: undefined }
              : s
          )
        );
      } else {
        setSeedResult(`Seeding failed: ${res.stderr || res.stdout}`);
        setSteps((prev) =>
          prev.map((s) =>
            s.id === "database_seed"
              ? { ...s, status: "failed" as const, error: res.stderr || res.stdout }
              : s
          )
        );
      }
    } catch (err: any) {
      setSeedResult(`Seeding error: ${err?.message || String(err)}`);
      setSteps((prev) =>
        prev.map((s) =>
          s.id === "database_seed"
            ? { ...s, status: "failed" as const, error: err?.message || String(err) }
            : s
        )
      );
    } finally {
      setIsSeeding(false);
    }
  };

  // Aggregated logs across all steps
  const allLogs = useMemo(() => {
    const list: string[] = [];
    for (const s of steps) {
      if (s.logs && s.logs.length > 0) {
        list.push(`--- [${s.label}] ---`);
        list.push(...s.logs);
      }
    }
    return list;
  }, [steps]);

  const failedStep = steps.find((s) => s.status === "failed");
  const isMigrationFailure = failedStep?.id === "database_migrate";
  const isSeederFailure = failedStep?.id === "database_seed";
  const isComposerFailure = failedStep?.id === "composer_install";

  const composerDiagnosis = useMemo(() => {
    if (!isComposerFailure && failedStep?.id !== "composer_install") return null;
    const rawError = failedStep?.error || error;
    if (!rawError) return null;
    return diagnoseComposerError(rawError, "");
  }, [isComposerFailure, failedStep?.id, failedStep?.error, error]);

  const detectedDbLabel = useMemo(() => {
    if (!analysis) return "SQLite";
    const conn = (analysis.dbConnection || "").toLowerCase();
    if (conn === "mysql") return "MySQL";
    if (conn === "pgsql" || conn === "postgres") return "PostgreSQL";
    if (conn === "sqlite") return "SQLite";
    if (conn) return conn.charAt(0).toUpperCase() + conn.slice(1);
    return "SQLite";
  }, [analysis]);

  const completedStepCount = useMemo(() => {
    return steps.filter((s) => s.status === "completed").length;
  }, [steps]);

  const seedStep = steps.find((s) => s.id === "database_seed");
  const isSeedDone = manualSeedSuccess || seedStep?.status === "completed";
  const isSeedFailed = seedStep?.status === "failed";

  const successSummary = useMemo(() => {
    const comp = steps.some((s) => s.id === "composer_install" && s.status === "completed");
    const mig = steps.some((s) => s.id === "database_migrate" && s.status === "completed");
    if (comp && mig) {
      return "Files imported, dependencies installed, and setup completed successfully.";
    }
    if (comp) {
      return "Files imported and dependencies installed successfully.";
    }
    return "Files imported and setup completed successfully.";
  }, [steps]);

  if (!open) return null;

  return (
    <div
      data-testid="import-zip-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in duration-150"
      onMouseDown={() => {
        if (stage !== "running") onClose();
      }}
    >
      <div
        className="flex w-full max-w-[620px] flex-col overflow-hidden rounded-2xl bg-white text-slate-900 shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between px-6 pt-6 pb-2">
          <div>
            <ModalTitle as="h3">Import Laravel Project</ModalTitle>
            {stage !== "completed" && (
              <p className="text-xs text-slate-500 mt-1">
                {stage === "running"
                  ? "Setting up your Laravel project..."
                  : "Import a Laravel project ZIP and configure dependencies"}
              </p>
            )}
          </div>
          {stage !== "running" && (
            <button
              type="button"
              className="rounded p-1 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition"
              onClick={onClose}
              aria-label="Close"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>

        {/* Content Area */}
        <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* File Picker & Dropzone (Select or Ready stage) */}
          {(stage === "select" || stage === "analyzing" || stage === "ready") && (
            <div className="space-y-3">
              {/* Dropzone matching the screenshot with diagonal stripes and centered folder icon */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!isDragging) setIsDragging(true);
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragging(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragging(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setIsDragging(false);
                  const dropped = e.dataTransfer.files?.[0];
                  if (dropped) handleFileChange(dropped);
                }}
                onClick={() => {
                  if (stage !== "analyzing") {
                    inputRef.current?.click();
                  }
                }}
                className={`relative group cursor-pointer flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 transition-all duration-200 select-none ${
                  isDragging
                    ? "border-[#ff2d20] bg-red-50/40 shadow-inner scale-[0.99]"
                    : "border-slate-300/80 bg-slate-50/50 hover:border-red-400 hover:bg-red-50/20"
                }`}
                style={{
                  backgroundImage: isDragging
                    ? "repeating-linear-gradient(-45deg, rgba(254, 242, 242, 0.7), rgba(254, 242, 242, 0.7) 10px, rgba(255, 255, 255, 0.9) 10px, rgba(255, 255, 255, 0.9) 20px)"
                    : "repeating-linear-gradient(-45deg, rgba(248, 250, 252, 0.7), rgba(248, 250, 252, 0.7) 10px, rgba(255, 255, 255, 0.8) 10px, rgba(255, 255, 255, 0.8) 20px)",
                }}
              >
                <input
                  ref={inputRef}
                  type="file"
                  accept=".zip,application/zip"
                  className="hidden"
                  onChange={(e) => handleFileChange(e.target.files?.[0] ?? null)}
                  disabled={stage === "analyzing" || busy}
                />

                {/* Centered Heroicon Outline Folder Icon in white and red brand aesthetic */}
                <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white border border-slate-200/80 shadow-xs mb-3 text-slate-700 group-hover:border-red-200 group-hover:text-red-600 transition-all duration-200">
                  <svg
                    className="h-7 w-7 transition-transform duration-200 group-hover:scale-105"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  >
                    <path d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
                  </svg>
                </div>

                <div className="text-center">
                  <div className="text-sm font-bold text-slate-800">
                    Drag and drop Laravel project archive (.zip)
                  </div>
                </div>

                <button
                  type="button"
                  className="mt-4 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-slate-50 hover:border-slate-300 transition"
                  onClick={(e) => {
                    e.stopPropagation();
                    inputRef.current?.click();
                  }}
                >
                  Choose file
                </button>
              </div>

              {/* Attached File Row (exact match to screenshot's file row with paperclip, status badge, retry, close) */}
              {file && (
                <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-slate-50/80 px-4 py-3 transition shadow-xs">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="text-slate-400 shrink-0">
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m18.375 12.739-7.693 7.693a4.5 4.5 0 0 1-6.364-6.364l10.94-10.94A3 3 0 1 1 19.5 7.373L8.559 18.32a1.5 1.5 0 1 1-2.122-2.122l8.83-8.83" />
                      </svg>
                    </div>

                    <span className="font-semibold text-xs text-slate-900 truncate">
                      {file.name}
                    </span>

                    {stage === "analyzing" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-50 border border-red-200 px-2.5 py-0.5 text-[10px] font-semibold text-red-700 shrink-0">
                        <span className="h-2 w-2 animate-spin rounded-full border border-red-600 border-t-transparent" />
                        Analyzing...
                      </span>
                    ) : error && stage === "select" ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-red-100/80 border border-red-200 px-2.5 py-0.5 text-[10px] font-semibold text-red-700 shrink-0">
                        <svg className="h-3 w-3 text-red-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z" clipRule="evenodd" />
                        </svg>
                        Upload failed
                      </span>
                    ) : (
                      <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-700 shrink-0">
                        {Math.max(1, Math.round(file.size / 1024))} KB
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    {error && stage === "select" && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-red-600 transition"
                        onClick={() => handleFileChange(file)}
                      >
                        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                        </svg>
                        Retry
                      </button>
                    )}
                    <button
                      type="button"
                      className="rounded-full p-1 text-slate-400 hover:bg-slate-200 hover:text-slate-700 transition"
                      onClick={() => handleFileChange(null)}
                      title="Remove file"
                    >
                      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Ready Stage: Database & Advanced Options */}
          {stage === "ready" && analysis && file && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Database Section matching reference */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">Database</h3>
                  <div className="inline-flex items-center gap-1.5 rounded-full bg-slate-50 border border-slate-200/80 px-2.5 py-1 text-xs text-slate-700">
                    <svg className="h-4 w-4 text-emerald-500 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <circle cx="12" cy="12" r="10" />
                      <path strokeLinecap="round" strokeLinejoin="round" d="M12 16v-4m0-4h.01" />
                    </svg>
                    <span>{detectedDbLabel} detected in .env</span>
                  </div>
                </div>

                {/* Local SQLite Database Card */}
                <div className="rounded-xl border border-red-100 bg-red-50/30 p-3.5 flex items-start gap-3">
                  <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 border-[#ff2d20] bg-white">
                    <div className="h-2.5 w-2.5 rounded-full bg-[#ff2d20]" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-slate-900">
                      Use local SQLite database (recommended)
                    </div>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Creates database.sqlite and runs migrations.
                    </p>
                  </div>
                </div>

                {/* Database Seeding Option */}
                <div className="px-1 py-0.5">
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      id="runDatabaseSeeders"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#ff2d20] focus:ring-[#ff2d20] accent-[#ff2d20] cursor-pointer"
                      checked={runSeeders}
                      onChange={(e) => setRunSeeders(e.target.checked)}
                    />
                    <div className="min-w-0 flex-1">
                      <label htmlFor="runDatabaseSeeders" className="cursor-pointer select-none block">
                        <div className="text-sm font-semibold text-slate-900">
                          Run database seeders
                        </div>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Add the initial data your project needs.
                        </p>
                      </label>

                      {runSeeders && analysis.hasSeeders && analysis.availableSeeders.length > 1 && (
                        <div className="mt-2.5 flex items-center gap-2.5">
                          <span className="text-xs text-slate-500">Seeder:</span>
                          <select
                            value={selectedSeeder}
                            onChange={(e) => setSelectedSeeder(e.target.value)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-mono text-slate-800 focus:border-[#ff2d20] outline-none"
                          >
                            {analysis.availableSeeders.map((name) => (
                              <option key={name} value={name}>
                                {name}
                              </option>
                            ))}
                          </select>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Workspace Section matching reference */}
              <div className="space-y-3 pt-3 border-t border-slate-100">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Workspace</h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Choose how to handle existing files in your workspace.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Replace workspace Card */}
                  <div
                    role="radio"
                    aria-checked={mode === "replace"}
                    tabIndex={0}
                    onClick={() => setMode("replace")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setMode("replace");
                      }
                    }}
                    className={`rounded-xl p-3.5 flex items-start gap-3 cursor-pointer text-left transition select-none ${
                      mode === "replace"
                        ? "border border-red-200 bg-red-50/20"
                        : "border border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 bg-white transition ${
                        mode === "replace" ? "border-[#ff2d20]" : "border-slate-300"
                      }`}
                    >
                      {mode === "replace" && <div className="h-2.5 w-2.5 rounded-full bg-[#ff2d20]" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">
                        Replace workspace (Recommended)
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Clears current workspace before import.
                      </p>
                    </div>
                  </div>

                  {/* Merge files Card */}
                  <div
                    role="radio"
                    aria-checked={mode === "merge"}
                    tabIndex={0}
                    onClick={() => setMode("merge")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setMode("merge");
                      }
                    }}
                    className={`rounded-xl p-3.5 flex items-start gap-3 cursor-pointer text-left transition select-none ${
                      mode === "merge"
                        ? "border border-red-200 bg-red-50/20"
                        : "border border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50"
                    }`}
                  >
                    <div
                      className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 bg-white transition ${
                        mode === "merge" ? "border-[#ff2d20]" : "border-slate-300"
                      }`}
                    >
                      {mode === "merge" && <div className="h-2.5 w-2.5 rounded-full bg-[#ff2d20]" />}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">
                        Merge files
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Keeps non-overlapping existing files.
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Persistence Section matching reference */}
              <div className="space-y-2 pt-3 border-t border-slate-100">
                <h3 className="text-sm font-bold text-slate-900">Persistence</h3>
                <div className="px-1 py-0.5">
                  <label className="flex items-start gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      id="persistVendorDir"
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-[#ff2d20] focus:ring-[#ff2d20] accent-[#ff2d20] cursor-pointer"
                      checked={persistVendor}
                      onChange={(e) => setPersistVendor(e.target.checked)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-slate-900">
                        Persist vendor directory
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Stores vendor packages in IndexedDB for faster setup next time.
                      </p>
                    </div>
                  </label>
                </div>
              </div>
            </div>
          )}

          {/* Completed Success View */}
          {stage === "completed" && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Compact Success Summary */}
              <div className="flex items-start gap-3.5 py-1">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                  <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                  </svg>
                </div>
                <div>
                  <h3 className="text-[16px] font-semibold text-[#171717] leading-snug">
                    Your project is ready!
                  </h3>
                  <p className="text-[13px] text-[#6B6B6B] mt-1 leading-relaxed">
                    {successSummary}
                  </p>
                </div>
              </div>

              {/* Optional Database Seeders */}
              {analysis?.hasSeeders && (
                <div className="rounded-xl border border-[#E5E7EB] bg-white p-4 space-y-3">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <h4 className="text-[14px] font-semibold text-[#171717]">
                        {isSeedDone ? "Sample data loaded" : "Load sample data"}
                      </h4>
                      <p className="text-[13px] text-[#6B6B6B] mt-0.5">
                        {isSeedDone
                          ? "Optional database seeders completed successfully."
                          : "Optional database seeders"}
                      </p>
                    </div>

                    {!confirmReseed && (
                      <button
                        type="button"
                        disabled={isSeeding}
                        onClick={() => {
                          if (isSeedDone) {
                            setConfirmReseed(true);
                          } else {
                            handleRunSeeders();
                          }
                        }}
                        className="h-[34px] px-3 shrink-0 rounded-lg border border-[#E5E7EB] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F9FAFB] hover:border-[#D1D5DB] transition disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {isSeeding ? (
                          <>
                            <svg className="h-3 w-3 animate-spin text-[#171717]" viewBox="0 0 24 24" fill="none">
                              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                            </svg>
                            <span>Seeding…</span>
                          </>
                        ) : isSeedDone ? (
                          <span>Seed Again</span>
                        ) : isSeedFailed ? (
                          <span>Retry Seeders</span>
                        ) : (
                          <span>Run Seeders</span>
                        )}
                      </button>
                    )}
                  </div>

                  {/* Confirmation before re-running seeders to prevent data duplication/overwrites */}
                  {confirmReseed && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 space-y-2">
                      <p>
                        Seeders have already run. Running them again may duplicate records or overwrite data. Continue?
                      </p>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setConfirmReseed(false)}
                          className="h-[28px] px-2.5 rounded-md border border-amber-300 bg-white text-xs font-medium text-amber-900 hover:bg-amber-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isSeeding}
                          onClick={async () => {
                            setConfirmReseed(false);
                            await handleRunSeeders();
                          }}
                          className="h-[28px] px-2.5 rounded-md bg-[#EF3028] text-xs font-semibold text-white hover:bg-[#DC2626]"
                        >
                          Run Seeders
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Expandable available seeders */}
                  {analysis.availableSeeders && analysis.availableSeeders.length > 0 && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setShowSeederList(!showSeederList)}
                        className="text-xs text-[#6B6B6B] hover:text-[#171717] font-medium flex items-center gap-1 transition"
                      >
                        <svg
                          className={`h-3 w-3 transition-transform duration-150 ${showSeederList ? "rotate-90" : ""}`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
                        </svg>
                        <span>
                          {showSeederList
                            ? "Hide available seeders"
                            : `View available seeders (${analysis.availableSeeders.length})`}
                        </span>
                      </button>

                      {showSeederList && (
                        <div className="mt-2 pt-2 border-t border-[#F3F4F6] space-y-1.5">
                          <p className="text-[11px] text-[#6B6B6B]">Select seeder class:</p>
                          <div className="flex flex-wrap gap-1.5">
                            {analysis.availableSeeders.map((seeder) => (
                              <button
                                key={seeder}
                                type="button"
                                onClick={() => setSelectedSeeder(seeder)}
                                className={`text-xs px-2.5 py-1 rounded-md font-mono transition ${
                                  selectedSeeder === seeder
                                    ? "bg-[#171717] text-white"
                                    : "bg-[#F3F4F6] text-[#171717] hover:bg-[#E5E7EB]"
                                }`}
                              >
                                {seeder}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {seedResult && (
                    <div
                      className={`text-xs p-2.5 rounded-lg border ${
                        seedResult.includes("successfully")
                          ? "bg-emerald-50/70 border-emerald-200 text-emerald-800"
                          : "bg-red-50/70 border-red-200 text-red-700"
                      }`}
                    >
                      {seedResult}
                    </div>
                  )}
                </div>
              )}

              {/* Collapsed Setup Checklist Disclosure */}
              <div className="rounded-xl border border-[#E5E7EB] bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSetupDetails(!showSetupDetails)}
                  className="w-full flex items-center justify-between p-3.5 text-left hover:bg-[#F9FAFB] transition"
                  aria-expanded={showSetupDetails}
                >
                  <div className="flex items-center gap-2 text-[13px] text-[#171717] font-medium">
                    <div className="flex h-4 w-4 items-center justify-center rounded-full bg-emerald-100 text-emerald-600 shrink-0">
                      <svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                        <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                      </svg>
                    </div>
                    <span>{completedStepCount} setup steps completed</span>
                  </div>
                  <span className="text-xs text-[#6B6B6B] hover:text-[#171717] font-normal transition">
                    {showSetupDetails ? "Hide details" : "View details"}
                  </span>
                </button>

                {showSetupDetails && (
                  <div className="border-t border-[#E5E7EB] p-4 space-y-3">
                    <div className="divide-y divide-[#F3F4F6]">
                      {steps.map((step) => {
                        const isDone = step.status === "completed";
                        const isRunning = step.status === "running";
                        const isFailed = step.status === "failed";
                        const isSkipped = step.status === "skipped";
                        const displayLabel = getStepDisplayLabel(step, step.status);

                        return (
                          <div key={step.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                            <div className="flex items-center gap-3">
                              {isDone && (
                                <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                                  </svg>
                                </div>
                              )}
                              {isRunning && (
                                <div className="flex h-5 w-5 shrink-0 items-center justify-center">
                                  <span className="h-4 w-4 animate-spin rounded-full border-2 border-red-500 border-t-transparent" />
                                </div>
                              )}
                              {isFailed && (
                                <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                                  <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                </div>
                              )}
                              {isSkipped && (
                                <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                                  <span className="text-xs font-bold">–</span>
                                </div>
                              )}
                              {step.status === "pending" && (
                                <div className="h-5 w-5 shrink-0 rounded-full border-2 border-slate-300" />
                              )}

                              <div>
                                <span
                                  className={`text-xs font-semibold ${
                                    isDone
                                      ? "text-slate-800"
                                      : isRunning
                                      ? "text-red-600 font-bold"
                                      : isFailed
                                      ? "text-red-700"
                                      : isSkipped
                                      ? "text-slate-400 line-through"
                                      : "text-slate-500"
                                  }`}
                                >
                                  {displayLabel}
                                </span>
                                {step.description && isSkipped && (
                                  <p className="text-[11px] text-slate-400 mt-0.5 font-normal">{step.description}</p>
                                )}
                                {step.error && (
                                  <div className="mt-1 flex items-center gap-2">
                                    <p className="text-[11px] text-red-600 font-normal truncate max-w-sm">
                                      {step.id === "composer_install" && composerDiagnosis
                                        ? composerDiagnosis.title
                                        : step.error.split("\n")[0]}
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setShowLogs(true)}
                                      className="text-[11px] text-red-700 underline font-medium hover:text-red-900 shrink-0"
                                    >
                                      View Logs
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="text-[11px] font-mono text-slate-400 shrink-0">
                              {isDone && "Done"}
                              {isRunning && "Running…"}
                              {isFailed && "Failed"}
                              {isSkipped && "Skipped"}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    {/* Preserved Setup Log View inside expanded details */}
                    <div className="border-t border-[#F3F4F6] pt-3">
                      <button
                        type="button"
                        className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition"
                        onClick={() => setShowLogs(!showLogs)}
                      >
                        <svg
                          className={`h-3.5 w-3.5 transition-transform duration-150 ${showLogs ? "rotate-90" : ""}`}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
                        </svg>
                        {showLogs ? "Hide Setup Log" : "View Setup Log"}
                      </button>

                      {showLogs && (
                        <div
                          ref={logTerminalRef}
                          className="mt-2.5 h-44 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300 space-y-1 shadow-inner border border-slate-800"
                        >
                          {allLogs.length > 0 ? (
                            allLogs.map((line, idx) => (
                              <div
                                key={idx}
                                className={
                                  line.startsWith("---")
                                    ? "text-red-400 font-bold pt-1"
                                    : line.includes("[error]") || line.includes("Failed") || line.includes("failed")
                                    ? "text-red-300"
                                    : line.startsWith("$")
                                    ? "text-emerald-400 font-bold"
                                    : "text-slate-400"
                                }
                              >
                                {line}
                              </div>
                            ))
                          ) : (
                            <div className="text-slate-600">Waiting for output...</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Filament Guidance Helper */}
              {analysis?.isFilament && (
                <div className="rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] p-3.5 text-left">
                  <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[#171717]">
                    <span>Filament detected</span>
                  </div>
                  <p className="text-[13px] text-[#6B6B6B] mt-0.5 leading-relaxed">
                    Create an admin account using the Terminal if your project requires one:
                  </p>
                  <code className="mt-1.5 inline-block font-mono text-[11px] bg-white border border-[#E5E7EB] px-2 py-1 rounded-md text-[#171717]">
                    php artisan make:filament-user
                  </code>
                </div>
              )}
            </div>
          )}

          {/* Running or Failed Progress View */}
          {(stage === "running" || stage === "failed") && (
            <div className="space-y-4 animate-in fade-in duration-200">
              {/* Header Status Banner */}
              {stage === "failed" ? (
                isSeederFailure ? (
                  <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-red-900 space-y-2.5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 mt-0.5">
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </div>
                      <div className="space-y-1">
                        <h3 className="text-xs font-bold text-red-950">
                          {failedStep?.wasmCapacityExceeded
                            ? "Browser runtime memory unavailable"
                            : failedStep?.memoryLimitTooLow
                            ? "PHP memory limit too low"
                            : failedStep?.seederMemoryExhausted
                            ? "PHP ran out of memory"
                            : "Database seeding couldn't finish"}
                        </h3>
                        <p className="text-[11px] text-red-700 leading-relaxed">
                          {failedStep?.wasmCapacityExceeded
                            ? "The project needs more memory than the browser runtime can currently provide."
                            : failedStep?.memoryLimitTooLow
                            ? `The application requires a higher memory limit (${failedStep.recommendedMemoryLimit || "512M"}).`
                            : failedStep?.seederMemoryExhausted
                            ? "The seeder exceeded the available PHP memory limit."
                            : "The project has been imported, but its initial data could not be created."}
                        </p>
                      </div>
                    </div>

                    {!failedStep?.wasmCapacityExceeded && (failedStep?.memoryLimitTooLow || failedStep?.seederMemoryExhausted) && (
                      <div className="rounded-lg bg-amber-50 border border-amber-200/80 p-2.5 text-[11px] text-amber-950 space-y-1.5 ml-11">
                        <p className="text-amber-800">
                          Automatic recovery was attempted. You can select a higher memory limit before retrying:
                        </p>
                        <div className="flex items-center gap-2 pt-1">
                          <span className="font-medium text-amber-900">Memory limit:</span>
                          <select
                            value={seederMemoryLimit || failedStep.recommendedMemoryLimit || "512M"}
                            onChange={(e) => {
                              setSeederMemoryLimit(e.target.value);
                              orchestrator?.setSeederMemoryLimit(e.target.value);
                            }}
                            className="rounded-md border border-amber-300 bg-white px-2 py-0.5 text-xs font-mono font-medium text-slate-800"
                          >
                            <option value="512M">512M</option>
                            <option value="1024M">1024M</option>
                          </select>
                        </div>
                      </div>
                    )}

                    {failedStep?.databaseSnapshotCreated && (
                      <div className="text-[11px] text-slate-600 ml-11 bg-white/70 p-2 rounded-lg border border-red-100 leading-relaxed">
                        Notice: A database snapshot was saved before seeding. Retrying with snapshot restore prevents duplicate records if the seeder partially inserted rows.
                      </div>
                    )}
                  </div>
                ) : isMigrationFailure ? (
                  <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-red-900 flex items-start gap-3">
                    <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 mt-0.5">
                      <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-red-950">
                        {failedStep?.wasmCapacityExceeded
                          ? "Browser runtime memory unavailable"
                          : failedStep?.memoryLimitTooLow
                          ? "PHP memory limit too low"
                          : failedStep?.seederMemoryExhausted
                          ? "PHP ran out of memory"
                          : "Database migration failed"}
                      </h3>
                      <p className="text-[11px] text-red-700 mt-0.5 leading-relaxed">
                        {failedStep?.wasmCapacityExceeded
                          ? "The project needs more memory than the browser runtime can currently provide."
                          : failedStep?.memoryLimitTooLow
                          ? `Migrations require at least ${failedStep.recommendedMemoryLimit || "512M"} of memory.`
                          : "The application couldn't finish creating its database tables."}
                      </p>
                    </div>
                  </div>
                ) : isComposerFailure ? (
                  <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-red-900 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 mt-0.5">
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </div>
                      <div className="space-y-0.5">
                        <h3 className="text-xs font-bold text-red-950">
                          {composerDiagnosis?.title || "Composer installation failed"}
                        </h3>
                        <p className="text-[11px] text-red-700 leading-relaxed">
                          {composerDiagnosis?.description || "Dependencies could not be installed. Check project requirements or review output logs."}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="view-logs-header-button"
                      onClick={() => setShowLogs((prev) => !prev)}
                      className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50 transition shadow-xs"
                    >
                      {showLogs ? "Hide Logs" : "View Logs"}
                    </button>
                  </div>
                ) : (
                  <div className="rounded-xl border border-red-200 bg-red-50/80 p-4 text-red-900 flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 mt-0.5">
                        <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                        </svg>
                      </div>
                      <div>
                        <h3 className="text-xs font-bold text-red-950">Setup incomplete</h3>
                        <p className="text-[11px] text-red-700 mt-0.5 leading-relaxed">
                          {failedStep?.error ? failedStep.error.split("\n")[0].slice(0, 160) : (error ? error.split("\n")[0].slice(0, 160) : "An error occurred during project setup. You can retry the failed step or open the workspace manually.")}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="view-logs-header-button"
                      onClick={() => setShowLogs((prev) => !prev)}
                      className="shrink-0 rounded-md border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-50 transition shadow-xs"
                    >
                      {showLogs ? "Hide Logs" : "View Logs"}
                    </button>
                  </div>
                )
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-red-500 border-t-transparent shrink-0" />
                    <span className="text-xs font-medium text-slate-800">
                      {currentStep?.label ? `${currentStep.label}…` : "Setting up project…"}
                    </span>
                  </div>
                  {file && <span className="font-mono text-[11px] text-slate-500">{file.name}</span>}
                </div>
              )}

              {/* Steps Progress List */}
              <div className="rounded-xl border border-slate-200 bg-white p-4 divide-y divide-slate-100">
                {steps.map((step) => {
                  const isDone = step.status === "completed";
                  const isRunning = step.status === "running";
                  const isFailed = step.status === "failed";
                  const isSkipped = step.status === "skipped";
                  const displayLabel = getStepDisplayLabel(step, step.status);

                  return (
                    <div key={step.id} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        {isDone && (
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                              <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                            </svg>
                          </div>
                        )}
                        {isRunning && (
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center">
                            <span className="h-4 w-4 animate-spin rounded-full border-2 border-red-500 border-t-transparent" />
                          </div>
                        )}
                        {isFailed && (
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                            <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3">
                              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                            </svg>
                          </div>
                        )}
                        {isSkipped && (
                          <div className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                            <span className="text-xs font-bold">–</span>
                          </div>
                        )}
                        {step.status === "pending" && (
                          <div className="h-5 w-5 shrink-0 rounded-full border-2 border-slate-300" />
                        )}

                        <div>
                          <span
                            className={`text-xs font-semibold ${
                              isDone
                                ? "text-slate-800"
                                : isRunning
                                ? "text-red-600 font-bold"
                                : isFailed
                                ? "text-red-700"
                                : isSkipped
                                ? "text-slate-400 line-through"
                                : "text-slate-500"
                            }`}
                          >
                            {displayLabel}
                          </span>
                          {step.description && isSkipped && (
                            <p className="text-[11px] text-slate-400 mt-0.5 font-normal">{step.description}</p>
                          )}
                          {step.error && (
                            <div className="mt-1 flex items-center gap-2">
                              <p className="text-[11px] text-red-600 font-normal truncate max-w-sm">
                                {step.id === "composer_install" && composerDiagnosis
                                  ? composerDiagnosis.title
                                  : step.error.split("\n")[0]}
                              </p>
                              <button
                                type="button"
                                onClick={() => setShowLogs(true)}
                                className="text-[11px] text-red-700 underline font-medium hover:text-red-900 shrink-0"
                              >
                                View Logs
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="text-[11px] font-mono text-slate-400 shrink-0">
                        {isDone && "Done"}
                        {isRunning && "Running…"}
                        {isFailed && "Failed"}
                        {isSkipped && "Skipped"}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Logs Collapsible View */}
              <div className="border-t border-slate-100 pt-3">
                <button
                  type="button"
                  className="flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-800 transition"
                  onClick={() => setShowLogs(!showLogs)}
                >
                  <svg
                    className={`h-3.5 w-3.5 transition-transform duration-150 ${showLogs ? "rotate-90" : ""}`}
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
                  </svg>
                  {showLogs ? "Hide Setup Log" : "View Setup Log"}
                </button>

                {showLogs && (
                  <div
                    ref={logTerminalRef}
                    className="mt-2.5 h-44 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] text-slate-300 space-y-1 shadow-inner border border-slate-800"
                  >
                    {allLogs.length > 0 ? (
                      allLogs.map((line, idx) => (
                        <div
                          key={idx}
                          className={
                            line.startsWith("---")
                              ? "text-red-400 font-bold pt-1"
                              : line.includes("[error]") || line.includes("Failed") || line.includes("failed")
                              ? "text-red-300"
                              : line.startsWith("$")
                              ? "text-emerald-400 font-bold"
                              : "text-slate-400"
                          }
                        >
                          {line}
                        </div>
                      ))
                    ) : (
                      <div className="text-slate-600">Waiting for output...</div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Error Message */}
          {error && stage !== "failed" && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 font-medium">
              {error}
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5">
          {stage === "select" && (
            <>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="import-and-setup-button"
                className="rounded-lg bg-[#ff2d20] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition flex items-center gap-1.5"
                onClick={handleImportAndSetUp}
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
                </svg>
                Import & Set Up
              </button>
            </>
          )}

          {stage === "analyzing" && (
            <>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled
                className="rounded-lg border border-red-200 bg-red-50/70 px-5 py-2 text-xs font-semibold text-red-600 cursor-wait transition flex items-center gap-1.5"
              >
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-red-600 border-t-transparent" />
                <span>Analyzing...</span>
              </button>
            </>
          )}

          {stage === "ready" && (
            <>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="import-and-setup-button"
                className="rounded-lg bg-[#ff2d20] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition flex items-center gap-1.5"
                onClick={handleImportAndSetUp}
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75z" />
                </svg>
                Import & Set Up
              </button>
            </>
          )}

          {stage === "running" && (
            <button
              data-testid="cancel-setup-button"
              className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
              onClick={() => orchestrator?.cancel()}
            >
              Cancel Setup
            </button>
          )}

          {stage === "failed" && (
            <>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                onClick={() => setShowLogs(!showLogs)}
              >
                {showLogs ? "Hide Logs" : "View Logs"}
              </button>

              {isSeederFailure ? (
                <>
                  <button
                    type="button"
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                    onClick={() => handleSkipStep("database_seed")}
                  >
                    Skip Seeding
                  </button>
                  <button
                    type="button"
                    className="rounded-lg bg-[#ff2d20] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition"
                    onClick={() => handleRetrySeeder(Boolean(failedStep?.databaseSnapshotCreated))}
                  >
                    {failedStep?.databaseSnapshotCreated ? "Restore & Retry Seeding" : "Retry Seeding"}
                  </button>
                </>
              ) : (
                <>
                  {importedProjectIdRef.current && (
                    <button
                      type="button"
                      className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:border-slate-300 transition shadow-xs"
                      onClick={async () => {
                        if (file && await finishSetup(file, importedProjectIdRef.current || undefined)) onClose();
                      }}
                    >
                      Open Playground
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded-lg bg-[#ff2d20] px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#e02619] active:scale-[0.98] transition"
                    onClick={handleRetry}
                  >
                    {isMigrationFailure ? "Retry Migration" : orchestrator ? "Retry Step" : "Retry Import"}
                  </button>
                </>
              )}
            </>
          )}

          {stage === "completed" && (
            <button
              type="button"
              className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white shadow-sm hover:bg-[#DC2626] active:scale-[0.98] transition flex items-center gap-1.5"
              onClick={onClose}
            >
              <span>Open Playground</span>
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M13.5 4.5 21 12m0 0-7.5 7.5M21 12H3" />
              </svg>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
