# Laravel Playground — Project Dependency Isolation & Restoration Report

**Target Workspace:** `/Users/punitverma/Desktop/laravel-playground`  
**Date:** November 17, 2026  
**Status:** Resolved & Verified  

---

## 1. Executive Summary

When switching to `"laravel-gymie copy"`:
- Source files loaded correctly.
- Local Folder Sync displayed `Synced`.
- Laravel preview displayed `Project dependencies unavailable`.
- **130 Composer packages** were reported missing.

This investigation determined the exact root cause, resolved the dependency persistence and restoration pipeline, and added automated regression tests ensuring project dependencies are reliably preserved, isolated per project ID, and restored without unnecessary reinstalls or cross-project leaks.

---

## 2. Root Cause Analysis

### A. The Persistence Gap
1. **Source vs. Dependency Snapshots:**  
   To keep user file editing and auto-save fast and lightweight, project snapshots (`proj-snap-${projectId}`) are saved with `{ includeVendor: false }`. This avoids re-compressing 10,000+ vendor files whenever a user saves a PHP file or switches projects.
2. **Missing `proj-vendor-${projectId}` Persistence:**  
   `restoreDependencies()` contained candidate logic referencing `proj-vendor-${currentOwnerProjectId}`:
   ```ts
   const projVendorSnapName = `proj-vendor-${currentOwnerProjectId}`;
   const vSnap = await idbGetNamedSnapshot(projVendorSnapName);
   if (vSnap?.zip) candidates.push({ name: projVendorSnapName, zip: vSnap.zip });
   ```
   However, `proj-vendor-${projectId}` was **never saved** anywhere in the codebase.
3. **Snapshot Overwriting on Switch:**  
   When switching away from `"laravel-gymie copy"`, `handleSwitchProject()` called:
   ```ts
   await api.saveSnapshot(snapName, { includeVendor: false });
   ```
   This checkpointed only source code into `proj-snap-<gymieId>`.
4. **Fallback to Starter Base Image:**  
   When switching back to Gymie:
   - `loadSnapshot("proj-snap-<gymieId>")` restored only source files.
   - `restoreDependencies` looked for `proj-snap-<gymieId>` (contained no vendor) and `proj-vendor-<gymieId>` (did not exist in IDB).
   - It fell back to `rootfs.zip` (base starter containing 15 packages).
   - `validateDependenciesInstalled()` compared the 15 starter packages on disk against Gymie's `composer.lock` (130 packages) and reported:  
     `Dependencies incomplete: missing ... (+125 more)`.

---

## 3. Permanent Architectural Resolution

### A. Dedicated Project Dependency Storage (`proj-vendor-${projectId}`)
- Created `exportVendorZipBytes(): { zip: Uint8Array; count: number }` in `worker-thread.ts`:
  - Recursively walks `/workspace/vendor/`.
  - Packages all installed packages, `autoload.php`, `installed.json`, and Composer PSR-4 metadata into an uncompressed (`level: 0`) zip container.
  - Zero compression overhead (takes < 50ms) and preserves filesystem structure.
  - Excludes `.git`, `.DS_Store`, and guarantees `/workspace/vendor` is never written as a regular file.
- Created `saveProjectDependencies(projectId?: string)` in `worker-thread.ts`:
  - Validates active project ownership (`projectId === currentOwnerProjectId`) to prevent cross-project contamination.
  - Saves the vendor archive to IndexedDB under the dedicated key `proj-vendor-${projectId}`.

### B. High-Priority Dedicated Restoration
- In `restoreDependencies()` in `worker-thread.ts`:
  - **Candidate 1 (Highest Priority):** `proj-vendor-${targetProjId}`.
  - **Candidate 2:** `snapshotName` (e.g. `proj-snap-${targetProjId}`).
  - **Candidate 3:** `active-overlay` (restricted strictly to default mode when `!targetProjId`, preventing Project B from inheriting Project A's overlay).
  - Unpacks all packages into `/workspace/vendor/`, invokes `sanitizeVendorDirectoryState()`, `clearLaravelBootstrapCachePhp()`, and `sanitizeComposerAutoloader()`.
  - Runs `validateDependenciesInstalled()` against `composer.lock`; when all packages match, marks `dependenciesComplete: true` and returns `{ ok: true }`.

### C. Bootstrapping & Switching Integration
1. **Switch Checkpointing (`App.tsx`):**  
   In `handleSwitchProject()`, before switching away from `previousProjectId`:
   ```ts
   await api.saveSnapshot(snapName, { includeVendor: false });
   if (api.saveProjectDependencies) {
     await api.saveProjectDependencies(currentRecord.id);
   }
   ```
   This ensures dependencies installed in Gymie are persisted to `proj-vendor-<gymieId>` before the workspace transitions.
2. **Switch Restoration (`App.tsx`):**  
   In Stage 4 (`dependencies`), `api.restoreDependencies(snapCandidate)` restores `proj-vendor-<targetId>` and triggers `schedulePreviewReload()`.
3. **Starter Vendor Skip (`worker-thread.ts` `init()` & `setCurrentProject()`):**  
   Detects if `proj-vendor-${currentOwnerProjectId}` exists in IDB. If so, sets `hasVendorInIdb = true` and `dependenciesInstalledOnce = true`, skipping extraction of starter packages from `rootfs.zip`.
4. **Composer Modification Hook (`runComposer` & `Terminal.tsx`):**  
   Whenever `composer install`, `require`, or `update` completes with exit code 0, `saveProjectDependencies(currentOwnerProjectId)` automatically saves the updated vendor archive to `proj-vendor-${currentOwnerProjectId}`.
5. **Project Deletion Cleanup (`App.tsx`):**  
   When deleting a project, cleans up both `proj-snap-${targetRecord.id}` and `proj-vendor-${targetRecord.id}` to eliminate orphaned storage.
6. **Local Folder Sync Independence:**  
   `vendor` remains strictly in `IGNORED_NAMES` within `localFolderSyncService.ts`. Local Folder Sync continues to sync project source code independently of Composer dependency status.

---

## 4. Verification & Test Results

### A. Vitest Test Suite
- Executed `corepack pnpm -C apps/playground test`:
  - **72 test files passed** (0 failed).
  - **897 total tests passed** (including 9 new targeted regression tests in `vendorFilesystemIntegrity.test.ts`).
  - Key scenarios covered:
    - `exportVendorZipBytes` and `saveProjectDependencies` packaging.
    - Aborting `saveProjectDependencies` on project ID mismatch.
    - Prioritizing `proj-vendor-${targetProjId}` as Candidate 1.
    - Restoring 130 packages, `autoload.php`, and `installed.json`.
    - Project switching: Project A persists 130 packages, switches to Project B (starter packages), switches back to Project A and restores 130 packages without cross-contamination.
    - Clean project deletion without orphaned vendor storage.

### B. Production Build & Deployment Verification
- Executed `corepack pnpm -C apps/playground build`:
  - Production Vite bundle built in 20.61s.
  - Service Worker (`dist/sw.js`) generated with 138 precache entries.
- Executed `node tools/verify-deploy.mjs`:
  - All entry points (`index.html`, `_headers`, `rootfs.zip`, `composer.phar`) verified.
  - All WebAssembly binaries and runtime assets verified within Cloudflare Pages 25 MiB asset limits.
  - `DEPLOYMENT VERIFICATION PASSED: Ready for Cloudflare Pages!`.

