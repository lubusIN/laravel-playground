import React, { useEffect, useMemo, useRef, useState } from "react";
import { PlaygroundBrand, ProductLogo, PoweredByPlayground } from "./Brand";
import { useBranding } from "../branding/BrandingContext";

export interface LogEntryItem {
  ts: string;
  level: string;
  message: string;
  data?: any;
}

export interface WorkspaceInitScreenProps {
  projectName: string;
  actionType: "new" | "continue" | "import" | "switch";
  bootStatus?: { phase: string; message: string; progress: number | null } | null;
  logs?: LogEntryItem[];
  error?: string | null;
  onRetry: () => void;
  onBackToWelcome: () => void;
  backButtonText?: string;
  customStages?: InitStage[];
  customProgressState?: ProgressState;
}

export type StageStatus = "pending" | "running" | "completed" | "failed";

export interface InitStage {
  id: string;
  label: string;
  status: StageStatus;
}

export interface ProgressState {
  label: string;
  pct: number | null;
  supportingDetail: string | null;
}

export function getWorkspaceInitHeading(actionType: "new" | "continue" | "import" | "switch"): string {
  switch (actionType) {
    case "switch":
      return "Switching project";
    case "continue":
      return "Opening your workspace";
    case "import":
      return "Setting up your project";
    case "new":
    default:
      return "Creating your project";
  }
}

export function getProjectSubtitle(
  projectName: string,
  actionType: "new" | "continue" | "import" | "switch"
): string {
  const name = projectName?.trim() || "Laravel";
  switch (actionType) {
    case "switch":
      return `${name} · Switching project`;
    case "continue":
      return `${name} · Saved project`;
    case "import":
      return `${name} · Imported project`;
    case "new":
    default:
      return `${name} · New project`;
  }
}

export function parseFileProgress(message: string): string | null {
  const match = message.match(/\((\d+)\/(\d+)\)/);
  if (!match) return null;
  const cur = parseInt(match[1], 10).toLocaleString();
  const tot = parseInt(match[2], 10).toLocaleString();
  return `${cur} of ${tot} files`;
}

export function computeProgressState(
  actionType: "new" | "continue" | "import" | "switch",
  bootStatus?: { phase: string; message: string; progress: number | null } | null
): ProgressState {
  const rawMessage = bootStatus?.message || "";
  const phase = bootStatus?.phase || "booting-runtime";

  // Check for file count format: (cur/tot)
  const fileMatch = rawMessage.match(/\((\d+)\/(\d+)\)/);
  let supportingDetail: string | null = null;
  let fileRatio: number | null = null;

  if (fileMatch) {
    const cur = parseInt(fileMatch[1], 10);
    const tot = parseInt(fileMatch[2], 10);
    supportingDetail = `${cur.toLocaleString()} of ${tot.toLocaleString()} files`;
    if (tot > 0) {
      fileRatio = cur / tot;
    }
  }

  // File ratio takes precedence for accurate progress during file restoration/unpacking
  let ratio: number | null = null;
  if (fileRatio !== null) {
    ratio = fileRatio;
  } else if (typeof bootStatus?.progress === "number") {
    ratio = bootStatus.progress;
  }

  let pct: number | null = null;
  if (ratio !== null) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const rounded = Math.round(clamped * 100);
    if (phase === "ready") {
      pct = 100;
    } else {
      // Do not display 100% until the work actually completes
      pct = Math.min(99, Math.max(0, rounded));
    }
  }

  // Context-aware progress label
  let label = "Initializing runtime";
  if (phase === "booting-runtime" || !phase) {
    label = actionType === "switch" ? "Loading project metadata" : "Initializing runtime";
  } else if (phase === "installing-rootfs") {
    label =
      actionType === "new"
        ? "Preparing Laravel files"
        : actionType === "continue"
          ? "Restoring project files"
          : actionType === "switch"
            ? "Restoring project files and database"
            : "Extracting project files";
  } else if (phase === "restoring-overlay") {
    label = actionType === "switch" ? "Restoring project files and database" : "Restoring project files";
  } else if (phase === "ready") {
    label = actionType === "switch" ? "Open workspace" : "Start preview";
    pct = 100;
  } else if (actionType === "switch") {
    label = "Restoring project files and database";
  } else if (actionType === "continue") {
    label = "Restoring project files";
  } else if (actionType === "new") {
    label = "Preparing Laravel files";
  } else if (actionType === "import") {
    label = "Extracting project files";
  }

  return {
    label,
    pct,
    supportingDetail
  };
}

