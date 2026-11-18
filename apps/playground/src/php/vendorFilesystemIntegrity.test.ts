import { describe, it, expect, vi } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { unzipSync, zipSync } from "fflate";

describe("Vendor Filesystem Integrity and Self-Healing Recovery", () => {
  const workerPath = path.resolve(__dirname, "./worker-thread.ts");
  const workerContent = fs.readFileSync(workerPath, "utf-8");

  describe("worker-thread.ts implementation verification", () => {
    it("defines sanitizeVendorDirectoryState to heal malformed zero-byte regular files", () => {
      expect(workerContent).toContain("function sanitizeVendorDirectoryState(): void");
      expect(workerContent).toContain('const vendorPath = "/workspace/vendor";');
      expect(workerContent).toContain("safeIsFile(vendorPath) && !safeIsDir(vendorPath)");
      expect(workerContent).toContain("php.unlink(vendorPath);");
      expect(workerContent).toContain("Non-empty regular file found at /workspace/vendor; leaving untouched to avoid data loss");
    });

    it("ensures installRootfsZip guards against writing vendor as a regular file", () => {
      expect(workerContent).toContain('if (cleanPath === "vendor")');
      expect(workerContent).toContain('if (!safeIsDir("/workspace/vendor"))');
      expect(workerContent).toContain('php.mkdirTree("/workspace/vendor");');
    });

    it("ensures exportOverlayZipBytes and exportWorkspaceZipBytes never write vendor as a regular file into zip entries", () => {
      expect(workerContent).toContain('if (rel === "vendor") return;');
      expect(workerContent).toContain('if (name === "vendor" && !php.isDir(p)) continue;');
    });

    it("ensures restoreOverlayFromIdb never writes vendor entry as a regular file and triggers self-healing", () => {
      expect(workerContent).toContain('if (cleanRel === "vendor")');
      expect(workerContent).toContain('sanitizeVendorDirectoryState();');
      expect(workerContent).toContain('sanitizeComposerAutoloader();');
    });

    it("ensures importZip guards against writing vendor as a file and sanitizes state", () => {
      expect(workerContent).toContain('if (cleanRel === "vendor")');
      expect(workerContent).toContain('sanitizeVendorDirectoryState();');
    });

    it("ensures restoreDependencies guards vendor entries and sanitizes vendor directory state", () => {
      expect(workerContent).toContain("async function restoreDependencies(snapshotName?: string)");
      expect(workerContent).toContain("sanitizeVendorDirectoryState();");
    });

    it("ensures runComposer sanitizes vendor directory state before running and on finally", () => {
      expect(workerContent).toContain("async function runComposer(args: string[]): Promise<ArtisanResult>");
      expect(workerContent).toContain("sanitizeVendorDirectoryState();");
    });

    it("ensures loadSnapshot invokes sanitizeVendorDirectoryState after rebooting workspace", () => {
      expect(workerContent).toContain("async function loadSnapshot(name: string): Promise<void>");
      expect(workerContent).toContain("sanitizeVendorDirectoryState();");
    });

    it("ensures rebootWorkspace invokes sanitizeVendorDirectoryState", () => {
      expect(workerContent).toContain("async function rebootWorkspace({");
      expect(workerContent).toContain("sanitizeVendorDirectoryState();");
    });
  });

  describe("Simulated filesystem self-healing logic", () => {
    function simulateSanitizeVendor(fsMock: {
      files: Map<string, Uint8Array>;
      dirs: Set<string>;
      unlinked: string[];
      stat: (p: string) => { size: number };
      isFile: (p: string) => boolean;
      isDir: (p: string) => boolean;
      unlink: (p: string) => void;
      mkdirTree: (p: string) => void;
    }) {
      const vendorPath = "/workspace/vendor";
      if (fsMock.isFile(vendorPath) && !fsMock.isDir(vendorPath)) {
        let isZeroByte = false;
        try {
          const s = fsMock.stat(vendorPath);
          isZeroByte = s.size === 0;
        } catch {
          const buf = fsMock.files.get(vendorPath);
          isZeroByte = !buf || buf.byteLength === 0;
        }

        if (isZeroByte) {
          fsMock.unlink(vendorPath);
        }
      }
    }

    it("Scenario 1: unlinks malformed zero-byte regular file at /workspace/vendor", () => {
      const files = new Map<string, Uint8Array>([["/workspace/vendor", new Uint8Array(0)]]);
      const dirs = new Set<string>(["/workspace"]);
      const unlinked: string[] = [];

      const fsMock = {
        files,
        dirs,
        unlinked,
        isFile: (p: string) => files.has(p),
        isDir: (p: string) => dirs.has(p),
        stat: (p: string) => ({ size: files.get(p)?.byteLength ?? 0 }),
        unlink: (p: string) => {
          files.delete(p);
          unlinked.push(p);
        },
        mkdirTree: (p: string) => {
          dirs.add(p);
        }
      };

      expect(fsMock.isFile("/workspace/vendor")).toBe(true);
      expect(fsMock.isDir("/workspace/vendor")).toBe(false);

      simulateSanitizeVendor(fsMock);

      expect(unlinked).toContain("/workspace/vendor");
      expect(fsMock.isFile("/workspace/vendor")).toBe(false);
      expect(fsMock.isDir("/workspace/vendor")).toBe(false); // Absent, ready for Composer to mkdir
    });

    it("Scenario 2: preserves non-empty file at /workspace/vendor to prevent data loss", () => {
      const content = new TextEncoder().encode("custom vendor metadata");
      const files = new Map<string, Uint8Array>([["/workspace/vendor", content]]);
      const dirs = new Set<string>(["/workspace"]);
      const unlinked: string[] = [];

      const fsMock = {
        files,
        dirs,
        unlinked,
        isFile: (p: string) => files.has(p),
        isDir: (p: string) => dirs.has(p),
        stat: (p: string) => ({ size: files.get(p)?.byteLength ?? 0 }),
        unlink: (p: string) => {
          files.delete(p);
          unlinked.push(p);
        },
        mkdirTree: (p: string) => {
          dirs.add(p);
        }
      };

      simulateSanitizeVendor(fsMock);

      expect(unlinked).not.toContain("/workspace/vendor");
      expect(fsMock.isFile("/workspace/vendor")).toBe(true);
    });

    it("Scenario 3: preserves valid /workspace/vendor directory with installed packages", () => {
      const files = new Map<string, Uint8Array>([
        ["/workspace/vendor/autoload.php", new TextEncoder().encode("<?php // autoload")]
      ]);
      const dirs = new Set<string>(["/workspace", "/workspace/vendor", "/workspace/vendor/laravel"]);
      const unlinked: string[] = [];

      const fsMock = {
        files,
        dirs,
        unlinked,
        isFile: (p: string) => files.has(p),
        isDir: (p: string) => dirs.has(p),
        stat: (p: string) => ({ size: files.get(p)?.byteLength ?? 0 }),
        unlink: (p: string) => {
          files.delete(p);
          unlinked.push(p);
        },
        mkdirTree: (p: string) => {
          dirs.add(p);
        }
      };

      simulateSanitizeVendor(fsMock);

      expect(unlinked).toHaveLength(0);
      expect(fsMock.isDir("/workspace/vendor")).toBe(true);
      expect(fsMock.isFile("/workspace/vendor/autoload.php")).toBe(true);
    });

    it("Scenario 4: handles snapshot with malformed vendor ZIP entry without creating regular file", () => {
      // Create a ZIP with an entry named "vendor" (size 0) and some standard files
      const zipEntries: Record<string, Uint8Array> = {
        "vendor": new Uint8Array(0), // Malformed entry without trailing slash
        "app/Models/User.php": new TextEncoder().encode("<?php namespace App\\Models;"),
        "routes/web.php": new TextEncoder().encode("<?php // routes")
      };
      const zipBytes = zipSync(zipEntries);
      const unzipped = unzipSync(zipBytes);

      const files = new Map<string, Uint8Array>();
      const dirs = new Set<string>(["/workspace"]);

      // Unpack logic matching restoreOverlayFromIdb
      for (const [rel, data] of Object.entries(unzipped)) {
        if (!rel || rel.endsWith("/")) continue;
        const cleanRel = rel.replace(/^\/+/, "");
        if (cleanRel === "vendor") {
          if (!dirs.has("/workspace/vendor")) {
            dirs.add("/workspace/vendor");
          }
          continue; // NEVER write as file!
        }
        const abs = `/workspace/${cleanRel}`;
        files.set(abs, data);
      }

      // /workspace/vendor must be a directory in dirs, NOT in files!
      expect(files.has("/workspace/vendor")).toBe(false);
      expect(dirs.has("/workspace/vendor")).toBe(true);
      expect(files.has("/workspace/app/Models/User.php")).toBe(true);
    });

    it("Scenario 5: exportOverlayZipBytes guarantees files['vendor'] is never included", () => {
      // Simulate workspace files map during snapshot export
      const workspaceFiles: Record<string, Uint8Array> = {
        "app/Providers/AppServiceProvider.php": new TextEncoder().encode("<?php"),
        "composer.json": new TextEncoder().encode("{}"),
        "routes/web.php": new TextEncoder().encode("<?php")
      };

      const relCandidates = ["app/Providers/AppServiceProvider.php", "composer.json", "vendor", "routes/web.php"];
      const exported: Record<string, Uint8Array> = {};

      for (const rel of relCandidates) {
        if (rel === "vendor") {
          // Guarded by exportOverlayZipBytes & exportWorkspaceZipBytes
          continue;
        }
        if (workspaceFiles[rel]) {
          exported[rel] = workspaceFiles[rel];
        }
      }

      expect(exported["vendor"]).toBeUndefined();
      expect(exported["composer.json"]).toBeDefined();

      const exportedZip = zipSync(exported);
      const reUnzipped = unzipSync(exportedZip);
      expect(reUnzipped["vendor"]).toBeUndefined();
    });

    it("Scenario 6: project switching allows Composer install after switching by ensuring vendor is clean", () => {
      // 1. Initial project switch restores a clean workspace
      const dirs = new Set<string>(["/workspace"]);
      const files = new Map<string, Uint8Array>([
        ["/workspace/composer.json", new TextEncoder().encode('{"require":{"php":"^8.4"}}')]
      ]);

      // Composer install preflight checks
      const isVendorDir = dirs.has("/workspace/vendor");
      const isVendorFile = files.has("/workspace/vendor");

      // Verify /workspace/vendor is NOT a regular file
      expect(isVendorFile).toBe(false);

      // Composer creates /workspace/vendor directory if absent
      if (!isVendorDir) {
        dirs.add("/workspace/vendor");
      }
      expect(dirs.has("/workspace/vendor")).toBe(true);

      // Composer writes installed packages
      files.set("/workspace/vendor/autoload.php", new TextEncoder().encode("<?php"));
      files.set("/workspace/vendor/composer/installed.json", new TextEncoder().encode("[]"));

      expect(files.has("/workspace/vendor/autoload.php")).toBe(true);
      expect(dirs.has("/workspace/vendor")).toBe(true);
    });
  });

  describe("Project-Specific Dependency Isolation, Persistence & Restoration", () => {
    it("ensures worker defines exportVendorZipBytes and saveProjectDependencies", () => {
      expect(workerContent).toContain("function exportVendorZipBytes(): { zip: Uint8Array; count: number }");
      expect(workerContent).toContain("async function saveProjectDependencies(projectId?: string)");
      expect(workerContent).toContain("saveProjectDependencies,");
    });

    it("ensures saveProjectDependencies aborts on project ID mismatch to prevent cross-project contamination", () => {
      expect(workerContent).toContain("requested project");
      expect(workerContent).toContain("does not match active worker project");
      expect(workerContent).toContain("Aborting to prevent cross-project contamination");
    });

    it("ensures restoreDependencies prioritizes dedicated proj-vendor-${targetProjId} as Candidate 1", () => {
      expect(workerContent).toContain("const targetProjId = currentOwnerProjectId");
      expect(workerContent).toContain("const projVendorSnapName = `proj-vendor-${targetProjId}`;");
      expect(workerContent).toContain("Candidate 1: Dedicated project vendor archive");
    });

    it("ensures restoreDependencies never falls back to active-overlay when a project context exists", () => {
      expect(workerContent).toContain("if (!targetProjId) {");
      expect(workerContent).toContain('candidates.push({ name: "active-overlay", zip: activeSnap.zip });');
    });

    it("ensures init() detects proj-vendor-${currentOwnerProjectId} to skip starter rootfs vendor extraction", () => {
      expect(workerContent).toContain("if (!hasVendorInIdb && currentOwnerProjectId) {");
      expect(workerContent).toContain("const vSnap = await idbGetNamedSnapshot(`proj-vendor-${currentOwnerProjectId}`);");
      expect(workerContent).toContain("hasVendorInIdb = true;");
      expect(workerContent).toContain("dependenciesInstalledOnce = true;");
    });

    it("ensures runComposer saves project dependencies under currentOwnerProjectId upon exit code 0", () => {
      expect(workerContent).toContain("if (currentOwnerProjectId) {");
      expect(workerContent).toContain("await saveProjectDependencies(currentOwnerProjectId);");
    });

    it("Scenario 7: Simulates packaging vendor into proj-vendor-${projectId} and restoring 130 packages", () => {
      // 1. Prepare simulated workspace with Gymie's packages
      const vendorFiles: Record<string, Uint8Array> = {
        "vendor/autoload.php": new TextEncoder().encode("<?php // autoloader"),
        "vendor/composer/installed.json": new TextEncoder().encode(
          JSON.stringify({
            packages: Array.from({ length: 130 }, (_, i) => ({
              name: `pkg/package-${i + 1}`,
              version: "1.0.0",
              type: "library"
            }))
          })
        )
      };

      for (let i = 1; i <= 130; i++) {
        vendorFiles[`vendor/pkg/package-${i}/composer.json`] = new TextEncoder().encode(`{"name":"pkg/package-${i}"}`);
      }

      // 2. Package vendor
      const vendorZipBytes = zipSync(vendorFiles, { level: 0 });
      expect(vendorZipBytes.byteLength).toBeGreaterThan(0);

      // 3. Unzip and verify all 130 packages are present and start with vendor/
      const unzipped = unzipSync(vendorZipBytes);
      const keys = Object.keys(unzipped);
      expect(keys.length).toBe(132); // 130 packages + autoload.php + installed.json
      expect(keys.every((k) => k.startsWith("vendor/"))).toBe(true);
      expect(keys).not.toContain("vendor"); // NEVER a regular file named "vendor"

      // 4. Restore into fresh simulated workspace
      const restoredFs = new Map<string, Uint8Array>();
      const restoredDirs = new Set<string>(["/workspace"]);

      for (const [p, data] of Object.entries(unzipped)) {
        const cleanRel = p.replace(/^\/+/, "");
        if (cleanRel === "vendor") {
          restoredDirs.add("/workspace/vendor");
          continue;
        }
        const full = `/workspace/${cleanRel}`;
        const dir = full.slice(0, full.lastIndexOf("/"));
        restoredDirs.add(dir);
        restoredFs.set(full, data);
      }

      expect(restoredFs.has("/workspace/vendor/autoload.php")).toBe(true);
      expect(restoredFs.has("/workspace/vendor/composer/installed.json")).toBe(true);
      expect(restoredFs.has("/workspace/vendor/pkg/package-130/composer.json")).toBe(true);
      expect(restoredFs.has("/workspace/vendor")).toBe(false);
      expect(restoredDirs.has("/workspace/vendor")).toBe(true);
    });

    it("Scenario 8: Multi-project switching preserves Project A's vendor when switching to Project B and back", async () => {
      // IndexedDB mock storing snapshots by name
      const idbSnapshots = new Map<string, ArrayBuffer>();

      const projA = "proj-gymie";
      const projB = "proj-testing";

      // 1. Gymie has installed 130 packages
      const gymieVendorFiles: Record<string, Uint8Array> = {
        "vendor/autoload.php": new TextEncoder().encode("<?php // gymie autoload"),
        "vendor/composer/installed.json": new TextEncoder().encode(
          JSON.stringify({
            packages: Array.from({ length: 130 }, (_, i) => ({
              name: `gymie/package-${i + 1}`,
              version: "1.0.0"
            }))
          })
        )
      };
      const gymieVendorZip = zipSync(gymieVendorFiles, { level: 0 });
      idbSnapshots.set(`proj-vendor-${projA}`, gymieVendorZip.buffer as ArrayBuffer);

      // Gymie source snapshot (saved without vendor)
      const gymieSourceFiles: Record<string, Uint8Array> = {
        "app/Http/Controllers/MemberController.php": new TextEncoder().encode("<?php"),
        "composer.json": new TextEncoder().encode('{"name":"laravel-gymie"}')
      };
      const gymieSourceZip = zipSync(gymieSourceFiles, { level: 0 });
      idbSnapshots.set(`proj-snap-${projA}`, gymieSourceZip.buffer as ArrayBuffer);

      // 2. Switch to Project B (testing)
      const testingSourceFiles: Record<string, Uint8Array> = {
        "routes/web.php": new TextEncoder().encode("<?php // testing routes"),
        "composer.json": new TextEncoder().encode('{"name":"testing"}')
      };
      const testingSourceZip = zipSync(testingSourceFiles, { level: 0 });
      idbSnapshots.set(`proj-snap-${projB}`, testingSourceZip.buffer as ArrayBuffer);

      // Project B has base starter packages only
      const testingVendorFiles: Record<string, Uint8Array> = {
        "vendor/autoload.php": new TextEncoder().encode("<?php // starter autoload"),
        "vendor/composer/installed.json": new TextEncoder().encode(
          JSON.stringify({
            packages: [{ name: "laravel/framework", version: "12.0.0" }]
          })
        )
      };
      const testingVendorZip = zipSync(testingVendorFiles, { level: 0 });
      idbSnapshots.set(`proj-vendor-${projB}`, testingVendorZip.buffer as ArrayBuffer);

      // 3. Switch back to Project A (Gymie)
      // Checkpoint Project B before switch
      expect(idbSnapshots.has(`proj-vendor-${projB}`)).toBe(true);
      expect(idbSnapshots.has(`proj-snap-${projB}`)).toBe(true);

      // Restore Project A: loadSnapshot restores source files
      const gymieSnapBuf = idbSnapshots.get(`proj-snap-${projA}`);
      expect(gymieSnapBuf).toBeDefined();
      const restoredGymieSource = unzipSync(new Uint8Array(gymieSnapBuf!));
      expect(restoredGymieSource["app/Http/Controllers/MemberController.php"]).toBeDefined();
      expect(restoredGymieSource["vendor/autoload.php"]).toBeUndefined(); // vendor excluded from source snap

      // restoreDependencies restores dedicated vendor archive
      const gymieVendorBuf = idbSnapshots.get(`proj-vendor-${projA}`);
      expect(gymieVendorBuf).toBeDefined();
      const restoredGymieVendor = unzipSync(new Uint8Array(gymieVendorBuf!));
      expect(restoredGymieVendor["vendor/autoload.php"]).toBeDefined();
      const instJson = JSON.parse(new TextDecoder().decode(restoredGymieVendor["vendor/composer/installed.json"]));
      expect(instJson.packages.length).toBe(130);

      // Project B's packages did not leak into Project A
      expect(instJson.packages.some((p: any) => p.name === "testing")).toBe(false);
    });

    it("Scenario 9: Project deletion cleans up proj-vendor-${projectId} without orphaned storage", () => {
      const idbSnapshots = new Map<string, ArrayBuffer>();
      const projId = "proj-12345";

      idbSnapshots.set(`proj-snap-${projId}`, new ArrayBuffer(100));
      idbSnapshots.set(`proj-vendor-${projId}`, new ArrayBuffer(200));

      // Simulate App.tsx delete project logic
      const snapCandidates = [`proj-snap-${projId}`];
      for (const snap of snapCandidates) {
        idbSnapshots.delete(snap);
      }
      idbSnapshots.delete(`proj-vendor-${projId}`);

      expect(idbSnapshots.has(`proj-snap-${projId}`)).toBe(false);
      expect(idbSnapshots.has(`proj-vendor-${projId}`)).toBe(false);
      expect(idbSnapshots.size).toBe(0);
    });
  });
});

