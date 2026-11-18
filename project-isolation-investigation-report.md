# Technical Investigation Report: Project Isolation & Local Folder Sync Failure

**Document Version:** 1.0.0  
**Date:** 2026-11-17  
**Environment:** Laravel Playground (Browser WebAssembly / OPFS / File System Access API)  
**Status:** Root-Cause Confirmed — Ready for Architecture Review & Remediation  

---

## Executive Summary

A reproducible bug was investigated where switching between a newly created project (`testing`) and an existing local folder project opened via Local Folder Sync (`laravel-gymie copy`) resulted in `laravel-gymie copy` displaying the files, editor contents, and runtime preview of `testing`, while the header and sync indicator reported `Synced`.

The investigation confirmed that this issue is caused by a compound failure involving:
1. **A race condition in background overlay persistence** that overwrites the target project's named snapshot in IndexedDB with the previous project's `/workspace` contents during transition.
2. **Uncompressed `vendor/` inclusion in project snapshots**, generating 50MB+ payloads that exceed browser IndexedDB storage quotas (`QuotaExceededError`) and silently fail to save.
3. **An unsafe fallback in `handleSwitchProject`** that wipes `/workspace` to a fresh generic Laravel starter skeleton and attempts an unprivileged background folder re-import that fails without a user gesture.
4. **`reconnectStoredFolder()` populating the in-memory disk index without populating `/workspace`**, falsely setting status to `Synced` while `/workspace` contains the wrong project's files.
5. **A critical data-integrity hazard** where subsequent editor edits or auto-saves write the wrong project's files back to the user's real host machine via `FileSystemFileHandle.createWritable()`.

---

## 1. Responsible Files & Architectural Roles

| File Path | Component | Architectural Role |
|---|---|---|
| `apps/playground/src/ui/App.tsx` | Main Application UI & Coordinator | Orchestrates project switching through 6 sequential stages, pre-switch file auto-saving, project metadata persistence, snapshot restoration, fallback reset, and editor/explorer state reset. |
| `apps/playground/src/php/worker-thread.ts` | PHP-WASM Runtime & Storage Worker | Manages the Emscripten `/workspace` filesystem, snapshot creation and loading (`saveSnapshot`, `loadSnapshot`), debounced overlay persistence (`persistOverlayNow`), and project ownership / session isolation checks (`setCurrentProject`, `verifyFsWriteAccess`). |
| `apps/playground/src/ui/sync/localFolderSyncService.ts` | Local Folder Sync Engine | Manages File System Access API directory handles, folder attachment, local-to-playground sync, playground-to-local sync, permission verification, directory scanning, and disk change tracking. |
| `apps/playground/src/ui/projects/projectService.ts` | Project Metadata Service | Manages project records, snapshot names, workspace UI state (open files, active file, preview path), and active project IDs in `localStorage`. |
| `apps/playground/src/ui/components/FileExplorer.tsx` | Explorer Tree View | Renders directory hierarchy from worker filesystem API queries (`allFiles`, `readDir`), reacting to `filesIndex` updates and `fileChangeNotifier` events. |
| `apps/playground/src/ui/sync/localFolderDb.ts` | Folder Handle Storage | Persists `FileSystemDirectoryHandle` references in IndexedDB (`local-folder-handles`) keyed by project ID. |

---

## 2. Key Functions in Those Files

### In `App.tsx`
- **`handleSwitchProject(targetId: string)`** (lines 3081–3373): Coordinates the 6-stage project transition (metadata checkpoint, runtime preparation, file/database restoration, dependencies, editor/preview, open workspace).
- **`startLocalFolderProject(folderName: string, handle: FileSystemDirectoryHandle)`** (lines 3552–3700): Sets up an imported local folder project, imports files into `/workspace`, and attempts the initial checkpoint.
- **`saveFile(options)`** (lines 1631–1715): Writes editor text via `api.writeText`, providing `projectId` and `sessionId`, then propagates edits to local disk if `localFolderSync.isLinkedForProject` is true.
- **`loadFile(api, targetPath, options)`** (lines 1515–1585): Reads file content from `/workspace` into Monaco editor.

