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
        className="flex w-full max-w-[380px] flex-col overflow-hidden rounded-2xl bg-white text-[#171B24] shadow-xl border border-[#E4E7EC] animate-in zoom-in-95 duration-150"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <form onSubmit={handleSubmit} className="p-6">
          <div className="flex items-center justify-between pb-3">
            <ModalTitle as="h3" id="rename-project-title">
              Rename Project
            </ModalTitle>
            <button
              type="button"
              className="rounded-full p-1 text-[#667085] hover:bg-[#F5F6F8] hover:text-[#171B24] transition"
              onClick={onClose}
              aria-label="Close"
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path strokeLinecap="round" strokeLinejoin="round" d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <div className="space-y-1.5 pt-1">
            <label htmlFor="rename-project-input" className="block text-xs font-medium text-[#667085]">
              Project name
            </label>
            <input
              id="rename-project-input"
              ref={inputRef}
              type="text"
              maxLength={60}
              className={`w-full rounded-xl border bg-white px-3.5 py-2 text-xs text-[#171B24] placeholder-[#667085] outline-none transition ${
                error
                  ? "border-[#F52B26] focus:border-[#F52B26] focus:ring-1 focus:ring-[#F52B26]"
                  : "border-[#E4E7EC] focus:border-[#F52B26] focus:ring-1 focus:ring-[#F52B26]"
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
              <p className="text-[11px] text-[#F52B26] mt-1">{error}</p>
            ) : (
              <p className="text-[11px] text-[#667085] mt-1">
                Updates the display name in your Playground header.
              </p>
            )}
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-6">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E4E7EC] bg-white px-3.5 py-1.5 text-xs font-medium text-[#171B24] hover:bg-[#F5F6F8] hover:border-slate-300 transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#F52B26] px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#e02619] active:scale-[0.98] transition"
            >
              Save
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