export function getWorkspaceInitStages(
  actionType: "new" | "continue" | "import" | "switch",
  phase?: string,
  error?: string | null
): InitStage[] {
  const isError = Boolean(error);
  const isReady = phase === "ready";
  const isInstalling = phase === "installing-rootfs";
  const isRestoring = phase === "restoring-overlay";
  const isBooting = phase === "booting-runtime" || !phase;

  if (actionType === "switch") {
    return [
      {
        id: "metadata",
        label: "Load project metadata",
        status: isError && isBooting ? "failed" : isBooting ? "running" : "completed"
      },
      {
        id: "runtime",
        label: "Initialize or prepare PHP runtime when required",
        status: isBooting
          ? "pending"
          : isError && isInstalling
            ? "failed"
            : isInstalling
              ? "running"
              : "completed"
      },
      {
        id: "files",
        label: "Restore project files and database",
        status: isBooting || isInstalling
          ? "pending"
          : isError && isRestoring
            ? "failed"
            : isRestoring
              ? "running"
              : "completed"
      },
      {
        id: "dependencies",
        label: "Restore project-specific dependencies and frontend assets when required",
        status: isReady ? "completed" : "pending"
      },
      {
        id: "editor",
        label: "Prepare Editor and Preview",
        status: isReady ? "completed" : "pending"
      },
      {
        id: "workspace",
        label: "Open workspace",
        status: isReady ? "completed" : "pending"
      }
    ];
  }

  if (actionType === "new") {
    return [
      {
        id: "runtime",
        label: "Initialize runtime",
        status: isError && isBooting ? "failed" : isBooting ? "running" : "completed"
      },
      {
        id: "prepare",
        label: "Prepare Laravel files",
        status: isBooting
          ? "pending"
          : isError && isInstalling
            ? "failed"
            : isInstalling
              ? "running"
              : "completed"
      },
      {
        id: "preview",
        label: "Start preview",
        status: isReady ? "completed" : "pending"
      }
    ];
  }

  if (actionType === "import") {
    return [
      {
        id: "runtime",
        label: "Initialize runtime",
        status: isError && isBooting ? "failed" : isBooting ? "running" : "completed"
      },
      {
        id: "extract",
        label: "Extract project",
        status: isBooting
          ? "pending"
          : isError && (isRestoring || isInstalling)
            ? "failed"
            : isRestoring || isInstalling
              ? "running"
              : "completed"
      },
      {
        id: "preview",
        label: "Start preview",
        status: isReady ? "completed" : "pending"
      }
    ];
  }

  // Default: continue saved project
  return [
    {
      id: "runtime",
      label: "Initialize runtime",
      status: isError && isBooting ? "failed" : isBooting ? "running" : "completed"
    },
    {
      id: "restore",
      label: "Restore project",
      status: isBooting
        ? "pending"
        : isError && (isRestoring || isInstalling)
          ? "failed"
          : isRestoring || isInstalling
            ? "running"
            : "completed"
    },
    {
      id: "preview",
      label: "Start preview",
      status: isReady ? "completed" : "pending"
    }
  ];
}

