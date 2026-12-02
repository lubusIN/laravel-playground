import { changeKey, checkpointWrite, readCheckpointKeys, readProjectCheckpointChanges } from "../../php/checkpointStore";
import {
  getActiveProjectId, loadProjectRecords, removeProjectRecord, saveProjectRecords,
  saveProjectWorkspaceState, setActiveProjectId,
} from "./projectService";

/** IndexedDB commits the checkpoint and its metadata intent together. Replay the regular record mirror on reload. */
export async function reconcileProjectCheckpointRecords(): Promise<void> {
  const apply = async () => {
    for (let changes = await readProjectCheckpointChanges(); changes.length; changes = await readProjectCheckpointChanges()) {
      for (const change of changes) {
        const records = loadProjectRecords();
        if (change.kind === "delete") {
          const activeId = getActiveProjectId();
          if (activeId === change.projectId || records.some(record => record.id === change.projectId)) {
            removeProjectRecord(records, change.projectId);
          }
        } else {
          const existingIndex = records.findIndex(record => record.id === change.record.id);
          if (existingIndex === -1) {
            saveProjectRecords([change.record, ...records]);
          } else if (change.record.gitHubRepo?.verifiedReleaseKey) {
            const next = records.slice();
            next[existingIndex] = change.record;
            saveProjectRecords(next);
          }
          if (change.workspace) saveProjectWorkspaceState(change.record.id, change.workspace, true);
          if (change.active && !getActiveProjectId()) setActiveProjectId(change.record.id, true);
        }
      }
      await checkpointWrite((store, fail) => {
        const keys = changes.map(changeKey);
        readCheckpointKeys(store, keys, fail, (...current) => {
          changes.forEach((change, index) => {
            if (current[index]?.id === change.id) store.delete(keys[index]);
          });
        });
      });
    }
  };
  if (navigator.locks) await navigator.locks.request("playground-checkpoint-records", apply);
  else await apply();
}
