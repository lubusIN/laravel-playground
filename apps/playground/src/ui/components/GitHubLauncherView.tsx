import React, { useEffect, useRef, useState } from "react";
import { PlaygroundBrand } from "./Brand";

export interface GitHubLauncherStage {
  id: string;
  label: string;
  status: "pending" | "running" | "completed" | "failed";
  detail?: string;
}

export interface GitHubLauncherViewProps {
  owner: string;
  repo: string;
  refName?: string;
  commitSha?: string;
  targetPath?: string;
  isReturningVisit?: boolean;
  stages: GitHubLauncherStage[];
  currentStepMessage?: string;
  progressPct?: number | null;
  error?: string | null;
  logs: string[];
  onRetry: () => void;
  onBackToPlayground: () => void;
}

export function GitHubLauncherView({
  owner,
  repo,
  refName,
  commitSha,
  targetPath,
  isReturningVisit = false,
  stages,
  currentStepMessage,
  progressPct = null,
  error = null,
  logs = [],
  onRetry,
  onBackToPlayground,
}: GitHubLauncherViewProps) {
  const [showLogs, setShowLogs] = useState(false);
  const logContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (showLogs && logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [showLogs, logs.length]);

  const activeStage = stages.find((s) => s.status === "running") || stages.find((s) => s.status === "failed");
  const failedStage = stages.find((s) => s.status === "failed");

  return (
    <div
      data-testid="github-launcher-view"
      className="min-h-screen bg-[#FAFAFA] flex flex-col items-center justify-center p-4 selection:bg-[#EF3028] selection:text-white"
    >
      {/* Centered Main Card */}
      <div className="w-full max-w-[540px] rounded-2xl border border-[#E5E5E5] bg-white p-8 sm:p-9 shadow-[0_4px_24px_rgba(0,0,0,0.04)] text-center transition-all">
        {/* Brand */}
        <div className="flex justify-center">
          <PlaygroundBrand variant="full" />
        </div>

        {/* Heading */}
        <h1 className="mt-5 text-xl font-bold tracking-tight text-[#171717]">
          {isReturningVisit ? "Restoring Laravel Project" : "Preparing Laravel Project"}
        </h1>

        {/* Repository & Ref Info Badge */}
        <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-xs text-[#71717A]">
          <span className="font-semibold text-[#171717]">{owner}/{repo}</span>
          {refName ? (
            <span className="rounded-md bg-[#F4F4F5] border border-[#E4E4E7] px-2 py-0.5 text-[11px] font-mono text-[#52525B]">
              {refName}
            </span>
          ) : null}
          {commitSha ? (
            <span className="rounded-md bg-[#F4F4F5] border border-[#E4E4E7] px-2 py-0.5 text-[11px] font-mono text-[#71717A]">
              {commitSha.slice(0, 7)}
            </span>
          ) : null}
          {targetPath && targetPath !== "/" ? (
            <span className="rounded-md bg-blue-50 border border-blue-200 px-2 py-0.5 text-[11px] font-mono text-blue-700">
              {targetPath}
            </span>
          ) : null}
        </div>

        {/* Error Section */}
        {error ? (
          <div className="w-full mt-7 rounded-xl border border-red-200 bg-red-50/90 p-4 text-left shadow-xs">
            <div className="text-sm font-semibold text-red-900 flex items-center gap-2">
              <svg className="w-4 h-4 text-red-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
                  clipRule="evenodd"
                />
              </svg>
              <span>Setup Encountered an Issue</span>
            </div>
            {failedStage ? (
              <div className="mt-1 text-xs text-red-800 font-medium">
                Stage: <span className="font-semibold">{failedStage.label}</span>
              </div>
            ) : null}
            <p className="mt-2 text-xs text-red-700 leading-relaxed font-mono break-words bg-white/60 p-2.5 rounded-lg border border-red-100">
              {error}
            </p>
            <div className="mt-4 flex items-center gap-2.5">
              <button
                type="button"
                onClick={onRetry}
                className="rounded-lg bg-[#EF3028] px-3.5 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#DC2626] transition cursor-pointer"
              >
                Retry Setup
              </button>
              <button
                type="button"
                onClick={onBackToPlayground}
                className="rounded-lg border border-[#D6D6D6] bg-white px-3.5 py-1.5 text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition shadow-xs cursor-pointer"
              >
                Open Playground
              </button>
              <button
                type="button"
                onClick={() => setShowLogs(!showLogs)}
                className="ml-auto text-xs text-red-800 underline hover:text-red-900 cursor-pointer"
              >
                {showLogs ? "Hide Logs" : "View Logs"}
              </button>
            </div>
          </div>
        ) : (
          /* Normal Progress Section */
          <div className="w-full mt-7">
            {/* Progress Headline & Detail */}
            <div className="flex items-center justify-between text-xs font-medium text-[#171717]">
              <span>{currentStepMessage || activeStage?.label || "Preparing workspace..."}</span>
              {progressPct !== null ? (
                <span className="font-semibold tabular-nums text-[#171717]">{progressPct}%</span>
              ) : (
                <span className="text-[11px] text-[#71717A] italic">Working…</span>
              )}
            </div>

            {/* Progress Bar */}
            <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E5E5E5]">
              {progressPct !== null ? (
                <div
                  className="h-full bg-[#EF3028] transition-all duration-300 rounded-full"
                  style={{ width: `${Math.min(Math.max(progressPct, 0), 100)}%` }}
                />
              ) : (
                <div className="h-full w-2/5 bg-[#EF3028] rounded-full animate-pulse" />
              )}
            </div>
          </div>
        )}

        {/* Setup Stages List */}
        <div className="w-full mt-7 space-y-3.5 text-left">
          {stages.map((stage) => (
            <div key={stage.id} className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3">
                <span className="shrink-0 flex items-center justify-center w-4 h-4">
                  {stage.status === "completed" && (
                    <svg className="h-4 w-4 text-[#16A34A]" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z"
                        clipRule="evenodd"
                      />
                    </svg>
                  )}
                  {stage.status === "running" && (
                    <svg className="h-3.5 w-3.5 animate-spin text-[#EF3028]" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                      <path
                        className="opacity-80"
                        fill="currentColor"
                        d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                      />
                    </svg>
                  )}
                  {stage.status === "failed" && (
                    <svg className="h-4 w-4 text-[#EF3028]" viewBox="0 0 20 20" fill="currentColor">
                      <path
                        fillRule="evenodd"
                        d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-8-5a.75.75 0 01.75.75v4.5a.75.75 0 01-1.5 0v-4.5A.75.75 0 0110 5zm0 10a1 1 0 100-2 1 1 0 000 2z"
                        clipRule="evenodd"
                      />
                    </svg>
                  )}
                  {stage.status === "pending" && <span className="h-1.5 w-1.5 rounded-full bg-[#D4D4D8]" />}
                </span>
                <span
                  className={
                    stage.status === "running"
                      ? "font-semibold text-[#171717]"
                      : stage.status === "completed"
                        ? "text-[#52525B]"
                        : stage.status === "failed"
                          ? "font-semibold text-red-700"
                          : "text-[#A1A1AA]"
                  }
                >
                  {stage.label}
                </span>
              </div>
              {stage.detail ? (
                <span className="text-[11px] text-[#71717A] tabular-nums font-mono">{stage.detail}</span>
              ) : null}
            </div>
          ))}
        </div>

        {/* Logs Drawer Toggle Button */}
        <div className="mt-7 pt-5 border-t border-[#F4F4F5] flex items-center justify-between text-xs text-[#71717A]">
          <button
            type="button"
            onClick={() => setShowLogs(!showLogs)}
            className="flex items-center gap-1.5 hover:text-[#171717] transition cursor-pointer font-medium"
          >
            <svg
              className={`w-3.5 h-3.5 transition-transform ${showLogs ? "rotate-90" : ""}`}
              viewBox="0 0 20 20"
              fill="currentColor"
            >
              <path
                fillRule="evenodd"
                d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
                clipRule="evenodd"
              />
            </svg>
            <span>{showLogs ? "Hide Setup Logs" : `View Setup Logs (${logs.length} lines)`}</span>
          </button>
          <span className="text-[11px] text-[#A1A1AA]">Powered by WebAssembly</span>
        </div>

        {/* Expandable Terminal Log Box */}
        {showLogs && (
          <div
            ref={logContainerRef}
            className="mt-3.5 h-48 w-full overflow-y-auto rounded-xl bg-[#090D16] p-3 text-left font-mono text-[11px] text-[#94A3B8] border border-[#1E293B] shadow-inner select-text"
          >
            {logs.length === 0 ? (
              <div className="text-slate-500 italic">Waiting for execution output…</div>
            ) : (
              logs.map((log, i) => (
                <div key={i} className="leading-relaxed whitespace-pre-wrap break-all font-mono">
                  {log}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
