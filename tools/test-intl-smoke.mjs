#!/usr/bin/env node
import { chromium } from "playwright";

const targetUrl = process.argv[2] || process.env.TEST_URL || "http://localhost:4173";

console.log("==================================================");
console.log("  PHP-WASM Intl & ICU 74 Regression Smoke Test");
console.log("==================================================");
console.log(`Target URL: ${targetUrl}\n`);

async function runSmokeTest() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer"]
  });

  const context = await browser.newContext();

  // Set up project in localStorage so workspace boots automatically
  await context.addInitScript(() => {
    const proj = {
      id: "proj_smoke_test",
      name: "Smoke Test Project",
      lastOpenedAt: Date.now(),
      createdAt: Date.now(),
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" }
    };
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify([proj]));
    localStorage.setItem("laravel_playground_active_project_id", "proj_smoke_test");
  });

  const page = await context.newPage();

  const networkLogs = [];
  page.on("response", (res) => {
    const u = res.url();
    if (u.includes("icu") || u.includes(".dat") || u.includes("jsdelivr") || u.includes("unpkg")) {
      networkLogs.push({
        url: u,
        status: res.status(),
        contentType: res.headers()["content-type"] || "",
        contentLength: res.headers()["content-length"] || ""
      });
    }
  });

  console.log(`Navigating to ${targetUrl}...`);
  await page.goto(targetUrl, { waitUntil: "domcontentloaded" });

  console.log("Waiting for PHP runtime to initialize (__lpApi)...");
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });
  console.log("✅ Runtime initialized successfully.\n");

  const phpTestSnippet = `
try {
    // 1. en_US currency format (Standard prompt regression test)
    $fmtUS = new NumberFormatter("en_US", NumberFormatter::CURRENCY);
    $resUS = $fmtUS->formatCurrency(1234.56, "USD");
    if ($resUS === false) {
        throw new RuntimeException("en_US NumberFormatter failed: " . $fmtUS->getErrorMessage());
    }

    // 2. en_IN currency format
    $fmtIN = new NumberFormatter("en_IN", NumberFormatter::CURRENCY);
    $resIN = $fmtIN->formatCurrency(123456.78, "INR");
    if ($resIN === false) {
        throw new RuntimeException("en_IN NumberFormatter failed: " . $fmtIN->getErrorMessage());
    }

    // 3. fr_FR currency format
    $fmtFR = new NumberFormatter("fr_FR", NumberFormatter::CURRENCY);
    $resFR = $fmtFR->formatCurrency(1234.56, "EUR");
    if ($resFR === false) {
        throw new RuntimeException("fr_FR NumberFormatter failed: " . $fmtFR->getErrorMessage());
    }

    // 4. IntlDateFormatter
    $dateFmt = new IntlDateFormatter(
        "en_US",
        IntlDateFormatter::FULL,
        IntlDateFormatter::FULL,
        "UTC",
        IntlDateFormatter::GREGORIAN
    );
    $resDate = $dateFmt->format(1700000000);
    if ($resDate === false) {
        throw new RuntimeException("IntlDateFormatter failed: " . $dateFmt->getErrorMessage());
    }

    echo "en_US: " . $resUS . PHP_EOL;
    echo "en_IN: " . $resIN . PHP_EOL;
    echo "fr_FR: " . $resFR . PHP_EOL;
    echo "Date:  " . $resDate . PHP_EOL;
    echo "ALL_INTL_SUCCESS" . PHP_EOL;
} catch (Throwable $e) {
    fwrite(STDERR, "INTL_FAILURE: " . $e->getMessage() . PHP_EOL);
    exit(1);
}
`;

  console.log("--- Test 1: NumberFormatter & IntlDateFormatter Initial Execution ---");
  const test1Result = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, phpTestSnippet);

  console.log("Exit Code:", test1Result.exitCode);
  console.log("Stdout:\n" + test1Result.stdout.trim());
  if (test1Result.stderr) {
    console.error("Stderr:\n" + test1Result.stderr.trim());
  }

  if (test1Result.exitCode !== 0 || !test1Result.stdout.includes("ALL_INTL_SUCCESS")) {
    console.error("\n❌ TEST 1 FAILED: Intl / NumberFormatter threw an exception.");
    await browser.close();
    process.exit(1);
  }
  console.log("✅ Test 1 Passed: en_US, en_IN, fr_FR and IntlDateFormatter succeeded.\n");

  console.log("--- Test 2: Reloading Page to Verify Cache & SW Stability ---");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForFunction(() => !!window.__lpApi, undefined, { timeout: 60_000 });

  const test2Result = await page.evaluate(async (code) => {
    return await window.__lpApi.runPhp(["-r", code]);
  }, phpTestSnippet);

  if (test2Result.exitCode !== 0 || !test2Result.stdout.includes("ALL_INTL_SUCCESS")) {
    console.error("\n❌ TEST 2 FAILED: NumberFormatter failed after page reload.");
    await browser.close();
    process.exit(1);
  }
  console.log("✅ Test 2 Passed: Intl succeeded immediately after reload.\n");

  console.log("--- ICU Asset Network Summary ---");
  for (const n of networkLogs) {
    console.log(`  • [${n.status}] ${n.url} (${n.contentType})`);
  }

  console.log("\n==================================================");
  console.log("✅ ALL PHP-WASM INTL / ICU REGRESSION TESTS PASSED!");
  console.log("==================================================");

  await browser.close();
}

runSmokeTest().catch((err) => {
  console.error("\n❌ FATAL TEST ERROR:", err);
  process.exit(1);
});