### In `worker-thread.ts`
- **`setCurrentProject(projectId, snapshotName?, sessionId?)`** (lines 3131–3142): Switches active project ID, session ID, and snapshot name in the worker.
- **`saveSnapshot(name, options?)`** (lines 3151–3178): Packages `/workspace` into an uncompressed zip buffer and persists it to IndexedDB under the specified snapshot name.
- **`loadSnapshot(name)`** (lines 3180–3244): Fetches named snapshot zip from IndexedDB, copies to active overlay slot, and reboots the workspace.
- **`persistOverlayNow()`** (lines 1865–1912): Debounced background persistence routine that writes current `/workspace` to both active overlay and `currentProjectSnapshotName`.
- **`schedulePersistOverlay()`** (lines 1914–1921): Arms an 800ms debounce timer to trigger `persistOverlayNow()`.
- **`exportOverlayZipBytes(options?)`** (lines 1807–1864): Traverses `/workspace` and zips files. Crucially forces `shouldIncludeVendor = true` whenever `/workspace/vendor/autoload.php` is present.
- **`verifyFsWriteAccess(operationType, path, context?)`** (lines 102–126): Enforces strict project ID and session ID validation before allowing filesystem writes.

### In `localFolderSyncService.ts`
- **`reconnectStoredFolder(projectId, api)`** (lines 690–718): Restores directory handle on project switch, queries permission, populates in-memory `fileIndex` from disk, and sets status to `"synced"` without copying files to `/workspace`.
- **`attachFolder(projectId, handle, api, options)`** (lines 645–685): Links folder handle and imports files unless skipped.
- **`populateFileIndexFromHandle(handle)`** (lines 831–872): Traverses disk directory handle to index relative paths, sizes, and timestamps.
- **`syncLocalToPlayground(api, expectedProjectId?)`** (lines 989–1120): Compares disk files against `this.fileIndex` and pushes changes into `/workspace`.
- **`writePlaygroundFileToLocal(path, content, expectedProjectId?)`** (lines 878–946): Writes playground file content to the host filesystem using `FileSystemFileHandle.createWritable()`.
- **`verifyPermission(promptIfNeeded)`** (lines 743–756): Queries and requests readwrite permission on directory handles.

---

## 3. Current Project-Switching Execution Flow

```mermaid
sequenceDiagram
    autonumber
    participant UI as App.tsx (UI)
    participant WT as worker-thread.ts (WASM)
    participant IDB as IndexedDB
    participant LFS as localFolderSyncService.ts
    participant Disk as Local Host Disk

    Note over UI: User clicks to switch from "testing" to "laravel-gymie copy"
    UI->>UI: activeSessionIdRef = nextSessionId (Premature assignment)
    UI->>WT: saveFile() -> writeText(sessionId: nextSessionId)
    WT-->>UI: REJECTED: Stale session mismatch! Save dropped!
    UI->>WT: saveSnapshot("proj-snap-testing")
    WT->>IDB: Saves testing snapshot (IDB)
    
    Note over UI,WT: Stage 3: Restore Files & Database
    UI->>WT: setCurrentProject("gymie", "proj-snap-gymie", nextSessionId)
    Note over WT: WT sets currentProjectSnapshotName = "proj-snap-gymie"<br/>BUT /workspace STILL holds "testing" files!
    Note over WT: 800ms persist timer expires!<br/>Overwrites "proj-snap-gymie" in IDB with "testing" files!
    
    alt Target snapshot exists (or was corrupted above)
        UI->>WT: loadSnapshot("proj-snap-gymie")
        WT->>WT: rebootWorkspace() -> Restores "testing" files into /workspace
    else Target snapshot missing (QuotaExceededError during initial import)
        UI->>WT: api.reset() -> Wipes /workspace to generic Laravel starter
        UI->>LFS: attachFolder(gymieHandle)
        LFS->>Disk: verifyPermission(true)
        Note over LFS: Fails without user gesture! Imports 0 files!
        UI->>WT: saveSnapshot("proj-snap-gymie") -> Saves generic starter as snapshot
    end

    Note over UI,LFS: Stage 6: Workspace Open & Sync Reconnect
    UI->>LFS: reconnectStoredFolder("gymie", api)
    LFS->>Disk: populateFileIndexFromHandle(gymieHandle)
    Note over LFS: Scans disk files into in-memory fileIndex.<br/>NEVER copies disk files into /workspace!<br/>Sets status = "synced"
    UI->>UI: AppScreen = "workspace" (Header displays "laravel-gymie copy")
    Note over UI,Disk: Explorer, Editor, and Preview show "testing" files.<br/>Sync status displays "Synced".
```

