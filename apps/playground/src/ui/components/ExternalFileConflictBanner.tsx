import React from "react";
import type { ExternalFileConflict } from "../editor/documentSyncService";

export interface ExternalFileConflictBannerProps {
  conflict: ExternalFileConflict | null;
  onReloadFromDisk: (path: string) => void;
  onKeepEditorChanges: (path: string) => void;
}

function sourceLabel(source: ExternalFileConflict["source"]): string {
  switch (source) {
    case "terminal":
      return "a terminal command";
    case "external":
      return "an external folder change";
    case "import":
      return "a project import";
    case "search-replace":
      return "search and replace";
    case "snapshot":
      return "snapshot restoration";
    case "revert":
      return "file revert";
    case "explorer":
      return "the file explorer";
    case "runtime":
      return "runtime execution";
    default:
      return "an external operation";
  }
}

export function ExternalFileConflictBanner({
  conflict,
  onReloadFromDisk,
  onKeepEditorChanges
}: ExternalFileConflictBannerProps) {
  if (!conflict) return null;

  const isDeleted = conflict.kind === "deleted";
  const relPath = conflict.path.startsWith("/workspace/")
    ? conflict.path.slice("/workspace/".length)
    : conflict.path;

  return (
    <div
      role="alert"
      data-testid="external-file-conflict-banner"
      className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950"
    >
      <div className="min-w-0 flex-1">
        <span className="font-semibold">File changed externally:</span>{" "}
        <span className="font-mono font-medium">{relPath}</span> was{" "}
        {isDeleted ? "deleted" : "modified"} by {sourceLabel(conflict.source)} while you have unsaved edits.
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => onReloadFromDisk(conflict.path)}
          className="rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100 transition"
        >
          {isDeleted ? "Close Tab" : "Reload from Disk"}
        </button>
        <button
          type="button"
          onClick={() => onKeepEditorChanges(conflict.path)}
          className="rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-amber-700 transition"
        >
          Keep My Changes
        </button>
      </div>
    </div>
  );
}

