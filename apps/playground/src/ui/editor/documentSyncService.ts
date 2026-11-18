import {
  canonicalizeWorkspacePath,
  isSameOrDescendantWorkspacePath,
  type FileChangeSource
} from "../preview/autoRefreshService";

export interface EditorBufferEntry {
  text: string;
  dirty: boolean;
  /** Last confirmed on-disk text loaded, saved, or reverted for this buffer. */
  baseDiskText?: string;
  /** Monotonic revision incremented on local edits, saves, loads, and external syncs. */
  revision?: number;
}

export interface ExternalFileConflict {
  path: string;
  source: FileChangeSource;
  kind: "modified" | "deleted";
  diskText: string;
  editorText: string;
  detectedAt: number;
}

export type ReconcileAction =
  | { type: "noop" }
  | { type: "sync-base"; path: string; diskText: string }
  | { type: "update"; path: string; text: string }
  | { type: "deleted"; path: string }
  | { type: "conflict"; conflict: ExternalFileConflict };

/**
 * Coordinates save epochs and in-flight writes so stale debounced saves
 * or async writes cannot overwrite a reverted file or restored snapshot.
 */
export class DocumentRevisionTracker {
  private workspaceEpoch = 0;
  private pathEpochs = new Map<string, number>();
  private inFlightSaves = new Map<string, Promise<void>>();

  getWorkspaceEpoch(): number {
    return this.workspaceEpoch;
  }

  getPathEpoch(rawPath: string): number {
    const path = canonicalizeWorkspacePath(rawPath);
    return this.pathEpochs.get(path) ?? 0;
  }

  bumpPathEpoch(rawPath: string): number {
    const path = canonicalizeWorkspacePath(rawPath);
    const next = (this.pathEpochs.get(path) ?? 0) + 1;
    this.pathEpochs.set(path, next);
    return next;
  }

  bumpPathsEpoch(paths: string[]): void {
    for (const p of paths) {
      const canonical = canonicalizeWorkspacePath(p);
      if (canonical === "/workspace") {
        this.bumpWorkspaceEpoch();
        return;
      }
      this.bumpPathEpoch(canonical);
    }
  }

  bumpWorkspaceEpoch(): number {
    this.workspaceEpoch += 1;
    for (const [p, ep] of this.pathEpochs.entries()) {
      this.pathEpochs.set(p, ep + 1);
    }
    return this.workspaceEpoch;
  }

  captureSaveToken(rawPath: string, projectId: string | null): {
    path: string;
    projectId: string | null;
    pathEpoch: number;
    workspaceEpoch: number;
  } {
    const path = canonicalizeWorkspacePath(rawPath);
    return {
      path,
      projectId,
      pathEpoch: this.getPathEpoch(path),
      workspaceEpoch: this.workspaceEpoch
    };
  }

  isSaveTokenValid(
    token: { path: string; projectId: string | null; pathEpoch: number; workspaceEpoch: number },
    currentProjectId: string | null
  ): boolean {
    if (token.projectId !== currentProjectId) return false;
    if (token.workspaceEpoch !== this.workspaceEpoch) return false;
    if (token.pathEpoch !== this.getPathEpoch(token.path)) return false;
    return true;
  }

  trackInFlightSave(rawPath: string, savePromise: Promise<void>): void {
    const path = canonicalizeWorkspacePath(rawPath);
    const wrapped = savePromise.finally(() => {
      if (this.inFlightSaves.get(path) === wrapped) {
        this.inFlightSaves.delete(path);
      }
    });
    this.inFlightSaves.set(path, wrapped);
  }

  async awaitInFlightSaves(paths?: string[]): Promise<void> {
    if (!paths || paths.length === 0) {
      const all = Array.from(this.inFlightSaves.values());
      if (all.length > 0) {
        await Promise.allSettled(all);
      }
      return;
    }

    const targets: Promise<void>[] = [];
    for (const [savedPath, promise] of this.inFlightSaves.entries()) {
      if (paths.some((target) => isSameOrDescendantWorkspacePath(savedPath, target))) {
        targets.push(promise);
      }
    }
    if (targets.length > 0) {
      await Promise.allSettled(targets);
    }
  }
}

/**
 * Pure decision helper comparing a buffer against current disk content.
 */
export function evaluateExternalFileUpdate(params: {
  rawPath: string;
  diskExists: boolean;
  diskText: string;
  buffer: EditorBufferEntry | undefined;
  forceReload: boolean;
  source: FileChangeSource;
  now?: number;
}): ReconcileAction {
  const path = canonicalizeWorkspacePath(params.rawPath);
  const { diskExists, diskText, buffer, forceReload, source } = params;
  const now = params.now ?? Date.now();

  if (!diskExists) {
    if (buffer?.dirty && !forceReload) {
      return {
        type: "conflict",
        conflict: {
          path,
          source,
          kind: "deleted",
          diskText: "",
          editorText: buffer.text,
          detectedAt: now
        }
      };
    }
    return { type: "deleted", path };
  }

  if (!buffer) {
    return { type: "update", path, text: diskText };
  }

  if (buffer.text === diskText) {
    if (buffer.dirty || buffer.baseDiskText !== diskText) {
      return { type: "sync-base", path, diskText };
    }
    return { type: "noop" };
  }

  if (!buffer.dirty || forceReload) {
    return { type: "update", path, text: diskText };
  }

  // Buffer has unsaved local edits (`dirty === true`) and this is not a forced revert:
  // only flag conflict if disk actually changed relative to our last synced base!
  if (buffer.baseDiskText !== undefined && diskText === buffer.baseDiskText) {
    return { type: "noop" };
  }

  return {
    type: "conflict",
    conflict: {
      path,
      source,
      kind: "modified",
      diskText,
      editorText: buffer.text,
      detectedAt: now
    }
  };
}

