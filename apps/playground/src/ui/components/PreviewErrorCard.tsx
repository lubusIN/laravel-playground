import React, { useState } from "react";
import { parseLaravelError, type LaravelErrorDetail } from "../errorInspector/errorParser";
import { useBranding } from "../branding/BrandingContext";
import { PoweredByPlayground } from "./Brand";

export interface PreviewErrorCardProps {
  errorText: string;
  onOpenInEditor?: (path: string, line?: number, column?: number) => void;
  onBackToEditor?: () => void;
  onRestoreDependencies?: () => Promise<void> | void;
  onInstallDependencies?: () => void;
  onBuildAssets?: () => Promise<void> | void;
  onOpenInNewTab?: () => void;
  onDismiss?: () => void;
  onViewLogs?: () => void;
}

export function PreviewErrorCard({
  errorText,
  onOpenInEditor,
  onBackToEditor,
  onRestoreDependencies,
  onInstallDependencies,
  onBuildAssets,
  onOpenInNewTab,
  onDismiss,
  onViewLogs
}: PreviewErrorCardProps) {
  const { branding } = useBranding();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [isBuilding, setIsBuilding] = useState(false);

  const isMissingViteAssets =
    /ViteManifestNotFoundException/i.test(errorText) ||
    /Vite manifest not found/i.test(errorText);

  const parsed: LaravelErrorDetail = parseLaravelError(errorText);

  // Extract a clean one-line summary from the error text
  const cleanSummary = (() => {
    if (!errorText) return "Application encountered an unhandled exception.";
    if (isMissingViteAssets) {
      const match = errorText.match(/Vite manifest not found at:\s*([^\s\n]+)/i);
      return match ? `Vite manifest not found at: ${match[1]}` : "Vite manifest not found at /workspace/public/build/manifest.json";
    }
    const lines = errorText
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const firstSignificant = lines.find(
      (l) =>
        /exception/i.test(l) ||
        /error/i.test(l) ||
        /failed opening required/i.test(l) ||
        /class .* not found/i.test(l) ||
        /syntax error/i.test(l)
    );
    return firstSignificant || lines[0] || "Application error";
  })();

  const isPhpVersionIncompatible =
    !isMissingViteAssets &&
    ((/ParseError/i.test(errorText) && /vendor\//i.test(errorText)) ||
      (/syntax error/i.test(errorText) && /vendor\//i.test(errorText)) ||
      (/requires PHP [^,\n]*8\.[4-9]/i.test(errorText)));

  const isMissingDependency =
    !isMissingViteAssets &&
    !isPhpVersionIncompatible &&
    (/class ['"]?[^'"]+['"]? not found/i.test(errorText) ||
      /failed opening required/i.test(errorText) ||
      /class "view" does not exist/i.test(errorText) ||
      /composer detected issues/i.test(errorText));

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(errorText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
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

  return (
    <div className="w-[500px] max-w-[90vw] rounded-[12px] border border-[#E5E7EB] bg-white p-6 shadow-[0_1px_3px_rgba(0,0,0,0.05)] text-left font-sans">
      <h2 className="text-[18px] font-semibold text-[#171717] tracking-tight leading-snug">
        {isMissingViteAssets ? "Frontend assets required" : "Application error"}
      </h2>

      <p className="mt-2 text-[14px] font-normal text-[#6B6B6B] leading-relaxed">
        {isMissingViteAssets
          ? "Vite build assets are missing. Build frontend assets to view and interact with this application."
          : "An unhandled error occurred while rendering the Laravel preview."}
      </p>

      {/* Concise Error Banner */}
      <div className="mt-4 rounded-lg border border-red-200/80 bg-red-50/60 p-3 text-[13px] text-red-900 font-mono leading-snug break-words">
        {cleanSummary}
      </div>

      {parsed.sourceFile ? (
        <div className="mt-2 text-[12px] text-[#6B6B6B] font-mono">
          {`Location: ${parsed.sourceFile}${parsed.sourceLine ? `:${parsed.sourceLine}` : ""}`}
        </div>
      ) : null}

      {/* Expandable Technical Details */}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => setDetailsOpen((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#6B6B6B] hover:text-[#171717] transition-colors cursor-pointer select-none"
          aria-expanded={detailsOpen}
        >
          <svg
            className={`h-3.5 w-3.5 transition-transform duration-150 ${detailsOpen ? "rotate-90" : ""}`}
            viewBox="0 0 20 20"
            fill="currentColor"
          >
            <path
              fillRule="evenodd"
              d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z"
              clipRule="evenodd"
            />
          </svg>
          <span>{detailsOpen ? "Hide technical details" : "View technical details"}</span>
        </button>

        {detailsOpen ? (
          <div className="mt-2.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 text-[12px]">
            <div className="flex items-center justify-between pb-2 border-b border-[#E5E7EB]/60">
              <span className="font-medium text-[#4B5563]">Stack trace & details</span>
              <button
                type="button"
                onClick={handleCopy}
                className="rounded-lg border border-[#E5E7EB] bg-white px-2 py-0.5 text-[11px] font-medium text-[#4B5563] hover:text-[#171717] hover:bg-slate-50 transition-colors shadow-2xs"
              >
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <pre className="mt-2 max-h-56 overflow-y-auto space-y-1 font-mono text-[11.5px] leading-relaxed text-[#374151] pr-1 whitespace-pre-wrap break-all select-text font-['JetBrains_Mono',monospace]">
              {errorText}
            </pre>
          </div>
        ) : null}
      </div>

      {/* Action Buttons */}
      <div className="mt-6 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          {isMissingViteAssets ? (
            <>
              <button
                type="button"
                disabled={isBuilding}
                onClick={handleBuild}
                className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99] disabled:opacity-50"
              >
                {isBuilding ? "Building…" : "Build Assets"}
              </button>
              <button
                type="button"
                onClick={() => onBackToEditor?.()}
                className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition"
              >
                Back to Editor
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onBackToEditor?.()}
                className="inline-flex items-center justify-center rounded-lg bg-[#FF2D20] px-4 py-2 text-[13px] font-semibold text-white shadow-2xs hover:bg-[#E02619] transition active:scale-[0.99]"
              >
                Back to Editor
              </button>

              {isPhpVersionIncompatible ? (
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={handleRestore}
                  className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition disabled:opacity-50"
                >
                  {isRestoring ? "Installing…" : "Install Compatible Dependencies"}
                </button>
              ) : isMissingDependency ? (
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={handleRestore}
                  className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition disabled:opacity-50"
                >
                  {isRestoring ? "Restoring…" : "Restore Dependencies"}
                </button>
              ) : null}

              {parsed.sourceFile && onOpenInEditor ? (
                <button
                  type="button"
                  onClick={() => onOpenInEditor(parsed.sourceFile!, parsed.sourceLine)}
                  className="inline-flex items-center justify-center rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#171717] hover:bg-[#F9FAFB] transition"
                >
                  Open in Editor
                </button>
              ) : null}
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {onViewLogs ? (
            <button
              type="button"
              onClick={onViewLogs}
              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition"
              title="View Logs"
            >
              Logs
            </button>
          ) : null}

          {onOpenInNewTab ? (
            <button
              type="button"
              onClick={onOpenInNewTab}
              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition"
              title="Open preview in new tab"
            >
              Open
            </button>
          ) : null}

          {onDismiss ? (
            <button
              type="button"
              onClick={onDismiss}
              className="rounded-lg border border-[#E5E7EB] bg-white px-2.5 py-1.5 text-xs text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F9FAFB] transition"
            >
              Dismiss
            </button>
          ) : null}
        </div>
      </div>
      {branding.showPoweredBy ? (
        <div className="mt-4 pt-3 border-t border-[#F4F4F5] flex justify-end">
          <PoweredByPlayground />
        </div>
      ) : null}
    </div>
  );
}

export type { LaravelErrorDetail };
