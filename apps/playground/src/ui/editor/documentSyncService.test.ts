import { describe, it, expect, vi } from "vitest";
import { canonicalizeWorkspacePath, isSameOrDescendantWorkspacePath } from "../preview/autoRefreshService";
import {
  DocumentRevisionTracker,
  disposeStaleMonacoModels,
  evaluateExternalFileUpdate,
  findMonacoModel,
  syncMonacoModelContent,
  type EditorBufferEntry
} from "./documentSyncService";

function createFakeMonacoModel(uriStr: string, initialValue: string) {
  let value = initialValue;
  const onChangeListeners: Array<() => void> = [];
  let disposed = false;

  const computeLines = () => value.split("\n");

  const model = {
    uri: {
      toString: () => uriStr,
      path: uriStr.startsWith("lp:") ? uriStr.slice(3) : uriStr
    },
    getValue: () => value,
    setValue: vi.fn((next: string) => {
      value = next;
      onChangeListeners.forEach((cb) => cb());
    }),
    getFullModelRange: () => {
      const lines = computeLines();
      const lastLine = lines.length;
      const lastCol = (lines[lastLine - 1]?.length ?? 0) + 1;
      return { startLineNumber: 1, startColumn: 1, endLineNumber: lastLine, endColumn: lastCol };
    },
    pushEditOperations: vi.fn(
      (_before: unknown, edits: Array<{ text: string }>, _cursorComputer: unknown) => {
        if (edits.length > 0) {
          value = edits[edits.length - 1].text;
          onChangeListeners.forEach((cb) => cb());
        }
        return null;
      }
    ),
    pushStackElement: vi.fn(),
    getLineCount: () => computeLines().length,
    getLineMaxColumn: (lineNumber: number) => {
      const lines = computeLines();
      const line = lines[lineNumber - 1] ?? "";
      return line.length + 1;
    },
    onDidChange: (cb: () => void) => {
      onChangeListeners.push(cb);
    },
    dispose: vi.fn(() => {
      disposed = true;
    }),
    isDisposed: () => disposed
  };

  return model;
}

