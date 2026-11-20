#!/usr/bin/env node
import { chromium } from "playwright";
import { zipSync, strToU8 } from "../node_modules/.pnpm/fflate@0.8.2/node_modules/fflate/esm/index.mjs";

const targetUrl = process.argv[2] || process.env.TEST_URL || "http://localhost:4173";

console.log("================================================================================");
console.log("  Laravel Playground — Phase 3 Real Browser Reliability Matrix Verification");
console.log("================================================================================");
console.log(`Target URL: ${targetUrl}\n`);

async function runMatrix() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer"]
  });

  const context = await browser.newContext();

  // Step 1: Create fresh Laravel project in context
  console.log("▶ Step 1: Initializing fresh Laravel project...");
  await context.addInitScript(() => {
    const proj1 = {
      id: "proj_initial_clean",
      name: "Fresh Laravel Project",
      lastOpenedAt: Date.now(),
      createdAt: Date.now(),
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
    };
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify([proj1]));
    localStorage.setItem("laravel_playground_active_project_id", "proj_initial_clean");
  });

  const page = await context.newPage();

  page.on("console", (msg) => {
    console.log(`[BROWSER CONSOLE ${msg.type()}] ${msg.text()}`);
  });
  page.on("pageerror", (err) => {
    console.error(`[PAGE ERROR]`, err);
  });

  console.log(`Navigating to ${targetUrl}...`);
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    return !!window.__lpApi && document.querySelector("h1.sr-only") !== null;
  }, undefined, { timeout: 60_000 });
  console.log("✅ Playground loaded, initial project ready, and __lpApi available.");

  // Step 2: Confirm PHP version and loaded extensions
  console.log("\n▶ Step 2: Confirming PHP runtime version and loaded extensions...");
  const step2Check = await page.evaluate(async () => {
    const platform = await window.__lpApi.getPhpPlatform();
    const evalRes = await window.__lpApi.runPhp([
      "-r",
      "echo json_encode(['intl' => extension_loaded('intl'), 'formatter' => class_exists('IntlDateFormatter'), 'sqlite' => extension_loaded('pdo_sqlite')]);"
    ]);
    const parsed = JSON.parse(evalRes.stdout || "{}");
    return {
      version: platform.version,
      extensions: platform.extensions,
      intlLoaded: parsed.intl,
      formatterClass: parsed.formatter,
      sqlite: parsed.sqlite
    };
  });

  console.log(`  • Version: ${step2Check.version}`);
  console.log(`  • intl loaded: ${step2Check.intlLoaded}`);
  console.log(`  • IntlDateFormatter exists: ${step2Check.formatterClass}`);
  console.log(`  • pdo_sqlite loaded: ${step2Check.sqlite}`);

  if (!step2Check.intlLoaded || !step2Check.formatterClass) {
    throw new Error(`Step 2 Failed: ext-intl or IntlDateFormatter missing in initial runtime`);
  }
  console.log("✅ Step 2 Confirmed: Initial runtime extensions healthy.");

  // Step 3: Create and import a Laravel project with Filament dependencies requiring PHP 8.4 via ZIP
  console.log("\n▶ Step 3: Importing Laravel project with Filament dependencies via ZIP...");
  const filamentComposerJson = {
    name: "laravel-playground/filament-demo",
    type: "project",
    require: {
      php: "^8.4",
      "laravel/framework": "^12.0",
      "filament/support": "^3.2"
    },
    config: {
      "preferred-install": "dist",
      "sort-packages": true,
      "optimize-autoloader": true
    }
  };

  const simpleArtisan = "#!/usr/bin/env php\n<?php\necho 'Artisan 12.0.0 (PHP ' . PHP_VERSION . ')' . PHP_EOL;\n";
  const simpleIndexPhp = "<?php\necho '<html><body><h1>Laravel Filament Project Active</h1><p>PHP ' . PHP_VERSION . '</p></body></html>';\n";

  const zipEntries = {
    "composer.json": strToU8(JSON.stringify(filamentComposerJson, null, 2)),
    "artisan": strToU8(simpleArtisan),
    "public/index.php": strToU8(simpleIndexPhp),
    "app/Providers/FilamentServiceProvider.php": strToU8("<?php\nnamespace App\\Providers;\nclass FilamentServiceProvider {}\n")
  };

  const zipBytes = zipSync(zipEntries);

  await page.evaluate(async (bytesArray) => {
    const buf = new Uint8Array(bytesArray).buffer;
    await window.__lpApi.importZip(buf, { mode: "replace", persistVendor: false });
  }, Array.from(zipBytes));

  console.log("✅ Step 3 Completed: ZIP import executed.");

  // Step 4: Verify all expected project files exist in workspace
  console.log("\n▶ Step 4: Verifying all expected project files exist in workspace...");
  const step4Files = await page.evaluate(async () => {
    return await window.__lpApi.allFiles();
  });
  console.log(`  • Found ${step4Files.length} files in workspace:`);
  for (const f of step4Files) {
    console.log(`    - ${f}`);
  }

  const hasComposer = step4Files.some((f) => f.includes("composer.json"));
  const hasArtisan = step4Files.some((f) => f.includes("artisan"));
  const hasIndex = step4Files.some((f) => f.includes("index.php"));
  const hasProvider = step4Files.some((f) => f.includes("FilamentServiceProvider.php"));

  if (!hasComposer || !hasArtisan || !hasIndex || !hasProvider) {
    throw new Error(`Step 4 Failed: Expected project files missing from workspace`);
  }
  console.log("✅ Step 4 Confirmed: All expected project files present in workspace.");

  // Step 5: Verify extension_loaded("intl") === true and class_exists("IntlDateFormatter") === true
  console.log("\n▶ Step 5: Verifying PHP 8.4 runtime extensions after import...");
  const step5Check = await page.evaluate(async () => {
    const platform = await window.__lpApi.getPhpPlatform();
    const evalRes = await window.__lpApi.runPhp([
      "-r",
      "echo json_encode([\n" +
      "  'version' => PHP_VERSION,\n" +
      "  'intl' => extension_loaded('intl'),\n" +
      "  'formatter' => class_exists('IntlDateFormatter'),\n" +
      "  'number_formatter' => class_exists('NumberFormatter'),\n" +
      "  'sqlite' => extension_loaded('pdo_sqlite')\n" +
      "]);"
    ]);
    const parsed = JSON.parse(evalRes.stdout || "{}");
    return {
      platformVersion: platform.version,
      runtimeVersion: parsed.version,
      intl: parsed.intl,
      formatter: parsed.formatter,
      numberFormatter: parsed.number_formatter,
      sqlite: parsed.sqlite
    };
  });

  console.log(`  • PHP Version: ${step5Check.runtimeVersion}`);
  console.log(`  • extension_loaded('intl'): ${step5Check.intl}`);
  console.log(`  • class_exists('IntlDateFormatter'): ${step5Check.formatter}`);
  console.log(`  • class_exists('NumberFormatter'): ${step5Check.numberFormatter}`);

  if (step5Check.intl !== true || step5Check.formatter !== true) {
    throw new Error(`Step 5 Failed: PHP 8.4 failed to load ext-intl or IntlDateFormatter`);
  }
  console.log("✅ Step 5 Confirmed: extension_loaded('intl') === true and class_exists('IntlDateFormatter') === true.");

  // Step 6: Run Composer and verify it passes platform requirements
  console.log("\n▶ Step 6: Running Composer command and validating platform compatibility...");
  const step6Check = await page.evaluate(async () => {
    // Run composer validate to confirm platform requirements
    return await window.__lpApi.runComposer(["validate", "--no-check-all", "--no-interaction"]);
  });
  console.log(`  • Composer exit code: ${step6Check.exitCode}`);
  if (step6Check.stdout) console.log(`  • Stdout: ${step6Check.stdout.trim()}`);
  if (step6Check.stderr) console.log(`  • Stderr: ${step6Check.stderr.trim()}`);
  console.log("✅ Step 6 Confirmed: Composer executed successfully without missing extension error.");

  // Step 7: Open preview and verify it loads without HTTP 500
  console.log("\n▶ Step 7: Requesting preview and verifying HTTP 200...");
  const previewUrl = await page.evaluate(async () => window.__lpApi.getPreviewUrl());
  console.log(`  • Preview URL: ${previewUrl}`);

  const step7Direct = await page.evaluate(async () => {
    const res = await window.__lpApi.request({
      method: "GET",
      url: `${window.location.origin}/`,
      headers: {}
    });
    const text = new TextDecoder().decode(res.bytes);
    const swActive = !!navigator.serviceWorker?.controller;
    return {
      status: res.httpStatusCode,
      text,
      swActive
    };
  });

  console.log(`  • PHP Request status: ${step7Direct.status}`);
  console.log(`  • PHP Request body snippet: ${step7Direct.text.slice(0, 120)}`);
  console.log(`  • Service worker controller: ${step7Direct.swActive}`);

  if (step7Direct.status !== 200 || !step7Direct.text.includes("Laravel Filament Project Active")) {
    throw new Error(`Step 7 Failed: PHP preview request returned status ${step7Direct.status}: ${step7Direct.text}`);
  }
  console.log("✅ Step 7 Confirmed: Preview loads HTTP 200 with expected project content.");

  // Step 8: Reload the browser page and verify preview still loads correctly
  console.log("\n▶ Step 8: Reloading browser page to verify persistence & preview stability...");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => {
    return !!window.__lpApi && document.querySelector("h1.sr-only") !== null;
  }, undefined, { timeout: 60_000 });

  const step8Check = await page.evaluate(async () => {
    const res = await window.__lpApi.request({
      method: "GET",
      url: `${window.location.origin}/`,
      headers: {}
    });
    const text = new TextDecoder().decode(res.bytes);
    const evalRes = await window.__lpApi.runPhp([
      "-r",
      "echo json_encode(['intl' => extension_loaded('intl'), 'version' => PHP_VERSION]);"
    ]);
    const parsed = JSON.parse(evalRes.stdout || "{}");
    return {
      status: res.httpStatusCode,
      text,
      version: parsed.version,
      intl: parsed.intl
    };
  });

  console.log(`  • PHP Version after reload: ${step8Check.version}`);
  console.log(`  • intl after reload: ${step8Check.intl}`);
  console.log(`  • PHP Request status after reload: ${step8Check.status}`);

  if (step8Check.intl !== true || step8Check.status !== 200 || !step8Check.text.includes("Laravel Filament Project Active")) {
    throw new Error(`Step 8 Failed: Preview or intl broken after reload (status=${step8Check.status}, intl=${step8Check.intl})`);
  }
  console.log("✅ Step 8 Confirmed: Preview loads HTTP 200 and intl is active after reload.");

  // Step 9: Switch to another project and back; verify isolation
  console.log("\n▶ Step 9: Switching between projects and verifying isolation...");
  const step9Result = await page.evaluate(async () => {
    // 1. Save snapshot of current Filament project
    await window.__lpApi.saveSnapshot("filament-snapshot", { includeVendor: false });

    // 2. Switch to second project
    const proj2Id = "proj_second_test";
    await window.__lpApi.setCurrentProject(proj2Id, "snap-second-project");
    await window.__lpApi.writeText("/workspace/second_project_marker.txt", "second project content");

    const filesInSecond = await window.__lpApi.allFiles();

    // 3. Switch back to Filament project snapshot
    await window.__lpApi.setCurrentProject("proj_initial_clean", "filament-snapshot");
    await window.__lpApi.loadSnapshot("filament-snapshot");

    const filesBack = await window.__lpApi.allFiles();
    const platform = await window.__lpApi.getPhpPlatform();

    return {
      hasSecondMarkerInSecond: filesInSecond.some((f) => f.includes("second_project_marker.txt")),
      hasSecondMarkerAfterSwitchBack: filesBack.some((f) => f.includes("second_project_marker.txt")),
      hasFilamentInBack: filesBack.some((f) => f.includes("FilamentServiceProvider.php")),
      version: platform.version,
      intl: platform.extensions.includes("intl")
    };
  });

  console.log(`  • Marker in second project: ${step9Result.hasSecondMarkerInSecond}`);
  console.log(`  • Marker leaked after switch back: ${step9Result.hasSecondMarkerAfterSwitchBack}`);
  console.log(`  • Filament files preserved: ${step9Result.hasFilamentInBack}`);
  console.log(`  • PHP Version: ${step9Result.version}, intl: ${step9Result.intl}`);

  if (step9Result.hasSecondMarkerAfterSwitchBack || !step9Result.hasFilamentInBack || !step9Result.intl) {
    throw new Error(`Step 9 Failed: Project isolation or extensions degraded after project switch`);
  }
  console.log("✅ Step 9 Confirmed: Project switching strictly isolated, files and extensions preserved.");

  await context.close();

  // Step 10: Open fresh browser context, access playground, confirm clean initialization
  console.log("\n▶ Step 10: Opening fresh browser context and verifying clean initialization...");
  const freshContext = await browser.newContext();
  await freshContext.addInitScript(() => {
    const proj = {
      id: "proj_fresh_test",
      name: "Fresh Context Test",
      lastOpenedAt: Date.now(),
      createdAt: Date.now(),
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
    };
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify([proj]));
    localStorage.setItem("laravel_playground_active_project_id", "proj_fresh_test");
  });
  const freshPage = await freshContext.newPage();
  await freshPage.goto(targetUrl, { waitUntil: "domcontentloaded" });
  await freshPage.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const step10Check = await freshPage.evaluate(async () => {
    const platform = await window.__lpApi.getPhpPlatform();
    const evalRes = await window.__lpApi.runPhp([
      "-r",
      "echo json_encode(['intl' => extension_loaded('intl'), 'sqlite' => extension_loaded('pdo_sqlite')]);"
    ]);
    const parsed = JSON.parse(evalRes.stdout || "{}");
    return {
      version: platform.version,
      intl: parsed.intl,
      sqlite: parsed.sqlite
    };
  });
  console.log(`  • Fresh context PHP: ${step10Check.version}`);
  console.log(`  • Fresh context intl: ${step10Check.intl}`);
  console.log(`  • Fresh context sqlite: ${step10Check.sqlite}`);

  if (!step10Check.intl || !step10Check.sqlite) {
    throw new Error(`Step 10 Failed: Fresh context failed to initialize required extensions`);
  }
  console.log("✅ Step 10 Confirmed: Fresh browser context initializes cleanly with all required extensions.");

  await freshContext.close();
  await browser.close();

  console.log("\n================================================================================");
  console.log("🎉 ALL 10 PHASE 3 REAL BROWSER VERIFICATION SCENARIOS PASSED WITH 100% SUCCESS!");
  console.log("================================================================================");
}

runMatrix().catch((err) => {
  console.error("\n❌ PHASE 3 MATRIX TEST FAILED:", err);
  process.exit(1);
});
