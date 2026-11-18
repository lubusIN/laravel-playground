# Resolution Report: Zero-Byte `/workspace/vendor` Regular File Issue in Laravel Playground

## Executive Summary

During testing of project switching and dependency persistence in Laravel Playground, diagnostic inspection revealed:
```text
/workspace/vendor
Exists: YES
Directory: NO
File: YES
Symlink: NO
Size: 0 bytes
```
Because `/workspace/vendor` was an empty regular file instead of a valid directory, `composer install` failed immediately with filesystem collision errors (`mkdir(): File exists`), preventing Composer and the Laravel runtime from operating correctly.

We investigated the entire snapshot export, import, dependency restoration, and project switching lifecycle, identified the root causes, and implemented a comprehensive self-healing fix and prevention layer with zero regressions.

---

## 1. Root Cause Analysis

### Cause 1: ZIP Directory Entries Restored as Regular Files
In ZIP archives (ZIP specification PKWARE APPNOTE.TXT), directory entries can be specified with a trailing slash (`"vendor/"`) or without a trailing slash (`"vendor"` with zero-length data).
In simple ZIP unpack filters (e.g., `Object.entries(unzipped).filter(([p]) => p && !p.endsWith("/"))`), directory entries named `"vendor"` (without a trailing slash) were **not** filtered out.
When iterating over the entries, the unpacking loop executed:
```typescript
const abs = `/workspace/${rel.replace(/^\/+/, "")}`;
php.writeFile(abs, data); // data is new Uint8Array(0)
```
In Emscripten's virtual filesystem (PHP-WASM FS), calling `php.writeFile` on a non-existent path creates a **0-byte regular file**. Once `/workspace/vendor` exists as a regular file, subsequent calls to `mkdir('/workspace/vendor')` or `is_dir('/workspace/vendor')` fail.

### Cause 2: Self-Reinforcing Snapshot Persistence Cycle
When `exportOverlayZipBytes()` exported project overlay snapshots:
1. It inspected `/workspace/vendor`.
2. Because `/workspace/vendor` was a regular file, `php.isDir("/workspace/vendor")` returned `false`, and `php.isFile("/workspace/vendor")` returned `true`.
3. It read `/workspace/vendor` as a regular file and added `files["vendor"] = new Uint8Array(0)` to the snapshot ZIP.
4. When switching projects or restoring snapshots, `restoreOverlayFromIdb()` unpacked that `"vendor"` entry, writing it as a 0-byte regular file back into `/workspace/vendor`.
5. This caused the corrupted 0-byte file to survive project switches and re-corrupt the workspace on every restore.

### Cause 3: Preflight Protection Missing in `runComposer`
Before running Composer, `runComposer` did not inspect whether `/workspace/vendor` was a 0-byte regular file. Composer's PHP installer attempts `mkdir('/workspace/vendor')`, which crashes with an uncaught `ErrorException` or error code because a regular file with the same name already exists.

---

## 2. Permanent Architectural Fixes

