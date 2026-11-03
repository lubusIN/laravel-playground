import React, { useEffect, useMemo, useRef, useState } from "react";
import type { SnapshotMeta } from "../../php/client";
import { ModalTitle } from "./ModalTitle";

export function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let n = bytes;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${n.toFixed(u === 0 ? 0 : 1)} ${units[u]}`;
}

export function formatSnapshotDate(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const now = new Date();
    const isToday =
      d.getDate() === now.getDate() &&
      d.getMonth() === now.getMonth() &&
      d.getFullYear() === now.getFullYear();

    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const isYesterday =
      d.getDate() === yesterday.getDate() &&
      d.getMonth() === yesterday.getMonth() &&
      d.getFullYear() === yesterday.getFullYear();

    const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

    if (isToday) {
      return `Today, ${timeStr}`;
    }
    if (isYesterday) {
      return `Yesterday, ${timeStr}`;
    }

    const isCurrentYear = d.getFullYear() === now.getFullYear();
    const dateStr = d.toLocaleDateString([], {
      month: "short",
      day: "numeric",
      ...(isCurrentYear ? {} : { year: "numeric" })
    });
    return `${dateStr}, ${timeStr}`;
  } catch {
    return iso;
  }
}

export function generateDefaultSnapshotName(existingNames: string[] = []): string {
  const now = new Date();
  const datePart = now.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric"
  });
  const timePart = now.toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit"
  });
  const baseName = `Snapshot — ${datePart}, ${timePart}`;

  if (!existingNames.includes(baseName)) {
    return baseName;
  }

  let counter = 2;
  while (existingNames.includes(`${baseName} (${counter})`)) {
    counter++;
  }
  return `${baseName} (${counter})`;
}

export type SnapshotsModalProps = {
  open: boolean;
  snapshots: SnapshotMeta[];
  loading: boolean;
  onClose: () => void;
  onRefresh?: () => void;
  onSave: (name?: string) => Promise<void> | void;
  onRestore: (name: string, backupCurrent?: boolean) => Promise<void> | void;
  onDelete: (name: string) => Promise<void> | void;
  onRename?: (oldName: string, newName: string) => Promise<void> | void;
  onDownload?: (name: string) => Promise<void> | void;
};

export function SnapshotsModal({
  open,
  snapshots,
  loading,
  onClose,
  onSave,
  onRestore,
  onDelete,
  onRename,
  onDownload
}: SnapshotsModalProps) {
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  // Active dropdown menu for a row
  const [activeMenuSnapshot, setActiveMenuSnapshot] = useState<string | null>(null);

  // Restore confirmation state
  const [restoreTarget, setRestoreTarget] = useState<SnapshotMeta | null>(null);
  const [backupBeforeRestore, setBackupBeforeRestore] = useState(true);
  const [restoring, setRestoring] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<SnapshotMeta | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Rename dialog state
  const [renameTarget, setRenameTarget] = useState<SnapshotMeta | null>(null);
  const [renameInput, setRenameInput] = useState("");
  const [renaming, setRenaming] = useState(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  // Reset state when modal opens
  useEffect(() => {
    if (!open) return;
    setName("");
    setActionError(null);
    setSuccessNotice(null);
    setActiveMenuSnapshot(null);
    setRestoreTarget(null);
    setDeleteTarget(null);
    setRenameTarget(null);
    setTimeout(() => inputRef.current?.focus(), 50);
  }, [open]);

  // Close three-dot menu on outside click
  useEffect(() => {
    if (!activeMenuSnapshot) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setActiveMenuSnapshot(null);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [activeMenuSnapshot]);

  // Auto-dismiss success notification
  useEffect(() => {
    if (!successNotice) return;
    const t = setTimeout(() => setSuccessNotice(null), 3500);
    return () => clearTimeout(t);
  }, [successNotice]);

  const existingNames = useMemo(() => snapshots.map((s) => s.name), [snapshots]);

  // Sort newest first
  const sortedSnapshots = useMemo(() => {
    return [...snapshots].sort((a, b) => {
      const timeA = a.updatedAt ? Date.parse(a.updatedAt) || 0 : 0;
      const timeB = b.updatedAt ? Date.parse(b.updatedAt) || 0 : 0;
      return timeB - timeA || a.name.localeCompare(b.name);
    });
  }, [snapshots]);

  if (!open) return null;

  async function handleCreateSnapshot() {
    if (creating || loading) return;
    setActionError(null);
    setSuccessNotice(null);

    const trimmed = name.trim();
    const finalName = trimmed ? trimmed.slice(0, 80) : generateDefaultSnapshotName(existingNames);

    setCreating(true);
    try {
      await onSave(finalName);
      setName("");
      setSuccessNotice(`Snapshot created: ${finalName}`);
    } catch (err: any) {
      setActionError(err instanceof Error ? err.message : "Couldn't create the snapshot. Please try again.");
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmRestore() {
    if (!restoreTarget || restoring) return;
    setActionError(null);
    setRestoring(true);
    try {
      await onRestore(restoreTarget.name, backupBeforeRestore);
      setSuccessNotice(`Snapshot restored: ${restoreTarget.name}`);
      setRestoreTarget(null);
    } catch (err: any) {
      setActionError(err instanceof Error ? err.message : "Couldn't restore this snapshot. Your current project has not been changed.");
    } finally {
      setRestoring(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget || deleting) return;
    setActionError(null);
    setDeleting(true);
    try {
      await onDelete(deleteTarget.name);
      setSuccessNotice(`Snapshot deleted: ${deleteTarget.name}`);
      setDeleteTarget(null);
    } catch (err: any) {
      setActionError(err instanceof Error ? err.message : "Couldn't delete the snapshot. Please try again.");
    } finally {
      setDeleting(false);
    }
  }

  async function handleConfirmRename() {
    if (!renameTarget || renaming) return;
    const trimmed = renameInput.trim().slice(0, 80);
    if (!trimmed) {
      setActionError("Snapshot name cannot be empty.");
      return;
    }
    if (trimmed === renameTarget.name) {
      setRenameTarget(null);
      return;
    }
    if (existingNames.includes(trimmed)) {
      setActionError(`A snapshot named "${trimmed}" already exists.`);
      return;
    }

    if (!onRename) {
      setRenameTarget(null);
      return;
    }

    setActionError(null);
    setRenaming(true);
    try {
      await onRename(renameTarget.name, trimmed);
      setSuccessNotice(`Renamed to "${trimmed}"`);
      setRenameTarget(null);
    } catch (err: any) {
      setActionError(err instanceof Error ? err.message : "Couldn't rename the snapshot. Please try again.");
    } finally {
      setRenaming(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[720px] max-h-[85vh] flex-col overflow-hidden rounded-xl border border-[#DADDE2] bg-white text-[#171717] shadow-xl animate-in zoom-in-95 duration-150 relative"
        onMouseDown={(e) => e.stopPropagation()}
      >
        {/* ============================================================== */}
        {/* 1. HEADER */}
        {/* ============================================================== */}
        <div className="flex shrink-0 items-start justify-between border-b border-[#DADDE2] px-6 py-4">
          <div>
            <ModalTitle>Snapshots</ModalTitle>
            <p className="mt-0.5 text-xs text-[#667085]">
              Save and restore your project at any point.
            </p>
          </div>
          <button
            type="button"
            className="rounded-lg p-1 text-[#667085] hover:bg-[#F6F6F6] hover:text-[#171717] transition"
            onClick={onClose}
            aria-label="Close"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Action Error / Success Feedback */}
        {actionError ? (
          <div className="border-b border-red-200 bg-red-50 px-6 py-2.5 text-xs font-medium text-red-700 flex items-center justify-between">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="text-red-500 hover:text-red-700 text-xs ml-2"
            >
              ✕
            </button>
          </div>
        ) : null}

        {successNotice ? (
          <div className="border-b border-neutral-200 bg-[#F6F6F6] px-6 py-2 text-xs font-medium text-[#171717] flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <svg className="h-3.5 w-3.5 text-[#171717]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
              </svg>
              <span>{successNotice}</span>
            </span>
            <button
              type="button"
              onClick={() => setSuccessNotice(null)}
              className="text-[#667085] hover:text-[#171717] text-xs ml-2"
            >
              ✕
            </button>
          </div>
        ) : null}

        {/* ============================================================== */}
        {/* 2. CREATION FORM (Compact inline layout) */}
        {/* ============================================================== */}
        <div className="border-b border-[#DADDE2] bg-[#FAFBFB] px-6 py-3.5">
          <div className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              className="h-[38px] flex-1 rounded-lg border border-[#DADDE2] bg-white px-3.5 text-xs text-[#171717] placeholder-[#667085] outline-none transition focus:border-[#171717] focus:ring-1 focus:ring-[#171717]"
              placeholder="Snapshot name (optional)"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  onClose();
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  handleCreateSnapshot();
                }
              }}
            />
            <button
              type="button"
              className="h-[38px] rounded-lg bg-[#EF3028] px-4 text-xs font-semibold text-white shadow-2xs transition hover:bg-[#DC2626] disabled:opacity-50 shrink-0 flex items-center gap-1.5"
              disabled={creating || loading}
              onClick={handleCreateSnapshot}
            >
              {creating ? (
                <>
                  <svg className="h-3.5 w-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  <span>Creating…</span>
                </>
              ) : (
                <span>Create Snapshot</span>
              )}
            </button>
          </div>
          <p className="mt-1.5 text-[11px] text-[#667085]">
            Includes project files and SQLite database.
          </p>
        </div>

        {/* ============================================================== */}
        {/* 3. SNAPSHOT LIST */}
        {/* ============================================================== */}
        <div className="flex shrink-0 items-center justify-between px-6 pt-4 pb-2 border-b border-[#DADDE2] bg-white">
          <span className="text-xs font-semibold text-[#171717]">Your snapshots</span>
          <span className="text-xs text-[#667085]">
            {snapshots.length} {snapshots.length === 1 ? "saved" : "saved"}
          </span>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-2 min-h-[140px] max-h-[380px]">
          {loading && !snapshots.length ? (
            <div className="py-12 text-center text-xs text-[#667085] italic">Loading snapshots…</div>
          ) : sortedSnapshots.length > 0 ? (
            <div className="divide-y divide-[#DADDE2]/60">
              {sortedSnapshots.map((s) => (
                <div
                  key={s.name}
                  className="group flex items-center justify-between py-2.5 px-2 hover:bg-[#F6F6F6] rounded-lg transition"
                >
                  <div className="min-w-0 pr-4">
                    <div className="text-xs font-semibold text-[#171717] truncate max-w-[340px] sm:max-w-[440px]" title={s.name}>
                      {s.name}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[#667085] flex items-center gap-1.5">
                      <span>{formatSnapshotDate(s.updatedAt)}</span>
                      {s.bytes > 0 ? (
                        <>
                          <span className="text-[#DADDE2]">·</span>
                          <span>{formatSize(s.bytes)}</span>
                        </>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 relative">
                    <button
                      type="button"
                      className="rounded-lg border border-[#DADDE2] bg-white px-2.5 py-1 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                      onClick={() => {
                        setActiveMenuSnapshot(null);
                        setRestoreTarget(s);
                      }}
                    >
                      Restore
                    </button>

                    <div className="relative">
                      <button
                        type="button"
                        className="rounded-lg p-1 text-[#667085] hover:bg-[#EAEAEA] hover:text-[#171717] transition"
                        title="More options"
                        onClick={(e) => {
                          e.stopPropagation();
                          setActiveMenuSnapshot((cur) => (cur === s.name ? null : s.name));
                        }}
                      >
                        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM18.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" />
                        </svg>
                      </button>

                      {/* Three-dot Dropdown Menu */}
                      {activeMenuSnapshot === s.name ? (
                        <div
                          ref={menuRef}
                          className="absolute right-0 top-full mt-1 z-30 w-36 rounded-lg border border-[#DADDE2] bg-white py-1 shadow-lg text-xs"
                          onMouseDown={(e) => e.stopPropagation()}
                        >
                          {onRename ? (
                            <button
                              type="button"
                              className="w-full px-3 py-1.5 text-left text-[#171717] hover:bg-[#F6F6F6] flex items-center gap-2"
                              onClick={() => {
                                setActiveMenuSnapshot(null);
                                setRenameTarget(s);
                                setRenameInput(s.name);
                              }}
                            >
                              <svg className="h-3.5 w-3.5 text-[#667085]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L6.832 19.82a4.5 4.5 0 0 1-1.897 1.13l-2.685.8.8-2.685a4.5 4.5 0 0 1 1.13-1.897L16.863 4.487Zm0 0L19.5 7.125" />
                              </svg>
                              <span>Rename</span>
                            </button>
                          ) : null}

                          {onDownload ? (
                            <button
                              type="button"
                              className="w-full px-3 py-1.5 text-left text-[#171717] hover:bg-[#F6F6F6] flex items-center gap-2"
                              onClick={() => {
                                setActiveMenuSnapshot(null);
                                onDownload(s.name);
                              }}
                            >
                              <svg className="h-3.5 w-3.5 text-[#667085]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5M16.5 12 12 16.5m0 0L7.5 12m4.5 4.5V3" />
                              </svg>
                              <span>Download</span>
                            </button>
                          ) : null}

                          <button
                            type="button"
                            className="w-full px-3 py-1.5 text-left text-red-600 hover:bg-red-50 flex items-center gap-2 border-t border-[#DADDE2]/60 mt-1 pt-1"
                            onClick={() => {
                              setActiveMenuSnapshot(null);
                              setDeleteTarget(s);
                            }}
                          >
                            <svg className="h-3.5 w-3.5 text-red-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" />
                            </svg>
                            <span>Delete</span>
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* ============================================================== */
            /* 4. COMPACT EMPTY STATE */
            /* ============================================================== */
            <div className="py-10 text-center flex flex-col items-center justify-center">
              <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#F6F6F6] text-[#667085] mb-2">
                <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" />
                  <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0ZM18.75 10.5h.008v.008h-.008V10.5Z" />
                </svg>
              </div>
              <div className="text-xs font-semibold text-[#171717] mb-1">No snapshots yet</div>
              <p className="text-[11px] text-[#667085] max-w-xs">
                Create a restore point before making major changes to your project.
              </p>
            </div>
          )}
        </div>

        {/* ============================================================== */}
        {/* 5. RESTORE CONFIRMATION DIALOG (OVERLAY) */}
        {/* ============================================================== */}
        {restoreTarget ? (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-2xs p-4 animate-in fade-in duration-100">
            <div className="w-full max-w-md rounded-xl border border-[#DADDE2] bg-white p-5 shadow-xl animate-in zoom-in-95 duration-100">
              <ModalTitle as="h3">Restore snapshot?</ModalTitle>
              <p className="mt-1.5 text-xs text-[#525252] leading-relaxed">
                Your project files and SQLite database will be restored to the state saved in <strong className="text-[#171717]">‘{restoreTarget.name}’</strong>. Current changes may be lost.
              </p>

              <label className="mt-3.5 flex items-center gap-2 text-xs text-[#171717] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={backupBeforeRestore}
                  onChange={(e) => setBackupBeforeRestore(e.target.checked)}
                  className="rounded border-[#DADDE2] text-[#EF3028] focus:ring-[#EF3028]"
                />
                <span>Save current state before restoring</span>
              </label>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={restoring}
                  className="rounded-lg border border-[#DADDE2] bg-white px-3 py-1.5 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                  onClick={() => setRestoreTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={restoring}
                  className="rounded-lg bg-[#EF3028] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626] transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50"
                  onClick={handleConfirmRestore}
                >
                  {restoring ? (
                    <>
                      <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                      </svg>
                      <span>Restoring…</span>
                    </>
                  ) : (
                    <span>Restore Snapshot</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* ============================================================== */}
        {/* 6. DELETE CONFIRMATION DIALOG (OVERLAY) */}
        {/* ============================================================== */}
        {deleteTarget ? (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-2xs p-4 animate-in fade-in duration-100">
            <div className="w-full max-w-sm rounded-xl border border-[#DADDE2] bg-white p-5 shadow-xl animate-in zoom-in-95 duration-100">
              <ModalTitle as="h3">Delete snapshot?</ModalTitle>
              <p className="mt-1.5 text-xs text-[#525252] leading-relaxed">
                This snapshot will be permanently deleted. This action cannot be undone.
              </p>

              <div className="mt-5 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={deleting}
                  className="rounded-lg border border-[#DADDE2] bg-white px-3 py-1.5 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                  onClick={() => setDeleteTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  className="rounded-lg bg-[#EF3028] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#DC2626] transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50"
                  onClick={handleConfirmDelete}
                >
                  {deleting ? (
                    <>
                      <svg className="h-3 w-3 animate-spin" viewBox="0 0 24 24" fill="none">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                      </svg>
                      <span>Deleting…</span>
                    </>
                  ) : (
                    <span>Delete Snapshot</span>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* ============================================================== */}
        {/* 7. RENAME DIALOG (OVERLAY) */}
        {/* ============================================================== */}
        {renameTarget ? (
          <div className="absolute inset-0 z-40 flex items-center justify-center bg-black/30 backdrop-blur-2xs p-4 animate-in fade-in duration-100">
            <div className="w-full max-w-sm rounded-xl border border-[#DADDE2] bg-white p-5 shadow-xl animate-in zoom-in-95 duration-100">
              <ModalTitle as="h3">Rename snapshot</ModalTitle>
              <div className="mt-3">
                <input
                  type="text"
                  autoFocus
                  className="h-[36px] w-full rounded-lg border border-[#DADDE2] bg-white px-3 text-xs text-[#171717] outline-none transition focus:border-[#171717] focus:ring-1 focus:ring-[#171717]"
                  value={renameInput}
                  onChange={(e) => setRenameInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setRenameTarget(null);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      handleConfirmRename();
                    }
                  }}
                />
              </div>

              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={renaming}
                  className="rounded-lg border border-[#DADDE2] bg-white px-3 py-1.5 text-xs font-medium text-[#171717] hover:bg-[#F6F6F6] transition shadow-2xs"
                  onClick={() => setRenameTarget(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={renaming || !renameInput.trim()}
                  className="rounded-lg bg-[#171717] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#262626] transition shadow-2xs flex items-center gap-1.5 disabled:opacity-50"
                  onClick={handleConfirmRename}
                >
                  {renaming ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