---

## 4. Confirmed Root Causes (Supported by Code Evidence)

### Root Cause 1: Background Persistence Race Condition Overwrites Target Snapshot
- **Code Locations:** `worker-thread.ts:1885–1896`, `worker-thread.ts:3131–3142`, `App.tsx:3207–3212`
- **Mechanism:**
  In `App.tsx:3208`, `setCurrentProject` is called before `loadSnapshot`:
  ```typescript
  if (api.setCurrentProject) {
    await api.setCurrentProject(targetProject.id, targetSnapCandidate, nextSessionId);
  }
  if (snapshotExists) {
    await api.loadSnapshot(targetSnapCandidate);
  ```
  In `worker-thread.ts:3138`, `setCurrentProject` immediately assigns:
  ```typescript
  currentProjectSnapshotName = n || null;
  ```
  At this moment, `/workspace` still contains the filesystem of `testing`.
  `persistSuspended` is `false`. When the debounced `persistOverlayNow()` runs (scheduled by previous file edits or sqlite checkpointing), lines 1887–1892 execute:
  ```typescript
  if (currentProjectSnapshotName) {
    await idbPutNamedSnapshot({
      version: 1,
      zip: buf, // <--- buf contains /workspace, which still has testing files!
      updatedAt: new Date().toISOString(),
      name: currentProjectSnapshotName // <--- "proj-snap-gymie"
    });
  }
  ```
  `proj-snap-gymie` in IndexedDB is overwritten with `testing`'s files. Subsequent switches to `laravel-gymie copy` load `testing`'s files directly from the corrupted snapshot.

---

### Root Cause 2: Failure to Snapshot Large Projects Due to Vendor Bloat & Quota Limits
- **Code Locations:** `worker-thread.ts:1809–1818`, `worker-thread.ts:3167–3175`, `App.tsx:3159–3161`, `App.tsx:3671–3674`
- **Mechanism:**
  `exportOverlayZipBytes()` forces `shouldIncludeVendor = true` if `/workspace/vendor/autoload.php` exists:
  ```typescript
  const hasVendorOnDisk = safeIsFile("/workspace/vendor/autoload.php") && safeIsDir("/workspace/vendor");
  const shouldIncludeVendor = options?.includeVendor !== undefined
    ? !!options.includeVendor
    : (persistVendor || hasVendorOnDisk);
  ```
  Because `level: 0` (store, no compression) is used, snapshots exceed 50MB. Storing 50MB in IndexedDB causes browsers to throw `QuotaExceededError`.
  In `App.tsx:3672` (initial folder import) and `App.tsx:3160` (pre-switch checkpoint), snapshot save errors are caught and swallowed:
  ```typescript
  } catch (snapErr) {
    console.warn("Checkpoint before switch warning:", snapErr);
  }
  ```
  As a result, no valid snapshot is saved for `laravel-gymie copy`, leaving `snapshotExists === false`.

---

### Root Cause 3: Unsafe Fallback Wipes Workspace to Generic Starter Skeleton
- **Code Locations:** `App.tsx:3213–3237`, `localFolderSyncService.ts:655–660`, `localFolderSyncService.ts:743–756`
- **Mechanism:**
  When `snapshotExists` is `false`, `handleSwitchProject` executes:
  ```typescript
  await api.reset({ ... });
  await localFolderSync.attachFolder(targetProject.id, stored.handle, api, {
    folderName: stored.folderName || stored.handle.name,
    skipInitialImport: false
  });
  await api.saveSnapshot(targetSnapCandidate).catch(() => {});
  ```
  1. `api.reset()` wipes `/workspace` and reinstalls the base rootfs Laravel starter project.
  2. `attachFolder()` calls `verifyPermission(true)`. In modern browsers, calling `requestPermission()` asynchronously without a direct user gesture (e.g. click event) throws `SecurityError` or returns `denied`.
  3. `attachFolder()` returns `{ importedCount: 0 }` without importing any files.
  4. `api.saveSnapshot()` saves the generic starter project as the snapshot for `laravel-gymie copy`.
  5. The generic starter skeleton contains `welcome.blade.php` and default routes, looking identical to `testing`.

