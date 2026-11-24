import type { PlaygroundApi } from "../php/client";
import type { PersistedSetupState, ProjectAnalysis, ProjectFingerprint } from "./types";

const SNAPSHOT_DB = "laravel-playground";
const SNAPSHOT_STORE = "snapshots";
const SETUP_STATE_KEY = "setup-state-v1";

function openSnapshotDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB is not available in this environment"));
    }
    const req = indexedDB.open(SNAPSHOT_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB open failed"));
  });
}

/**
 * Retrieve saved setup state from IndexedDB.
 */
export async function getPersistedSetupState(api?: PlaygroundApi | null): Promise<PersistedSetupState | null> {
  if (api && typeof (api as any).getSetupState === "function") {
    try {
      return await (api as any).getSetupState();
    } catch {
      // fallback to direct idb
    }
  }

  try {
    const db = await openSnapshotDb();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(SNAPSHOT_STORE, "readonly");
        const store = tx.objectStore(SNAPSHOT_STORE);
        const req = store.get(SETUP_STATE_KEY);
        req.onsuccess = () => resolve((req.result as PersistedSetupState) ?? null);
        req.onerror = () => reject(req.error ?? new Error("IndexedDB get failed"));
      });
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

/**
 * Save setup state to IndexedDB.
 */
export async function savePersistedSetupState(
  state: PersistedSetupState,
  api?: PlaygroundApi | null
): Promise<void> {
  if (api && typeof (api as any).saveSetupState === "function") {
    try {
      await (api as any).saveSetupState(state);
      return;
    } catch {
      // fallback to direct idb
    }
  }

  try {
    const db = await openSnapshotDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB put failed"));
        tx.objectStore(SNAPSHOT_STORE).put(state, SETUP_STATE_KEY);
      });
    } finally {
      db.close();
    }
  } catch (e) {
    console.warn("[SetupPersistence] Failed to persist setup state:", e);
  }
}

/**
 * Clear saved setup state from IndexedDB.
 */
export async function clearPersistedSetupState(api?: PlaygroundApi | null): Promise<void> {
  if (api && typeof (api as any).clearSetupState === "function") {
    try {
      await (api as any).clearSetupState();
      return;
    } catch {
      // fallback to direct idb
    }
  }

  try {
    const db = await openSnapshotDb();
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(SNAPSHOT_STORE, "readwrite");
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("IndexedDB delete failed"));
        tx.objectStore(SNAPSHOT_STORE).delete(SETUP_STATE_KEY);
      });
    } finally {
      db.close();
    }
  } catch {
    // ignore
  }
}

/**
 * Compare two project fingerprints to determine whether dependencies or configs changed.
 */
export function areFingerprintsEqual(a?: ProjectFingerprint, b?: ProjectFingerprint): boolean {
  if (!a || !b) return false;
  return (
    (a.composerJsonHash || "") === (b.composerJsonHash || "") &&
    (a.composerLockHash || "") === (b.composerLockHash || "") &&
    (a.packageJsonHash || "") === (b.packageJsonHash || "") &&
    (a.packageLockHash || "") === (b.packageLockHash || "") &&
    (a.manifestHash || "") === (b.manifestHash || "") &&
    (a.migrationsHash || "") === (b.migrationsHash || "") &&
    (a.seedersHash || "") === (b.seedersHash || "") &&
    (a.playgroundConfigHash || "") === (b.playgroundConfigHash || "")
  );
}

/**
 * Check if a project's setup is currently valid and up to date without re-running setup.
 */
export function isSetupStateCurrent(
  persistedState: PersistedSetupState | null,
  currentAnalysis: ProjectAnalysis
): boolean {
  if (!persistedState || persistedState.version !== 1) {
    return false;
  }

  // If configuration hash has changed, setup is no longer current
  if (
    currentAnalysis.fingerprint?.playgroundConfigHash &&
    persistedState.playgroundConfigHash &&
    persistedState.playgroundConfigHash !== currentAnalysis.fingerprint.playgroundConfigHash
  ) {
    return false;
  }

  // If Composer dependencies are missing, setup is incomplete
  if (currentAnalysis.needsComposerInstall) {
    return false;
  }

  // If npm dependencies are missing, setup is incomplete
  if (currentAnalysis.needsNpmInstall) {
    return false;
  }

  // If build is missing, setup is incomplete
  if (currentAnalysis.needsBuild) {
    return false;
  }

  // If migrations exist and local SQLite is used, ensure database file exists
  if (
    currentAnalysis.isLaravel &&
    !currentAnalysis.isRemoteDatabase &&
    currentAnalysis.hasMigrations &&
    !currentAnalysis.hasSqliteDb
  ) {
    return false;
  }

  // Check fingerprint match (including migrationsHash and playgroundConfigHash)
  return areFingerprintsEqual(persistedState.fingerprint, currentAnalysis.fingerprint);
}

