import React, { useEffect, useRef, useState } from "react";
import { ModalTitle } from "./ModalTitle";

export type RenameProjectModalProps = {
  open: boolean;
  currentName: string;
  onClose: () => void;
  onRename: (newName: string) => void;
};

export function RenameProjectModal({
  open,
  currentName,
  onClose,
  onRename
}: RenameProjectModalProps) {
  const [name, setName] = useState(currentName);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setName(currentName);
      setError(null);
      setTimeout(() => {
        if (inputRef.current) {
          inputRef.current.focus();
          inputRef.current.select();
        }
      }, 0);
    }
  }, [open, currentName]);

  if (!open) return null;

  function handleSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Project name cannot be empty.");
      inputRef.current?.focus();
      return;
    }
    if (trimmed.length > 60) {
      setError("Project name must be 60 characters or less.");
      inputRef.current?.focus();
      return;
    }
    setError(null);
    onRename(trimmed);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150 select-none"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="rename-project-title"
        className="w-full max-w-[420px] rounded-[16px] border border-[#E5E5E5] bg-white p-6 shadow-xl text-left font-sans animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit}>
          <div className="flex items-center justify-between mb-4">
            <ModalTitle as="h3" id="rename-project-title">
              Rename Project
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
            <label htmlFor="rename-project-input" className="block text-xs font-medium text-[#171717] mb-1.5">
              Project name
            </label>
            <input
              id="rename-project-input"
              ref={inputRef}
              type="text"
              maxLength={60}
              className={`h-[34px] w-full rounded-lg border bg-white px-3 text-xs text-[#171717] placeholder-[#8C95A6] outline-none transition focus:ring-1 ${
                error
                  ? "border-red-400 focus:border-red-500 focus:ring-red-500"
                  : "border-[#E5E5E5] focus:border-[#171717] focus:ring-[#171717]"
              }`}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (error) setError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                }
              }}
            />
            {error ? (
              <p className="mt-1.5 text-[11px] text-red-600">{error}</p>
            ) : (
              <p className="mt-1.5 text-[11px] text-[#6B6B6B]">
                Updates the display name in your Playground.
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-6">
            <button
              type="button"
              onClick={onClose}
              className="h-[38px] px-4 rounded-lg border border-[#E5E5E5] bg-white text-[13px] font-medium text-[#171717] hover:bg-[#F5F5F5] hover:border-[#D4D4D4] transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-[38px] px-4 rounded-lg bg-[#EF3028] text-[13px] font-semibold text-white hover:bg-[#DC2626] transition disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

