import React from "react";
import type { SyncConflict } from "../sync/localFolderSyncService";

export interface ConflictResolutionModalProps {
  conflict: SyncConflict | null;
  onResolve: (choice: "local" | "playground") => void;
  onClose: () => void;
}

export function ConflictResolutionModal({
  conflict,
  onResolve,
  onClose
}: ConflictResolutionModalProps) {
  if (!conflict) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-[2px] p-4 select-none animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-[#E5E7EB] bg-white shadow-2xl ring-1 ring-black/5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-600 border border-amber-200">
              <svg className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
                <path
                  fillRule="evenodd"
                  d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 5a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 5Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                  clipRule="evenodd"
                />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold text-[#171717]">File Conflict Detected</h3>
              <p className="text-xs text-[#71717A] mt-0.5">
                <span className="font-mono text-[#171717]">{conflict.relativePath}</span> was modified on both sides.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#71717A] hover:bg-[#F4F4F5] hover:text-[#171717] transition"
          >
            <svg className="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
              <path d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z" />
            </svg>
          </button>
        </div>

        {/* Content Comparison */}
        <div className="p-5 space-y-4 text-xs">
          <p className="text-[#71717A]">
            Choose which version to keep. The other version will be replaced to restore two-way synchronization.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {/* Local Version */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-[#171717] flex items-center gap-1.5">
                    <svg className="h-3.5 w-3.5 text-blue-600" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M2 4.75C2 3.784 2.784 3 3.75 3h4.836c.464 0 .909.184 1.237.513l1.414 1.414a1.75 1.75 0 0 0 1.238.513h4.775c.966 0 1.75.784 1.75 1.75v8.5A1.75 1.75 0 0 1 17.25 17H3.75A1.75 1.75 0 0 1 2 15.25v-10.5Z" />
                    </svg>
                    Local Folder Version
                  </span>
                  <span className="text-[11px] text-[#71717A]">
                    {new Date(conflict.localModified).toLocaleTimeString()}
                  </span>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-white p-2 font-mono text-[11px] text-[#344054] max-h-36 overflow-y-auto whitespace-pre-wrap">
                  {conflict.localContent.slice(0, 300) || "(empty file)"}
                  {conflict.localContent.length > 300 ? "…" : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onResolve("local")}
                className="mt-3 w-full rounded-lg border border-blue-200 bg-blue-50 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-100 transition shadow-2xs"
              >
                Keep Local Version
              </button>
            </div>

            {/* Playground Version */}
            <div className="rounded-xl border border-[#E5E7EB] bg-[#FAFAFA] p-3.5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="font-semibold text-[#171717] flex items-center gap-1.5">
                    <svg className="h-3.5 w-3.5 text-[#F52B26]" viewBox="0 0 20 20" fill="currentColor">
                      <path d="M10 2a.75.75 0 0 1 .75.75v1.5a.75.75 0 0 1-1.5 0v-1.5A.75.75 0 0 1 10 2Zm0 13a.75.75 0 0 1 .75.75v1.5a.75.75 0 0 1-1.5 0v-1.5A.75.75 0 0 1 10 15Zm0-8a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z" />
                    </svg>
                    Playground Editor Version
                  </span>
                  <span className="text-[11px] text-[#71717A]">
                    {new Date(conflict.playgroundModified).toLocaleTimeString()}
                  </span>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-white p-2 font-mono text-[11px] text-[#344054] max-h-36 overflow-y-auto whitespace-pre-wrap">
                  {conflict.playgroundContent.slice(0, 300) || "(empty file)"}
                  {conflict.playgroundContent.length > 300 ? "…" : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onResolve("playground")}
                className="mt-3 w-full rounded-lg border border-red-200 bg-red-50 py-2 text-xs font-semibold text-[#F52B26] hover:bg-red-100 transition shadow-2xs"
              >
                Keep Playground Version
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F4F4F5] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-medium text-[#71717A] hover:bg-[#FAFAFA] hover:text-[#171717] transition shadow-2xs"
          >
            Decide Later
          </button>
        </div>
      </div>
    </div>
  );
}

