import React, { useEffect, useMemo, useRef, useState } from "react";
import type { FsEntry, PlaygroundApi } from "../../php/client";
import { fileChangeNotifier, canonicalizeWorkspacePath } from "../preview/autoRefreshService";
import { ModalTitle } from "./ModalTitle";
import { PlaygroundLogo } from "./Brand";

/* -------------------------------------------------------------------------
   Heroicons v2 Outline Icons (24x24 outline with 1.75 - 2px stroke width)
   ------------------------------------------------------------------------- */

function FolderIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
      />
    </svg>
  );
}

function DocumentIcon({ className = "h-[18px] w-[18px]" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
      />
    </svg>
  );
}

function ChevronDownIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
    </svg>
  );
}

function ChevronRightIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
      <path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" />
    </svg>
  );
}

function DocumentPlusIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m3.75 9v6m3-3H9m1.5-12H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z"
      />
    </svg>
  );
}

function FolderPlusIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M12 10.5v6m3-3H9m4.06-7.19-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z"
      />
    </svg>
  );
}

function CollapseAllIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 15 12 18.75 15.75 15m-7.5-6L12 5.25 15.75 9" />
    </svg>
  );
}

function ArrowPathIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99"
      />
    </svg>
  );
}

function EllipsisHorizontalIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M6.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM18.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z"
      />
    </svg>
  );
}

function PencilSquareIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10"
      />
    </svg>
  );
}

function TrashIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0"
      />
    </svg>
  );
}

function DocumentDuplicateIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.75 17.25v3.375c0 .621-.504 1.125-1.125 1.125h-9.75a1.125 1.125 0 0 1-1.125-1.125V7.875c0-.621.504-1.125 1.125-1.125H6.75a9.06 9.06 0 0 1 1.5.124m7.5 10.376h3.375c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9H6.375c-.621 0-1.125.504-1.125 1.125v3.375m1.5 6.75h9.75a1.125 1.125 0 0 0 1.125-1.125V7.875a1.125 1.125 0 0 0-1.125-1.125h-9.75A1.125 1.125 0 0 0 6.375 7.875v8.25c0 .621.504 1.125 1.125 1.125Z"
      />
    </svg>
  );
}

function ClipboardDocumentIcon({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75}>
      <path
        strokeLinecap="round"
        strokeLinejoin="round"
        d="M15.666 3.888A2.25 2.25 0 0 0 13.5 2.25h-3c-1.03 0-1.9.693-2.166 1.638m7.332 0c.055.194.084.4.084.612v0a.75.75 0 0 1-.75.75H9a.75.75 0 0 1-.75-.75v0c0-.212.03-.418.084-.612m7.332 0c.646.049 1.288.11 1.927.184 1.1.128 1.907 1.077 1.907 2.185V19.5a2.25 2.25 0 0 1-2.25 2.25H6.75A2.25 2.25 0 0 1 4.5 19.5V6.257c0-1.108.806-2.057 1.907-2.185a48.208 48.208 0 0 1 1.927-.184"
      />
    </svg>
  );
}

/* -------------------------------------------------------------------------
   Types
   ------------------------------------------------------------------------- */

type NodeState = {
  expanded: boolean;
  loading: boolean;
  children: FsEntry[] | null;
  error?: string | null;
  loadedAt?: number;
};

type ContextMenuState = null | {
  x: number;
  y: number;
  target: FsEntry;
};

type InlineAction =
  | { type: "newFile"; parentDir: string; name: string }
  | { type: "newFolder"; parentDir: string; name: string }
  | { type: "rename"; target: FsEntry; name: string };

type FlatTreeItem = {
  path: string;
  name: string;
  type: "file" | "dir";
  depth: number;
  isExpanded?: boolean;
  isLoading?: boolean;
  isRoot?: boolean;
  error?: string | null;
};

export type FileExplorerProps = {
  api: PlaygroundApi;
  selectedPath: string | null;
  projectId?: string;
  projectName?: string;
  dirtyFiles?: Set<string> | string[];
  onSelectFile: (path: string) => void;
  onFsChanged?: () => void;
  onRenamePath?: (fromPath: string, toPath: string) => Promise<void>;
  onDeletePath?: (path: string) => Promise<void>;
  onCollapse?: () => void;
  onOpenChanges?: () => void;
};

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

/* -------------------------------------------------------------------------
   Component
   ------------------------------------------------------------------------- */

