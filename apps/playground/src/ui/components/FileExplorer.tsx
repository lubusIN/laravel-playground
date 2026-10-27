import React, { useEffect, useMemo, useState } from "react";
import type { FsEntry, PlaygroundApi } from "../../php/client";

type NodeState = {
  expanded: boolean;
  loading: boolean;
  children: FsEntry[] | null;
};

type ContextMenuState =
  | null
  | {
      x: number;
      y: number;
      target: FsEntry;
    };

type DialogState =
  | null
  | { type: "newFile" | "newFolder"; baseDir: string; value: string }
  | { type: "rename"; target: FsEntry; value: string }
  | { type: "delete"; target: FsEntry };

function basename(p: string): string {
  if (p === "/") return "/";
  const parts = p.split("/").filter(Boolean);
  return parts[parts.length - 1] ?? p;
}

function dirname(p: string): string {
  const idx = p.lastIndexOf("/");
  if (idx <= 0) return "/";
  return p.slice(0, idx) || "/";
}

function FileIcon({ entry, expanded }: { entry: FsEntry; expanded?: boolean }) {
  const isDir = entry.type === "dir";
  const name = entry.name.toLowerCase();
  const cls = "h-4 w-4 shrink-0";
  const stroke = "currentColor";

  if (isDir) {
    return (
      <svg className={`${cls} text-amber-500/90`} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8">
        <path d="M3 7a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
        {expanded ? <path d="M7 10h10" /> : null}
      </svg>
    );
  }

  const ext = (() => {
    if (name.endsWith(".blade.php")) return "blade";
    const idx = name.lastIndexOf(".");
    return idx === -1 ? "" : name.slice(idx + 1);
  })();

  const tint =
    ext === "php" || ext === "blade"
      ? "text-indigo-600"
      : ext === "json"
        ? "text-amber-600"
        : ext === "css"
          ? "text-blue-600"
          : ext === "js" || ext === "ts" || ext === "tsx"
            ? "text-amber-600"
            : name === ".env"
              ? "text-emerald-600"
              : "text-slate-500";

  return (
    <svg className={`${cls} ${tint}`} viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.8">
      <path d="M8 3h7l4 4v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
      <path d="M15 3v5h5" />
    </svg>
  );
}