describe("documentSyncService", () => {
  describe("workspace path helpers", () => {
    it("canonicalizes relative, workspace-prefixed, and redundant-slash paths", () => {
      expect(canonicalizeWorkspacePath("routes/web.php")).toBe("/workspace/routes/web.php");
      expect(canonicalizeWorkspacePath("./routes/web.php")).toBe("/workspace/routes/web.php");
      expect(canonicalizeWorkspacePath("/workspace//routes///web.php")).toBe("/workspace/routes/web.php");
      expect(canonicalizeWorkspacePath("/workspace")).toBe("/workspace");
      expect(canonicalizeWorkspacePath("")).toBe("/workspace");
    });

    it("detects exact and descendant workspace paths accurately", () => {
      expect(isSameOrDescendantWorkspacePath("/workspace/routes/web.php", "routes/web.php")).toBe(true);
      expect(isSameOrDescendantWorkspacePath("/workspace/routes/web.php", "/workspace/routes")).toBe(true);
      expect(isSameOrDescendantWorkspacePath("/workspace/routes/web.php", "/workspace")).toBe(true);
      expect(isSameOrDescendantWorkspacePath("/workspace/routes-extra/web.php", "/workspace/routes")).toBe(false);
    });
  });

  describe("DocumentRevisionTracker", () => {
    it("invalidates stale debounced save tokens when a path is reverted", () => {
      const tracker = new DocumentRevisionTracker();
      const token = tracker.captureSaveToken("routes/web.php", "proj-1");

      expect(tracker.isSaveTokenValid(token, "proj-1")).toBe(true);
      expect(tracker.isSaveTokenValid(token, "proj-2")).toBe(false);

      // Revert increments epoch for the reverted path
      tracker.bumpPathEpoch("/workspace/routes/web.php");
      expect(tracker.isSaveTokenValid(token, "proj-1")).toBe(false);
    });

    it("invalidates all open path tokens when workspace snapshot is restored", () => {
      const tracker = new DocumentRevisionTracker();
      const t1 = tracker.captureSaveToken("/workspace/routes/web.php", "proj-1");
      const t2 = tracker.captureSaveToken("/workspace/app/Models/User.php", "proj-1");

      tracker.bumpWorkspaceEpoch();

      expect(tracker.isSaveTokenValid(t1, "proj-1")).toBe(false);
      expect(tracker.isSaveTokenValid(t2, "proj-1")).toBe(false);
    });

    it("waits for targeted in-flight saves before allowing revert completion", async () => {
      const tracker = new DocumentRevisionTracker();
      let resolveSave!: () => void;
      const inFlight = new Promise<void>((res) => {
        resolveSave = res;
      });
      tracker.trackInFlightSave("/workspace/routes/web.php", inFlight);

      let settled = false;
      const waiter = tracker.awaitInFlightSaves(["/workspace/routes/web.php"]).then(() => {
        settled = true;
      });

      await Promise.resolve();
      expect(settled).toBe(false);

      resolveSave();
      await waiter;
      expect(settled).toBe(true);
    });
  });

  describe("evaluateExternalFileUpdate", () => {
    it("auto-updates clean open buffers when disk content changes", () => {
      const buffer: EditorBufferEntry = {
        text: "<?php return 'old';",
        dirty: false,
        baseDiskText: "<?php return 'old';"
      };

      const action = evaluateExternalFileUpdate({
        rawPath: "routes/web.php",
        diskExists: true,
        diskText: "<?php return 'reverted';",
        buffer,
        forceReload: true,
        source: "revert"
      });

      expect(action).toEqual({
        type: "update",
        path: "/workspace/routes/web.php",
        text: "<?php return 'reverted';"
      });
    });

    it("overwrites dirty buffer without conflict prompt on explicit forced revert", () => {
      const buffer: EditorBufferEntry = {
        text: "<?php // unsaved edit",
        dirty: true,
        baseDiskText: "<?php // saved before revert"
      };

      const action = evaluateExternalFileUpdate({
        rawPath: "/workspace/routes/web.php",
        diskExists: true,
        diskText: "<?php // original template",
        buffer,
        forceReload: true,
        source: "revert"
      });

      expect(action).toEqual({
        type: "update",
        path: "/workspace/routes/web.php",
        text: "<?php // original template"
      });
    });

    it("raises a conflict when a non-revert external edit changes a dirty file on disk", () => {
      const buffer: EditorBufferEntry = {
        text: "<?php // user unsaved edit",
        dirty: true,
        baseDiskText: "<?php // base"
      };

      const action = evaluateExternalFileUpdate({
        rawPath: "/workspace/routes/web.php",
        diskExists: true,
        diskText: "<?php // artisan generated",
        buffer,
        forceReload: false,
        source: "terminal",
        now: 12345
      });

      expect(action).toEqual({
        type: "conflict",
        conflict: {
          path: "/workspace/routes/web.php",
          source: "terminal",
          kind: "modified",
          diskText: "<?php // artisan generated",
          editorText: "<?php // user unsaved edit",
          detectedAt: 12345
        }
      });
    });

    it("returns noop for dirty files untouched on disk by an external command", () => {
      const buffer: EditorBufferEntry = {
        text: "<?php // user unsaved edit",
        dirty: true,
        baseDiskText: "<?php // unchanged base"
      };

      const action = evaluateExternalFileUpdate({
        rawPath: "/workspace/routes/web.php",
        diskExists: true,
        diskText: "<?php // unchanged base",
        buffer,
        forceReload: false,
        source: "terminal"
      });

      expect(action).toEqual({ type: "noop" });
    });

    it("returns deleted when disk file vanishes and buffer is clean or force-reloaded, else deleted conflict", () => {
      expect(
        evaluateExternalFileUpdate({
          rawPath: "/workspace/routes/temp.php",
          diskExists: false,
          diskText: "",
          buffer: { text: "temp", dirty: false, baseDiskText: "temp" },
          forceReload: false,
          source: "revert"
        })
      ).toEqual({ type: "deleted", path: "/workspace/routes/temp.php" });

      expect(
        evaluateExternalFileUpdate({
          rawPath: "/workspace/routes/temp.php",
          diskExists: false,
          diskText: "",
          buffer: { text: "unsaved temp", dirty: true, baseDiskText: "temp" },
          forceReload: false,
          source: "terminal",
          now: 99
        })
      ).toEqual({
        type: "conflict",
        conflict: {
          path: "/workspace/routes/temp.php",
          source: "terminal",
          kind: "deleted",
          diskText: "",
          editorText: "unsaved temp",
          detectedAt: 99
        }
      });
    });
  });

  describe("Monaco model synchronization & cleanup", () => {
    it("updates active and inactive Monaco models in-place, preserves clamped cursor & scroll, and suppresses onChange loops", () => {
      const activeModel = createFakeMonacoModel("lp:/workspace/routes/web.php", "line 1\nline 2\nline 3 very long line\nline 4\nline 5");
      const inactiveModel = createFakeMonacoModel("lp:/workspace/routes/api.php", "old api");

      let suppressedDuringChange: boolean | null = null;
      let suppressed = false;
      const setSuppress = (next: boolean) => {
        suppressed = next;
      };
      activeModel.onDidChange(() => {
        suppressedDuringChange = suppressed;
      });

      let position = { lineNumber: 5, column: 20 };
      let scrollTop = 140;
      let scrollLeft = 12;

      const editor = {
        getModel: () => activeModel,
        getPosition: () => position,
        setPosition: vi.fn((pos: { lineNumber: number; column: number }) => {
          position = pos;
        }),
        getScrollTop: () => scrollTop,
        setScrollTop: vi.fn((top: number) => {
          scrollTop = top;
        }),
        getScrollLeft: () => scrollLeft,
        setScrollLeft: vi.fn((left: number) => {
          scrollLeft = left;
        })
      };

      const monaco = {
        Uri: {
          parse: (s: string) => ({ toString: () => s })
        },
        editor: {
          getModel: (uri: { toString: () => string }) =>
            [activeModel, inactiveModel].find((m) => m.uri.toString() === uri.toString()) ?? null,
          getModels: () => [activeModel, inactiveModel]
        }
      };

      // Update active model to shorter content (2 lines) -> cursor should clamp cleanly
      const updatedActive = syncMonacoModelContent(
        monaco,
        editor,
        "routes/web.php",
        "short1\nshort2",
        setSuppress
      );

      expect(updatedActive).toBe(true);
      expect(activeModel.getValue()).toBe("short1\nshort2");
      expect(activeModel.pushEditOperations).toHaveBeenCalledTimes(1);
      expect(activeModel.pushStackElement).toHaveBeenCalledTimes(1);
      expect(suppressedDuringChange).toBe(true);
      expect(suppressed).toBe(false);
      expect(position).toEqual({ lineNumber: 2, column: 7 });
      expect(editor.setScrollTop).toHaveBeenCalledWith(140);
      expect(editor.setScrollLeft).toHaveBeenCalledWith(12);

      // Update inactive model without touching active cursor
      const updatedInactive = syncMonacoModelContent(
        monaco,
        editor,
        "/workspace/routes/api.php",
        "reverted api",
        setSuppress
      );
      expect(updatedInactive).toBe(true);
      expect(inactiveModel.getValue()).toBe("reverted api");
      expect(inactiveModel.pushEditOperations).toHaveBeenCalledTimes(1);
      // Scroll not re-applied because inactiveModel !== activeModel
      expect(editor.setScrollTop).toHaveBeenCalledTimes(1);
    });

    it("finds models and disposes closed workspace models while keeping open and active models", () => {
      const m1 = createFakeMonacoModel("lp:/workspace/routes/web.php", "web");
      const m2 = createFakeMonacoModel("lp:/workspace/routes/closed.php", "closed");
      const mOther = createFakeMonacoModel("inmemory://model/1", "helper");

      const monaco = {
        editor: {
          getModels: () => [m1, m2, mOther]
        }
      };

      expect(findMonacoModel(monaco, "routes/closed.php")).toBe(m2);
      const disposed = disposeStaleMonacoModels(monaco, ["/workspace/routes/web.php"], m1);

      expect(disposed).toBe(1);
      expect(m1.dispose).not.toHaveBeenCalled();
      expect(m2.dispose).toHaveBeenCalledTimes(1);
      expect(mOther.dispose).not.toHaveBeenCalled();
    });
  });
});