export function WorkspaceInitScreen({
  projectName,
  actionType,
  bootStatus,
  logs = [],
  error = null,
  onRetry,
  onBackToWelcome,
  backButtonText,
  customStages,
  customProgressState
}: WorkspaceInitScreenProps) {
  const [showDetails, setShowDetails] = useState(false);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  // Auto-scroll logs when expanded
  useEffect(() => {
    if (showDetails && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs, showDetails]);

  const phase = bootStatus?.phase || "booting-runtime";

  const heading = useMemo(() => getWorkspaceInitHeading(actionType), [actionType]);
  const projectSubtitle = useMemo(
    () => getProjectSubtitle(projectName, actionType),
    [projectName, actionType]
  );
  const progressState = useMemo(
    () => customProgressState || computeProgressState(actionType, bootStatus),
    [customProgressState, actionType, bootStatus]
  );
  const stages = useMemo(
    () => customStages || getWorkspaceInitStages(actionType, phase, error),
    [customStages, actionType, phase, error]
  );

  const { branding } = useBranding();
  const failedStage = stages.find((s) => s.status === "failed");

  return (
    <div className="min-h-screen w-full bg-[#FAFAFA] text-[#171717] flex flex-col justify-center items-center py-12 px-6 select-none font-sans">
      <div className="w-full max-w-[460px] flex flex-col items-start text-left">
        {/* Branding: Dedicated Product Logo or Default Playground for Laravel */}
        {branding.isCustomShellBranded ? (
          <ProductLogo
            appName={branding.appName}
            logoUrl={branding.assets.logo}
            logoDarkUrl={branding.assets.logoDark}
            primaryColor={branding.primaryColor}
            primaryForeground={branding.primaryForeground}
            website={branding.website}
            size="default"
            className="mb-6"
          />
        ) : (
          <PlaygroundBrand
            className="w-fit mb-6"
          />
        )}

        {/* Heading: left-aligned, 24-26px, weight 600 */}
        <h1 className="text-[25px] font-semibold tracking-tight text-[#171717] leading-tight">
          {heading}
        </h1>

        {/* Project information: 14px, weight 400, muted gray */}
        <p className="mt-1.5 text-sm text-[#71717A] leading-normal">
          {projectSubtitle}
        </p>

        {/* Error Notification */}
        {error ? (
          <div className="w-full mt-7 rounded-xl border border-red-200 bg-red-50/80 p-4 text-left shadow-xs">
            <div className="text-sm font-semibold text-red-900">
              Workspace initialization failed
            </div>
            {failedStage ? (
              <div className="mt-1 text-xs text-red-700 font-medium">
                Failed at stage: <span className="font-semibold">{failedStage.label}</span>
              </div>
            ) : null}
            <p className="mt-1.5 text-xs text-red-700 leading-relaxed font-mono break-words">
              {error}
            </p>
            <div className="mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-[var(--brand-primary)] px-3.5 py-1.5 text-xs font-semibold text-[var(--brand-primary-foreground)] shadow-xs hover:opacity-90 transition cursor-pointer"
              >
                Retry
              </button>
              <button
                type="button"
                onClick={onBackToWelcome}
                className="rounded-lg border border-[#D6D6D6] bg-white px-3.5 py-1.5 text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition shadow-xs cursor-pointer"
              >
                {backButtonText || "Back to Welcome Screen"}
              </button>
            </div>
          </div>
        ) : (
          /* Normal Progress Section */
          <div className="w-full mt-7">
            {/* Progress Headline & Percentage */}
            <div className="flex items-center justify-between text-xs font-medium text-[#171717]">
              <span>{progressState.label}</span>
              {progressState.pct !== null ? (
                <span className="font-semibold tabular-nums text-[#171717]">
                  {progressState.pct}%
                </span>
              ) : (
                <span className="text-[11px] text-[#71717A] italic">Working…</span>
              )}
            </div>

            {/* Progress Bar (Percentage & bar width are 100% in sync) */}
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5E5E5]">
              {progressState.pct !== null ? (
                <div
                  className="h-full bg-[var(--brand-primary)] transition-all duration-200 rounded-full"
                  style={{ width: `${progressState.pct}%` }}
                />
              ) : (
                <div className="h-full w-2/5 bg-[var(--brand-primary)] rounded-full animate-pulse" />
              )}
            </div>

            {/* Supporting Detail beneath progress bar (8px gap) */}
            {progressState.supportingDetail ? (
              <div className="mt-2 text-left text-xs text-[#71717A] tabular-nums">
                {progressState.supportingDetail}
              </div>
            ) : null}
          </div>
        )}

        {/* Setup Stages: Lightweight list, no outer card border, compact 14px row gap */}
        <div className="w-full mt-7 space-y-3.5">
          {stages.map((stage) => (
            <div key={stage.id} className="flex items-center gap-3">
              <span className="shrink-0 flex items-center justify-center w-4 h-4">
                {stage.status === "completed" && (
                  <svg
                    className="h-4 w-4 text-[#171717]"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                  >
                    <path
                      fillRule="evenodd"
                      d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                      clipRule="evenodd"
                    />
                  </svg>
                )}
                {stage.status === "running" && (
                  <svg
                    className="h-3.5 w-3.5 animate-spin text-[var(--brand-primary)]"
                    viewBox="0 0 24 24"
                    fill="none"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="3"
                    />
                    <path
                      className="opacity-80"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
                    />
                  </svg>
                )}
                {stage.status === "pending" && (
                  <div className="h-3.5 w-3.5 rounded-full border border-[#D4D4D8]" />
                )}
                {stage.status === "failed" && (
                  <span className="text-xs text-red-600 font-bold leading-none">✕</span>
                )}
              </span>

              <span
                className={`text-sm ${
                  stage.status === "completed"
                    ? "text-[#171717] font-normal"
                    : stage.status === "running"
                      ? "text-[#171717] font-medium"
                      : stage.status === "failed"
                        ? "text-red-600 font-medium"
                        : "text-[#A1A1AA] font-normal"
                }`}
              >
                {stage.label}
              </span>
            </div>
          ))}
        </div>

        {/* View Setup Details: Left-aligned, small gray text, compact chevron */}
        <div className="w-full mt-5">
          <button
            type="button"
            onClick={() => setShowDetails((prev) => !prev)}
            className="text-xs text-[#71717A] hover:text-[#171717] transition inline-flex items-center gap-1.5 cursor-pointer"
          >
            <span>{showDetails ? "Hide setup details" : "View setup details"}</span>
            <svg
              className={`h-3 w-3 transition-transform duration-150 ${showDetails ? "rotate-180" : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
            </svg>
          </button>

          {showDetails ? (
            <div
              ref={logContainerRef}
              className="mt-3 rounded-xl border border-[#262626] bg-[#171717] p-3 text-left shadow-xs max-h-44 overflow-y-auto text-[11px] font-mono text-neutral-300 space-y-1 animate-in fade-in duration-100"
            >
              {logs.length > 0 ? (
                logs.map((log, idx) => (
                  <div key={idx} className="leading-relaxed break-words">
                    <span className="text-neutral-500">
                      [{log.ts ? log.ts.slice(11, 19) : "…"}]
                    </span>{" "}
                    <span
                      className={
                        log.level === "error"
                          ? "text-red-400"
                          : log.level === "warn"
                            ? "text-yellow-400"
                            : "text-neutral-200"
                      }
                    >
                      {log.message}
                    </span>
                  </div>
                ))
              ) : (
                <div className="text-neutral-500 italic">No events logged yet…</div>
              )}
            </div>
          ) : null}
        </div>
        {branding.showPoweredBy ? (
          <div className="w-full flex justify-center mt-6">
            <PoweredByPlayground />
          </div>
        ) : null}
      </div>
    </div>
  );
}