---

### Root Cause 4: `reconnectStoredFolder()` Indexes Disk Without Populating `/workspace`
- **Code Locations:** `localFolderSyncService.ts:690–718`, `localFolderSyncService.ts:1032–1035`
- **Mechanism:**
  In Stage 6, `reconnectStoredFolder()` runs:
  ```typescript
  await this.populateFileIndexFromHandle(stored.handle);
  this.status = "synced";
  this.lastSyncedAt = Date.now();
  this.startWatchers(api);
  return true;
  ```
  It assumes `/workspace` was already populated by `loadSnapshot`. It does not copy any files from the disk handle to `/workspace`.
  When the watcher runs `syncLocalToPlayground()`, it checks:
  ```typescript
  if (cached && cached.size === file.size && cached.lastModified === file.lastModified) {
    continue;
  }
  ```
  Since `this.fileIndex` was just populated with the local disk files' sizes and timestamps, every file matches and is skipped.
  The UI displays `Synced` while `/workspace` contains either `testing`'s files or the generic starter skeleton.

---

### Root Cause 5: Premature Session ID Invalidation Rejects Pre-Switch Saves
- **Code Locations:** `App.tsx:3095–3106`, `worker-thread.ts:102–126`
- **Mechanism:**
  In `App.tsx:3096`, `activeSessionIdRef.current` is updated to `nextSessionId` before calling `saveFile()`:
  ```typescript
  const nextSessionId = crypto.randomUUID();
  activeSessionIdRef.current = nextSessionId;

  // Save pending changes before switching
  cancelPendingAutoSave();
  if (dirtyRef.current) {
    await saveFile();
  }
  ```
  `saveFile()` sends `sessionId: activeSessionIdRef.current` (`nextSessionId`).
  However, `worker-thread.ts` still holds the old `currentSessionId`.
  Line 116 in `worker-thread.ts` throws:
  ```text
  [ProjectIsolation] Write rejected: Operation "writeText" on "/workspace/routes/web.php" has stale session "...", active session is "..."
  ```
  The save is aborted, discarding pre-switch edits.

---

## 5. Additional Suspected Causes (Unconfirmed)

- **[Unconfirmed] IndexedDB Read Transaction Abort under WebAssembly Memory Pressure:**  
  Under heavy WASM heap utilization across multiple project boots, browser IndexedDB read transactions in `idbGetNamedSnapshot` could abort or return `undefined`, triggering the fallback reset path even when a snapshot was written.
- **[Unconfirmed] Preview Iframe Cache Contamination:**  
  If the preview iframe requests routes like `/` or `/build/assets/app.js` without project-specific cache-busting headers or parameters, the browser HTTP cache could serve cached responses from the previous project.

---

## 6. Overwrite Risk Assessment: Can Real Host Files Be Overwritten?

### **YES. This represents an active, critical data-loss hazard.**

**Proof via Code Execution Trace:**
1. In `App.tsx:3300–3307`, `activeProjectId` is set to the Gymie project ID.
2. In `App.tsx:3355–3358`, `localFolderSync.reconnectStoredFolder` connects to the real `laravel-gymie copy` directory handle on disk.
3. Therefore, `localFolderSync.isLinkedForProject(activeProjectId)` evaluates to `true`.
4. However, due to Causes 1, 3, and 4, `/workspace` and the Monaco editor are populated with `testing`'s files (e.g. `routes/web.php`).
5. When the user edits the file or auto-save triggers, `saveFile()` executes lines 1705–1709:
   ```typescript
   if (localFolderSync.isLinkedForProject(activeProjectId)) {
     localFolderSync.writePlaygroundFileToLocal(targetPath, contentToSave, activeProjectId).catch((err) => {
       console.error("Failed to sync file to local folder:", err);
     });
   }
   ```
