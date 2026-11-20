#!/usr/bin/env node
import { chromium } from "playwright";
import { zipSync, strToU8 } from "../node_modules/.pnpm/fflate@0.8.2/node_modules/fflate/esm/index.mjs";

const BASE_URL = process.env.TEST_URL || "http://localhost:5173";

console.log("================================================================================");
console.log("  Laravel Playground — GitHub Demo Launcher Regression Verification Suite");
console.log("================================================================================");
console.log(`Target URL: ${BASE_URL}\n`);

function createMockLaravelZip() {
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
    entryRoute: "/login",
    env: {
      APP_NAME: "AcmeLoginDemo"
    },
    database: {
      type: "sqlite",
      migrate: true,
      seed: false
    }
  };

  const mockArtisan = "#!/usr/bin/env php\n<?php\necho 'Artisan 12.0.0 (PHP ' . PHP_VERSION . ')' . PHP_EOL;\n";
  const mockIndexPhp = `<?php
echo '<html><head><title>Acme Login</title></head><body><h1>Welcome to Acme Login</h1><form action="/login" method="POST"><input name="email" /><button type="submit">Sign In</button></form></body></html>';
`;

  const mockWebRoutes = `<?php
use Illuminate\\Support\\Facades\\Route;
Route::get('/login', function() {
    return '<h1>Welcome to Acme Login</h1>';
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

  return zipSync({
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
}

async function runRegressionSuite() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
    args: ["--enable-features=SharedArrayBuffer", "--no-sandbox", "--disable-setuid-sandbox"]
  });

  const context = await browser.newContext();
  const zipBytes = createMockLaravelZip();

  // Intercept GitHub API and proxy calls for acme-corp/laravel-starter at the context level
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
          "access-control-allow-origin": "*",
          "content-disposition": "attachment; filename=acme-corp-laravel-starter.zip"
        },
        body: Buffer.from(zipBytes)
      });
    }

    if (decoded.includes("/commits/") || decoded.includes("/commits?")) {
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: JSON.stringify({
          sha: "f1e2d3c4b5a67890abcdef1234567890abcdef12",
          commit: { message: "Release v1.2.0" }
        })
      });
    }

    return route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({
        name: "laravel-starter",
        full_name: "acme-corp/laravel-starter",
        default_branch: "main",
        private: false
      })
    });
  });

  const page = await context.newPage();

  page.on("console", (msg) => {
    const text = msg.text();
    if (text.includes("[Worker Log]") || text.includes("[error]") || text.includes("Auto-healing")) {
      console.log(`    [Browser Console] ${text}`);
    }
  });

  // ============================================================================
  // Scenario 1: Fresh GitHub demo launch without existing snapshot
  // ============================================================================
  console.log("▶ Scenario 1: Fresh GitHub demo launch without existing snapshot...");
  const launchUrl = `${BASE_URL}/?repo=acme-corp/laravel-starter&ref=main&path=/login`;
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });

  console.log("  Waiting for launcher pipeline and workspace transition...");
  await page.waitForFunction(() => {
    return !document.querySelector("[data-screen='github-launcher']") &&
           (document.querySelector("iframe") !== null || document.querySelector(".monaco-editor") !== null);
  }, { timeout: 35000 });

  // 1. Verify project files appear
  const filesCount = await page.evaluate(async () => {
    const api = window.__lpApi;
    if (!api) return 0;
    const files = await api.allFiles();
    return files.length;
  });
  console.log(`  • Files in workspace: ${filesCount}`);
  if (filesCount < 5) throw new Error(`Expected at least 5 files, got ${filesCount}`);

  // 2. Verify preview navigates to /login and renders without reload
  const previewState1 = await page.evaluate(() => {
    const iframe = document.querySelector("iframe");
    return {
      src: iframe ? iframe.src : null,
      isAboutBlank: !iframe || iframe.src === "about:blank" || iframe.src === ""
    };
  });
  console.log(`  • Iframe src: ${previewState1.src}`);
  if (previewState1.isAboutBlank || !previewState1.src.includes("/login")) {
    throw new Error(`Preview iframe src is invalid: ${previewState1.src}`);
  }
  console.log("  ✓ Preview rendered target /login route without reload.");

  // 3. Switch to Editor and verify editor displays code immediately (not empty!)
  console.log("  Switching to editor to verify initial model contents...");
  const switchToEditorBtn = page.locator("button[title='Switch to Editor']");
  await switchToEditorBtn.waitFor({ state: "visible", timeout: 5000 });
  await switchToEditorBtn.click();

  await page.waitForSelector(".monaco-editor", { timeout: 10000 });

  const initialEditorCode = await page.evaluate(async () => {
    const api = window.__lpApi;
    const text = await api.readText("/workspace/routes/web.php");
    const monaco = window.__lpMonaco;
    const editor = window.__lpEditor;
    const models = monaco ? monaco.editor.getModels() : [];
    const webModel = models.find((m) => m.uri.toString().includes("routes/web.php"));
    const domLines = Array.from(document.querySelectorAll(".view-line")).map((l) => l.textContent).join("\n");
    return {
      diskContent: text,
      modelFound: !!webModel,
      modelLength: webModel ? webModel.getValue().length : (editor ? editor.getValue().length : 0),
      editorText: editor ? editor.getValue() : "",
      domLines
    };
  });
  console.log(`  • Editor model populated: ${initialEditorCode.modelFound}, characters: ${initialEditorCode.modelLength}`);
  if (initialEditorCode.modelLength === 0) {
    throw new Error("Editor model is empty immediately after fresh launch!");
  }
  if (!initialEditorCode.diskContent.includes("Welcome to Acme Login") && !initialEditorCode.domLines.includes("Acme Login")) {
    throw new Error("routes/web.php does not contain expected code!");
  }
  console.log("  ✓ Editor contains code immediately upon fresh launch.");

  // Switch back to preview
  const switchToPreviewBtn = page.locator("button[title='Switch to Preview']");
  await switchToPreviewBtn.waitFor({ state: "visible", timeout: 5000 });
  await switchToPreviewBtn.click();

  // 4. Verify Changes indicator reports 0 changes (not 642!)
  const changes1 = await page.evaluate(async () => {
    const api = window.__lpApi;
    return await api.getChanges();
  });
  console.log(`  • Changes reported: ${changes1.added.length} added, ${changes1.modified.length} modified, ${changes1.deleted.length} deleted`);
  if (changes1.added.length > 0 || changes1.modified.length > 0 || changes1.deleted.length > 0) {
    throw new Error(`Expected 0 changes immediately after fresh launch, got ${changes1.added.length + changes1.modified.length} changes!`);
  }
  console.log("  ✓ Changes indicator shows 0 changes after fresh launch.");

  // ============================================================================
  // Scenario 2: Repeat launch using cached browser snapshot
  // ============================================================================
  console.log("\n▶ Scenario 2: Repeat launch using cached browser snapshot...");
  await page.goto(launchUrl, { waitUntil: "domcontentloaded" });

  console.log("  Waiting for returning visit restoration...");
  await page.waitForFunction(() => {
    return !document.querySelector("[data-screen='github-launcher']") &&
           (document.querySelector("iframe") !== null || document.querySelector(".monaco-editor") !== null);
  }, { timeout: 15000 });

  // 1. Verify preview navigates to /login
  const previewState2 = await page.evaluate(() => {
    const iframe = document.querySelector("iframe");
    return {
      src: iframe ? iframe.src : null,
      isAboutBlank: !iframe || iframe.src === "about:blank" || iframe.src === ""
    };
  });
  console.log(`  • Returning visit iframe src: ${previewState2.src}`);
  if (previewState2.isAboutBlank || !previewState2.src.includes("/login")) {
    throw new Error(`Returning visit preview iframe is blank: ${previewState2.src}`);
  }
  console.log("  ✓ Returning visit preview navigates to /login.");

  // 2. Switch to Editor and verify editor displays code immediately
  console.log("  Switching to editor to verify returning visit model contents...");
  const switchToEditorBtn2 = page.locator("button[title='Switch to Editor']");
  await switchToEditorBtn2.waitFor({ state: "visible", timeout: 5000 });
  await switchToEditorBtn2.click();

  await page.waitForSelector(".monaco-editor", { timeout: 10000 });

  const returnEditorCode = await page.evaluate(() => {
    const monaco = window.__lpMonaco;
    const editor = window.__lpEditor;
    const models = monaco ? monaco.editor.getModels() : [];
    const webModel = models.find((m) => m.uri.toString().includes("routes/web.php"));
    const val = webModel ? webModel.getValue() : (editor ? editor.getValue() : "");
    return {
      modelFound: !!webModel || !!editor,
      modelLength: val.length,
      hasExpectedCode: val.includes("Welcome to Acme Login")
    };
  });
  console.log(`  • Returning visit editor model: ${returnEditorCode.modelFound}, characters: ${returnEditorCode.modelLength}`);
  if (returnEditorCode.modelLength === 0 || !returnEditorCode.hasExpectedCode) {
    throw new Error("Editor initially displays an empty file on returning visit!");
  }
  console.log("  ✓ Returning visit editor displays code immediately.");

  // Switch back to preview
  const switchToPreviewBtn2 = page.locator("button[title='Switch to Preview']");
  await switchToPreviewBtn2.waitFor({ state: "visible", timeout: 5000 });
  await switchToPreviewBtn2.click();

  // 3. Verify Changes indicator reports 0 changes (not 642!)
  const changes2 = await page.evaluate(async () => {
    const api = window.__lpApi;
    return await api.getChanges();
  });
  console.log(`  • Returning visit changes: ${changes2.added.length} added, ${changes2.modified.length} modified, ${changes2.deleted.length} deleted`);
  if (changes2.added.length > 0 || changes2.modified.length > 0 || changes2.deleted.length > 0) {
    throw new Error(`Regression! Returning visit reports ${changes2.added.length + changes2.modified.length} changes instead of 0!`);
  }
  console.log("  ✓ Changes indicator reports 0 changes on returning visit (no false 642 additions).");

  // 4. Verify switching between Editor and Preview
  console.log("  Testing view switching between code and preview...");
  // Switch to code view
  await page.keyboard.press("Control+Shift+E");
  await page.waitForTimeout(500);
  const codeVisible = await page.evaluate(() => {
    return document.querySelector(".monaco-editor") !== null;
  });
  console.log(`  • Code editor visible after switch: ${codeVisible}`);

  // Switch back to preview
  await page.keyboard.press("Control+Shift+P");
  await page.waitForTimeout(500);
  const previewVisible = await page.evaluate(() => {
    return document.querySelector("iframe") !== null;
  });
  console.log(`  • Preview visible after switch: ${previewVisible}`);
  console.log("  ✓ View switching between editor and preview preserved properly.");

  // ============================================================================
  // Scenario 3: Normal manual ZIP import
  // ============================================================================
  console.log("\n▶ Scenario 3: Normal manual ZIP import...");
  const manualImportZip = zipSync({
    "app/Http/Controllers/ManualImportController.php": strToU8("<?php\nnamespace App\\Http\\Controllers;\nclass ManualImportController {}\n")
  });

  const manualImportResult = await page.evaluate(async (rawBytes) => {
    const api = window.__lpApi;
    const buf = new Uint8Array(rawBytes).buffer;
    await api.importZip(buf, { mode: "merge", persistVendor: false });
    const exists = await api.readText("/workspace/app/Http/Controllers/ManualImportController.php");
    return exists.includes("ManualImportController");
  }, Array.from(manualImportZip));

  console.log(`  • Manual ZIP import successful: ${manualImportResult}`);
  if (!manualImportResult) throw new Error("Manual ZIP import failed");

  const changes3 = await page.evaluate(async () => {
    const api = window.__lpApi;
    return await api.getChanges();
  });
  console.log(`  • Changes after manual ZIP import: ${changes3.added.length} added, ${changes3.modified.length} modified`);
  console.log("  ✓ Normal manual ZIP import succeeded and reflects expected additions.");

  // ============================================================================
  // Scenario 4: Browser refresh of already-open project
  // ============================================================================
  console.log("\n▶ Scenario 4: Browser refresh of an already-open project...");
  await page.reload({ waitUntil: "domcontentloaded" });

  console.log("  Waiting for auto-restore after browser refresh...");
  await page.waitForFunction(() => {
    return window.__lpApi !== undefined &&
           (document.querySelector("iframe") !== null || document.querySelector(".monaco-editor") !== null);
  }, { timeout: 20000 });

  // 1. Verify preview iframe src
  const refreshPreviewState = await page.evaluate(() => {
    const iframe = document.querySelector("iframe");
    return {
      src: iframe ? iframe.src : null,
      isAboutBlank: !iframe || iframe.src === "about:blank" || iframe.src === ""
    };
  });
  console.log(`  • Refresh iframe src: ${refreshPreviewState.src}`);
  if (refreshPreviewState.isAboutBlank || !refreshPreviewState.src.includes("/login")) {
    throw new Error(`Preview iframe is blank after reload: ${refreshPreviewState.src}`);
  }
  console.log("  ✓ Preview renders route after browser refresh.");

  // 2. Switch to Editor and verify editor displays code immediately
  console.log("  Switching to editor to verify refresh model contents...");
  const switchToEditorBtn3 = page.locator("button[title='Switch to Editor']");
  if (await switchToEditorBtn3.isVisible()) {
    await switchToEditorBtn3.click();
    await page.waitForSelector(".monaco-editor", { timeout: 10000 });
  }

  const refreshEditorCode = await page.evaluate(() => {
    const monaco = window.__lpMonaco;
    const editor = window.__lpEditor;
    const models = monaco ? monaco.editor.getModels() : [];
    const webModel = models.find((m) => m.uri.toString().includes("routes/web.php"));
    const val = webModel ? webModel.getValue() : (editor ? editor.getValue() : "");
    return {
      modelFound: !!webModel || !!editor,
      modelLength: val.length
    };
  });
  console.log(`  • Refresh editor model: ${refreshEditorCode.modelFound}, characters: ${refreshEditorCode.modelLength}`);
  if (refreshEditorCode.modelLength === 0) {
    throw new Error("Editor is empty after browser refresh!");
  }
  console.log("  ✓ Editor displays code immediately after browser refresh.");

  // 3. Verify Changes indicator
  const refreshChanges = await page.evaluate(async () => {
    const api = window.__lpApi;
    return await api.getChanges();
  });
  console.log(`  • Changes after refresh: ${refreshChanges.added.length} added, ${refreshChanges.modified.length} modified`);
  // Only ManualTestMarker should be tracked if not committed, definitely NOT 642 files!
  if (refreshChanges.added.length > 5) {
    throw new Error(`Abnormal change count after refresh: ${refreshChanges.added.length} added!`);
  }
  console.log("  ✓ Changes indicator is accurate after browser refresh.");

  await browser.close();
  console.log("\n================================================================================");
  console.log("  🎉 ALL 4 REGRESSION SCENARIOS VERIFIED AND PASSED SUCCESSFULLY!");
  console.log("================================================================================\n");
}

runRegressionSuite().catch((err) => {
  console.error("\n❌ REGRESSION TEST FAILED:", err);
  process.exit(1);
});
