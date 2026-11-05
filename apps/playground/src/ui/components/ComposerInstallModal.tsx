import React, { useEffect, useRef, useState } from "react";
import { ModalTitle } from "./ModalTitle";
import {
  type ComposerOperationType,
  type ComposerOperationStage,
  type LockOperationsSummary,
  type ComposerErrorDiagnosis,
  type ComposerOperationState,
  cleanAnsi,
  formatElapsedTime,
  categorizeTerminalLine,
} from "../composer/composer-output-parser";

export interface ComposerInstallModalProps {
  open: boolean;
  operation?: ComposerOperationState | null;
  operationType?: ComposerOperationType;
  packageName?: string;
  constraint?: string;
  dev?: boolean;
  status?: "running" | "completed" | "failed";
  stage?: ComposerOperationStage;
  stageMessage?: string;
  startedAt?: number;
  finishedAt?: number;
  exitCode?: number;
  logs?: string[];
  lockOperations?: LockOperationsSummary | null;
  currentAction?: string | null;
  diagnosis?: ComposerErrorDiagnosis | null;
  onClose: () => void;
  onRetry?: () => void;
  onViewInstalled?: () => void;
}

export function ComposerInstallModal(props: ComposerInstallModalProps) {
  const {
    open,
    operation,
    onClose,
    onRetry,
    onViewInstalled,
  } = props;

  const operationType = props.operationType ?? operation?.type ?? "install";
  const packageName = props.packageName ?? operation?.packageName ?? "";
  const constraint = props.constraint ?? operation?.constraint;
  const dev = props.dev ?? operation?.dev;
  const status = props.status ?? operation?.status ?? "running";
  const stageMessage = props.stageMessage ?? operation?.stageMessage ?? "Preparing…";
  const startedAt = props.startedAt ?? operation?.startedAt ?? Date.now();
  const finishedAt = props.finishedAt ?? operation?.finishedAt;
  const logs = props.logs ?? operation?.logs ?? [];
  const diagnosis = props.diagnosis ?? operation?.diagnosis ?? null;

  const [copied, setCopied] = useState(false);
  const [isAutoScroll, setIsAutoScroll] = useState(true);
  const [now, setNow] = useState(Date.now());
  const terminalRef = useRef<HTMLDivElement | null>(null);

  // Live timer tick while running
  useEffect(() => {
    if (!open || status !== "running") return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [open, status]);

  // Auto-scroll on new log entries if user hasn't scrolled up
  useEffect(() => {
    if (!isAutoScroll || !terminalRef.current) return;
    terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
  }, [logs, isAutoScroll]);

  // Detect user manual scroll
  const handleScroll = () => {
    if (!terminalRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = terminalRef.current;
    const isAtBottom = scrollHeight - scrollTop - clientHeight <= 25;
    setIsAutoScroll(isAtBottom);
  };

  const scrollToBottom = () => {
    if (!terminalRef.current) return;
    terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    setIsAutoScroll(true);
  };

  const copyLogs = async () => {
    try {
      const fullText = logs.map(cleanAnsi).join("\n");
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  // Keyboard shortcut: Escape to close
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const actionVerb = operationType === "remove" ? "Remove" : operationType === "update" ? "Update" : "Install";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4 animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[700px] flex-col overflow-hidden rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 shadow-xl ring-1 ring-black/5 animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="composer-modal-title"
      >
        {/* 1. Header: compact, clear, minimal */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 bg-white dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            <ModalTitle id="composer-modal-title" className="font-mono truncate dark:text-slate-100">
              {packageName || "Composer"}
            </ModalTitle>
            {constraint ? (
              <span className="font-mono text-xs text-slate-400 dark:text-slate-500">
                {constraint}
              </span>
            ) : null}
            {dev ? (
              <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                --dev
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-3">
            {/* Exactly one subtle status indicator */}
            {status === "running" ? (
              <div className="flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                <svg className="h-3 w-3 animate-spin text-slate-400 dark:text-slate-500" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                <span>{operationType === "remove" ? "Removing" : operationType === "update" ? "Updating" : "Installing"}</span>
              </div>
            ) : status === "completed" ? (
              <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>{operationType === "remove" ? "Removed" : operationType === "update" ? "Updated" : "Installed"}</span>
              </div>
            ) : (
              <div className="flex items-center gap-1.5 text-xs font-medium text-rose-600 dark:text-rose-400">
                <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                <span>Failed</span>
              </div>
            )}

            {/* Subtle Close Button */}
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition"
              aria-label="Close"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </div>

        {/* Failure Diagnosis Banner (only when failed) */}
        {status === "failed" && diagnosis ? (
          <div className="border-b border-rose-100 dark:border-rose-900/50 bg-rose-50/70 dark:bg-rose-950/30 px-5 py-3 text-xs">
            <div className="font-semibold text-rose-900 dark:text-rose-200">
              {diagnosis.title}
            </div>
            <div className="mt-0.5 text-rose-700 dark:text-rose-300/90 leading-relaxed">
              {diagnosis.description}
            </div>
            {diagnosis.details ? (
              <div className="mt-1.5 font-mono text-[11px] text-rose-800 dark:text-rose-300/80 bg-rose-100/60 dark:bg-rose-900/40 px-2 py-1 rounded">
                {diagnosis.details}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* 2. Composer Output: Single neutral dark terminal, no fake dots */}
        <div className="relative flex-1 bg-[#0d1117] overflow-hidden">
          <button
            type="button"
            onClick={copyLogs}
            className="absolute top-3 right-3 z-10 flex items-center gap-1 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300 hover:text-white px-2 py-1 text-[11px] font-mono transition border border-white/5 backdrop-blur-xs"
            title="Copy logs"
          >
            {copied ? (
              <>
                <svg className="h-3 w-3 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
                </svg>
                <span>Copied</span>
              </>
            ) : (
              <>
                <svg className="h-3 w-3 text-slate-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                </svg>
                <span>Copy</span>
              </>
            )}
          </button>

          <div
            ref={terminalRef}
            onScroll={handleScroll}
            className="h-[340px] max-h-[52vh] overflow-auto p-4 font-mono text-[13px] leading-relaxed select-text"
          >
            {logs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-slate-500 text-xs font-mono">
                Waiting for output…
              </div>
            ) : (
              logs.map((rawLine, idx) => {
                const line = cleanAnsi(rawLine);
                const type = categorizeTerminalLine(line);

                let colorClass = "text-slate-300";
                if (type === "command") colorClass = "text-cyan-400 font-medium";
                else if (type === "warning") colorClass = "text-amber-300";
                else if (type === "error") colorClass = "text-rose-400 font-medium";
                else if (type === "success") colorClass = "text-emerald-400 font-medium";
                else if (type === "operation") colorClass = "text-sky-300";

                return (
                  <div key={idx} className="whitespace-pre-wrap break-all hover:bg-white/[0.02] px-0.5">
                    <span className={colorClass}>{line}</span>
                  </div>
                );
              })
            )}
          </div>

          {/* Jump to bottom button when scrolled up */}
          {!isAutoScroll ? (
            <button
              type="button"
              onClick={scrollToBottom}
              className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-800/90 px-2.5 py-1 text-xs text-slate-200 hover:text-white hover:bg-slate-700 shadow-md transition"
            >
              <span>Scroll to bottom</span>
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 13.5 12 21m0 0-7.5-7.5M12 21V3" />
              </svg>
            </button>
          ) : null}
        </div>

        {/* 3. Footer: clean summary, subtle elapsed time, single Done button */}
        <div className="flex items-center justify-between px-5 py-3 border-t border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 text-xs">
          <div className="flex items-center gap-2 text-slate-500 dark:text-slate-400 min-w-0 truncate">
            {status === "running" ? (
              <span className="truncate">
                {stageMessage || `${actionVerb}ing…`} · {formatElapsedTime(startedAt, now)}
              </span>
            ) : status === "completed" ? (
              <span className="truncate text-slate-600 dark:text-slate-300">
                {operationType === "remove" ? "Removed" : operationType === "update" ? "Updated" : "Installed"} in {formatElapsedTime(startedAt, finishedAt || now)}
              </span>
            ) : (
              <span className="truncate text-rose-600 dark:text-rose-400">
                Failed · {formatElapsedTime(startedAt, finishedAt || now)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {status === "running" ? (
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition px-2 py-1"
              >
                Run in background
              </button>
            ) : status === "completed" ? (
              <>
                {onViewInstalled ? (
                  <button
                    type="button"
                    onClick={onViewInstalled}
                    className="text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 transition px-2 py-1"
                  >
                    View installed
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white px-3.5 py-1.5 text-xs font-medium transition shadow-xs"
                >
                  Done
                </button>
              </>
            ) : (
              <>
                {onRetry ? (
                  <button
                    type="button"
                    onClick={onRetry}
                    className="rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white px-3.5 py-1.5 text-xs font-medium transition shadow-xs"
                  >
                    Retry
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-1.5 text-xs font-medium transition"
                >
                  Close
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