/**
 * Locate an existing Monaco model for a workspace path using its `lp:<canonicalPath>` or `lp:<projectId>:<canonicalPath>` URI.
 */
export function findMonacoModel(monaco: any, rawPath: string, projectId?: string): any | null {
  if (!monaco?.editor) return null;
  const canonical = canonicalizeWorkspacePath(rawPath);
  const scopedUri = projectId ? `lp:${projectId}:${canonical}` : `lp:${canonical}`;
  const legacyUri = `lp:${canonical}`;

  try {
    if (monaco.Uri?.parse && typeof monaco.editor.getModel === "function") {
      if (projectId) {
        const direct = monaco.editor.getModel(monaco.Uri.parse(scopedUri));
        if (direct) return direct;
      }
      const legacy = monaco.editor.getModel(monaco.Uri.parse(legacyUri));
      if (legacy) return legacy;
    }
  } catch {
    // ignore Uri parse fallback
  }

  if (typeof monaco.editor.getModels === "function") {
    const models: any[] = monaco.editor.getModels() || [];
    for (const model of models) {
      const uriStr = model?.uri?.toString?.() ?? "";
      if (uriStr === scopedUri || uriStr === legacyUri) {
        return model;
      }
    }
  }

  return null;
}

/**
 * Update an existing Monaco model in-place without remounting the editor or losing
 * active cursor/scroll position. Wraps the edit with `setSuppressChange` so programmatic
 * external syncs never mark the buffer dirty or trigger an autosave write loop.
 */
export function syncMonacoModelContent(
  monaco: any,
  editor: any,
  rawPath: string,
  newText: string,
  setSuppressChange?: (suppressed: boolean) => void,
  projectId?: string
): boolean {
  const model = findMonacoModel(monaco, rawPath, projectId);
  if (!model || typeof model.getValue !== "function") {
    return false;
  }

  if (model.getValue() === newText) {
    return false;
  }

  const isActiveModel = Boolean(editor && editor.getModel?.() === model);
  const prevPos = isActiveModel ? editor.getPosition?.() : null;
  const prevScrollTop = isActiveModel ? editor.getScrollTop?.() : null;
  const prevScrollLeft = isActiveModel ? editor.getScrollLeft?.() : null;

  setSuppressChange?.(true);
  try {
    if (typeof model.pushEditOperations === "function" && typeof model.getFullModelRange === "function") {
      model.pushEditOperations(
        [],
        [{ range: model.getFullModelRange(), text: newText }],
        () => null
      );
      model.pushStackElement?.();
    } else if (typeof model.setValue === "function") {
      model.setValue(newText);
    } else {
      return false;
    }
  } finally {
    setSuppressChange?.(false);
  }

  if (isActiveModel && editor) {
    try {
      if (prevPos) {
        const lineCount = Math.max(1, model.getLineCount?.() ?? 1);
        const clampedLine = Math.min(Math.max(1, prevPos.lineNumber), lineCount);
        const maxCol = Math.max(1, model.getLineMaxColumn?.(clampedLine) ?? 1);
        const clampedCol = Math.min(Math.max(1, prevPos.column), maxCol);
        editor.setPosition?.({ lineNumber: clampedLine, column: clampedCol });
      }
      if (typeof prevScrollTop === "number") {
        editor.setScrollTop?.(prevScrollTop);
      }
      if (typeof prevScrollLeft === "number") {
        editor.setScrollLeft?.(prevScrollLeft);
      }
    } catch {
      // ignore non-critical cursor/scroll restoration errors
    }
  }

  return true;
}

/**
 * Dispose stale `lp:` Monaco models that are no longer part of open workspace tabs
 * (e.g., after restoring a snapshot or switching projects).
 */
export function disposeStaleMonacoModels(
  monaco: any,
  keepPaths: string[],
  activeModel?: any,
  projectId?: string
): number {
  if (!monaco?.editor?.getModels) return 0;
  const keepSet = new Set(keepPaths.map((p) => canonicalizeWorkspacePath(p)));
  const models: any[] = monaco.editor.getModels() || [];
  let disposedCount = 0;

  for (const model of models) {
    if (!model || model === activeModel) continue;
    const uriStr = String(model?.uri?.toString?.() ?? "");
    if (!uriStr.startsWith("lp:")) continue;
    const rest = uriStr.slice(3);
    let modelPath = "";
    if (rest.includes(":/workspace/")) {
      const parts = rest.split(":/workspace/");
      const modelProj = parts[0];
      modelPath = `/workspace/${parts[1]}`;
      if (projectId && modelProj !== projectId) {
        // Stale model from an inactive project: dispose it to free memory and prevent leaks
        try {
          model.dispose?.();
          disposedCount += 1;
        } catch {}
        continue;
      }
    } else {
      modelPath = canonicalizeWorkspacePath(rest);
    }
    if (!keepSet.has(modelPath)) {
      try {
        model.dispose?.();
        disposedCount += 1;
      } catch {
        // ignore
      }
    }
  }

  return disposedCount;
}

