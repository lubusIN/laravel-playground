import { chromium } from "playwright";
import { zipSync, strToU8 } from "../node_modules/.pnpm/fflate@0.8.2/node_modules/fflate/esm/index.mjs";

const targetBaseUrl = process.env.TEST_URL || "http://localhost:5173";

console.log("================================================================================");
console.log("  Laravel Playground — Generic GitHub Repository Launcher End-to-End Verification");
console.log("================================================================================");
console.log(`Base URL: ${targetBaseUrl}\n`);

async function runE2e() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer", "--no-sandbox", "--disable-setuid-sandbox"]
  });

  try {
    // -------------------------------------------------------------------------
    // TEST 1: Invalid Repository -> Clear error screen & back navigation
    // -------------------------------------------------------------------------
    console.log("▶ Test 1: Testing invalid repository error handling...");
    {
      const context = await browser.newContext();
      const page = await context.newPage();

      const invalidUrl = `${targetBaseUrl}/?repo=nonexistent-org-12345/nonexistent-repo-98765`;
      console.log(`  Navigating to ${invalidUrl}...`);
      await page.goto(invalidUrl, { waitUntil: "domcontentloaded" });

      // Check launcher screen renders immediately
      await page.waitForSelector("text=nonexistent-org-12345/nonexistent-repo-98765", { timeout: 15_000 });
      console.log("  ✓ Repository badge rendered on launcher screen");

      // Check error banner appears with friendly message
      await page.waitForSelector("text=was not found or is private", { timeout: 15_000 });
      const errorText = await page.locator("text=was not found or is private").innerText();
      console.log(`  ✓ Error surfaced clearly: "${errorText.slice(0, 70)}..."`);

      // Check "Open Playground" button
      const openBtn = page.locator("button:has-text('Open Playground')");
      await openBtn.waitFor({ state: "visible", timeout: 5000 });
      await openBtn.click();

      // Check it navigates away from launcher screen
      await page.waitForFunction(() => {
        return document.querySelector("h1, h2, div[data-testid='welcome-screen']") !== null;
      }, undefined, { timeout: 10_000 });
      console.log("  ✓ Returned to Playground welcome screen successfully");

      await context.close();
    }

    // -------------------------------------------------------------------------
    // TEST 2: First Visit with .laravel-playground.json (Full Setup Pipeline)
    // -------------------------------------------------------------------------
    console.log("\n▶ Test 2: Testing First Visit with .laravel-playground.json...");
    let savedProjectId = "";
    {
      const context = await browser.newContext();

      // Prepare synthetic mock archive
      const mockComposerJson = {
        name: "acme-corp/laravel-starter",
        type: "project",
        require: {
          php: "^8.4",
          "laravel/framework": "^12.0"
        }
      };

      const mockPlaygroundJson = {
        php: "8.4",
        entryRoute: "/dashboard",
        env: {
          ACME_CUSTOM_SECRET: "token_abc_12345",
          APP_NAME: "AcmePlayground"
        },
        database: {
          type: "sqlite",
          migrate: true,
          seed: false
        }
      };

      const mockArtisan = "#!/usr/bin/env php\n<?php\necho 'Artisan 12.0.0 (PHP ' . PHP_VERSION . ')' . PHP_EOL;\n";
      const mockIndexPhp = `<?php
echo '<html><head><title>Acme Dashboard</title></head><body><h1>Welcome to Acme Dashboard</h1><p>ENV_APP_NAME=' . getenv('APP_NAME') . '</p><p>PHP=' . PHP_VERSION . '</p></body></html>';
`;

      const mockWebRoutes = `<?php
use Illuminate\\Support\\Facades\\Route;
Route::get('/dashboard', function() {
    return '<h1>Welcome to Acme Dashboard</h1>';
});
Route::get('/', function() {
    return '<h1>Home</h1>';
});
`;

      const installedJson = {
        packages: [
          {
            name: "laravel/framework",
            version: "v12.0.0",
            type: "metapackage"
          }
        ]
      };

      const installedPhp = `<?php
return array(
    'root' => array(
        'name' => 'acme-corp/laravel-starter',
        'pretty_version' => '1.0.0+no-version-set',
        'version' => '1.0.0.0',
        'reference' => NULL,
        'type' => 'project',
        'install_path' => __DIR__ . '/../../',
        'aliases' => array(),
        'dev' => true,
    ),
    'versions' => array(
        'laravel/framework' => array(
            'pretty_version' => 'v12.0.0',
            'version' => '12.0.0.0',
            'reference' => NULL,
            'type' => 'metapackage',
            'install_path' => __DIR__ . '/../laravel/framework',
            'aliases' => array(),
            'dev_requirement' => false,
        ),
    ),
);
`;

      const zipBytes = zipSync({
        "composer.json": strToU8(JSON.stringify(mockComposerJson, null, 2)),
        ".laravel-playground.json": strToU8(JSON.stringify(mockPlaygroundJson, null, 2)),
        "artisan": strToU8(mockArtisan),
        "public/index.php": strToU8(mockIndexPhp),
        "routes/web.php": strToU8(mockWebRoutes),
        ".env.example": strToU8("APP_NAME=Laravel\nAPP_KEY=\nAPP_DEBUG=true\nDB_CONNECTION=sqlite\n"),
        "vendor/autoload.php": strToU8("<?php // mock autoload\n"),
        "vendor/composer/autoload_real.php": strToU8("<?php class ComposerAutoloaderInitMock { public static function getLoader() {} }\n"),
        "vendor/composer/installed.php": strToU8(installedPhp),
        "vendor/composer/installed.json": strToU8(JSON.stringify(installedJson, null, 2)),
        "vendor/laravel/framework/composer.json": strToU8(JSON.stringify({ name: "laravel/framework", version: "v12.0.0" })),
        "vendor/laravel/framework/src/Illuminate/Foundation/Application.php": strToU8("<?php namespace Illuminate\\Foundation; class Application {}\n")
      });

      // Intercept GitHub API and proxy calls for acme-corp/laravel-starter
      await context.route((url) => {
        const decoded = decodeURIComponent(url.href);
        return (decoded.includes("api.github.com") || decoded.includes("__composer_proxy__")) &&
               (decoded.includes("acme-corp") || decoded.includes("laravel-starter"));
      }, async (route) => {
        const decoded = decodeURIComponent(route.request().url());
        if (decoded.includes("zipball")) {
          return route.fulfill({
            status: 200,
            contentType: "application/zip",
            headers: {
              "Access-Control-Allow-Origin": "*",
              "Content-Disposition": "attachment; filename=acme-corp-laravel-starter-e4b5a6c.zip"
            },
            body: Buffer.from(zipBytes)
          });
        }
        if (decoded.includes("commits")) {
          return route.fulfill({
            status: 200,
            contentType: "application/json",
            headers: { "Access-Control-Allow-Origin": "*" },
            body: JSON.stringify({
              sha: "e4b5a6c7d8e9f01234567890abcdef1234567890",
              commit: { message: "Initial commit" }
            })
          });
        }
        return route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Access-Control-Allow-Origin": "*" },
          body: JSON.stringify({
            name: "laravel-starter",
            full_name: "acme-corp/laravel-starter",
            default_branch: "main",
            description: "Acme Laravel Starter Template"
          })
        });
      });

      const page = await context.newPage();

      page.on("console", (msg) => {
        console.log(`    [Browser Console ${msg.type()}] ${msg.text()}`);
      });
      page.on("pageerror", (err) => {
        console.error(`    [Browser PageError]`, err);
      });

      const launchUrl = `${targetBaseUrl}/?repo=acme-corp/laravel-starter&ref=v1.2.0&path=/dashboard`;
      console.log(`  Navigating to ${launchUrl}...`);
      await page.goto(launchUrl, { waitUntil: "domcontentloaded" });

      // Verify launcher UI components
      await page.waitForSelector("[data-testid='github-launcher-view']", { timeout: 15_000 });
      console.log("  ✓ Launcher screen active");

      // Verify repository pills
      await page.waitForSelector("text=acme-corp/laravel-starter", { timeout: 10_000 });
      await page.waitForSelector("text=v1.2.0", { timeout: 10_000 });
      console.log("  ✓ Repository badge and ref pill visible");

      // Verify log drawer toggle
      const logToggleBtn = page.locator("button:has-text('Technical details'), button:has-text('View Setup Logs')").first();
      await logToggleBtn.waitFor({ state: "visible", timeout: 5000 });
      await logToggleBtn.click();
      console.log("  ✓ Logs drawer toggle functional");

      // Wait for workspace transition (indicates all 7 stages completed)
      console.log("  Waiting for pipeline completion and workspace transition...");
      await page.waitForFunction(() => {
        return (
          !!window.__lpApi &&
          document.querySelector('[data-testid="github-launcher-view"]') === null &&
          (document.querySelector("iframe") !== null || document.querySelector("h1.sr-only") !== null)
        );
      }, undefined, { timeout: 30_000 });
      console.log("  ✓ Pipeline completed and workspace screen loaded!");

      // Verify project record in localStorage
      const projectMeta = await page.evaluate(() => {
        const raw = localStorage.getItem("laravel_playground_projects_meta_v1");
        const list = JSON.parse(raw || "[]");
        const activeId = localStorage.getItem("laravel_playground_active_project_id");
        return { list, activeId };
      });

      const matchingProject = projectMeta.list.find((p) => p.name === "acme-corp/laravel-starter");
      if (!matchingProject) {
        throw new Error("Failed to find saved project record for acme-corp/laravel-starter");
      }
      savedProjectId = matchingProject.id;
      console.log(`  ✓ Saved Project Record ID: ${matchingProject.id}`);
      console.log(`  ✓ Snapshot Name: ${matchingProject.snapshotName}`);
      console.log(`  ✓ GitHub Repo Meta:`, matchingProject.gitHubRepo);

      if (matchingProject.gitHubRepo?.owner !== "acme-corp" || matchingProject.gitHubRepo?.repo !== "laravel-starter") {
        throw new Error("GitHub metadata mismatch on project record");
      }
      if (matchingProject.gitHubRepo?.commitSha !== "e4b5a6c7d8e9f01234567890abcdef1234567890") {
        throw new Error("Commit SHA mismatch on project record");
      }

      // Verify custom env from .laravel-playground.json
      const envCheck = await page.evaluate(async () => {
        if (!window.__lpApi) return null;
        try {
          return await window.__lpApi.readText("/workspace/.env");
        } catch (e) {
          return String(e);
        }
      });

      console.log("  ✓ Verifying custom environment variables from .laravel-playground.json...");
      if (!envCheck || !envCheck.includes("ACME_CUSTOM_SECRET=token_abc_12345")) {
        throw new Error(`.env is missing ACME_CUSTOM_SECRET from .laravel-playground.json. Content:\n${envCheck}`);
      }
      console.log("  ✓ Custom environment variable ACME_CUSTOM_SECRET successfully applied to .env!");

      // -----------------------------------------------------------------------
      // TEST 3: Returning Visit (Browser Refresh / Reopening)
      // -----------------------------------------------------------------------
      console.log("\n▶ Test 3: Testing Returning Visit with saved workspace...");
      let downloadAttemptedOnReturn = false;
      await context.route("**/__composer_proxy__?url=**zipball**", () => {
        downloadAttemptedOnReturn = true;
      });

      console.log(`  Refreshing page at ${launchUrl}...`);
      await page.reload({ waitUntil: "domcontentloaded" });

      // Verify returning visit banner / restoration
      await page.waitForFunction(() => {
        const bodyText = document.body ? document.body.innerText : "";
        return !!window.__lpApi && (
          bodyText.includes("Restoring") ||
          bodyText.includes("Returning Visit") ||
          document.querySelector("iframe") !== null
        );
      }, undefined, { timeout: 30_000 });

      // Wait for workspace screen
      await page.waitForFunction(() => {
        return (
          !!window.__lpApi &&
          document.querySelector('[data-testid="github-launcher-view"]') === null &&
          (document.querySelector("iframe") !== null || document.querySelector("h1.sr-only") !== null)
        );
      }, undefined, { timeout: 30_000 });

      if (downloadAttemptedOnReturn) {
        throw new Error("Archive download was triggered on returning visit! It should have used saved snapshot.");
      }
      console.log("  ✓ Returning visit restored directly from snapshot without re-downloading!");

      // Verify active project matches
      const returningActiveId = await page.evaluate(() => localStorage.getItem("laravel_playground_active_project_id"));
      if (returningActiveId !== savedProjectId) {
        throw new Error(`Active project mismatch after return: expected ${savedProjectId}, got ${returningActiveId}`);
      }
      console.log("  ✓ Active project retained properly across visits.");

      await context.close();
    }

    // -------------------------------------------------------------------------
    // TEST 4: Real GitHub Resolution Check for Gymie (lubusIN/gymie @ 3.x)
    // -------------------------------------------------------------------------
    console.log("\n▶ Test 4: Verifying Real GitHub Resolution for Gymie (lubusIN/gymie @ 3.x)...");
    {
      const context = await browser.newContext();
      const page = await context.newPage();

      // Navigate to base playground
      await page.goto(targetBaseUrl, { waitUntil: "domcontentloaded" });

      // Run resolveGitHubRepoAndCommit directly in browser context
      const resolution = await page.evaluate(async () => {
        // Fetch repo info via composer proxy
        const res = await fetch("/__composer_proxy__?url=" + encodeURIComponent("https://api.github.com/repos/lubusIN/gymie"));
        const repoData = await res.json();
        const commitRes = await fetch("/__composer_proxy__?url=" + encodeURIComponent("https://api.github.com/repos/lubusIN/gymie/commits/3.x"));
        const commitData = await commitRes.json();
        return {
          status: res.status,
          repoName: repoData.full_name,
          defaultBranch: repoData.default_branch,
          commitSha: commitData.sha
        };
      });

      console.log(`  • Repo: ${resolution.repoName}`);
      console.log(`  • Default Branch: ${resolution.defaultBranch}`);
      console.log(`  • Resolved Commit SHA for 3.x: ${resolution.commitSha}`);

      if (resolution.repoName !== "lubusIN/gymie") {
        throw new Error(`Expected lubusIN/gymie, got ${resolution.repoName}`);
      }
      if (!resolution.commitSha || resolution.commitSha.length !== 40) {
        throw new Error(`Invalid commit SHA: ${resolution.commitSha}`);
      }
      console.log("  ✓ Real GitHub resolution verified successfully.");

      await context.close();
    }

    console.log("\n================================================================================");
    console.log("  🎉 All GitHub Repository Launcher E2E Tests Passed Successfully!");
    console.log("================================================================================\n");
  } finally {
    await browser.close();
  }
}

runE2e().catch((err) => {
  console.error("\n❌ E2E Test Run Failed:", err);
  process.exit(1);
});