export function FileExplorer({
  api,
  selectedPath,
  onSelectFile,
  onFsChanged,
  onRenamePath,
  onDeletePath,
  onCollapse,
  onOpenChanges
}: {
  api: PlaygroundApi;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  onFsChanged?: () => void;
  onRenamePath?: (fromPath: string, toPath: string) => Promise<void>;
  onDeletePath?: (path: string) => Promise<void>;
  onCollapse?: () => void;
  onOpenChanges?: () => void;
}) {
  const root = "/workspace";
  const defaultExpandedNames = useMemo(
    () => new Set(["app", "bootstrap", "config", "database", "public", "resources", "routes", "storage"]),
    []
  );

  const placeholderRootChildren: FsEntry[] = useMemo(
    () => [
      { name: "app", path: "/workspace/app", type: "dir" },
      { name: "bootstrap", path: "/workspace/bootstrap", type: "dir" },
      { name: "config", path: "/workspace/config", type: "dir" },
      { name: "database", path: "/workspace/database", type: "dir" },
      { name: "public", path: "/workspace/public", type: "dir" },
      { name: "resources", path: "/workspace/resources", type: "dir" },
      { name: "routes", path: "/workspace/routes", type: "dir" },
      { name: "storage", path: "/workspace/storage", type: "dir" },
      { name: ".env", path: "/workspace/.env", type: "file" },
      { name: "artisan", path: "/workspace/artisan", type: "file" }
    ],
    []
  );

  const [nodes, setNodes] = useState<Record<string, NodeState>>({
    [root]: { expanded: true, loading: true, children: placeholderRootChildren }
  });
  const [didAutoExpand, setDidAutoExpand] = useState(false);
  const [busyFs, setBusyFs] = useState(false);
  const [ctx, setCtx] = useState<ContextMenuState>(null);
  const [dialog, setDialog] = useState<DialogState>(null);

  const expandedPaths = useMemo(() => Object.entries(nodes).filter(([, s]) => s.expanded).map(([p]) => p), [nodes]);

  async function ensureLoaded(path: string) {
    setNodes((prev) => {
      const existing = prev[path];
      return {
        ...prev,
        [path]: {
          expanded: existing?.expanded ?? false,
          loading: true,
          children: existing?.children ?? null
        }
      };
    });

    try {
      const children = await api.list(path);
      setNodes((prev) => ({
        ...prev,
        [path]: { expanded: prev[path]?.expanded ?? false, loading: false, children }
      }));
    } catch {
      setNodes((prev) => ({
        ...prev,
        [path]: { expanded: prev[path]?.expanded ?? false, loading: false, children: [] }
      }));
    }
  }

  async function toggleDir(path: string) {
    const current = nodes[path];
    const nextExpanded = !(current?.expanded ?? false);
    setNodes((prev) => ({
      ...prev,
      [path]: { expanded: nextExpanded, loading: current?.loading ?? false, children: current?.children ?? null }
    }));
    if (nextExpanded && !current?.children && !current?.loading) {
      await ensureLoaded(path);
    }
  }

  useEffect(() => {
    ensureLoaded(root).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (didAutoExpand) return;
    const rootState = nodes[root];
    if (!rootState || rootState.loading || !rootState.children) return;
    setDidAutoExpand(true);

    // Expand common Laravel folders so the initial view matches user expectations.
    const toExpand = rootState.children
      .filter((c) => c.type === "dir" && defaultExpandedNames.has(c.name))
      .map((c) => c.path);

    Promise.all(
      toExpand.map(async (p) => {
        setNodes((prev) => ({
          ...prev,
          [p]: prev[p] ?? { expanded: true, loading: true, children: null }
        }));
        await ensureLoaded(p);
        setNodes((prev) => {
          const cur = prev[p];
          if (!cur) return prev;
          return { ...prev, [p]: { ...cur, expanded: true } };
        });
      })
    ).catch(() => {});
  }, [defaultExpandedNames, didAutoExpand, nodes, root]);

  async function refreshExpanded() {
    await Promise.all([ensureLoaded(root), ...expandedPaths.map((p) => ensureLoaded(p))]);
    onFsChanged?.();
  }

  function toWorkspacePath(input: string): string {
    const raw = input.trim();
    if (!raw) return "";
    if (raw.startsWith("/workspace/")) return raw;
    if (raw.startsWith("/")) return `/workspace${raw}`;
    return `/workspace/${raw}`;
  }

  async function createFile(abs: string) {
    setBusyFs(true);
    try {
      await api.writeText(abs, "");
      await refreshExpanded();
      onSelectFile(abs);
    } finally {
      setBusyFs(false);
    }
  }

  async function createFolder(abs: string) {
    setBusyFs(true);
    try {
      await api.mkdir(abs);
      await refreshExpanded();
    } finally {
      setBusyFs(false);
    }
  }

  async function renameSelected(entry: FsEntry, nextPath: string) {
    if (entry.path === root) return;
    const next = toWorkspacePath(nextPath);
    if (!next || next === entry.path) return;
    setBusyFs(true);
    try {
      if (onRenamePath) await onRenamePath(entry.path, next);
      else await api.renamePath(entry.path, next);
      await refreshExpanded();
      onSelectFile(next);
    } finally {
      setBusyFs(false);
    }
  }

  async function deleteSelected(entry: FsEntry) {
    if (entry.path === root) return;
    setBusyFs(true);
    try {
      if (onDeletePath) await onDeletePath(entry.path);
      else await api.deletePath(entry.path);
      await refreshExpanded();
    } finally {
      setBusyFs(false);
    }
  }

  function openNewFileDialog(baseDir: string) {
    setDialog({ type: "newFile", baseDir, value: `${baseDir.replace("/workspace", "")}/new.php` });
  }

  function openNewFolderDialog(baseDir: string) {
    setDialog({ type: "newFolder", baseDir, value: `${baseDir.replace("/workspace", "")}/NewFolder` });
  }

  function openRenameDialog(entry: FsEntry) {
    setDialog({ type: "rename", target: entry, value: entry.path });
  }

  function openDeleteDialog(entry: FsEntry) {
    setDialog({ type: "delete", target: entry });
  }

  async function submitDialog() {
    if (!dialog) return;
    if (dialog.type === "newFile") {
      const abs = toWorkspacePath(dialog.value);
      if (!abs) return;
      setDialog(null);
      await createFile(abs);
      return;
    }
    if (dialog.type === "newFolder") {
      const abs = toWorkspacePath(dialog.value);
      if (!abs) return;
      setDialog(null);
      await createFolder(abs);
      return;
    }
    if (dialog.type === "rename") {
      const abs = toWorkspacePath(dialog.value);
      if (!abs) return;
      const entry = dialog.target;
      setDialog(null);
      await renameSelected(entry, abs);
      return;
    }
    if (dialog.type === "delete") {
      const entry = dialog.target;
      setDialog(null);
      await deleteSelected(entry);
    }
  }

  function renderDir(dirPath: string, depth: number) {
    const state = nodes[dirPath];
    const children = state?.children ?? [];

    return (
      <div key={dirPath}>
        {children.map((entry) => {
          const isDir = entry.type === "dir";
          const pad = depth * 12;
          const active = selectedPath === entry.path;
          const entryState = isDir ? nodes[entry.path] : null;
          return (
            <div key={entry.path}>
              <div
                className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-200/70 transition ${
                  active ? "bg-red-50 text-red-600 font-semibold" : "text-slate-700"
                }`}
                style={{ paddingLeft: 10 + pad }}
                onClick={() => (isDir ? toggleDir(entry.path) : onSelectFile(entry.path))}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCtx({ x: e.clientX, y: e.clientY, target: entry });
                }}
                title={entry.path}
              >
                <span className="mono text-slate-400">
                  {isDir ? (entryState?.expanded ? "▾" : "▸") : " "}
                </span>
                <FileIcon entry={entry} expanded={!!entryState?.expanded} />
                <span className="mono truncate">{entry.name}</span>
              </div>
              {isDir && (entryState?.expanded ?? false) ? (
                entryState?.loading ? (
                  <div className="px-4 py-1 text-xs text-slate-400" style={{ paddingLeft: 34 + pad }}>
                    loading…
                  </div>
                ) : (
                  renderDir(entry.path, depth + 1)
                )
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div
      className="flex h-full flex-col bg-[#f8f9fa] text-slate-800"
      onMouseDown={() => setCtx(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") setCtx(null);
      }}
      tabIndex={-1}
    >
      <div className="flex h-9 shrink-0 items-center justify-between border-b border-slate-200 bg-[#f1f3f5] px-3">
        <div className="text-xs font-semibold text-slate-800">Files</div>
        <div className="flex items-center gap-1.5">
          <button
            className="rounded border border-slate-300/80 bg-white p-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs disabled:opacity-40 transition"
            disabled={busyFs}
            title="New file"
            onClick={(e) => {
              e.stopPropagation();
              const baseDir = selectedPath ? dirname(selectedPath) : root;
              openNewFileDialog(baseDir);
            }}
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M8 3h7l4 4v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z" />
              <path d="M15 3v5h5" />
              <path d="M12 12v6" />
              <path d="M9 15h6" />
            </svg>
          </button>
          <button
            className="rounded border border-slate-300/80 bg-white p-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs disabled:opacity-40 transition"
            disabled={busyFs}
            title="New folder"
            onClick={(e) => {
              e.stopPropagation();
              const baseDir = selectedPath ? dirname(selectedPath) : root;
              openNewFolderDialog(baseDir);
            }}
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M3 7a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              <path d="M12 11v8" />
              <path d="M8 15h8" />
            </svg>
          </button>
          <button
            className="rounded border border-slate-300/80 bg-white p-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs transition"
            onClick={(e) => {
              e.stopPropagation();
              // Reload just the expanded folders.
              Promise.all([ensureLoaded(root), ...expandedPaths.map((p) => ensureLoaded(p))]).catch(() => {});
            }}
            title="Refresh"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M21 12a9 9 0 1 1-2.64-6.36" />
              <path d="M21 3v6h-6" />
            </svg>
          </button>
          {onOpenChanges ? (
            <button
              className="rounded border border-slate-300/80 bg-white p-1 text-xs text-slate-600 hover:bg-slate-100 hover:text-slate-900 shadow-2xs transition"
              onClick={(e) => {
                e.stopPropagation();
                onOpenChanges();
              }}
              title="Tracked Changes"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor">
                <path fillRule="evenodd" d="M15.97 2.47a.75.75 0 0 1 1.06 0l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 1 1-1.06-1.06l3.22-3.22H7.5a.75.75 0 0 1 0-1.5h11.69l-3.22-3.22a.75.75 0 0 1 0-1.06Zm-7.94 9a.75.75 0 0 1 0 1.06l-3.22 3.22H16.5a.75.75 0 0 1 0 1.5H4.81l3.22 3.22a.75.75 0 1 1-1.06 1.06l-4.5-4.5a.75.75 0 0 1 0-1.06l4.5-4.5a.75.75 0 0 1 1.06 0Z" clipRule="evenodd" />
              </svg>
            </button>
          ) : null}
        </div>
      </div>
      <div className="flex-1 overflow-auto px-2 py-2">
        <div
          className={`flex cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-slate-200/70 transition ${
            selectedPath === root ? "bg-red-50 text-red-600 font-semibold" : "text-slate-700"
          }`}
          onClick={() => toggleDir(root)}
          onContextMenu={(e) => {
            e.preventDefault();
            setCtx({ x: e.clientX, y: e.clientY, target: { name: "workspace", path: root, type: "dir" } });
          }}
        >
          <span className="mono text-slate-400">{nodes[root]?.expanded ? "▾" : "▸"}</span>
          <FileIcon entry={{ name: "workspace", path: root, type: "dir" }} expanded={!!nodes[root]?.expanded} />
          <span className="mono truncate">{basename(root)}</span>
        </div>
        {nodes[root]?.expanded ? (
          nodes[root]?.loading ? (
            <div className="px-4 py-1 text-xs text-slate-400">loading…</div>
          ) : (
            renderDir(root, 1)
          )
        ) : null}
      </div>

      {ctx ? (
        <div
          className="fixed z-50 min-w-[220px] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-800 shadow-xl"
          style={{ left: Math.min(ctx.x, window.innerWidth - 240), top: Math.min(ctx.y, window.innerHeight - 220) }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-500 font-mono">
            {ctx.target.path.replace("/workspace/", "") || "workspace"}
          </div>
          <div className="py-1">
            <button
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              disabled={busyFs}
              onMouseDown={(e) => {
                e.preventDefault();
                const baseDir = ctx.target.type === "dir" ? ctx.target.path : dirname(ctx.target.path);
                setCtx(null);
                openNewFileDialog(baseDir);
              }}
            >
              New File…
            </button>
            <button
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              disabled={busyFs}
              onMouseDown={(e) => {
                e.preventDefault();
                const baseDir = ctx.target.type === "dir" ? ctx.target.path : dirname(ctx.target.path);
                setCtx(null);
                openNewFolderDialog(baseDir);
              }}
            >
              New Folder…
            </button>
            <div className="my-1 border-t border-slate-200" />
            <button
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              disabled={busyFs || ctx.target.path === root}
              onMouseDown={(e) => {
                e.preventDefault();
                const entry = ctx.target;
                setCtx(null);
                openRenameDialog(entry);
              }}
            >
              Rename…
            </button>
            <button
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-red-600 hover:bg-red-50 disabled:opacity-40"
              disabled={busyFs || ctx.target.path === root}
              onMouseDown={(e) => {
                e.preventDefault();
                const entry = ctx.target;
                setCtx(null);
                openDeleteDialog(entry);
              }}
            >
              Delete
            </button>
          </div>
        </div>
      ) : null}

      {dialog ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 backdrop-blur-[2px] p-4"
          onMouseDown={() => setDialog(null)}
        >
          <div
            className="mt-16 w-full max-w-[560px] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-2xl"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="border-b border-slate-200 px-4 py-3 bg-white">
              <div className="text-sm font-semibold text-slate-900">
                {dialog.type === "newFile"
                  ? "New File"
                  : dialog.type === "newFolder"
                    ? "New Folder"
                    : dialog.type === "rename"
                      ? "Rename"
                      : "Delete"}
              </div>
              <div className="mt-1 text-xs text-slate-500">
                {dialog.type === "delete"
                  ? `Delete ${dialog.target.path.replace("/workspace/", "")}?`
                  : "Path is relative to /workspace (you can also paste /workspace/...)."}
              </div>
            </div>

            {dialog.type !== "delete" ? (
              <div className="px-4 py-4 bg-white">
                <input
                  className="mono w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs"
                  value={dialog.value}
                  onChange={(e) => {
                    const v = e.target.value;
                    setDialog((prev) => (prev && "value" in prev ? { ...prev, value: v } : prev));
                  }}
                  autoFocus
                  placeholder="/routes/web.php"
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      e.preventDefault();
                      setDialog(null);
                    } else if (e.key === "Enter") {
                      e.preventDefault();
                      submitDialog().catch(() => {});
                    }
                  }}
                />
              </div>
            ) : (
              <div className="px-4 py-4 text-sm text-slate-600 bg-white">This cannot be undone.</div>
            )}

            <div className="flex items-center justify-end gap-2 border-t border-slate-200 bg-slate-50 px-4 py-3">
              <button
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-100 shadow-2xs transition"
                onClick={() => setDialog(null)}
              >
                Cancel
              </button>
              <button
                className="rounded-lg bg-[#ff2d20] px-3 py-1.5 text-xs text-white hover:bg-[#e02619] disabled:opacity-50 font-medium transition shadow-sm"
                disabled={busyFs}
                onClick={() => submitDialog().catch(() => {})}
              >
                {dialog.type === "delete"
                  ? "Delete"
                  : dialog.type === "rename"
                    ? "Rename"
                    : dialog.type === "newFolder"
                      ? "Create Folder"
                      : "Create File"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
