import React, { useEffect, useState } from "react";
import {
  type ComposerOperationState,
  formatElapsedTime,
} from "./composer-output-parser";

export interface ComposerOperationPanelProps {
  operation: ComposerOperationState;
  onDismiss: () => void;
  onRetry?: () => void;
  onCancel?: () => void;
  onOpenLogs?: () => void;
  className?: string;
  now?: number; // optional override for testing
}

export function ComposerOperationPanel({
  operation,
  onDismiss,
  onRetry,
  onCancel,
  onOpenLogs,
  className = "",
  now: initialNow,
}: ComposerOperationPanelProps) {
  const {
    type,
    packageName,
    constraint,
    dev,
    status,
    stageMessage,
    startedAt,
    diagnosis,
    currentAction,
  } = operation;

  const [now, setNow] = useState(initialNow ?? Date.now());

  // Live timer tick every 500ms while running
  useEffect(() => {
    if (status !== "running" || initialNow !== undefined) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [status, initialNow]);

  // Automatically do not render anything if completed (requirement 9)
  if (status === "completed") {
    return null;
  }

  const actionVerb =
    type === "remove" ? "Remove" : type === "update" ? "Update" : "Install";
  const actionPresentVerb =
    type === "remove" ? "Removing" : type === "update" ? "Updating" : "Installing";

  const displayPkg = packageName === "*" ? "all packages" : packageName;

  // 1. Running State: Compact single-row activity strip
  if (status === "running") {
    return (
      <div
        data-testid="composer-operation-panel"
        className={`flex items-center justify-between gap-3 border-b border-[#E5E7EB] bg-[#FAFAFA] px-6 py-2.5 text-xs text-[#171717] animate-in fade-in duration-150 ${className}`}
      >
        {/* Left: Spinner, Operation & Package Name, Current Step */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <svg
            className="h-3.5 w-3.5 animate-spin text-[#FF2D20] shrink-0"
            viewBox="0 0 24 24"
            fill="none"
          >
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
          </svg>

          <div className="flex items-center gap-2 truncate">
            <span className="font-semibold text-[#171717] shrink-0">
              {actionPresentVerb}
            </span>
            <span
              className="font-mono font-medium text-[#171717] truncate max-w-[200px] sm:max-w-[320px]"
              title={displayPkg}
            >
              {displayPkg}
            </span>
            {constraint ? (
              <span className="rounded bg-white border border-[#E5E7EB] px-1.5 py-0.5 text-[11px] font-mono text-[#71717A] shadow-2xs shrink-0">
                {constraint}
              </span>
            ) : null}
            {dev ? (
              <span className="rounded bg-white border border-[#E5E7EB] px-1 py-0.5 text-[10px] font-mono font-medium text-[#71717A] shadow-2xs shrink-0">
                --dev
              </span>
            ) : null}
            {(currentAction || stageMessage) ? (
              <span className="text-[#71717A] truncate hidden sm:inline text-[11px]">
                · {currentAction || stageMessage}
              </span>
            ) : null}
          </div>
        </div>

        {/* Right: Elapsed time, Logs link, Cancel & Close */}
        <div className="flex items-center gap-3 shrink-0">
          <span className="font-mono text-[11px] text-[#71717A]">
            {formatElapsedTime(startedAt, now)}
          </span>

          {onOpenLogs ? (
            <button
              type="button"
              onClick={onOpenLogs}
              className="text-[11px] font-medium text-[#71717A] hover:text-[#171717] hover:underline transition"
              title="Open Playground Logs to view complete Composer output"
            >
              Logs
            </button>
          ) : null}

          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="text-[11px] font-medium text-rose-600 hover:text-rose-700 hover:underline transition"
              title="Cancel Composer operation"
            >
              Cancel
            </button>
          ) : null}

          <button
            type="button"
            onClick={onDismiss}
            className="text-[#A1A1AA] hover:text-[#171717] p-0.5 text-xs transition leading-none"
            title="Dismiss indicator (continues in background)"
            aria-label="Dismiss indicator"
          >
            ✕
          </button>
        </div>
      </div>
    );
  }

  // 2. Failed State: Concise single-row error with Retry, Logs, and Dismiss
  const errorTitle = diagnosis?.title || stageMessage || "Operation failed";

  return (
    <div
      data-testid="composer-operation-panel"
      className={`flex items-center justify-between gap-3 border-b border-red-200 bg-red-50/90 px-6 py-2.5 text-xs text-red-900 animate-in fade-in duration-150 ${className}`}
    >
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <svg className="h-4 w-4 text-red-600 shrink-0" viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-8-5a.75.75 0 0 1 .75.75v4.5a.75.75 0 0 1-1.5 0v-4.5A.75.75 0 0 1 10 5Zm0 10a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z" clipRule="evenodd" />
        </svg>

        <div className="flex items-center gap-2 truncate">
          <span className="font-semibold text-red-900 shrink-0">
            {actionVerb} failed:
          </span>
          <span className="font-mono text-red-800 shrink-0">
            {displayPkg}
          </span>
          <span className="text-red-700 truncate" title={errorTitle}>
            · {errorTitle}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2.5 shrink-0">
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="h-6 px-2.5 rounded bg-red-600 hover:bg-red-700 text-white text-[11px] font-medium transition shadow-2xs"
            title="Safely retry operation"
          >
            Retry
          </button>
        ) : null}

        {onOpenLogs ? (
          <button
            type="button"
            onClick={onOpenLogs}
            className="text-[11px] font-medium text-red-700 hover:text-red-900 hover:underline transition"
            title="Open Playground Logs to view complete failure output"
          >
            Logs
          </button>
        ) : null}

        <button
          type="button"
          onClick={onDismiss}
          className="text-red-400 hover:text-red-700 p-0.5 text-xs transition leading-none"
          title="Dismiss error"
          aria-label="Dismiss error"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
