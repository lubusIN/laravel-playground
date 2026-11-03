import React, { useEffect, useRef } from "react";
import { ModalTitle } from "./ModalTitle";

export type DeleteProjectModalProps = {
  open: boolean;
  projectName: string;
  isDeleting?: boolean;
  onClose: () => void;
  onConfirmDelete: () => void;
};

export function DeleteProjectModal({
  open,
  projectName,
  isDeleting = false,
  onClose,
  onConfirmDelete
}: DeleteProjectModalProps) {
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => cancelBtnRef.current?.focus(), 0);
    }
  }, [open]);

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
        className="flex w-full max-w-[420px] flex-col overflow-hidden rounded-2xl bg-white text-[#171B24] shadow-xl border border-[#E4E7EC] animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="p-6">
          <div className="flex items-center gap-3 pb-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-red-50 text-[#F52B26] border border-red-100">
              <svg className="h-4.5 w-4.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
                />
              </svg>
            </div>
            <div>
              <ModalTitle as="h3" id="delete-project-title">
                Delete Project?
              </ModalTitle>
            </div>
          </div>

          <div className="space-y-2 text-xs text-[#667085] pt-1">
            <p>
              This will delete <strong className="font-semibold text-[#171B24]">"{projectName || "Untitled Project"}"</strong> and its locally saved project data.
            </p>
            <p>
              This action cannot be undone unless you have a separate backup.
            </p>
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-6">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={isDeleting}
              onClick={onClose}
              className="rounded-xl border border-[#E4E7EC] bg-white px-3.5 py-1.5 text-xs font-medium text-[#171B24] hover:bg-[#F5F6F8] hover:border-slate-300 transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={onConfirmDelete}
              className="rounded-xl bg-[#F52B26] px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#e02619] active:scale-[0.98] transition disabled:opacity-50 flex items-center gap-1.5"
            >
              {isDeleting ? (
                <>
                  <svg className="h-3 w-3 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
                  </svg>
                  <span>Deleting…</span>
                </>
              ) : (
                <span>Delete Project</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

