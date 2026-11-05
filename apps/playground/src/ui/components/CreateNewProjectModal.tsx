import React, { useEffect, useRef, useState } from "react";
import type { ProjectEnvironment } from "../projects/projectService";
import { ModalTitle } from "./ModalTitle";

export interface CreateNewProjectModalProps {
  open: boolean;
  onClose: () => void;
  onCreate: (name: string, environment: ProjectEnvironment) => void;
  isSubmitting?: boolean;
}

export function CreateNewProjectModal({
  open,
  onClose,
  onCreate,
  isSubmitting = false
}: CreateNewProjectModalProps) {
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [laravelVersion, setLaravelVersion] = useState<"12.x" | "13.x">("12.x");
  const [phpVersion, setPhpVersion] = useState<string>("8.3");
  const [submittingInternal, setSubmittingInternal] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setName("");
      setNameError(null);
      setLaravelVersion("12.x");
      setPhpVersion("8.3");
      setSubmittingInternal(false);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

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

  const busy = isSubmitting || submittingInternal;

  function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (busy) return;

    const trimmed = name.trim();
    const finalName = trimmed || "My Laravel Project";

    // Name validation
    if (/[<>:"/\\|?*\x00-\x1F]/.test(finalName)) {
      setNameError('Project name cannot contain / \\ : * ? " < > |');
      return;
    }
    if (finalName.length > 60) {
      setNameError("Project name must be 60 characters or less");
      return;
    }

    setSubmittingInternal(true);
    onCreate(finalName, {
      laravelVersion,
      phpVersion,
      database: "sqlite"
    });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40 backdrop-blur-xs select-none animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[460px] rounded-[16px] border border-[#E5E5E5] bg-white p-6 shadow-xl text-left font-sans"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between mb-4">
          <ModalTitle>Create New Project</ModalTitle>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#71717A] hover:bg-[#F5F5F5] hover:text-[#171717] transition"
            aria-label="Close"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Project Name */}
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1.5">
              Project name
            </label>
            <input
              ref={inputRef}
              type="text"
              placeholder="My Laravel Project"
              value={name}
              maxLength={60}
              onChange={(e) => {
                setName(e.target.value);
                if (nameError) setNameError(null);
              }}
              className={`h-[34px] w-full rounded-lg border bg-white px-3 text-xs text-[#171717] placeholder-[#8C95A6] outline-none transition focus:ring-1 ${nameError
                ? "border-red-400 focus:border-red-500 focus:ring-red-500"
                : "border-[#E5E5E5] focus:border-[#171717] focus:ring-[#171717]"
                }`}
            />
            {nameError ? (
              <p className="mt-1 text-[11px] text-red-600">{nameError}</p>
            ) : null}
          </div>

          {/* Versions Row: Laravel Version & PHP Version */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#171717] mb-1.5">
                Laravel version
              </label>
              <select
                value={laravelVersion}
                onChange={(e) => {
                  const newLaravel = e.target.value as "12.x" | "13.x";
                  setLaravelVersion(newLaravel);
                  if (newLaravel === "13.x" && phpVersion !== "8.3" && phpVersion !== "8.4") {
                    setPhpVersion("8.3");
                  }
                }}
                className="h-[34px] w-full rounded-lg border border-[#E5E5E5] bg-white px-2.5 text-xs text-[#171717] font-medium outline-none transition focus:border-[#171717] focus:ring-1 focus:ring-[#171717] cursor-pointer"
              >
                <option value="12.x">Laravel 12.x</option>
                <option value="13.x">Laravel 13.x</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#171717] mb-1.5">
                PHP version
              </label>
              <select
                value={phpVersion}
                onChange={(e) => setPhpVersion(e.target.value)}
                className="h-[34px] w-full rounded-lg border border-[#E5E5E5] bg-white px-2.5 text-xs text-[#171717] font-medium outline-none transition focus:border-[#171717] focus:ring-1 focus:ring-[#171717] cursor-pointer"
              >
                <option value="8.3">PHP 8.3</option>
                <option value="8.4">PHP 8.4</option>
              </select>
            </div>
          </div>

          {/* Database */}
          <div>
            <label className="block text-xs font-medium text-[#171717] mb-1.5">
              Database
            </label>
            <div className="h-[34px] w-full rounded-lg border border-[#E5E5E5] bg-[#FAFBFB] px-3 text-xs text-[#171717] font-medium flex items-center justify-between select-none">
              <span>SQLite</span>
              <span className="rounded bg-neutral-200/60 px-1.5 py-0.5 text-[10px] font-medium text-[#71717A]">
                Automatic
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-[#71717A]">
              Database setup is handled automatically.
            </p>
          </div>

          {/* Footer Actions */}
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
              className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white hover:bg-[#DC2626] transition disabled:opacity-50"
            >
              Create Project
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

