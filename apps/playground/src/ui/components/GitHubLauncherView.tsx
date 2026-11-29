import React, { useEffect, useRef, useState } from "react";
import { PlaygroundBrand, Logo, ProductLogo, PoweredByPlayground } from "./Brand";
import { useBranding } from "../branding/BrandingContext";

export interface GitHubLauncherStage {
  id: string;
  label: string;
  status: "pending" | "running" | "completed" | "failed" | "skipped";
  detail?: string;
}

export interface GitHubLauncherViewProps {
  owner: string;
  repo: string;
  projectName?: string;
  refName?: string;
  commitSha?: string;
  targetPath?: string;
  isReturningVisit?: boolean;
  dedicatedMode?: boolean;
  brandingResolving?: boolean;
  stages: GitHubLauncherStage[];
  currentStepMessage?: string;
  progressPct?: number | null;
  error?: string | null;
  logs: string[];
  onRetry: () => void;
  onUseSource?: () => void;
  onBackToPlayground: () => void;
}

/**
 * Format raw repository or project name into a human-readable title.
 * Example: "gymie" -> "Gymie", "laravel-starter" -> "Laravel Starter".
 */
export function formatReadableProjectName(projectName?: string, repo?: string): string {
  const candidate = (projectName || repo || "").trim();
  if (!candidate) return "Project";

  // If candidate includes an owner/repo slash, extract repo part
  const baseName = candidate.includes("/") ? candidate.split("/").pop() || candidate : candidate;

  // Split on dashes, underscores, and dots, capitalize each word
  const words = baseName
    .replace(/[-_.]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

  const formatted = words.join(" ");

  if (formatted.toLowerCase() === "gymie") return "Gymie";
  if (formatted.toLowerCase() === "laravel") return "Laravel";

  return formatted || "Project";
}

/**
 * Format elapsed seconds as "Elapsed MM:SS".
 * Example: 11 -> "Elapsed 00:11", 75 -> "Elapsed 01:15".
 */
export function formatElapsedTimer(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  const mm = m < 10 ? `0${m}` : `${m}`;
  const ss = s < 10 ? `0${s}` : `${s}`;
  return `Elapsed ${mm}:${ss}`;
}

/**
 * Maps internal launcher stage IDs to approachable, non-technical labels
 * for dedicated product demo deployments while keeping stage mapping honest.
 */
export function getDedicatedStageLabel(stage: GitHubLauncherStage, appName: string): string {
  switch (stage.id) {
    case "download":
      return "Download application";
    case "import_files":
      return "Prepare application files";
    case "dependencies":
      return "Set up application";
    case "configure":
      return "Prepare demo data";
    case "assets":
      return "Finalize setup";
    case "preview":
      return `Launch ${appName || "Application"}`;
    default:
      return stage.label;
  }
}

/**
 * Translates technical setup step messages into concise, non-technical status copy
 * for the primary dedicated launcher UI; detailed tool logs remain in Technical details.
 */
export function getDedicatedStepSubtext(
  stageId: string | undefined,
  rawMessage: string | undefined,
  appName: string,
  isReturningVisit: boolean
): string {
  const msg = (rawMessage || "").toLowerCase();

  if (isReturningVisit) {
    if (msg.includes("resolving") || msg.includes("branding") || msg.includes("initializing runtime")) {
      return "Preparing your environment…";
    }
    if (msg.includes("opening") || msg.includes("preview") || stageId === "preview") {
      return `Starting ${appName || "application"}…`;
    }
    return "Restoring your session…";
  }

  switch (stageId) {
    case "download":
      if (msg.includes("branding")) return "Loading product experience…";
      if (msg.includes("initializing runtime")) return "Starting environment…";
      if (msg.includes("resolving")) return "Connecting to application source…";
      return "Downloading application files…";
    case "import_files":
      if (msg.includes("analyzing")) return "Inspecting application requirements…";
      return "Preparing application files…";
    case "dependencies":
      if (msg.includes("environment") || msg.includes(".env")) return "Configuring application settings…";
      if (msg.includes("sqlite") || msg.includes("database")) return "Setting up application storage…";
      return "Installing core components…";
    case "configure":
      if (msg.includes("migration") || msg.includes("migrate")) return "Preparing application structure…";
      return "Setting up sample demo data…";
    case "assets":
      if (msg.includes("npm")) return "Preparing interface dependencies…";
      if (msg.includes("build") || msg.includes("vite") || msg.includes("filament") || msg.includes("symlink")) {
        return "Building user interface…";
      }
      return "Finalizing configuration…";
    case "preview":
      if (msg.includes("snapshot")) return "Finalizing demo workspace…";
      return `Starting ${appName || "application"}…`;
    default:
      return "Preparing demo…";
  }
}

export function GitHubLauncherView({
  owner,
  repo,
  projectName,
  refName,
  commitSha,
  targetPath,
  isReturningVisit = false,
  dedicatedMode = false,
  brandingResolving = false,
  stages,
  currentStepMessage,
  progressPct = null,
  error = null,
  logs = [],
  onRetry,
  onUseSource,
  onBackToPlayground,
}: GitHubLauncherViewProps) {
  const { branding, resolving: contextResolving } = useBranding();
  const isResolvingBranding = brandingResolving || contextResolving;
  const [showTechnicalDetails, setShowTechnicalDetails] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  // Track real elapsed time while setup is running
  useEffect(() => {
    if (error) return;
    const timer = setInterval(() => {
      setElapsedSeconds((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [error]);

  // Auto-scroll logs when expanded
  useEffect(() => {
    if (showTechnicalDetails && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [showTechnicalDetails, logs.length]);

  const activeStage = stages.find((s) => s.status === "running") || stages.find((s) => s.status === "failed");
  const failedStage = stages.find((s) => s.status === "failed");

  const displayProjectName = branding.isCustomShellBranded
    ? branding.appName
    : formatReadableProjectName(
        projectName || (branding.source === "project" ? branding.appName : undefined),
        repo
      );
  const projectBadgeLogo =
    !branding.isCustomShellBranded && branding.source === "project" ? branding.assets.logo : undefined;
  const hasMeasurableProgress =
    typeof progressPct === "number" && !Number.isNaN(progressPct) && progressPct >= 0 && progressPct <= 100;
  const elapsedText = formatElapsedTimer(elapsedSeconds);

  const getStageLabel = (stage: GitHubLauncherStage) =>
    dedicatedMode ? getDedicatedStageLabel(stage, displayProjectName) : stage.label;

  const activeDedicatedSubtext = getDedicatedStepSubtext(
    activeStage?.id,
    currentStepMessage,
    displayProjectName,
    isReturningVisit
  );

  const statusAnnouncement = error
    ? "Setup encountered an error."
    : dedicatedMode
    ? `Getting your demo ready. ${activeDedicatedSubtext} ${elapsedText}.`
    : isReturningVisit
    ? `Opening ${displayProjectName}. Restoring your saved project. ${elapsedText}.`
    : `${currentStepMessage || activeStage?.label || "Preparing workspace"}. ${elapsedText}.`;

  const renderTechnicalDetailsSection = (heightClass: string, emptyText: string) => (
    <div className="mt-5 border-t border-zinc-100 pt-3.5">
      <button
        type="button"
        onClick={() => setShowTechnicalDetails(!showTechnicalDetails)}
        aria-expanded={showTechnicalDetails}
        className="flex w-full items-center justify-between text-xs text-zinc-500 hover:text-zinc-800 transition font-medium cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <svg
            className={`w-3.5 h-3.5 transition-transform text-zinc-400 ${showTechnicalDetails ? "rotate-90" : ""}`}
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path
              fillRule="evenodd"
              d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
              clipRule="evenodd"
            />
          </svg>
          Technical details
        </span>
        {!dedicatedMode ? (
          <span className="text-[11px] text-zinc-400 tabular-nums">
            {logs.length > 0 ? `${logs.length} ${logs.length === 1 ? "log" : "logs"}` : "Details"}
          </span>
        ) : null}
      </button>

      {showTechnicalDetails && (
        <div className="mt-3 space-y-2.5 text-left">
          {/* Technical Metadata */}
          <div className="grid grid-cols-2 gap-2 text-[11px] bg-zinc-50 border border-zinc-100 rounded-lg p-2.5">
            {dedicatedMode ? (
              <>
                <div>
                  <span className="text-[10px] uppercase font-semibold text-zinc-400 tracking-wider block">
                    Repository
                  </span>
                  <span className="font-mono text-zinc-700 break-all select-all">
                    {owner}/{repo}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-semibold text-zinc-400 tracking-wider block">
                    Branch / Ref
                  </span>
                  <span className="font-mono text-zinc-700 break-all select-all">
                    {refName || "default"}
                  </span>
                </div>
              </>
            ) : null}
            <div>
              <span className="text-[10px] uppercase font-semibold text-zinc-400 tracking-wider block">
                Commit SHA
              </span>
              <span className="font-mono text-zinc-700 break-all select-all">
                {commitSha ? commitSha : "Latest commit"}
              </span>
            </div>
            <div>
              <span className="text-[10px] uppercase font-semibold text-zinc-400 tracking-wider block">
                Requested Preview
              </span>
              <span className="font-mono text-zinc-700 select-all">
                {targetPath || "/"}
              </span>
            </div>
          </div>

          {/* Logs container */}
          <div
            ref={logContainerRef}
            className={`${heightClass} w-full overflow-y-auto rounded-lg bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-300 border border-zinc-800 shadow-inner select-text`}
          >
            {logs.length === 0 ? (
              <div className="text-zinc-500 italic">{emptyText}</div>
            ) : (
              logs.map((log, i) => (
                <div key={i} className="leading-relaxed whitespace-pre-wrap break-all">
                  {log}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );

  // Neutral initial loading screen while dedicated deployment resolves branding (avoids flashing Playground logo)
  if (dedicatedMode && isResolvingBranding && !error) {
    return (
      <div
        data-testid="github-launcher-view"
        data-screen="github-launcher"
        data-branding-state="resolving"
        className="min-h-screen bg-white flex flex-col items-center justify-center p-4 text-zinc-900"
      >
        <div role="status" aria-live="polite" className="sr-only">
          Getting your demo ready
        </div>
        <div className="w-full max-w-[520px] rounded-xl border border-zinc-200 bg-white p-6 sm:p-7 shadow-xs text-center">
          <div className="flex justify-center mb-5">
            <div className="h-10 w-10 rounded-lg bg-zinc-100 animate-pulse" aria-hidden="true" />
          </div>
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-zinc-900">
            Getting your demo ready
          </h1>
          <p className="mt-1.5 text-xs text-zinc-500">
            Getting things ready for you…
          </p>
          <div className="mt-5 h-1 w-full overflow-hidden rounded-full bg-zinc-100">
            <div className="h-full w-1/3 bg-zinc-400 rounded-full animate-pulse" />
          </div>
        </div>
        <div className="mt-4">
          <PoweredByPlayground />
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // LAYOUT 1: CACHED PROJECT RESTORATION (Separate compact layout)
  // ---------------------------------------------------------------------------
  if (isReturningVisit) {
    return (
      <div
        data-testid="github-launcher-view"
        data-screen="github-launcher"
        className="min-h-screen bg-white flex flex-col items-center justify-center p-4 selection:bg-[var(--brand-primary)] selection:text-[var(--brand-primary-foreground)] text-zinc-900"
      >
        {/* Accessible live status announcement */}
        <div role="status" aria-live="polite" className="sr-only">
          {statusAnnouncement}
        </div>

        <div
          className={`w-full ${
            dedicatedMode ? "max-w-[520px]" : "max-w-[460px]"
          } rounded-xl border border-zinc-200 bg-white p-6 sm:p-7 shadow-xs text-center transition-all`}
        >
          {/* Centered Branding */}
          <div className={`flex justify-center ${dedicatedMode ? "mb-5" : "mb-10"}`}>
            {dedicatedMode || branding.isCustomShellBranded ? (
              <ProductLogo
                appName={branding.appName || displayProjectName}
                logoUrl={branding.assets.logo}
                logoDarkUrl={branding.assets.logoDark}
                primaryColor={branding.primaryColor}
                primaryForeground={branding.primaryForeground}
                website={branding.website}
                size="large"
                iconOnly={dedicatedMode}
              />
            ) : (
              <>
                <div className="sm:hidden">
                  <Logo size="default" />
                </div>
                <div className="hidden sm:inline-flex">
                  <Logo size="large" />
                </div>
              </>
            )}
          </div>

          {/* Heading */}
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-zinc-900">
            {dedicatedMode ? "Getting your demo ready" : `Opening ${displayProjectName}`}
          </h1>

          {/* Description (Dedicated) or Repository + Branch (Standard) */}
          {dedicatedMode ? (
            <p className="mt-1.5 text-xs text-zinc-500">
              Getting things ready for you…
            </p>
          ) : (
            <div className="mt-1 flex items-center justify-center gap-1.5 text-xs text-zinc-500">
              {projectBadgeLogo ? (
                <img
                  src={projectBadgeLogo}
                  alt={displayProjectName}
                  className="h-4 w-4 rounded-sm object-contain shrink-0"
                />
              ) : null}
              <span className="font-medium text-zinc-700">{owner}/{repo}</span>
              {refName ? (
                <>
                  <span className="text-zinc-300">•</span>
                  <span className="font-mono text-zinc-600 bg-zinc-100 rounded px-1.5 py-0.5 text-[11px]">
                    {refName}
                  </span>
                </>
              ) : null}
            </div>
          )}

          {/* Error Section */}
          {error ? (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50/80 p-3.5 text-left">
              <div className="flex items-start gap-2.5">
                <svg className="w-4 h-4 text-[#EF3028] shrink-0 mt-0.5" viewBox="0 0 20 20" fill="currentColor">
                  <path
                    fillRule="evenodd"
                    d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
                    clipRule="evenodd"
                  />
                </svg>
                <div className="flex-1 min-w-0">
                  <h2 className="text-xs font-semibold text-red-900">Restoration issue</h2>
                  <p className="mt-1 text-xs text-red-800 font-mono bg-white/70 p-2 rounded border border-red-100 break-words">
                    {error}
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onRetry}
                      className="rounded-md bg-[var(--brand-primary)] px-3 py-1.5 text-xs font-medium text-[var(--brand-primary-foreground)] shadow-xs hover:opacity-90 transition cursor-pointer"
                    >
                      Retry
                    </button>
                    {!dedicatedMode ? (
                      <button
                        type="button"
                        onClick={onBackToPlayground}
                        className="rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition shadow-xs cursor-pointer"
                      >
                        Open Playground
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Single restoration status block: One status message, one progress indicator, one elapsed timer */
            <div className="mt-5 space-y-2.5 text-left">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-zinc-700 truncate pr-2">
                  {dedicatedMode
                    ? activeDedicatedSubtext
                    : currentStepMessage || "Restoring your saved project..."}
                </span>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums shrink-0">
                  {elapsedText}
                </span>
              </div>

              {/* One progress indicator */}
              {hasMeasurableProgress ? (
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                  <div
                    className="h-full bg-[var(--brand-primary)] transition-all duration-200 rounded-full"
                    style={{ width: `${Math.min(Math.max(progressPct!, 0), 100)}%` }}
                  />
                </div>
              ) : (
                <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100">
                  <div className="h-full w-2/5 bg-[var(--brand-primary)] rounded-full animate-pulse" />
                </div>
              )}
            </div>
          )}

          {/* Collapsible Technical Details */}
          {renderTechnicalDetailsSection("h-36", "Waiting for output…")}
        </div>

        {branding.showPoweredBy || dedicatedMode ? (
          <div className="mt-4">
            <PoweredByPlayground />
          </div>
        ) : null}
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // LAYOUT 2: FIRST-TIME INSTALLATION (Unified progress checklist)
  // ---------------------------------------------------------------------------
  return (
    <div
      data-testid="github-launcher-view"
      data-screen="github-launcher"
      className="min-h-screen bg-white flex flex-col items-center justify-center p-4 selection:bg-[var(--brand-primary)] selection:text-[var(--brand-primary-foreground)] text-zinc-900"
    >
      {/* Accessible live status announcement */}
      <div role="status" aria-live="polite" className="sr-only">
        {statusAnnouncement}
      </div>

      {/* Main Card (~520px in dedicated mode, ~580px in standard mode) */}
      <div
        className={`w-full ${
          dedicatedMode ? "max-w-[520px]" : "max-w-[580px]"
        } rounded-xl border border-zinc-200 bg-white p-6 sm:p-7 shadow-xs text-left transition-all`}
      >
        {/* Header: Centered logo/heading/intro in dedicated mode; left-aligned in standard mode */}
        <div className={dedicatedMode ? "text-center" : "text-left"}>
          <div className={dedicatedMode ? "flex justify-center" : "flex items-center justify-between gap-3"}>
            {dedicatedMode || branding.isCustomShellBranded ? (
              <ProductLogo
                appName={branding.appName || displayProjectName}
                logoUrl={branding.assets.logo}
                logoDarkUrl={branding.assets.logoDark}
                primaryColor={branding.primaryColor}
                primaryForeground={branding.primaryForeground}
                website={branding.website}
                size={dedicatedMode ? "large" : "default"}
                iconOnly={dedicatedMode}
              />
            ) : (
              <Logo size="default" />
            )}
          </div>

          <h1 className={`${dedicatedMode ? "mt-5" : "mt-3.5"} text-lg sm:text-xl font-semibold tracking-tight text-zinc-900`}>
            {dedicatedMode ? "Getting your demo ready" : `Getting ${displayProjectName} ready`}
          </h1>

          {/* Repository name and branch (standard mode only) */}
          {!dedicatedMode ? (
            <div className="mt-1 flex items-center gap-1.5 text-xs text-zinc-500">
              {projectBadgeLogo ? (
                <img
                  src={projectBadgeLogo}
                  alt={displayProjectName}
                  className="h-4 w-4 rounded-sm object-contain shrink-0"
                />
              ) : null}
              <span className="font-medium text-zinc-700">{owner}/{repo}</span>
              {refName ? (
                <>
                  <span className="text-zinc-300">•</span>
                  <span className="font-mono text-zinc-600 bg-zinc-100 rounded px-1.5 py-0.5 text-[11px]">
                    {refName}
                  </span>
                </>
              ) : null}
            </div>
          ) : null}

          {/* Short first-time setup explanation */}
          <p className={`${dedicatedMode ? "mt-1.5" : "mt-2"} text-xs text-zinc-500 leading-relaxed`}>
            {dedicatedMode
              ? "This may take a few minutes on your first visit."
              : "The first setup may take a few minutes. Your project will be saved in this browser."}
          </p>
        </div>

        {/* Error Section */}
        {error ? (
          <div className="mt-5 rounded-lg border border-red-200 bg-red-50/80 p-4 text-left">
            <div className="flex items-start gap-2.5">
              <svg className="w-4 h-4 text-[#EF3028] shrink-0 mt-0.5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
                  clipRule="evenodd"
                />
              </svg>
              <div className="flex-1 min-w-0">
                <h2 className="text-xs font-semibold text-red-900">Setup failed</h2>
                {failedStage && (
                  <p className="text-[11px] text-red-700 mt-0.5">
                    Stage: <span className="font-medium">{getStageLabel(failedStage)}</span>
                  </p>
                )}
                <p className="mt-1.5 text-xs text-red-800 font-mono bg-white/70 p-2 rounded border border-red-100 break-words">
                  {error}
                </p>
                <div className="mt-3 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="rounded-md bg-[var(--brand-primary)] px-3 py-1.5 text-xs font-medium text-[var(--brand-primary-foreground)] shadow-xs hover:opacity-90 transition cursor-pointer"
                  >
                    Retry Setup
                  </button>
                  {!dedicatedMode ? (
                    <button
                      type="button"
                      onClick={onBackToPlayground}
                      className="rounded-md border border-zinc-200 bg-white px-3 py-1.5 text-xs font-medium text-zinc-700 hover:bg-zinc-50 transition shadow-xs cursor-pointer"
                    >
                      Open Playground
                    </button>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {/* ONE unified progress checklist (left-aligned) */}
        <div className="mt-5 border-t border-zinc-100 pt-4">
          <ol className="space-y-1.5 text-xs text-left" aria-label="Setup stages">
            {stages.map((stage) => {
              const isRunning = stage.status === "running";
              const isCompleted = stage.status === "completed";
              const isFailed = stage.status === "failed";
              const isSkipped = stage.status === "skipped";
              const stageLabel = getStageLabel(stage);

              // Suppress transient running strings (like "Analyzing...") on completed steps
              const isTransientDetail = stage.detail && (stage.detail.endsWith("...") || stage.detail === "Analyzing...");
              const displayDetail =
                !dedicatedMode && !(isCompleted && isTransientDetail) ? stage.detail : null;

              // -----------------------------------------------------------------
              // Running stage
              // -----------------------------------------------------------------
              if (isRunning) {
                const subtext = dedicatedMode
                  ? getDedicatedStepSubtext(stage.id, currentStepMessage, displayProjectName, false)
                  : currentStepMessage || stage.detail || "Working…";

                return (
                  <li
                    key={stage.id}
                    className="rounded-lg bg-zinc-50 border border-zinc-200/80 p-3 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="shrink-0 flex items-center justify-center w-4 h-4">
                          <svg className="h-3.5 w-3.5 animate-spin text-[var(--brand-primary)]" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                            <path
                              className="opacity-90"
                              fill="currentColor"
                              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                            />
                          </svg>
                        </span>
                        <span className="font-semibold text-zinc-900 truncate">
                          {stageLabel}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {hasMeasurableProgress ? (
                          <span className="font-mono text-[11px] font-semibold tabular-nums text-zinc-700">
                            {Math.round(progressPct!)}%
                          </span>
                        ) : null}
                        <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                          {elapsedText}
                        </span>
                      </div>
                    </div>

                    {/* Current operation underneath */}
                    <div className="mt-1.5 pl-[26px] text-[11px] text-zinc-600 truncate">
                      {subtext}
                    </div>

                    {/* Progress indicator inside this stage */}
                    <div className="mt-2 pl-[26px]">
                      {hasMeasurableProgress ? (
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-200/80">
                          <div
                            className="h-full bg-[var(--brand-primary)] transition-all duration-200 rounded-full"
                            style={{ width: `${Math.min(Math.max(progressPct!, 0), 100)}%` }}
                          />
                        </div>
                      ) : (
                        <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-200/80">
                          <div className="h-full w-2/5 bg-[var(--brand-primary)] rounded-full animate-pulse" />
                        </div>
                      )}
                    </div>
                  </li>
                );
              }

              // -----------------------------------------------------------------
              // Standard step (Completed, Pending, Skipped, or Failed)
              // -----------------------------------------------------------------
              return (
                <li
                  key={stage.id}
                  className="flex items-center justify-between gap-3 px-2.5 py-1.5 rounded-lg border border-transparent transition-colors"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="shrink-0 flex items-center justify-center w-4 h-4">
                      {isCompleted && (
                        <svg className="h-4 w-4 text-emerald-600" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                            clipRule="evenodd"
                          />
                        </svg>
                      )}
                      {isFailed && (
                        <svg className="h-4 w-4 text-[#EF3028]" viewBox="0 0 20 20" fill="currentColor">
                          <path
                            fillRule="evenodd"
                            d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z"
                            clipRule="evenodd"
                          />
                        </svg>
                      )}
                      {isSkipped && (
                        <span className="w-2.5 h-0.5 bg-zinc-300 rounded" title="Skipped" />
                      )}
                      {!isCompleted && !isFailed && !isSkipped && (
                        <span className="w-1.5 h-1.5 rounded-full bg-zinc-300" />
                      )}
                    </span>
                    <span
                      className={`truncate ${
                        isCompleted
                          ? "text-zinc-600 font-normal"
                          : isFailed
                          ? "font-semibold text-[#EF3028]"
                          : "text-zinc-400 font-normal"
                      }`}
                    >
                      {stageLabel}
                    </span>
                  </div>

                  {!dedicatedMode ? (
                    <div className="flex items-center gap-2 shrink-0">
                      {isSkipped && (
                        <span className="text-[10px] text-zinc-400 font-mono uppercase tracking-wider">
                          Skipped
                        </span>
                      )}
                      {displayDetail && !isSkipped && (
                        <span className="text-[11px] text-zinc-400 font-mono tabular-nums">
                          {displayDetail}
                        </span>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ol>
          {onUseSource && (
            <button type="button" onClick={onUseSource} className="mt-4 text-xs text-zinc-700 underline hover:text-zinc-950">
              Use source installation
            </button>
          )}
        </div>

        {/* Collapsible Technical Details (Repository, Ref, Commit SHA, preview route, logs) */}
        {renderTechnicalDetailsSection("h-44", "Waiting for setup output…")}
      </div>
      {branding.showPoweredBy || dedicatedMode ? (
        <div className="mt-4">
          <PoweredByPlayground />
        </div>
      ) : null}
    </div>
  );
}
