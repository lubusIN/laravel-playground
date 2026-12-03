import type { ProjectRecord, ProjectWorkspaceState } from "../ui/projects/projectService";

export const SNAPSHOT_STORE = "snapshots";
export const OVERLAY_KEY = "overlay-v1";
export const OVERLAY_WRITER_KEY = "checkpoint-overlay-writer";
export const NAMED_PREFIX = "named-v1:";
export const writerKey = (id: string) => "checkpoint-writer:" + id;
export const ownerKey = (name: string) => "checkpoint-owner:" + name;
export const demoBaselineKey = (projectId: string) => "demo-baseline:" + projectId;
export const changeKey = (change: ProjectCheckpointChange) =>
  "checkpoint-record:" + (change.kind === "add" ? change.record.id : change.projectId);

export type CheckpointWriter = { projectId: string; sessionId: string; snapshotName: string };
export type ProjectCheckpointChange =
  | { id: string; kind: "add"; record: ProjectRecord; workspace?: ProjectWorkspaceState; active?: boolean }
  | { id: string; kind: "delete"; projectId: string };

export function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("laravel-playground", 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(SNAPSHOT_STORE)) request.result.createObjectStore(SNAPSHOT_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Run dependent reads and writes in IDB callbacks, while the transaction is active. */
export async function checkpointWrite(
  operation: (store: IDBObjectStore, fail: (error: unknown) => void) => void,
): Promise<void> {
  const db = await openSnapshotDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(SNAPSHOT_STORE, "readwrite");
      let failure: unknown;
      const fail = (error: unknown) => {
        failure = error;
        transaction.abort();
      };
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(failure ?? transaction.error ?? new Error("Checkpoint transaction aborted."));
      try {
        operation(transaction.objectStore(SNAPSHOT_STORE), fail);
      } catch (error) {
        fail(error);
      }
    });
  } finally {
    db.close();
  }
}

export function readCheckpointKeys(
  store: IDBObjectStore, keys: string[], fail: (error: unknown) => void, ready: (...values: any[]) => void,
): void {
  const values = new Array(keys.length);
  let waiting = keys.length;
  keys.forEach((key, index) => {
    const request = store.get(key);
    request.onsuccess = () => {
      values[index] = request.result;
      if (--waiting === 0) {
        try { ready(...values); } catch (error) { fail(error); }
      }
    };
  });
}

export function requireCheckpointWriter(
  store: IDBObjectStore, writer: CheckpointWriter | null, fail: (error: unknown) => void, write: () => void,
): void {
  if (!writer) {
    try { write(); } catch (error) { fail(error); }
    return;
  }
  readCheckpointKeys(store, [writerKey(writer.projectId), ownerKey(writer.snapshotName)], fail, (current, owner) => {
    if (current?.sessionId !== writer.sessionId || current.snapshotName !== writer.snapshotName || owner !== writer.projectId) {
      throw new CheckpointOwnershipError("This workspace is no longer the active checkpoint writer. Reopen it before saving.");
    }
    write();
  });
}

export const CHECKPOINT_WRITER_CHANNEL = "playground-checkpoint-writer";

export function notifyCheckpointWriterChange(projectId: string): void {
  if (!("BroadcastChannel" in globalThis)) return;
  try {
    const channel = new BroadcastChannel(CHECKPOINT_WRITER_CHANNEL);
    channel.postMessage(projectId);
    channel.close();
  } catch {
    // Focus and save checks still read the durable writer.
  }
}

export function hasReservedSnapshotPrefix(name: string): boolean {
  return name.startsWith("proj-snap-") || name.startsWith("proj-vendor-");
}

export class CheckpointOwnershipError extends Error {}

export async function isCheckpointWriterCurrent(writer: CheckpointWriter): Promise<boolean> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const store = db.transaction(SNAPSHOT_STORE).objectStore(SNAPSHOT_STORE);
      store.transaction.onerror = () => reject(store.transaction.error);
      readCheckpointKeys(store, [writerKey(writer.projectId), ownerKey(writer.snapshotName)], reject, (current, owner) => {
        resolve(current?.sessionId === writer.sessionId && current.snapshotName === writer.snapshotName && owner === writer.projectId);
      });
    });
  } finally {
    db.close();
  }
}

export async function readProjectCheckpointChanges(): Promise<ProjectCheckpointChange[]> {
  const db = await openSnapshotDb();
  try {
    return await new Promise((resolve, reject) => {
      const range = IDBKeyRange.bound("checkpoint-record:", "checkpoint-record:\uffff");
      const request = db.transaction(SNAPSHOT_STORE).objectStore(SNAPSHOT_STORE).getAll(range);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
