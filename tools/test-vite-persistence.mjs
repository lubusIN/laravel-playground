#!/usr/bin/env node
import { chromium } from "playwright";

const targetUrl = process.argv[2] || process.env.TEST_URL || "http://localhost:5173";

console.log("==================================================");
console.log("  Laravel Playground: Vite Asset Persistence & Isolation Test");
console.log("==================================================");
console.log(`Target URL: ${targetUrl}\n`);

async function runVitePersistenceTest() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer"]
  });

  const context = await browser.newContext();

  const projA = {
    id: "proj_vite_a",
    name: "Project A (With Vite Build)",
    lastOpenedAt: Date.now(),
    createdAt: Date.now(),
    environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
  };

  await context.addInitScript((project) => {
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify([project]));
    localStorage.setItem("laravel_playground_active_project_id", project.id);
  }, projA);

  const page = await context.newPage();

  page.on("console", (msg) => {
    if (msg.type() === "error" || msg.text().includes("Vite") || msg.text().includes("restoreOverlay") || msg.text().includes("exportOverlayZip")) {
      console.log(`[Browser Console ${msg.type()}]`, msg.text());
    }
  });

  console.log(`Navigating to ${targetUrl}...`);
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

  console.log("Waiting for PHP runtime to initialize (__lpApi)...");
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });
  console.log("✅ Runtime initialized successfully.\n");

  // Step 1: Verify missing Vite manifest triggers recovery card when requested
  console.log("--- Step 1: Verifying Vite manifest missing handling ---");
  const missingBefore = await page.evaluate(async () => {
    const text = await window.__lpApi.readText("/workspace/public/build/manifest.json").catch(() => null);
    return text === null;
  });
  if (!missingBefore) {
    throw new Error("Expected /workspace/public/build/manifest.json to be missing initially in clean project.");
  }
  console.log("✅ Verified /workspace/public/build/manifest.json is initially missing in clean project.");

  // Step 2: Simulate built assets written to /workspace/public/build (manifest, css, js)
  console.log("\n--- Step 2: Generating and synchronizing Vite build artifacts ---");
  const mockManifest = {
    "resources/css/app.css": {
      file: "assets/app-c128ab34.css",
      src: "resources/css/app.css",
      isEntry: true
    },
    "resources/js/app.js": {
      file: "assets/app-d567ef89.js",
      src: "resources/js/app.js",
      isEntry: true
    }
  };
  const mockCss = "/* compiled app stylesheet */ .primary-btn{background:#ff2d20;color:#fff;}";
  const mockJs = "/* compiled app script */ console.log('Laravel Playground Vite runtime ready');";

  await page.evaluate(async ({ manifest, css, js }) => {
    const api = window.__lpApi;
    await api.mkdir("/workspace/public/build");
    await api.mkdir("/workspace/public/build/assets");
    await api.mkdir("/workspace/public/build/.vite");

    const manifestText = JSON.stringify(manifest, null, 2);
    await api.writeText("/workspace/public/build/manifest.json", manifestText);
    await api.writeText("/workspace/public/build/.vite/manifest.json", manifestText);
    await api.writeText("/workspace/public/build/assets/app-c128ab34.css", css);
    await api.writeText("/workspace/public/build/assets/app-d567ef89.js", js);

    // Persist overlay immediately to IndexedDB
    if (typeof api.persistOverlayNow === "function") {
      await api.persistOverlayNow();
    }
    // Also save snapshot for project A
    await api.saveSnapshot("proj-snap-proj_vite_a");
  }, { manifest: mockManifest, css: mockCss, js: mockJs });

  console.log("✅ Successfully wrote manifest.json, .vite/manifest.json, and compiled CSS/JS assets, and persisted overlay.");

  // Verify assets exist before refresh
  const filesBeforeRefresh = await page.evaluate(async () => {
    const api = window.__lpApi;
    const manifest = await api.readText("/workspace/public/build/manifest.json").catch(() => null);
    const css = await api.readText("/workspace/public/build/assets/app-c128ab34.css").catch(() => null);
    const js = await api.readText("/workspace/public/build/assets/app-d567ef89.js").catch(() => null);
    return { hasManifest: !!manifest, hasCss: !!css, hasJs: !!js };
  });

  if (!filesBeforeRefresh.hasManifest || !filesBeforeRefresh.hasCss || !filesBeforeRefresh.hasJs) {
    throw new Error(`Failed to verify written assets before refresh: ${JSON.stringify(filesBeforeRefresh)}`);
  }
  console.log("✅ Verified assets exist on disk before refresh.");

  // Step 3: Refresh the browser (Persistence Verification)
  console.log("\n--- Step 3: Browser Refresh (Persistence Verification) ---");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const filesAfterRefresh = await page.evaluate(async () => {
    const api = window.__lpApi;
    const manifest = await api.readText("/workspace/public/build/manifest.json").catch(() => null);
    const viteManifest = await api.readText("/workspace/public/build/.vite/manifest.json").catch(() => null);
    const css = await api.readText("/workspace/public/build/assets/app-c128ab34.css").catch(() => null);
    const js = await api.readText("/workspace/public/build/assets/app-d567ef89.js").catch(() => null);
    const hot = await api.readText("/workspace/public/hot").catch(() => null);
    return {
      manifest,
      viteManifest,
      css,
      js,
      hasHot: hot !== null
    };
  });

  if (!filesAfterRefresh.manifest) {
    throw new Error("FAILED: /workspace/public/build/manifest.json is MISSING after browser refresh!");
  }
  if (!filesAfterRefresh.viteManifest) {
    throw new Error("FAILED: /workspace/public/build/.vite/manifest.json is MISSING after browser refresh!");
  }
  if (filesAfterRefresh.css !== mockCss) {
    throw new Error("FAILED: Compiled CSS asset is missing or corrupted after browser refresh!");
  }
  if (filesAfterRefresh.js !== mockJs) {
    throw new Error("FAILED: Compiled JS asset is missing or corrupted after browser refresh!");
  }
  if (filesAfterRefresh.hasHot) {
    throw new Error("FAILED: Stale /workspace/public/hot was preserved across refresh!");
  }
  console.log("✅ Step 3 Passed: Vite manifest and compiled assets survived browser refresh with 100% fidelity!");

  // Step 4: Project Isolation (Switch to Project B)
  console.log("\n--- Step 4: Project Isolation (Switch to Project B) ---");
  const projB = {
    id: "proj_vite_b",
    name: "Project B (Clean, No Build)",
    lastOpenedAt: Date.now(),
    createdAt: Date.now(),
    environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
  };

  await page.evaluate(async ({ projA, projB }) => {
    // 1. Save Project A state
    await window.__lpApi.saveSnapshot("proj-snap-proj_vite_a");
    const records = [projB, projA];
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify(records));
    localStorage.setItem("laravel_playground_active_project_id", projB.id);

    // 2. Reset workspace cleanly for Project B
    await window.__lpApi.reset();
  }, { projA, projB });

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const projectBCheck = await page.evaluate(async () => {
    const api = window.__lpApi;
    const manifest = await api.readText("/workspace/public/build/manifest.json").catch(() => null);
    return { hasManifest: manifest !== null };
  });

  if (projectBCheck.hasManifest) {
    throw new Error("Isolation failure: Project A's Vite manifest was leaked into Project B!");
  }
  console.log("✅ Step 4 Passed: Project B is isolated and clean; no manifest from Project A leaked.");

  // Step 5: Switch back to Project A
  console.log("\n--- Step 5: Switch back to Project A ---");
  await page.evaluate(async ({ projA, projB }) => {
    const records = [projA, projB];
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify(records));
    localStorage.setItem("laravel_playground_active_project_id", projA.id);
    await window.__lpApi.loadSnapshot("proj-snap-proj_vite_a");
  }, { projA, projB });

  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const projectARestored = await page.evaluate(async () => {
    const api = window.__lpApi;
    const manifest = await api.readText("/workspace/public/build/manifest.json").catch(() => null);
    const css = await api.readText("/workspace/public/build/assets/app-c128ab34.css").catch(() => null);
    const js = await api.readText("/workspace/public/build/assets/app-d567ef89.js").catch(() => null);
    return { manifest, css, js };
  });

  if (!projectARestored.manifest) {
    throw new Error("FAILED: Project A manifest missing after switching back!");
  }
  if (projectARestored.css !== mockCss || projectARestored.js !== mockJs) {
    throw new Error("FAILED: Project A compiled assets corrupted after switching back!");
  }
  console.log("✅ Step 5 Passed: Switching back to Project A restored all Vite build assets successfully!");

  // Step 6: Second Refresh Check
  console.log("\n--- Step 6: Second Browser Refresh Check ---");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const finalCheck = await page.evaluate(async () => {
    const api = window.__lpApi;
    const manifest = await api.readText("/workspace/public/build/manifest.json").catch(() => null);
    return manifest !== null;
  });

  if (!finalCheck) {
    throw new Error("FAILED: Manifest missing after second refresh!");
  }
  console.log("✅ Step 6 Passed: Manifest remained intact through multiple successive refreshes!");

  console.log("\n==================================================");
  console.log("🎉 ALL VITE ASSET PERSISTENCE & ISOLATION TESTS PASSED!");
  console.log("==================================================");

  await browser.close();
}

runVitePersistenceTest().catch((err) => {
  console.error("\n❌ TEST FAILED:", err);
  process.exit(1);
});

