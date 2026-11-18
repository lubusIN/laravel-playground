import React, { useState } from "react";
import {
  parseLaravelError,
  maskSecrets,
  type LaravelErrorDetail
} from "../errorInspector/errorParser";

export interface ErrorInspectorProps {
  errorText: string;
  errorDetail?: LaravelErrorDetail;
  onOpenInEditor?: (path: string, line?: number, column?: number) => void;
  onBackToEditor?: () => void;
  onRestoreDependencies?: () => Promise<void> | void;
  onInstallDependencies?: () => void;
  onBuildAssets?: () => Promise<void> | void;
  onOpenInNewTab?: () => void;
  onDismiss?: () => void;
  onViewLogs?: () => void;
  hasUnderlyingPage?: boolean;
}

export function ErrorInspector({
  errorText,
  errorDetail: propDetail,
  onOpenInEditor,
  onBackToEditor,
  onRestoreDependencies,
  onInstallDependencies,
  onBuildAssets,
  onOpenInNewTab,
  onDismiss,
  onViewLogs,
  hasUnderlyingPage = false
}: ErrorInspectorProps) {
  const [stackTraceOpen, setStackTraceOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);

  // Parse error details if not pre-provided
  const detail: LaravelErrorDetail = propDetail ?? parseLaravelError(errorText);

  const handleCopy = async () => {
    try {
      const formatted = [
        `[${detail.errorType}] ${detail.message}`,
        detail.sourceFile ? `Location: ${detail.sourceFile}:${detail.sourceLine || 1}` : null,
        detail.requestPath ? `Request: ${detail.requestPath}` : null,
        detail.timestamp ? `Time: ${detail.timestamp}` : null,
        detail.stackFrames.length > 0
          ? `\nStack trace:\n${detail.stackFrames.map((f) => `#${f.index} ${f.file}:${f.line}${f.call ? ` (${f.call})` : ""}`).join("\n")}`
          : `\nDetails:\n${detail.rawText}`
      ]
        .filter(Boolean)
        .join("\n");

      await navigator.clipboard.writeText(maskSecrets(formatted));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // fallback
    }
  };

  const handleRestore = async () => {
    if (isRestoring) return;
    setIsRestoring(true);
    try {
      if (onRestoreDependencies) {
        await onRestoreDependencies();
      } else if (onInstallDependencies) {
        onInstallDependencies();
      }
    } finally {
      setIsRestoring(false);
    }
  };

  const handleBuild = async () => {
    if (isBuilding) return;
    setIsBuilding(true);
    try {
      if (onBuildAssets) {
        await onBuildAssets();
      }
    } finally {
      setIsBuilding(false);
    }
  };

  // Minimized non-destructive pill overlay (when user inspects the underlying rendered page)
  if (isMinimized) {
    return (
      <div
        data-testid="error-inspector-minimized"
        className="absolute top-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-white/95 px-3.5 py-2 shadow-lg backdrop-blur-sm text-xs font-sans transition-all animate-in fade-in slide-in-from-top-2 select-none"
      >
        <span className="flex h-2 w-2 rounded-full bg-red-500 animate-pulse" />
        <span className="font-semibold text-[#171717]">{detail.errorType}:</span>
        <span className="text-[#6B6B6B] truncate max-w-[220px]">{detail.message}</span>
        {detail.sourceFile && (
          <span className="font-mono text-[#171717] hidden sm:inline">
            {detail.sourceFile}:{detail.sourceLine}
          </span>
        )}
        {detail.canOpenInEditor && (
          <button
            type="button"
            onClick={() => onOpenInEditor?.(detail.sourceFile!, detail.sourceLine, detail.sourceColumn)}
            className="ml-1 h-7 px-2.5 rounded-lg bg-[#EF3028] text-white text-[12px] font-semibold hover:bg-[#DC2626] transition"
          >
            Open in Editor
          </button>
        )}
        <button
          type="button"
          onClick={() => setIsMinimized(false)}
          className="h-7 px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-[#171717] hover:bg-[#F9FAFB] text-[12px] font-medium transition"
        >
          Inspect Error
        </button>
      </div>
    );
  }

  return (
    <div
      data-testid="error-inspector"
      className="w-[520px] max-w-[92vw] rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_4px_20px_-4px_rgba(0,0,0,0.1)] text-left font-sans select-text"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-semibold text-[#171717] tracking-tight leading-snug">
            {detail.isViteManifestError ? "Frontend assets required" : "Application error"}
          </h2>
          {detail.requestPath && (
            <span className="font-mono text-[11px] text-[#6B6B6B] mt-0.5 block">
              {detail.requestPath} {detail.httpStatus ? `(${detail.httpStatus})` : ""}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hasUnderlyingPage && (
            <button
              type="button"
              onClick={() => setIsMinimized(true)}
              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1 text-[11px] font-medium text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition cursor-pointer"
              title="View underlying Laravel rendered error page"
            >
              View error page
            </button>
          )}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg p-1 text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
              aria-label="Dismiss"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
      </div>

      {/* Error Type & Message Container */}
      <div className="mt-4 rounded-xl border border-red-100 bg-red-50/40 p-4 space-y-1.5">
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center rounded-md bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700 tracking-wide uppercase">
            {detail.errorType}
          </span>
          {detail.exceptionClass && detail.exceptionClass !== detail.errorType && (
            <span className="font-mono text-[11px] text-red-900/70 truncate">
              {detail.exceptionClass}
            </span>
          )}
        </div>
        <p className="text-[14px] font-semibold text-[#171717] leading-snug break-words">
          {detail.message}
        </p>
      </div>

      {/* Source Location Box */}
      {detail.sourceFile && (
        <div className="mt-3.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2.5 flex items-center justify-between gap-3 text-left">
          <div className="min-w-0 font-mono text-[12.5px]">
            <div className="font-semibold text-[#171717] truncate">
              {detail.sourceFile}
            </div>
            {detail.sourceLine && (
              <div className="text-[11.5px] text-[#6B6B6B]">
                {`Line ${detail.sourceLine}`}
              </div>
            )}
          </div>
          {detail.primaryApplicationFrame && detail.primaryApplicationFrame.file !== detail.sourceFile && (
            <span className="text-[10.5px] text-[#6B6B6B] shrink-0 font-sans">
              (App frame)
            </span>
          )}
        </div>
      )}

      {/* Primary and Secondary Actions */}
      <div className="mt-5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {detail.isViteManifestError ? (
            <>
              <button
                type="button"
                disabled={isBuilding}
                onClick={handleBuild}
                className="h-[38px] px-4 inline-flex items-center justify-center rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white shadow-2xs hover:bg-[#DC2626] transition active:scale-[0.99] disabled:opacity-50 cursor-pointer"
              >
                {isBuilding ? "Building…" : "Build Assets"}
              </button>
              <button
                type="button"
                onClick={() => onBackToEditor?.()}
                className="h-[38px] px-3.5 inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition cursor-pointer"
              >
                Back to Editor
              </button>
            </>
          ) : detail.canOpenInEditor ? (
            <button
              type="button"
              onClick={() => {
                if (onOpenInEditor && detail.sourceFile) {
                  onOpenInEditor(detail.sourceFile, detail.sourceLine, detail.sourceColumn);
                } else if (onBackToEditor) {
                  onBackToEditor();
                }
              }}
              className="h-[38px] px-4 inline-flex items-center justify-center gap-2 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white shadow-2xs hover:bg-[#DC2626] active:scale-[0.99] transition cursor-pointer"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125" />
              </svg>
              <span>Open in Editor</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onBackToEditor?.()}
              className="h-[38px] px-4 inline-flex items-center justify-center rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white shadow-2xs hover:bg-[#DC2626] transition active:scale-[0.99] cursor-pointer"
            >
              Back to Editor
            </button>
          )}

          {detail.isDependencyError && (
            <button
              type="button"
              disabled={isRestoring}
              onClick={handleRestore}
              className="h-[38px] px-3.5 inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition disabled:opacity-50 cursor-pointer"
            >
              {isRestoring ? "Restoring…" : "Restore Dependencies"}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onViewLogs && (
            <button
              type="button"
              onClick={onViewLogs}
              className="h-[34px] px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs font-medium text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition cursor-pointer"
              title="Open unified terminal logs"
            >
              View in Logs
            </button>
          )}
          {onOpenInNewTab && (
            <button
              type="button"
              onClick={onOpenInNewTab}
              className="h-[34px] px-2.5 rounded-lg border border-[#E5E7EB] bg-white text-xs text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition cursor-pointer"
              title="Open preview in new tab"
            >
              Open
            </button>
          )}
        </div>
      </div>

      {/* Stack Trace Disclosure */}
      <div className="mt-4 pt-3.5 border-t border-[#F3F4F6]">
        <button
          type="button"
          onClick={() => setStackTraceOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6B6B6B] hover:text-[#171717] transition-colors cursor-pointer select-none"
          aria-expanded={stackTraceOpen}
        >
          <svg
            className={`h-3.5 w-3.5 transition-transform duration-150 ${stackTraceOpen ? "rotate-90" : ""}`}
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path
              fillRule="evenodd"
              d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
              clipRule="evenodd"
            />
          </svg>
          <span>{stackTraceOpen ? "Hide stack trace" : "View stack trace"}</span>
        </button>

        {stackTraceOpen && (
          <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[12px] space-y-2 max-h-60 overflow-y-auto">
            {detail.stackFrames.length > 0 ? (
              <div className="space-y-1.5 font-mono text-[11.5px]">
                {detail.stackFrames.map((frame, idx) => (
                  <div
                    key={idx}
                    onClick={() => {
                      if (frame.canOpenInEditor && onOpenInEditor) {
                        onOpenInEditor(frame.file, frame.line);
                      }
                    }}
                    className={`p-2 rounded-md transition ${
                      frame.isApplication
                        ? "bg-white border border-[#E5E7EB] text-[#171717] hover:border-red-300 cursor-pointer shadow-2xs"
                        : "text-[#6B6B6B] opacity-80"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-semibold">
                        #{frame.index} {frame.file}:{frame.line}
                      </span>
                      <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.2 rounded text-[#6B6B6B] shrink-0 font-sans">
                        {frame.isApplication ? "App" : "Vendor"}
                      </span>
                    </div>
                    {frame.call && (
                      <div className="text-[10.5px] text-[#6B6B6B] truncate mt-0.5">
                        {frame.call}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <pre className="font-mono text-[11px] text-[#4B5563] whitespace-pre-wrap break-all leading-relaxed">
                {detail.rawText}
              </pre>
            )}
          </div>
        )}
      </div>

      {/* Copy Error Footer */}
      <div className="mt-3.5 pt-2.5 flex items-center justify-between text-xs text-[#6B6B6B]">
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 text-xs text-[#6B6B6B] hover:text-[#171717] font-medium transition cursor-pointer"
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25c0-4.46-3.243-8.161-7.5-8.876a9.06 9.06 0 0 0-1.5-.124H9.375c-.621 0-1.125.504-1.125 1.125v3.5m7.5 10.375H9.375a1.125 1.125 0 0 1-1.125-1.125v-9.25m12 6.625v-1.875a3.375 3.375 0 0 0-3.375-3.375h-1.5a1.125 1.125 0 0 1-1.125-1.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H9.75" />
          </svg>
          <span>{copied ? "Copied error to clipboard" : "Copy error"}</span>
        </button>
      </div>
    </div>
  );
}
