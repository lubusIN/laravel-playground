import React, { useEffect, useRef } from "react";
import { ModalTitle } from "./ModalTitle";

export type DeleteProjectModalProps = {
  open: boolean;
  projectName: string;
  isDeleting?: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirmDelete: () => void;
};

export function DeleteProjectModal({
  open,
  projectName,
  isDeleting = false,
  error = null,
  onClose,
  onConfirmDelete
}: DeleteProjectModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => cancelBtnRef.current?.focus(), 0);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !isDeleting) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, isDeleting, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 select-none"
      onMouseDown={!isDeleting ? onClose : undefined}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        className="w-full max-w-[440px] rounded-[16px] border border-[#E5E5E5] bg-white p-6 shadow-xl text-left font-sans animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <ModalTitle as="h3" id="delete-project-title">
            Delete Project?
          </ModalTitle>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="rounded p-1 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition disabled:opacity-40"
            aria-label="Close"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="space-y-2 text-[14px] leading-relaxed text-[#6B6B6B]">
          <p>
            Are you sure you want to delete <strong className="font-semibold text-[#171717]">"{projectName || "Untitled Project"}"</strong>?
          </p>
          <p>
            This will permanently remove the project's locally saved data. This action cannot be undone.
          </p>
        </div>

        {error ? (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700 leading-relaxed font-sans">
            {error}
          </div>
        ) : null}

        <div className="flex items-center justify-end gap-2 pt-6">
          <button
            ref={cancelBtnRef}
            type="button"
            disabled={isDeleting}
            onClick={onClose}
            className="h-[38px] px-4 rounded-lg border border-[#E5E5E5] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F5F5F5] hover:border-[#D4D4D4] transition disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={isDeleting}
            onClick={onConfirmDelete}
            className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white hover:bg-[#DC2626] transition disabled:opacity-50 flex items-center justify-center gap-1.5"
          >
            {isDeleting ? (
              <>
                <svg className="h-3.5 w-3.5 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                </svg>
                <span>Deleting…</span>
              </>
            ) : error ? (
              <span>Retry</span>
            ) : (
              <span>Delete Project</span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

