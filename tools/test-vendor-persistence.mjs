#!/usr/bin/env node
import { chromium } from "playwright";

const targetUrl = process.argv[2] || process.env.TEST_URL || "http://localhost:5173";

console.log("==================================================");
console.log("  Laravel Playground: Vendor Persistence & Isolation Test");
console.log("==================================================");
console.log(`Target URL: ${targetUrl}\n`);

async function runVendorPersistenceTest() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer"]
  });

  const context = await browser.newContext();

  const projA = {
    id: "proj_test_a",
    name: "Project A (With Sanctum)",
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
    console.log(`[Browser Console ${msg.type()}]`, msg.text());
  });

  console.log(`Navigating to ${targetUrl}...`);
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

  console.log("Waiting for PHP runtime to initialize (__lpApi)...");
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });
  console.log("✅ Runtime initialized successfully.\n");

  // Step 1: Write composer.json & composer.lock requiring laravel/sanctum
  console.log("--- Step 1: Declaring laravel/sanctum in composer.json & composer.lock ---");
  await page.evaluate(async () => {
    const jsonPath = "/workspace/composer.json";
    const comp = JSON.parse(await window.__lpApi.readText(jsonPath));
    comp.require = comp.require || {};
    comp.require["laravel/sanctum"] = "^4.0";
    await window.__lpApi.writeText(jsonPath, JSON.stringify(comp, null, 2));
  });

  const composerLockContent = JSON.stringify({
    _readme: ["This file locks dependencies"],
    content_hash: "test-hash",
    packages: [
      {
        name: "laravel/sanctum",
        version: "v4.0.0",
        autoload: {
          "psr-4": {
            "Laravel\\Sanctum\\": "src/"
          }
        }
      }
    ]
  }, null, 2);

  await page.evaluate(async (lock) => {
    await window.__lpApi.writeText("/workspace/composer.lock", lock);
  }, composerLockContent);

  // Check getStatus returns dependenciesComplete: false
  const statusBefore = await page.evaluate(async () => {
    return await window.__lpApi.getStatus();
  });

  console.log("Status before install:");
  console.log("  installedLaravel:", statusBefore.installedLaravel);
  console.log("  dependenciesComplete:", statusBefore.dependenciesComplete);
  console.log("  missingPackages:", statusBefore.missingPackages);

  if (statusBefore.dependenciesComplete !== false || !statusBefore.missingPackages?.includes("laravel/sanctum")) {
    throw new Error("Failed: validateDependenciesInstalled should report missingPackages = ['laravel/sanctum']");
  }
  console.log("✅ Dependency validation correctly detected missing laravel/sanctum.\n");

  // Verify preview returns 503 and preview DOM renders DependencyRecoveryCard
  console.log("--- Step 2: Testing HTTP 503 response & DependencyRecoveryCard in Preview ---");
  const reqRes = await page.evaluate(async () => {
    const previewUrl = await window.__lpApi.getPreviewUrl();
    return await window.__lpApi.request({ url: previewUrl });
  });

  console.log("Preview response status:", reqRes.httpStatusCode);
  const textBody = new TextDecoder().decode(reqRes.bytes);
  console.log("Plain 503 text:", textBody.trim());

  if (reqRes.httpStatusCode !== 503 || textBody.includes("<html") || textBody.includes("Composer Dependencies Required")) {
    throw new Error("Failed: expected HTTP 503 without injected HTML error page");
  }

  // Verify DOM contains DependencyRecoveryCard and no duplicate yellow banner
  const hasYellowBanner = await page.$eval(
    "body",
    (b) => b.innerText.includes("Project imported") && b.innerText.includes("Composer dependencies are not installed.")
  ).catch(() => false);

  if (hasYellowBanner) {
    throw new Error("Failed: duplicate top yellow banner should not be displayed");
  }

  const recoveryCardVisible = await page.waitForSelector("text=Project setup required", { timeout: 5000 }).catch(() => null);
  if (!recoveryCardVisible) {
    throw new Error("Failed: DependencyRecoveryCard with 'Project setup required' was not rendered in preview area");
  }
  console.log("✅ DependencyRecoveryCard is visible with 'Project setup required' and no duplicate banner.");

  // Test expanding missing packages disclosure
  await page.click("text=View missing packages");
  await page.waitForSelector("text=laravel/sanctum", { timeout: 3000 });
  console.log("✅ Expanded missing packages disclosure and confirmed 'laravel/sanctum' is listed.");

  // Test 'Back to Editor' action
  await page.click("text=Back to Editor");
  await page.waitForTimeout(300);
  console.log("✅ Clicked 'Back to Editor' successfully.\n");

  // Step 3: Simulate composer installation of Sanctum and autoloader entry
  console.log("--- Step 3: Installing laravel/sanctum and persisting overlay ---");
  const compResult = await page.evaluate(async () => {
    // Update installed.json so Composer recognizes Sanctum as an installed package
    const installedJsonPath = "/workspace/vendor/composer/installed.json";
    const installed = JSON.parse(await window.__lpApi.readText(installedJsonPath));
    installed.packages.push({
      name: "laravel/sanctum",
      version: "v4.0.0",
      version_normalized: "4.0.0.0",
      type: "library",
      autoload: {
        "psr-4": {
          "Laravel\\Sanctum\\": "src/"
        }
      },
      "install-path": "../laravel/sanctum"
    });
    await window.__lpApi.writeText(installedJsonPath, JSON.stringify(installed, null, 2));

    // Write Sanctum package composer.json
    await window.__lpApi.writeText("/workspace/vendor/laravel/sanctum/composer.json", JSON.stringify({
      name: "laravel/sanctum",
      autoload: {
        "psr-4": {
          "Laravel\\Sanctum\\": "src/"
        }
      }
    }, null, 2));

    // Write Sanctum class file
    const sanctumPhp = `<?php
namespace Laravel\\Sanctum;

class Sanctum {
    public static function currentAccessToken() {
        return 'token_123';
    }
}
`;
    await window.__lpApi.writeText("/workspace/vendor/laravel/sanctum/src/Sanctum.php", sanctumPhp);

    // Trigger composer install completion logic by running dump-autoload
    const res = await window.__lpApi.runComposer(["dump-autoload"]);
    const psr4After = await window.__lpApi.readText("/workspace/vendor/composer/autoload_psr4.php");
    console.log("Does psr4 contain Sanctum?", psr4After.includes("Sanctum"));
    const matchSanctum = psr4After.split("\n").filter(l => l.includes("Sanctum"));
    console.log("Sanctum lines in psr4:", matchSanctum);
    return { ...res, psr4HasSanctum: psr4After.includes("Sanctum") };
  });
  console.log("Composer dump-autoload result:", compResult);

  const sanctumTestSnippet = `
$path = '/workspace/vendor/laravel/sanctum/src/Sanctum.php';
if (!is_file($path)) throw new RuntimeException('Sanctum file missing');
require '/workspace/vendor/autoload.php';
if (!class_exists('Laravel\\Sanctum\\Sanctum')) throw new RuntimeException('Sanctum autoload failed');
echo "Sanctum restored successfully: " . \\Laravel\\Sanctum\\Sanctum::currentAccessToken() . "\\n";
`;

  const run1 = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, sanctumTestSnippet);

  console.log("Run 1 Result (immediately after install):");
  console.log("  exitCode:", run1.exitCode);
  console.log("  stdout:", run1.stdout.trim());
  if (run1.exitCode !== 0 || !run1.stdout.includes("Sanctum restored successfully")) {
    console.error("Stderr:", run1.stderr);
    throw new Error("Failed: Sanctum regression check failed immediately after install");
  }
  console.log("✅ Step 3 Passed: Sanctum is installed and autoloadable.\n");

  // Step 4: Refresh browser and verify persistence
  console.log("--- Step 4: Browser Refresh (Persistence Verification) ---");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });
  await page.waitForFunction(async () => {
    const st = await window.__lpApi.getStatus();
    return st && st.ready;
  }, undefined, { timeout: 60_000 });

  const statusAfterRefresh = await page.evaluate(async () => {
    return await window.__lpApi.getStatus();
  });

  console.log("Status after refresh:");
  console.log("  installedLaravel:", statusAfterRefresh.installedLaravel);
  console.log("  dependenciesComplete:", statusAfterRefresh.dependenciesComplete);
  console.log("  missingPackages:", statusAfterRefresh.missingPackages);

  if (!statusAfterRefresh.dependenciesComplete) {
    throw new Error("Failed: dependenciesComplete should be true after refresh");
  }

  const hasRecoveryCardAfterRefresh = await page.$eval(
    "body",
    (b) => b.innerText.includes("Project setup required") || b.innerText.includes("Project dependencies unavailable")
  ).catch(() => false);

  if (hasRecoveryCardAfterRefresh) {
    throw new Error("Failed: recovery card should not be visible when dependencies are restored");
  }
  console.log("✅ Verified recovery card is NOT displayed after refresh; Preview starts normally.");

  const run2 = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, sanctumTestSnippet);

  console.log("Run 2 Result (after browser refresh):");
  console.log("  exitCode:", run2.exitCode);
  console.log("  stdout:", run2.stdout.trim());
  if (run2.exitCode !== 0 || !run2.stdout.includes("Sanctum restored successfully")) {
    console.error("Stderr:", run2.stderr);
    throw new Error("Failed: Sanctum regression check failed after browser refresh");
  }
  console.log("✅ Step 4 Passed: Sanctum and vendor directory survived browser refresh!\n");

  // Step 5: Project Isolation - Switch to Project B
  console.log("--- Step 5: Project Isolation (Switch to Project B) ---");
  await page.evaluate(async () => {
    // Save Project A snapshot
    await window.__lpApi.saveSnapshot("proj-snap-proj_test_a");

    // Reset workspace to simulate fresh Project B
    await window.__lpApi.reset();
  });

  const isolationCheckSnippet = `
$path = '/workspace/vendor/laravel/sanctum/src/Sanctum.php';
if (is_file($path)) {
    echo "LEAK_DETECTED: Sanctum exists in clean Project B\\n";
    exit(1);
} else {
    echo "ISOLATION_VERIFIED: Sanctum is absent in Project B\\n";
    exit(0);
}
`;

  const runIsolation = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, isolationCheckSnippet);

  console.log("Project B Isolation Result:");
  console.log("  stdout:", runIsolation.stdout.trim());
  if (runIsolation.exitCode !== 0 || !runIsolation.stdout.includes("ISOLATION_VERIFIED")) {
    throw new Error("Failed: Project B leaked dependencies from Project A");
  }
  console.log("✅ Step 5 Passed: Project B is isolated and clean.\n");

  // Step 6: Switch back to Project A and verify Sanctum restoration
  console.log("--- Step 6: Switch back to Project A ---");
  await page.evaluate(async () => {
    await window.__lpApi.loadSnapshot("proj-snap-proj_test_a");
  });

  const run3 = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, sanctumTestSnippet);

  console.log("Run 3 Result (after switching back to Project A):");
  console.log("  exitCode:", run3.exitCode);
  console.log("  stdout:", run3.stdout.trim());
  if (run3.exitCode !== 0 || !run3.stdout.includes("Sanctum restored successfully")) {
    console.error("Stderr:", run3.stderr);
    throw new Error("Failed: Sanctum was not restored when switching back to Project A");
  }
  console.log("✅ Step 6 Passed: Switching back to Project A restored Sanctum successfully!\n");

  console.log("==================================================");
  console.log("🎉 ALL VENDOR PERSISTENCE & ISOLATION TESTS PASSED!");
  console.log("==================================================");

  await browser.close();
}

runVendorPersistenceTest().catch((err) => {
  console.error("\n❌ FATAL TEST ERROR:", err);
  process.exit(1);
});
