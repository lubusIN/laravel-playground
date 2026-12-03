import React, { useEffect } from "react";

export type ResetDemoPhase = "confirm" | "resetting" | "error";

export function ResetDemoModal({
  open,
  phase,
  stepMessage,
  progressPercent,
  errorMessage,
  resetLabel = "Reset demo",
  onConfirm,
  onCancel,
}: {
  open: boolean;
  phase: ResetDemoPhase;
  stepMessage: string;
  progressPercent: number | null;
  errorMessage: string | null;
  resetLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const targetNoun = resetLabel === "Reset project" ? "project" : "demo";
  useEffect(() => {
    if (!open || phase === "resetting") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, phase, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-4 font-sans"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reset-demo-modal-title"
      onClick={() => {
        if (phase !== "resetting") onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl text-slate-900"
        onClick={(e) => e.stopPropagation()}
      >
        {phase === "confirm" ? (
          <>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" />
                </svg>
              </div>
              <div className="min-w-0">
                <h2 id="reset-demo-modal-title" className="text-base font-semibold text-slate-900">
                  {resetLabel}?
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  This will restore the {targetNoun} workspace, database, files, dependencies, and session to the original prepared state. Any changes or files you created will be removed.
                </p>
                <p className="mt-2 text-xs text-slate-500">
                  Toolbar preferences and Playground settings will be preserved.
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
                onClick={onCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-xl bg-[#ff2d20] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#e02619] transition"
                onClick={onConfirm}
              >
                {resetLabel}
              </button>
            </div>
          </>
        ) : null}

        {phase === "resetting" ? (
          <div className="py-2">
            <div className="flex items-center gap-3">
              <div className="h-5 w-5 shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-[#ff2d20]" />
              <div className="min-w-0">
                <h2 id="reset-demo-modal-title" className="text-base font-semibold text-slate-900">
                  Resetting {targetNoun}…
                </h2>
                <p className="mt-0.5 text-sm text-slate-600 truncate" data-testid="reset-demo-step">
                  {stepMessage || "Restoring original workspace…"}
                </p>
              </div>
            </div>
            {progressPercent !== null ? (
              <div className="mt-4">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className="h-full bg-[#ff2d20] transition-[width] duration-150"
                    style={{ width: `${Math.min(100, Math.max(0, Math.round(progressPercent)))}%` }}
                  />
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {phase === "error" ? (
          <>
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" />
                </svg>
              </div>
              <div className="min-w-0">
                <h2 id="reset-demo-modal-title" className="text-base font-semibold text-slate-900">
                  Could not reset {targetNoun}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600" data-testid="reset-demo-error">
                  {errorMessage || "The reset could not be completed. Your existing workspace was preserved."}
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2.5">
              <button
                type="button"
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
                onClick={onCancel}
              >
                Close
              </button>
              <button
                type="button"
                className="rounded-xl bg-[#ff2d20] px-4 py-2 text-sm font-semibold text-white shadow-sm hover:bg-[#e02619] transition"
                onClick={onConfirm}
              >
                Retry
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