6. In `localFolderSyncService.ts:887–914`, `this.projectId === activeProjectId` matches.
7. It gets the file handle for `routes/web.php` from the disk handle and executes:
   ```typescript
   const writable = await fileHandle.createWritable();
   await writable.write(content);
   await writable.close();
   ```
8. **Result:** The user's actual `routes/web.php` in `laravel-gymie copy` on their local hard drive is overwritten with `testing`'s `routes/web.php`. Similarly, file deletion in the UI executes `deletePlaygroundFileFromLocal()` and deletes the file from the user's host disk.

---

## 7. Smallest Safe Architectural Fix

```mermaid
flowchart TD
    A["handleSwitchProject Triggered"] --> B["Save dirty file using CURRENT sessionId"]
    B --> C["Cancel debounced persist timer & suspend worker persistence"]
    C --> D["Save previous project snapshot (EXCLUDING vendor)"]
    D --> E["Generate nextSessionId & update worker project context"]
    E --> F{"Does target snapshot exist?"}
    F -- Yes --> G["loadSnapshot (reboot workspace & restore overlay)"]
    F -- No (Local Folder) --> H["Prompt User: 'Grant Permission & Re-sync'"]
    H --> I["Re-import from disk with user gesture"]
    G --> J["Re-enable worker persistence"]
    I --> J
    J --> K["Open Workspace & Attach Local Folder Sync"]
```

### Remediation Steps:

1. **Suspend and Guard Persistence During Project Transitions (`worker-thread.ts`)**:
   - In `worker-thread.ts`, clear `persistTimer` and set `persistSuspended = true` when project switching begins.
   - Do not update `currentProjectSnapshotName` until the target snapshot has been loaded and `/workspace` has been completely re-established.

2. **Exclude `vendor/` From Project Snapshots (`worker-thread.ts`, `App.tsx`)**:
   - In `saveSnapshot()` and `exportOverlayZipBytes()`, enforce `includeVendor: false` by default for project snapshots.
   - Base packages are already provided by rootfs / template; project snapshots must only store user source files, migrations, database, and configurations (~1–2 MB instead of 50+ MB). This eliminates `QuotaExceededError`.

3. **Verify Workspace Integrity on Local Folder Reconnect (`localFolderSyncService.ts`, `App.tsx`)**:
   - In `reconnectStoredFolder()`, verify that `/workspace` actually contains the project files.
   - If `/workspace` lacks project files, do not mark status as `"synced"`. Instead, set status to `"permission_required"`, displaying a clear "Grant Permission & Re-sync" button in the UI so that `requestPermission()` and folder import execute with a valid user gesture.
   - Remove the dangerous fallback in `handleSwitchProject` that calls `api.reset()` and saves a blank starter skeleton over the project snapshot.

4. **Advance Session ID Only After Pre-Switch Save Completes (`App.tsx`)**:
   - In `handleSwitchProject`, call `saveFile()` before generating and setting `nextSessionId`, ensuring in-flight saves use the valid active session.

5. **Add Host-File Guard in `writePlaygroundFileToLocal` (`localFolderSyncService.ts`)**:
   - Before writing to local disk, verify that `/workspace` is confirmed to belong to `this.projectId` and that workspace restoration has completed without errors.

---

## 8. Regression Test Suite Design

1. **Snapshot Isolation Test Across Rapid Switches:**
   - Create project A with unique marker file `app/A.php` and project B with unique marker file `app/B.php`.
   - Trigger rapid switches while overlay persistence timers are active.
   - Verify that B's snapshot is never overwritten with A's files and that switching restores only the target project's files.

2. **Snapshot Size & Vendor Exclusion Test:**
   - Verify that `saveSnapshot` excludes `vendor/` by default for project snapshots and stays well within IndexedDB storage quotas (< 2 MB).

3. **Local Folder Reconnection Safety Test:**
   - Simulate a local folder project where snapshot loading is interrupted or missing.
   - Verify `reconnectStoredFolder` sets status to `permission_required` instead of `synced` and does NOT allow writing playground files to local disk.

4. **Pre-Switch Dirty Save Session ID Test:**
   - Verify that dirty files saved in `handleSwitchProject` pass `verifyFsWriteAccess` and are not rejected with a stale session ID error.

