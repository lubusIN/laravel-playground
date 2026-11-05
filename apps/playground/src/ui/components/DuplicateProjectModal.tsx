import React, { useEffect, useRef, useState } from "react";
import { ModalTitle } from "./ModalTitle";
import { generateDuplicateName, validateProjectName } from "../projects/projectService";

export interface DuplicateSuccessModalProps {
  open: boolean;
  projectName: string;
  projectId: string;
  onClose: () => void;
  onOpenProject: (projectId: string) => void;
}

export function DuplicateSuccessModal({
  open,
  projectName,
  projectId,
  onClose,
  onOpenProject
}: DuplicateSuccessModalProps) {
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs select-none animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="duplicate-project-success-title"
        className="w-full max-w-[420px] rounded-[16px] border border-[#E5E5E5] bg-white p-6 shadow-xl text-left font-sans animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <ModalTitle as="h3" id="duplicate-project-success-title">
            Project duplicated successfully
          </ModalTitle>
          <button
            type="button"
            className="rounded p-1 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div>
          <p className="text-xs text-[#6B6B6B] leading-relaxed">
            <span className="font-semibold text-[#171717]">{projectName}</span> is ready.
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 pt-6">
          <button
            type="button"
            onClick={onClose}
            className="h-[38px] px-4 rounded-lg border border-[#E5E5E5] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F5F5F5] hover:border-[#D4D4D4] transition"
          >
            Stay Here
          </button>
          <button
            type="button"
            onClick={() => onOpenProject(projectId)}
            className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white hover:bg-[#DC2626] transition"
          >
            Open Project
          </button>
        </div>
      </div>
    </div>
  );
}

export interface DuplicateProjectModalProps {
  open: boolean;
  sourceProjectName: string;
  existingNames?: string[];
  isDuplicating?: boolean;
  error?: string | null;
  initialDuplicatedProject?: { id: string; name: string } | null;
  onClose: () => void;
  onDuplicate: (newName: string) => Promise<{ id: string; name: string } | void>;
  onSwitchToProject?: (projectId: string) => void;
  onSuccess?: (duplicated: { id: string; name: string }) => void;
}

export function DuplicateProjectModal({
  open,
  sourceProjectName,
  existingNames = [],
  isDuplicating = false,
  error = null,
  initialDuplicatedProject = null,
  onClose,
  onDuplicate,
  onSwitchToProject,
  onSuccess
}: DuplicateProjectModalProps) {
  const [name, setName] = useState(() =>
    generateDuplicateName(sourceProjectName, existingNames)
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(error || null);
  const [internalDuplicating, setInternalDuplicating] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Initialize or reset modal state on open
  useEffect(() => {
    if (open) {
      const prefilled = generateDuplicateName(sourceProjectName, existingNames);
      setName(prefilled);
      setValidationError(null);
      setSubmitError(null);
      setInternalDuplicating(false);
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }, 50);
    }
  }, [open, sourceProjectName, existingNames]);

  // Sync external error prop
  useEffect(() => {
    if (error) {
      setSubmitError(error);
      setInternalDuplicating(false);
    }
  }, [error]);

  const busy = isDuplicating || internalDuplicating;

  // Handle escape key
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape" && !busy) {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, busy, onClose]);

  // Backward compatibility with initialDuplicatedProject prop
  if (initialDuplicatedProject) {
    return (
      <DuplicateSuccessModal
        open={open}
        projectName={initialDuplicatedProject.name}
        projectId={initialDuplicatedProject.id}
        onClose={onClose}
        onOpenProject={(id) => {
          onClose();
          onSwitchToProject?.(id);
        }}
      />
    );
  }

  if (!open) return null;

  async function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (busy) return;

    const trimmed = name.trim();
    const err = validateProjectName(trimmed);
    if (err) {
      setValidationError(err);
      inputRef.current?.focus();
      return;
    }

    setValidationError(null);
    setSubmitError(null);
    setInternalDuplicating(true);

    try {
      const created = await onDuplicate(trimmed);
      setInternalDuplicating(false);
      onClose();
      if (created && typeof created === "object" && "id" in created && onSuccess) {
        onSuccess(created);
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to duplicate project.");
      setInternalDuplicating(false);
    }
  }

  const displayError = validationError || submitError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs select-none animate-in fade-in duration-150"
      onMouseDown={() => {
        if (!busy) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="duplicate-project-title"
        className="w-full max-w-[420px] rounded-[16px] border border-[#E5E5E5] bg-white p-6 shadow-xl text-left font-sans animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit}>
          <div className="flex items-center justify-between mb-4">
            <ModalTitle as="h3" id="duplicate-project-title">
              Duplicate Project
            </ModalTitle>
            <button
              type="button"
              className="rounded p-1 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition disabled:opacity-50"
              onClick={onClose}
              aria-label="Close"
              disabled={busy}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div>
            <label htmlFor="duplicate-project-input" className="block text-xs font-medium text-[#171717] mb-1.5">
              Project name
            </label>
            <input
              id="duplicate-project-input"
              ref={inputRef}
              type="text"
              maxLength={60}
              disabled={busy}
              className={`h-[34px] w-full rounded-lg border bg-white px-3 text-xs text-[#171717] placeholder-[#8C95A6] outline-none transition focus:ring-1 disabled:bg-[#FAFAFA] disabled:text-[#8C95A6] ${
                displayError
                  ? "border-red-400 focus:border-red-500 focus:ring-red-500"
                  : "border-[#E5E5E5] focus:border-[#171717] focus:ring-[#171717]"
              }`}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (validationError) setValidationError(null);
                if (submitError) setSubmitError(null);
              }}
            />
            {displayError ? (
              <p className="mt-1.5 text-[11px] text-red-600">{displayError}</p>
            ) : null}
          </div>

          <div className="flex items-center justify-end gap-2 pt-6">
            <button
              type="button"
              onClick={onClose}
              disabled={busy}
              className="h-[38px] px-4 rounded-lg border border-[#E5E5E5] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F5F5F5] hover:border-[#D4D4D4] transition disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white hover:bg-[#DC2626] transition disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {busy ? (
                <>
                  <svg className="h-3.5 w-3.5 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="3" />
                    <path className="opacity-80" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  <span>Duplicating…</span>
                </>
              ) : (
                <span>Duplicate Project</span>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