export function FileExplorer({
  api,
  selectedPath,
  projectId = "default",
  projectName = "Laravel",
  dirtyFiles,
  onSelectFile,
  onFsChanged,
  onRenamePath,
  onDeletePath,
  onCollapse,
  onOpenChanges
}: FileExplorerProps) {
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

  const [selectedRowPath, setSelectedRowPath] = useState<string | null>(selectedPath);
  const [didAutoExpand, setDidAutoExpand] = useState(false);
  const [busyFs, setBusyFs] = useState(false);
  const [ctx, setCtx] = useState<ContextMenuState>(null);
  const [deleteTarget, setDeleteTarget] = useState<FsEntry | null>(null);
  const [inlineAction, setInlineAction] = useState<InlineAction | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const [showInternalFiles, setShowInternalFiles] = useState<boolean>(() => {
    try {
      return localStorage.getItem("lp:show-internal-files") === "true";
    } catch {
      return false;
    }
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  // Sync selectedRowPath when active editor file changes from outside (e.g. global search)
  useEffect(() => {
    if (selectedPath) {
      setSelectedRowPath(selectedPath);
    }
  }, [selectedPath]);

  // Persist showInternalFiles
  useEffect(() => {
    try {
      localStorage.setItem("lp:show-internal-files", String(showInternalFiles));
    } catch {
      // ignore
    }
  }, [showInternalFiles]);

  // Close context menu & more menu on outside clicks
  useEffect(() => {
    function handleGlobalClick(e: MouseEvent) {
      if (ctx) setCtx(null);
      if (moreMenuOpen && moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    }
    window.addEventListener("mousedown", handleGlobalClick);
    return () => window.removeEventListener("mousedown", handleGlobalClick);
  }, [ctx, moreMenuOpen]);

  const expandedPaths = useMemo(() => {
    return Object.entries(nodes)
      .filter(([, s]) => s.expanded)
      .map(([p]) => p);
  }, [nodes]);

  // Request sequencing and deduplication refs
  const loadSeqRef = useRef<Map<string, number>>(new Map());
  const inFlightRef = useRef<Map<string, Promise<FsEntry[]>>>(new Map());
  const activeProjectIdRef = useRef(projectId);
  const nodesRef = useRef(nodes);
  nodesRef.current = nodes;

  async function loadDirectory(
    path: string,
    options: { force?: boolean; keepExpanded?: boolean } = {}
  ): Promise<FsEntry[]> {
    // Reuse in-flight promise if available and not forced (before updating sequence)
    if (!options.force && inFlightRef.current.has(path)) {
      try {
        return await inFlightRef.current.get(path)!;
      } catch {
        // Fall through to fresh load
      }
    }

    const currentSeq = (loadSeqRef.current.get(path) ?? 0) + 1;
    loadSeqRef.current.set(path, currentSeq);

    setNodes((prev) => {
      const existing = prev[path];
      return {
        ...prev,
        [path]: {
          expanded: options.keepExpanded !== undefined ? options.keepExpanded : (existing?.expanded ?? false),
          loading: true,
          children: existing?.children ?? null,
          error: null
        }
      };
    });

    const promise = (async () => {
      try {
        const entries = await api.list(path, { projectId });
        // Only apply if this request is still the newest for this path and project hasn't changed
        if (loadSeqRef.current.get(path) === currentSeq && activeProjectIdRef.current === projectId) {
          setNodes((prev) => {
            const cur = prev[path];
            return {
              ...prev,
              [path]: {
                expanded: cur?.expanded ?? false,
                loading: false,
                children: entries,
                error: null,
                loadedAt: Date.now()
              }
            };
          });
        }
        return entries;
      } catch (err: any) {
        if (loadSeqRef.current.get(path) === currentSeq && activeProjectIdRef.current === projectId) {
          const errMsg = err?.message || "Failed to load directory";
          setNodes((prev) => {
            const cur = prev[path];
            return {
              ...prev,
              [path]: {
                expanded: cur?.expanded ?? false,
                loading: false,
                children: cur?.children ?? null,
                error: errMsg
              }
            };
          });
        }
        throw err;
      } finally {
        inFlightRef.current.delete(path);
        // Always ensure loading spinner is cleared if this was the latest sequence
        if (loadSeqRef.current.get(path) === currentSeq && activeProjectIdRef.current === projectId) {
          setNodes((prev) => {
            const cur = prev[path];
            if (cur && cur.loading) {
              return {
                ...prev,
                [path]: {
                  ...cur,
                  loading: false
                }
              };
            }
            return prev;
          });
        }
      }
    })();

    inFlightRef.current.set(path, promise);
    try {
      return await promise;
    } catch {
      return [];
    }
  }

  const ensureLoaded = (path: string) => loadDirectory(path);

  async function toggleDir(path: string) {
    const current = nodes[path];
    const nextExpanded = !(current?.expanded ?? false);
    setNodes((prev) => ({
      ...prev,
      [path]: {
        expanded: nextExpanded,
        loading: current?.loading ?? false,
        children: current?.children ?? null,
        error: current?.error ?? null
      }
    }));
    if (nextExpanded && (!current?.children || current?.error)) {
      await loadDirectory(path);
    }
  }

  // Initial root loading and project switch synchronization
  useEffect(() => {
    activeProjectIdRef.current = projectId;
    for (const [k, seq] of loadSeqRef.current.entries()) {
      loadSeqRef.current.set(k, seq + 1);
    }
    inFlightRef.current.clear();
    setNodes({
      [root]: { expanded: true, loading: true, children: placeholderRootChildren }
    });
    setDidAutoExpand(false);
    loadDirectory(root, { keepExpanded: true }).catch(() => {});
    return () => {
      // Invalidate running operations on unmount
      for (const [k, seq] of loadSeqRef.current.entries()) {
        loadSeqRef.current.set(k, seq + 1);
      }
      inFlightRef.current.clear();
    };
  }, [projectId]);

  // Subscribe to file change notifications to keep expanded directories fresh without full tree reloads
  useEffect(() => {
    const pendingReloads = new Map<string, ReturnType<typeof setTimeout>>();

    const unsub = fileChangeNotifier.subscribe((change) => {
      if (change.projectId && change.projectId !== projectId) return;
      const targetPath = canonicalizeWorkspacePath(change.path);
      const parentDir = dirname(targetPath);

      const parentState = nodesRef.current[parentDir];
      if (parentDir === root || parentState?.expanded) {
        if (pendingReloads.has(parentDir)) {
          clearTimeout(pendingReloads.get(parentDir)!);
        }
        const timer = setTimeout(() => {
          pendingReloads.delete(parentDir);
          loadDirectory(parentDir, { force: true, keepExpanded: true }).catch(() => {});
        }, 100);
        pendingReloads.set(parentDir, timer);
      }
    });

    return () => {
      for (const timer of pendingReloads.values()) {
        clearTimeout(timer);
      }
      pendingReloads.clear();
      unsub();
    };
  }, [projectId, root]);

  // Auto-expand parent folders of selectedPath so opened files are revealed in the tree
  useEffect(() => {
    if (!selectedPath || !selectedPath.startsWith("/workspace/")) return;
    const parts = selectedPath.split("/").filter(Boolean);
    if (parts.length <= 2) return;

    let current = "";
    const parentDirs: string[] = [];
    for (let i = 0; i < parts.length - 1; i++) {
      current += "/" + parts[i];
      if (current !== "/workspace") {
        parentDirs.push(current);
      }
    }

    if (parentDirs.length === 0) return;

    let cancelled = false;
    (async () => {
      for (const dir of parentDirs) {
        if (cancelled) break;
        setNodes((prev) => {
          const existing = prev[dir];
          if (existing?.expanded && existing.children) return prev;
          return {
            ...prev,
            [dir]: {
              expanded: true,
              loading: !existing?.children,
              children: existing?.children ?? null,
              error: null
            }
          };
        });

        try {
          await loadDirectory(dir, { keepExpanded: true });
        } catch {
          // Handled and cleared inside loadDirectory
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedPath, projectId]);

  // Initial expansion of default Laravel directories
  useEffect(() => {
    if (didAutoExpand) return;
    const rootState = nodes[root];
    if (!rootState || rootState.loading || !rootState.children) return;
    setDidAutoExpand(true);

    const toExpand = rootState.children
      .filter((c) => c.type === "dir" && defaultExpandedNames.has(c.name))
      .map((c) => c.path);

    Promise.all(
      toExpand.map(async (p) => {
        await loadDirectory(p, { keepExpanded: true });
      })
    ).catch(() => {});
  }, [defaultExpandedNames, didAutoExpand, nodes[root]?.loading, nodes[root]?.children, root]);

  async function refreshExpanded() {
    const targets = [root, ...expandedPaths];
    await Promise.all(targets.map((p) => loadDirectory(p, { force: true })));
    onFsChanged?.();
  }

  function toWorkspacePath(input: string): string {
    const raw = input.trim();
    if (!raw) return "";
    if (raw.startsWith("/workspace/")) return raw;
    if (raw.startsWith("/")) return `/workspace${raw}`;
    return `/workspace/${raw}`;
  }

  // Filter internal playground metadata
  function isVisibleEntry(entry: FsEntry): boolean {
    if (showInternalFiles) return true;
    const name = entry.name.toLowerCase();
    if (name === ".playground_bootstrapped") return false;
    if (name === ".database.sqlite.bak") return false;
    if (name.startsWith(".playground_")) return false;
    return true;
  }

  // Sort: directories first, then alphabetical
  function sortEntries(entries: FsEntry[]): FsEntry[] {
    return [...entries].sort((a, b) => {
      if (a.type !== b.type) {
        return a.type === "dir" ? -1 : 1;
      }
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
  }

  const sortedEntriesCache = useRef(new WeakMap<FsEntry[], FsEntry[]>());

  /* -------------------------------------------------------------------------
     Flat Visible Tree Derivation for Alternating Rows & Keyboard Navigation
     ------------------------------------------------------------------------- */
  const visibleItems = useMemo(() => {
    const items: FlatTreeItem[] = [];

    // Root node
    const rootState = nodes[root];
    const rootExpanded = rootState?.expanded ?? true;
    items.push({
      path: root,
      name: `/${projectName || "Laravel"}`,
      type: "dir",
      depth: 0,
      isExpanded: rootExpanded,
      isLoading: rootState?.loading,
      error: rootState?.error,
      isRoot: true
    });

    function walkDir(dirPath: string, depth: number) {
      const state = nodes[dirPath];
      if (!state || !state.expanded) return;

      const rawChildren = state.children ?? [];
      let sorted = sortedEntriesCache.current.get(rawChildren);
      if (!sorted) {
        sorted = sortEntries(rawChildren);
        sortedEntriesCache.current.set(rawChildren, sorted);
      }
      const visible = showInternalFiles ? sorted : sorted.filter(isVisibleEntry);

      for (const entry of visible) {
        const isDir = entry.type === "dir";
        const entryState = isDir ? nodes[entry.path] : undefined;
        const isExpanded = entryState?.expanded ?? false;

        items.push({
          path: entry.path,
          name: entry.name,
          type: entry.type,
          depth,
          isExpanded,
          isLoading: entryState?.loading,
          error: entryState?.error
        });

        if (isDir && isExpanded) {
          walkDir(entry.path, depth + 1);
        }
      }
    }

    if (rootExpanded) {
      walkDir(root, 1);
    }

    return items;
  }, [nodes, projectName, showInternalFiles]);

  /* -------------------------------------------------------------------------
     Filesystem Actions
     ------------------------------------------------------------------------- */

  async function createFile(abs: string) {
    setBusyFs(true);
    setInlineError(null);
    try {
      await api.writeText(abs, "", { projectId });
      fileChangeNotifier.notify({
        projectId,
        path: abs,
        operation: "create",
        source: "explorer",
        timestamp: Date.now()
      });
      await refreshExpanded();
      setSelectedRowPath(abs);
      onSelectFile(abs);
    } catch (err: any) {
      setInlineError(err?.message || "Failed to create file");
    } finally {
      setBusyFs(false);
    }
  }

  async function createFolder(abs: string) {
    setBusyFs(true);
    setInlineError(null);
    try {
      await api.mkdir(abs, { projectId });
      fileChangeNotifier.notify({
        projectId,
        path: abs,
        operation: "create",
        source: "explorer",
        timestamp: Date.now()
      });
      await refreshExpanded();
      // Ensure the parent is expanded and newly created folder is selected
      const parent = dirname(abs);
      setNodes((prev) => ({
        ...prev,
        [parent]: { ...(prev[parent] || { loading: false, children: null }), expanded: true }
      }));
      setSelectedRowPath(abs);
    } catch (err: any) {
      setInlineError(err?.message || "Failed to create folder");
    } finally {
      setBusyFs(false);
    }
  }

  async function renameSelected(entry: FsEntry, nextPath: string) {
    if (entry.path === root) return;
    const next = toWorkspacePath(nextPath);
    if (!next || next === entry.path) return;
    setBusyFs(true);
    setInlineError(null);
    try {
      if (onRenamePath) await onRenamePath(entry.path, next);
      else await api.renamePath(entry.path, next, { projectId });

      fileChangeNotifier.notify({
        projectId,
        path: next,
        oldPath: entry.path,
        operation: "rename",
        source: "explorer",
        timestamp: Date.now()
      });
      await refreshExpanded();
      setSelectedRowPath(next);
      if (entry.type === "file") {
        onSelectFile(next);
      }
    } catch (err: any) {
      setInlineError(err?.message || "Failed to rename");
    } finally {
      setBusyFs(false);
    }
  }

  async function duplicateEntry(entry: FsEntry) {
    if (entry.path === root) return;
    setBusyFs(true);
    try {
      const parent = dirname(entry.path);
      const isDir = entry.type === "dir";

      let newName = "";
      if (isDir) {
        newName = `${entry.name}-copy`;
      } else {
        const lastDot = entry.name.lastIndexOf(".");
        if (lastDot > 0) {
          const base = entry.name.substring(0, lastDot);
          const ext = entry.name.substring(lastDot);
          newName = `${base}-copy${ext}`;
        } else {
          newName = `${entry.name}-copy`;
        }
      }

      // Check collision
      const siblings = nodes[parent]?.children || [];
      let candidate = newName;
      let counter = 2;
      while (siblings.some((s) => s.name === candidate)) {
        if (isDir) {
          candidate = `${entry.name}-copy-${counter}`;
        } else {
          const lastDot = entry.name.lastIndexOf(".");
          if (lastDot > 0) {
            const base = entry.name.substring(0, lastDot);
            const ext = entry.name.substring(lastDot);
            candidate = `${base}-copy-${counter}${ext}`;
          } else {
            candidate = `${entry.name}-copy-${counter}`;
          }
        }
        counter++;
      }

      const destPath = `${parent}/${candidate}`;
      if (isDir) {
        await copyDirectoryRecursive(entry.path, destPath);
      } else {
        const data = await api.readBinary(entry.path, { projectId });
        if (data) await api.writeBinary(destPath, data, { projectId });
      }

      fileChangeNotifier.notify({
        projectId,
        path: destPath,
        operation: "create",
        source: "explorer",
        timestamp: Date.now()
      });
      await refreshExpanded();
      setSelectedRowPath(destPath);
      if (!isDir) {
        onSelectFile(destPath);
      }
    } catch (err) {
      console.error("Duplicate failed:", err);
    } finally {
      setBusyFs(false);
    }
  }

  async function copyDirectoryRecursive(src: string, dest: string) {
    await api.mkdir(dest, { projectId });
    const items = await api.list(src, { projectId });
    for (const item of items) {
      const destChild = `${dest}/${item.name}`;
      if (item.type === "dir") {
        await copyDirectoryRecursive(item.path, destChild);
      } else {
        const data = await api.readBinary(item.path, { projectId });
        if (data) await api.writeBinary(destChild, data, { projectId });
      }
    }
  }

  async function deleteSelected(entry: FsEntry) {
    if (entry.path === root) return;
    setBusyFs(true);
    try {
      if (onDeletePath) await onDeletePath(entry.path);
      else await api.deletePath(entry.path, { projectId });

      fileChangeNotifier.notify({
        projectId,
        path: entry.path,
        operation: "delete",
        source: "explorer",
        timestamp: Date.now()
      });
      await refreshExpanded();
      if (selectedRowPath === entry.path) {
        setSelectedRowPath(dirname(entry.path));
      }
    } finally {
      setBusyFs(false);
    }
  }

  /* -------------------------------------------------------------------------
     Header Actions
     ------------------------------------------------------------------------- */

  function startInlineCreation(type: "newFile" | "newFolder", parentDir?: string) {
    const targetDir = parentDir || (selectedRowPath ? (nodes[selectedRowPath] ? selectedRowPath : dirname(selectedRowPath)) : root);
    // Expand target directory first so inline row is visible
    setNodes((prev) => ({
      ...prev,
      [targetDir]: { ...(prev[targetDir] || { loading: false, children: null }), expanded: true }
    }));
    setInlineAction({
      type,
      parentDir: targetDir,
      name: ""
    });
    setInlineError(null);
  }

  function handleCollapseAll() {
    setNodes((prev) => {
      const next: Record<string, NodeState> = {};
      for (const [p, s] of Object.entries(prev)) {
        next[p] = { ...s, expanded: p === root };
      }
      return next;
    });
    setSelectedRowPath(root);
  }

  function handleExpandDefault() {
    setNodes((prev) => {
      const next: Record<string, NodeState> = {};
      for (const [p, s] of Object.entries(prev)) {
        const isDefault = p === root || defaultExpandedNames.has(basename(p));
        next[p] = { ...s, expanded: isDefault };
      }
      return next;
    });
  }

  /* -------------------------------------------------------------------------
     Keyboard Navigation
     ------------------------------------------------------------------------- */

  function handleTreeKeyDown(e: React.KeyboardEvent) {
    if (inlineAction) {
      if (e.key === "Escape") {
        setInlineAction(null);
        setInlineError(null);
      }
      return;
    }

    const currentIndex = visibleItems.findIndex((item) => item.path === selectedRowPath);

    switch (e.key) {
      case "ArrowDown": {
        e.preventDefault();
        const nextIndex = currentIndex < visibleItems.length - 1 ? currentIndex + 1 : 0;
        const nextItem = visibleItems[nextIndex];
        if (nextItem) setSelectedRowPath(nextItem.path);
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        const prevIndex = currentIndex > 0 ? currentIndex - 1 : visibleItems.length - 1;
        const prevItem = visibleItems[prevIndex];
        if (prevItem) setSelectedRowPath(prevItem.path);
        break;
      }
      case "ArrowRight": {
        e.preventDefault();
        if (currentIndex >= 0) {
          const currentItem = visibleItems[currentIndex];
          if (currentItem.type === "dir") {
            if (!currentItem.isExpanded) {
              toggleDir(currentItem.path);
            } else if (currentIndex < visibleItems.length - 1) {
              const childItem = visibleItems[currentIndex + 1];
              if (childItem && childItem.depth > currentItem.depth) {
                setSelectedRowPath(childItem.path);
              }
            }
          }
        }
        break;
      }
      case "ArrowLeft": {
        e.preventDefault();
        if (currentIndex >= 0) {
          const currentItem = visibleItems[currentIndex];
          if (currentItem.type === "dir" && currentItem.isExpanded) {
            toggleDir(currentItem.path);
          } else {
            // Jump to parent folder
            const parent = dirname(currentItem.path);
            const parentIndex = visibleItems.findIndex((item) => item.path === parent);
            if (parentIndex >= 0) {
              setSelectedRowPath(visibleItems[parentIndex].path);
            }
          }
        }
        break;
      }
      case "Enter": {
        e.preventDefault();
        if (currentIndex >= 0) {
          const currentItem = visibleItems[currentIndex];
          if (currentItem.type === "dir") {
            toggleDir(currentItem.path);
          } else {
            onSelectFile(currentItem.path);
          }
        }
        break;
      }
      case "F2": {
        e.preventDefault();
        if (currentIndex >= 0) {
          const currentItem = visibleItems[currentIndex];
          if (!currentItem.isRoot) {
            setInlineAction({
              type: "rename",
              target: { name: currentItem.name, path: currentItem.path, type: currentItem.type },
              name: currentItem.name
            });
            setInlineError(null);
          }
        }
        break;
      }
      case "Delete":
      case "Backspace": {
        if (currentIndex >= 0 && !e.metaKey && !e.ctrlKey) {
          const currentItem = visibleItems[currentIndex];
          if (!currentItem.isRoot) {
            e.preventDefault();
            setDeleteTarget({ name: currentItem.name, path: currentItem.path, type: currentItem.type });
          }
        }
        break;
      }
      case "Escape": {
        setCtx(null);
        setMoreMenuOpen(false);
        break;
      }
    }
  }

  /* -------------------------------------------------------------------------
     Inline Input Submission
     ------------------------------------------------------------------------- */

  async function handleInlineConfirm(val: string) {
    if (!inlineAction) return;
    const name = val.trim();
    if (!name) {
      setInlineAction(null);
      setInlineError(null);
      return;
    }

    if (name.includes("/") || name.includes("\\")) {
      setInlineError("Name cannot contain slashes");
      return;
    }

    if (inlineAction.type === "newFile") {
      const fullPath = `${inlineAction.parentDir}/${name}`;
      setInlineAction(null);
      await createFile(fullPath);
    } else if (inlineAction.type === "newFolder") {
      const fullPath = `${inlineAction.parentDir}/${name}`;
      setInlineAction(null);
      await createFolder(fullPath);
    } else if (inlineAction.type === "rename") {
      const parent = dirname(inlineAction.target.path);
      const fullPath = `${parent}/${name}`;
      setInlineAction(null);
      await renameSelected(inlineAction.target, fullPath);
    }
  }

  // Is a file unsaved/dirty
  function isPathDirty(path: string): boolean {
    if (!dirtyFiles) return false;
    if (dirtyFiles instanceof Set) return dirtyFiles.has(path);
    if (Array.isArray(dirtyFiles)) return dirtyFiles.includes(path);
    return false;
  }

  return (
    <div
      ref={containerRef}
      className="flex h-full flex-col bg-white text-[#171717] select-none focus:outline-none"
      onKeyDown={handleTreeKeyDown}
      tabIndex={0}
      role="tree"
      aria-label="Files"
    >
      {/* ---------------- Header ---------------- */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-[#E5E7EB] bg-white px-3">
        <div className="flex items-center gap-2">
          <PlaygroundLogo className="h-3.5 w-3.5 text-[#71717A] shrink-0" />
          <span className="text-[12px] font-semibold tracking-wider text-[#171717] uppercase">
            EXPLORER
          </span>
        </div>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            className="rounded p-1 text-[#171717] hover:bg-[#EAEAEA] transition disabled:opacity-40"
            disabled={busyFs}
            title="New File"
            onClick={() => startInlineCreation("newFile")}
          >
            <DocumentPlusIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="rounded p-1 text-[#171717] hover:bg-[#EAEAEA] transition disabled:opacity-40"
            disabled={busyFs}
            title="New Folder"
            onClick={() => startInlineCreation("newFolder")}
          >
            <FolderPlusIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="rounded p-1 text-[#171717] hover:bg-[#EAEAEA] transition disabled:opacity-40"
            title="Collapse All Folders"
            onClick={handleCollapseAll}
          >
            <CollapseAllIcon className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="rounded p-1 text-[#171717] hover:bg-[#EAEAEA] transition disabled:opacity-40"
            title="Refresh Files"
            onClick={() => refreshExpanded().catch(() => {})}
          >
            <ArrowPathIcon className="h-4 w-4" />
          </button>

          {/* More Actions Dropdown */}
          <div className="relative" ref={moreMenuRef}>
            <button
              type="button"
              className="rounded p-1 text-[#171717] hover:bg-[#EAEAEA] transition"
              title="More Actions"
              onClick={() => setMoreMenuOpen((o) => !o)}
            >
              <EllipsisHorizontalIcon className="h-4 w-4" />
            </button>

            {moreMenuOpen ? (
              <div className="absolute right-0 top-full mt-1 z-50 min-w-[210px] rounded-xl border border-slate-200 bg-white p-1 text-xs text-[#171717] shadow-xl animate-in fade-in zoom-in-95 duration-100">
                <button
                  type="button"
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left hover:bg-[#EAEAEA] transition"
                  onClick={() => {
                    setShowInternalFiles((s) => !s);
                    setMoreMenuOpen(false);
                  }}
                >
                  <span>Show internal files</span>
                  {showInternalFiles ? <span className="text-[#EF3028] font-bold">✓</span> : null}
                </button>
                <button
                  type="button"
                  className="flex w-full items-center px-2.5 py-1.5 text-left hover:bg-[#EAEAEA] transition rounded-lg"
                  onClick={() => {
                    handleCollapseAll();
                    setMoreMenuOpen(false);
                  }}
                >
                  Collapse all folders
                </button>
                <button
                  type="button"
                  className="flex w-full items-center px-2.5 py-1.5 text-left hover:bg-[#EAEAEA] transition rounded-lg"
                  onClick={() => {
                    handleExpandDefault();
                    setMoreMenuOpen(false);
                  }}
                >
                  Expand default folders
                </button>
                {onOpenChanges ? (
                  <button
                    type="button"
                    className="flex w-full items-center px-2.5 py-1.5 text-left hover:bg-[#EAEAEA] transition rounded-lg border-t border-slate-100 mt-1 pt-1.5"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenChanges();
                    }}
                  >
                    Changes
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </div>

      {/* Inline validation error notice */}
      {inlineError ? (
        <div className="px-3 py-1 bg-red-50 text-red-600 text-xs border-b border-red-100 flex items-center justify-between">
          <span>{inlineError}</span>
          <button className="text-red-400 hover:text-red-700" onClick={() => setInlineError(null)}>
            ✕
          </button>
        </div>
      ) : null}

      {/* ---------------- File Tree (Flattened for Alternating Rows) ---------------- */}
      <div className="flex-1 overflow-y-auto overflow-x-hidden focus:outline-none">
        {visibleItems.map((item, index) => {
          const isSelected = selectedRowPath === item.path;
          // Odd visible rows (1st, 3rd... index 0, 2): #FFFFFF. Even visible rows (2nd, 4th... index 1, 3): #F6F6F6.
          const isEven = index % 2 === 1;
          const isDirty = isPathDirty(item.path);

          // Is an inline rename happening on this item?
          const isInlineRenaming = inlineAction?.type === "rename" && inlineAction.target.path === item.path;

          return (
            <React.Fragment key={item.path}>
              <div
                className={`w-full flex items-center h-[34px] min-h-[34px] px-2 text-[13px] select-none cursor-pointer transition-colors ${
                  isSelected
                    ? "bg-[#171717] text-white"
                    : (isEven ? "bg-[#F6F6F6]" : "bg-white") + " text-[#171717] hover:bg-[#EAEAEA]"
                }`}
                style={{ paddingLeft: `${8 + item.depth * 16}px` }}
                onClick={() => {
                  setSelectedRowPath(item.path);
                  if (item.type === "dir") {
                    toggleDir(item.path);
                  } else {
                    onSelectFile(item.path);
                  }
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setSelectedRowPath(item.path);
                  setCtx({
                    x: e.clientX,
                    y: e.clientY,
                    target: { name: item.name, path: item.path, type: item.type }
                  });
                }}
                title={item.path}
                role="treeitem"
                aria-selected={isSelected}
                aria-expanded={item.type === "dir" ? item.isExpanded : undefined}
              >
                {/* Chevron for directories, or identical spacer for files */}
                {item.type === "dir" ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    className="h-4 w-4 shrink-0 mr-1.5 flex items-center justify-center focus:outline-none text-inherit opacity-90 hover:opacity-100"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleDir(item.path);
                    }}
                  >
                    {item.isExpanded ? (
                      <ChevronDownIcon className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRightIcon className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : (
                  <div className="h-4 w-4 shrink-0 mr-1.5" />
                )}

                {/* Heroicon Outline */}
                <span className="shrink-0 mr-2 text-inherit">
                  {item.type === "dir" ? (
                    <FolderIcon className="h-[18px] w-[18px]" />
                  ) : (
                    <DocumentIcon className="h-[18px] w-[18px]" />
                  )}
                </span>

                {/* Filename or Inline Rename Input */}
                {isInlineRenaming ? (
                  <InlineInput
                    initialValue={inlineAction.name}
                    selectBaseOnly={item.type === "file"}
                    onSubmit={handleInlineConfirm}
                    onCancel={() => {
                      setInlineAction(null);
                      setInlineError(null);
                    }}
                  />
                ) : (
                  <span
                    title={item.name}
                    className={`truncate flex-1 leading-normal ${
                      isSelected
                        ? "font-medium text-white"
                        : item.isRoot
                          ? "font-semibold text-[13px] text-[#171717]"
                          : "font-normal text-[#171717]"
                    }`}
                  >
                    {item.name}
                  </span>
                )}

                {/* Unsaved Edits Indicator Dot */}
                {isDirty && !isInlineRenaming ? (
                  <span
                    className={`ml-auto h-2 w-2 rounded-full shrink-0 ${
                      isSelected ? "bg-white ring-1 ring-white/40" : "bg-[#EF3028]"
                    }`}
                    title="Unsaved changes"
                  />
                ) : null}

                {/* Loading spinner or retry button for lazy-loaded directories */}
                {item.isLoading ? (
                  <span
                    className={`ml-2 h-3 w-3 animate-spin rounded-full border-2 shrink-0 ${
                      isSelected ? "border-white/30 border-t-white" : "border-slate-300 border-t-slate-600"
                    }`}
                  />
                ) : item.error ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      loadDirectory(item.path, { force: true });
                    }}
                    className={`ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium transition cursor-pointer ${
                      isSelected
                        ? "bg-white/20 text-white hover:bg-white/30"
                        : "text-[#EF3028] hover:bg-red-50 hover:text-red-700"
                    }`}
                    title={`${item.error}. Click to retry.`}
                  >
                    <span>Retry</span>
                  </button>
                ) : null}
              </div>

              {/* Inline New File or New Folder Insertion right under active parent folder */}
              {inlineAction &&
                (inlineAction.type === "newFile" || inlineAction.type === "newFolder") &&
                inlineAction.parentDir === item.path && (
                  <div
                    className="w-full flex items-center h-[34px] min-h-[34px] px-2 text-[13px] bg-[#FFFFFF] text-[#171717]"
                    style={{ paddingLeft: `${8 + (item.depth + 1) * 16}px` }}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="h-4 w-4 shrink-0 mr-1.5" />
                    <span className="shrink-0 mr-2 text-[#171717]">
                      {inlineAction.type === "newFolder" ? (
                        <FolderIcon className="h-[18px] w-[18px]" />
                      ) : (
                        <DocumentIcon className="h-[18px] w-[18px]" />
                      )}
                    </span>
                    <InlineInput
                      initialValue={inlineAction.name}
                      placeholder={inlineAction.type === "newFolder" ? "folder-name" : "filename.php"}
                      onSubmit={handleInlineConfirm}
                      onCancel={() => {
                        setInlineAction(null);
                        setInlineError(null);
                      }}
                    />
                  </div>
                )}
            </React.Fragment>
          );
        })}
      </div>

      {/* ---------------- Context Menu ---------------- */}
      {ctx ? (
        <div
          className="fixed z-50 min-w-[210px] overflow-hidden rounded-xl border border-slate-200 bg-white text-[#171717] shadow-2xl py-1 text-xs"
          style={{
            left: Math.min(ctx.x, window.innerWidth - 230),
            top: Math.min(ctx.y, window.innerHeight - 260)
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {/* Header summary */}
          <div className="border-b border-slate-100 bg-slate-50/70 px-3 py-1.5 text-[11px] text-slate-500 font-mono truncate">
            {ctx.target.path.replace("/workspace/", "") || ctx.target.name}
          </div>

          <div className="py-0.5">
            {/* If folder: New File / New Folder */}
            {ctx.target.type === "dir" ? (
              <>
                <button
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition"
                  onClick={() => {
                    const dir = ctx.target.path;
                    setCtx(null);
                    startInlineCreation("newFile", dir);
                  }}
                >
                  <DocumentPlusIcon className="h-4 w-4 text-[#171717]" />
                  <span>New File…</span>
                </button>
                <button
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition"
                  onClick={() => {
                    const dir = ctx.target.path;
                    setCtx(null);
                    startInlineCreation("newFolder", dir);
                  }}
                >
                  <FolderPlusIcon className="h-4 w-4 text-[#171717]" />
                  <span>New Folder…</span>
                </button>
                <div className="my-1 border-t border-slate-100" />
              </>
            ) : (
              <button
                type="button"
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition font-medium"
                onClick={() => {
                  const p = ctx.target.path;
                  setCtx(null);
                  setSelectedRowPath(p);
                  onSelectFile(p);
                }}
              >
                <DocumentIcon className="h-4 w-4 text-[#171717]" />
                <span>Open File</span>
              </button>
            )}

            {/* Rename */}
            {ctx.target.path !== root ? (
              <button
                type="button"
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition"
                onClick={() => {
                  const entry = ctx.target;
                  setCtx(null);
                  setInlineAction({ type: "rename", target: entry, name: entry.name });
                  setInlineError(null);
                }}
              >
                <PencilSquareIcon className="h-4 w-4 text-[#171717]" />
                <span>Rename…</span>
              </button>
            ) : null}

            {/* Duplicate */}
            {ctx.target.path !== root ? (
              <button
                type="button"
                className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition"
                onClick={() => {
                  const entry = ctx.target;
                  setCtx(null);
                  duplicateEntry(entry).catch(() => {});
                }}
              >
                <DocumentDuplicateIcon className="h-4 w-4 text-[#171717]" />
                <span>Duplicate</span>
              </button>
            ) : null}

            {/* Copy Relative Path */}
            <button
              type="button"
              className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left hover:bg-[#EAEAEA] transition"
              onClick={() => {
                const rel = ctx.target.path.replace(/^\/workspace\/?/, "");
                navigator.clipboard.writeText(rel || "/").catch(() => {});
                setCtx(null);
              }}
            >
              <ClipboardDocumentIcon className="h-4 w-4 text-[#171717]" />
              <span>Copy Relative Path</span>
            </button>

            {/* Delete (Red) */}
            {ctx.target.path !== root ? (
              <>
                <div className="my-1 border-t border-slate-100" />
                <button
                  type="button"
                  className="flex w-full items-center gap-2.5 px-3 py-1.5 text-left text-[#EF3028] hover:bg-red-50 transition"
                  onClick={() => {
                    const entry = ctx.target;
                    setCtx(null);
                    setDeleteTarget(entry);
                  }}
                >
                  <TrashIcon className="h-4 w-4 text-[#EF3028]" />
                  <span>Delete</span>
                </button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* ---------------- Delete Confirmation Modal ---------------- */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 backdrop-blur-[1.5px] p-4 animate-in fade-in duration-100"
          onMouseDown={() => setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-[380px] rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl animate-in zoom-in-95 duration-150 text-slate-900"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600">
                <TrashIcon className="h-5 w-5" />
              </div>
              <div>
                <ModalTitle as="h3">
                  Delete {deleteTarget.type === "dir" ? "Folder" : "File"}?
                </ModalTitle>
                <p className="mt-1 text-xs text-slate-500 leading-relaxed">
                  Are you sure you want to delete{" "}
                  <span className="font-semibold text-slate-800 font-mono">{deleteTarget.name}</span>? This action
                  cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2.5">
              <button
                type="button"
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition"
                onClick={() => setDeleteTarget(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyFs}
                className="rounded-lg bg-[#EF3028] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#d9261f] transition disabled:opacity-50"
                onClick={async () => {
                  const t = deleteTarget;
                  setDeleteTarget(null);
                  await deleteSelected(t);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------
   Inline Input Component
   ------------------------------------------------------------------------- */

function InlineInput({
  initialValue,
  placeholder,
  selectBaseOnly = false,
  onSubmit,
  onCancel
}: {
  initialValue: string;
  placeholder?: string;
  selectBaseOnly?: boolean;
  onSubmit: (val: string) => void;
  onCancel: () => void;
}) {
  const [val, setVal] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();

    if (selectBaseOnly && initialValue) {
      const lastDot = initialValue.lastIndexOf(".");
      if (lastDot > 0) {
        input.setSelectionRange(0, lastDot);
        return;
      }
    }
    input.select();
  }, [selectBaseOnly, initialValue]);

  return (
    <input
      ref={inputRef}
      type="text"
      className="h-[26px] flex-1 min-w-0 rounded border border-[#EF3028] bg-white px-1.5 text-[13px] text-[#171717] outline-none ring-1 ring-[#EF3028]/25 font-normal shadow-2xs"
      value={val}
      placeholder={placeholder}
      onChange={(e) => setVal(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.stopPropagation();
          onSubmit(val);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          onCancel();
        }
      }}
      onBlur={() => {
        if (val.trim() && val !== initialValue) {
          onSubmit(val);
        } else {
          onCancel();
        }
      }}
    />
  );
}