### A. Dedicated Self-Healing Helper: `sanitizeVendorDirectoryState()`
Added a self-healing routine to [worker-thread.ts](file:///Users/punitverma/Desktop/laravel-playground/apps/playground/src/php/worker-thread.ts):
```typescript
function sanitizeVendorDirectoryState(): void {
  if (!php) return;
  const vendorPath = "/workspace/vendor";
  try {
    if (safeIsFile(vendorPath) && !safeIsDir(vendorPath)) {
      let isZeroByte = false;
      try {
        const stat = (php as any).stat?.(vendorPath);
        if (stat && typeof stat.size === "number") {
          isZeroByte = stat.size === 0;
        } else {
          const buf = php.readFileAsBuffer(vendorPath);
          isZeroByte = buf.byteLength === 0;
        }
      } catch {
        try {
          const buf = php.readFileAsBuffer(vendorPath);
          isZeroByte = buf.byteLength === 0;
        } catch {
          isZeroByte = true;
        }
      }

      if (isZeroByte) {
        emitWorkerLog("warn", "Detected malformed zero-byte regular file at /workspace/vendor; self-healing by unlinking");
        try {
          php.unlink(vendorPath);
        } catch (unlinkErr) {
          emitWorkerLog("error", "Failed to unlink malformed zero-byte /workspace/vendor file", { error: String(unlinkErr) });
        }
      } else {
        emitWorkerLog("warn", "Non-empty regular file found at /workspace/vendor; leaving untouched to avoid data loss");
      }
    }
  } catch (err) {
    emitWorkerLog("warn", "Error while checking /workspace/vendor file/directory state", { error: String(err) });
  }
}
```
**Safety guarantees**:
- If `/workspace/vendor` is a valid directory (`safeIsDir` is true), it is **never touched**.
- If `/workspace/vendor` is absent, it is left absent (allowing Composer or rootfs to create it).
- If `/workspace/vendor` is a non-empty regular file (`size > 0`), it is left untouched to prevent data loss.
- Only malformed 0-byte regular files are unlinked.

### B. Guarding All Unpack Loops
Updated all unpacking functions:
- `restoreOverlayFromIdb()`:
  - If `cleanRel === "vendor"`, ensures directory `php.mkdirTree("/workspace/vendor")` if not already a directory, and skips `php.writeFile`.
  - Runs `sanitizeVendorDirectoryState()` after unpack.
- `installRootfsZip()`:
  - If `cleanPath === "vendor"`, creates directory if missing and skips `php.writeFile`.
- `importZip()`:
  - If `cleanRel === "vendor"`, creates directory if missing and skips `php.writeFile`.
- `restoreDependencies()`:
  - Guarded both candidate snapshots unpack and rootfs fallback unpack against writing `cleanRel === "vendor"` as a regular file.

### C. Guarding Snapshot Export
- `exportOverlayZipBytes()`:
  - Root entry traversal ignores `"vendor"` if it is not a directory (`if (name === "vendor" && !php.isDir(p)) continue;`).
  - Recursive `walk()` ignores `rel === "vendor"` if encountered as a file (`if (rel === "vendor") return;`).
- `exportWorkspaceZipBytes()` and `exportZip()`:
  - Guarded identically so `"vendor"` is never exported as a file into any ZIP.

### D. Composer Preflight & Postflight Sanitization
In `runComposer(args)`:
- Calls `sanitizeVendorDirectoryState()` immediately prior to bootstrapping and executing `/composer/bin/composer`.
- Calls `sanitizeVendorDirectoryState()` in the `finally` block to ensure workspace state remains clean.

### E. Project Switching & Snapshot Load Self-Healing
- In `loadSnapshot(name)`: runs `sanitizeVendorDirectoryState()` after rebooting the workspace.
- In `rebootWorkspace()`: runs `sanitizeVendorDirectoryState()` during workspace cleanup.
- In `ensureBootstrapped()`: runs `sanitizeVendorDirectoryState()` before and after rootfs installation and dependency validation.

---

## 3. Regression Test Verification

Created [vendorFilesystemIntegrity.test.ts](file:///Users/punitverma/Desktop/laravel-playground/apps/playground/src/php/vendorFilesystemIntegrity.test.ts) covering all required scenarios:
1. **Malformed 0-byte regular file**: Verified `sanitizeVendorDirectoryState()` safely unlinks `/workspace/vendor` to make it absent for Composer.
2. **Non-empty file preservation**: Verified non-empty files are not deleted.
3. **Directory preservation**: Verified valid vendor directories and installed packages (`vendor/autoload.php`) are preserved untouched.
4. **ZIP entry safety**: Verified archives with malformed `"vendor"` directory entries never create regular files.
5. **Export protection**: Verified `exportOverlayZipBytes` guarantees `files["vendor"]` is never stored as an empty file in snapshots.
6. **Switching & Composer install**: Verified workspace is clean after switching, allowing `composer install` to create `/workspace/vendor` without error.

### Full Test Suite Results
```bash
corepack pnpm -C apps/playground test
```
- **72 test files passed** (72 / 72)
- **888 unit & feature tests passed** (888 / 888)
- Zero failures, zero regressions.

### Build and Deployment Verification
```bash
corepack pnpm -C apps/playground build
node tools/verify-deploy.mjs
```
- Production Vite build and Service Worker generation passed.
- Deployment verification confirmed all entry points, headers, WASM runtimes, and Cloudflare Pages asset limits comply.

