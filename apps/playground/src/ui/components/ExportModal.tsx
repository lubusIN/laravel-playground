import React, { useEffect, useState } from "react";
import { ModalTitle } from "./ModalTitle";

export interface ExportModalProps {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  onExportFullZip: (options?: { includeSensitive?: boolean }) => Promise<void> | void;
  onExportCleanZip: () => Promise<void> | void;
}

export function ExportModal({
  open,
  busy = false,
  onClose,
  onExportFullZip,
  onExportCleanZip
}: ExportModalProps) {
  const [activeExport, setActiveExport] = useState<"clean" | "full" | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showSensitiveConfirm, setShowSensitiveConfirm] = useState(false);

  useEffect(() => {
    if (!open) {
      setActiveExport(null);
      setErrorMessage(null);
      setShowSensitiveConfirm(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        if (showSensitiveConfirm) {
          setShowSensitiveConfirm(false);
        } else {
          onClose();
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose, showSensitiveConfirm]);

  if (!open) return null;

  const isBusy = busy || !!activeExport;

  async function handleExportClean() {
    if (isBusy) return;
    setErrorMessage(null);
    setActiveExport("clean");
    try {
      await onExportCleanZip();
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err) || "Failed to generate Source ZIP");
    } finally {
      setActiveExport(null);
    }
  }

  function handleExportFullPrompt() {
    if (isBusy) return;
    setErrorMessage(null);
    setShowSensitiveConfirm(true);
  }

  async function handleConfirmExportFull(includeSensitive: boolean) {
    setShowSensitiveConfirm(false);
    if (isBusy) return;
    setErrorMessage(null);
    setActiveExport("full");
    try {
      await onExportFullZip({ includeSensitive });
      onClose();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err) || "Failed to generate Complete ZIP");
    } finally {
      setActiveExport(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 select-none font-sans"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-project-title"
        className="flex w-[560px] max-w-[calc(100vw-32px)] flex-col rounded-[16px] bg-white p-[24px] text-[#171717] shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 animate-in zoom-in-95 duration-150 select-auto font-sans"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <ModalTitle id="export-project-title">Export Project</ModalTitle>
            <p className="text-[13px] font-normal leading-[20px] text-[#6B6B6B] mt-[4px]">
              Choose what to include in your download.
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-1 text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Cards Container */}
        <div className="mt-[24px] flex flex-col gap-[12px]">
          {/* Card 1: Source ZIP (First) */}
          <div
            role="button"
            tabIndex={0}
            onClick={handleExportClean}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleExportClean();
              }
            }}
            className="group flex sm:flex-row flex-col sm:items-center items-start justify-between gap-4 p-[18px] min-h-[92px] rounded-[12px] bg-[#FAFAFA] border border-[#E5E7EB] hover:bg-[#F5F5F5] hover:border-[#D6D6D6] cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] shadow-none"
          >
            <div className="min-w-0 pr-2">
              <h3 className="text-[15px] font-semibold leading-[22px] text-[#171717]">Source ZIP</h3>
              <p className="text-[13px] font-normal leading-[20px] text-[#6B6B6B] mt-[4px] whitespace-normal sm:whitespace-nowrap">
                Source files without installed dependencies
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => {
                e.stopPropagation();
                handleExportClean();
              }}
              className="h-[36px] px-[14px] rounded-[8px] border border-[#D1D5DB] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F8F8F8] hover:border-[#BDBDBD] transition-colors duration-150 flex items-center gap-[8px] shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-1 shadow-none"
            >
              {activeExport === "clean" ? (
                <>
                  <svg className="h-[14px] w-[14px] animate-spin text-[#171717]" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <svg className="h-[14px] w-[14px] text-[#171717]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                  </svg>
                  <span>Download</span>
                </>
              )}
            </button>
          </div>

          {/* Card 2: Complete ZIP (Second) */}
          <div
            role="button"
            tabIndex={0}
            onClick={handleExportFullPrompt}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleExportFullPrompt();
              }
            }}
            className="group flex sm:flex-row flex-col sm:items-center items-start justify-between gap-4 p-[18px] min-h-[92px] rounded-[12px] bg-[#FAFAFA] border border-[#E5E7EB] hover:bg-[#F5F5F5] hover:border-[#D6D6D6] cursor-pointer transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] shadow-none"
          >
            <div className="min-w-0 pr-2">
              <h3 className="text-[15px] font-semibold leading-[22px] text-[#171717]">Complete ZIP</h3>
              <p className="text-[13px] font-normal leading-[20px] text-[#6B6B6B] mt-[4px] whitespace-normal sm:whitespace-nowrap">
                Source files with Composer dependencies
              </p>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={(e) => {
                e.stopPropagation();
                handleExportFullPrompt();
              }}
              className="h-[36px] px-[14px] rounded-[8px] border border-[#D1D5DB] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F8F8F8] hover:border-[#BDBDBD] transition-colors duration-150 flex items-center gap-[8px] shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#171717] focus-visible:ring-offset-1 shadow-none"
            >
              {activeExport === "full" ? (
                <>
                  <svg className="h-[14px] w-[14px] animate-spin text-[#171717]" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                  </svg>
                  <span>Exporting...</span>
                </>
              ) : (
                <>
                  <svg className="h-[14px] w-[14px] text-[#171717]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                  </svg>
                  <span>Download</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Error notification if export fails */}
        {errorMessage && (
          <div className="mt-4 rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700 flex items-start gap-2">
            <svg className="h-4 w-4 shrink-0 text-red-500 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z" />
            </svg>
            <div className="flex-1 font-medium">{errorMessage}</div>
          </div>
        )}
      </div>

      {/* Sensitive Content Confirmation Dialog for Complete ZIP */}
      {showSensitiveConfirm && (
        <div
          className="fixed inset-0 z-60 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 font-sans"
          onMouseDown={(e) => {
            e.stopPropagation();
            setShowSensitiveConfirm(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sensitive-confirm-title"
            className="flex w-full max-w-[420px] flex-col overflow-hidden rounded-2xl bg-white text-[#171717] shadow-2xl border border-[#E5E5E5] animate-in zoom-in-95 duration-150 p-6"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200">
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
                </svg>
              </div>
              <div className="flex-1 min-w-0">
                <ModalTitle as="h3" id="sensitive-confirm-title">
                  Export Complete Project
                </ModalTitle>
                <p className="text-[13px] font-normal text-[#6B6B6B] mt-1">
                  This complete archive includes installed dependencies (<code className="text-xs bg-slate-100 px-1 py-0.5 rounded">vendor/</code>).
                </p>
              </div>
            </div>

            <div className="mt-4 rounded-xl border border-amber-200/70 bg-amber-50/40 p-3 space-y-2 text-xs">
              <div className="font-semibold text-amber-900 text-[11px] uppercase tracking-wider">
                Sensitive content notice
              </div>
              <p className="text-[12px] text-slate-700 leading-relaxed">
                By default, sensitive credentials in <code className="font-mono text-[11px]">.env</code> and your local <code className="font-mono text-[11px]">database.sqlite</code> are excluded to prevent accidental leaks.
              </p>
              <p className="text-[12px] text-slate-700 leading-relaxed font-medium">
                Choose how you want to handle local secrets and database records:
              </p>
            </div>

            <div className="mt-5 flex flex-col gap-2">
              <button
                type="button"
                onClick={() => handleConfirmExportFull(false)}
                className="w-full rounded-lg border border-[#E5E5E5] bg-white px-3.5 py-2 text-xs font-semibold text-[#171717] hover:bg-[#F9FAFB] hover:border-[#D4D4D4] transition shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Export without secrets (Safe)</span>
              </button>
              <button
                type="button"
                onClick={() => handleConfirmExportFull(true)}
                className="w-full rounded-lg bg-[#171717] px-3.5 py-2 text-xs font-semibold text-white hover:bg-neutral-800 transition shadow-2xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <span>Include .env & database in ZIP</span>
              </button>
              <button
                type="button"
                onClick={() => setShowSensitiveConfirm(false)}
                className="mt-1 text-center text-xs text-[#6B6B6B] hover:text-[#171717] transition cursor-pointer py-1"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
