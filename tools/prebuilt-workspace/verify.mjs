import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";
import { RELEASE_KEY, RELEASE_PATH } from "../../functions/_prebuilt_releases.mjs";

const origin = process.env.PLAYGROUND_ORIGIN || "http://localhost:5173";
const releaseKey = process.env.PLAYGROUND_RELEASE_KEY;
if (releaseKey && !RELEASE_KEY.test(releaseKey)) throw new Error("Invalid test release key.");
const assetPath = releaseKey ? `${RELEASE_PATH}/${releaseKey}` : "/__prebuilt_workspace__";
const profile = await mkdtemp(join(tmpdir(), "lp-prebuilt-qa-"));
const context = await chromium.launchPersistentContext(profile, {
  channel: process.env.CI ? undefined : "chrome", headless: true, viewport: { width: 1550, height: 950 },
});
const smoke = process.argv.includes("--smoke");
const page = context.pages()[0];
page.setDefaultTimeout(20000);
await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async modal => {
  await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
});
const preview = page.frameLocator('iframe[title="preview"]');
const report = (test, value) => console.log(JSON.stringify({ test, ...value }));
async function guard(test, action) {
  try { report(test, { ok: true, ...(await action()) }); }
  catch (error) { process.exitCode = 1; report(test, { ok: false, error: error.message.slice(0, 1900) }); }
}
const heading = name => preview.getByRole("heading", { name, exact: true }).first();
const browserFrame = () => page.frames().find(frame => frame.parentFrame() && frame.url().includes("/preview/"));
async function start(key = releaseKey) {
  const url = new URL("/prebuilt-workspace.html", origin);
  if (key) url.searchParams.set("release", key);
  const response = await page.goto(url.href, { waitUntil: "domcontentloaded" });
  if (!response?.ok()) throw new Error(`Experimental page returned HTTP ${response?.status()}.`);
  await page.getByRole("button", { name: "Restore prepared workspace" }).click();
}

function trackPreparedRequests() {
  const releasePaths = [];
  const sourceArchives = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith(RELEASE_PATH)) releasePaths.push(path);
    if (decodeURIComponent(request.url()).includes("/zipball/")) sourceArchives.push(path);
  });
  return { releasePaths, sourceArchives };
}

function assertPreparedRequests(releasePaths, sourceArchives) {
  assert.equal(releasePaths.length, 3);
  assert.equal(releasePaths[0], RELEASE_PATH);
  assert.ok(releasePaths[1].endsWith("/workspace.json"));
  assert.ok(releasePaths[2].endsWith("/workspace.zip"));
  assert.deepEqual(sourceArchives, []);
}

async function verifyLauncher() {
  const { releasePaths, sourceArchives } = trackPreparedRequests();
  const open = async () => {
    assert.ok((await page.goto(origin, { waitUntil: "domcontentloaded" })).ok());
    await heading("Dashboard").waitFor({ timeout: 90000 });
  };
  await open();
  assertPreparedRequests(releasePaths, sourceArchives);
  const fingerprint = await readKeyFingerprint();
  await preview.getByRole("link", { name: "Members", exact: true }).first().click();
  await heading("Members").waitFor();
  const posted = page.waitForResponse(r => r.request().method() === "POST" && /\/livewire[^/]*\/update/.test(r.url()));
  await preview.getByPlaceholder("Search", { exact: true }).last().fill("Prepared");
  assert.equal((await posted).status(), 200);
  await page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    if (!await api.hasCheckpointOwnership()) throw new Error("The launcher did not acquire checkpoint ownership.");
    await api.writeText("/workspace/approved-activation.txt", "saved");
    const result = await api.sqliteQuery("CREATE TABLE approved_activation (value TEXT)");
    if (!result.ok) throw new Error("Could not save the SQLite test table.");
    await api.sqliteQuery("INSERT INTO approved_activation VALUES ('saved')");
    if ((await api.persistOverlayNow()).status !== "persisted") throw new Error("Could not checkpoint the workspace.");
  });
  releasePaths.length = 0;
  await open();
  assert.deepEqual(releasePaths, []);
  assert.deepEqual(sourceArchives, []);
  assert.deepEqual(await readKeyFingerprint(), fingerprint);
  assert.deepEqual(await page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    const result = await api.sqliteQuery("SELECT value FROM approved_activation");
    return [await api.readText("/workspace/approved-activation.txt"), result.rows?.[0]?.value];
  }), ["saved", "saved"]);
  report("approved launcher and saved workspace precedence", { livewire: 200, sourceArchives: 0, preparedRequestsAfterReload: 0 });
}

async function verifyPreparedSmoke() {
  const { releasePaths, sourceArchives } = trackPreparedRequests();
  const previewResponse = page.waitForResponse(response =>
    response.request().isNavigationRequest() && response.fromServiceWorker() && response.ok() &&
    response.url().startsWith(new URL("/preview/", origin).href), { timeout: 90_000 });
  const [shell] = await Promise.all([page.goto(origin, { waitUntil: "domcontentloaded" }), previewResponse]);
  assert.ok(shell?.ok());
  assertPreparedRequests(releasePaths, sourceArchives);
  await readKeyFingerprint();
  assert.deepEqual(await page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    const database = await api.sqliteQuery("PRAGMA quick_check");
    return [await api.hasCheckpointOwnership(), database.ok, database.rows?.[0]?.quick_check];
  }), [true, true, "ok"]);
  report("prepared application preview", { releaseRequests: 3, sourceArchives: 0, database: "ok", checkpointOwned: true });
}

function readKeyFingerprint() {
  return page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    const env = await api.readText("/workspace/.env");
    const key = env.match(/^APP_KEY=base64:([A-Za-z0-9+/=]+)$/m)?.[1];
    if (!key || atob(key).length !== 32) throw new Error("A fresh Laravel application key was not generated.");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
    return Array.from(new Uint8Array(digest));
  });
}

async function verifyExperiment() {
  if (!smoke) {
    if (releaseKey) {
      const unsupported = releaseKey.slice(0, releaseKey.lastIndexOf("-") + 1) + "9999999999999999";
      await start(unsupported);
      await page.getByText(/Release descriptor unavailable \(HTTP 404\)/).waitFor();
      const fallback = await page.locator("#normal-launch").getAttribute("href");
      if (fallback !== "/") throw new Error("Expected the normal dedicated source launcher.");
      report("unsupported release", { fallback });
    }
    // Abort a real streaming response, leaving browser storage available to the next launch.
    const throttling = await context.newCDPSession(page);
    await throttling.send("Network.enable");
    await throttling.send("Network.emulateNetworkConditions", {
      offline: false, latency: 100, downloadThroughput: 1250000, uploadThroughput: 1250000,
    });
    await start();
    await page.waitForFunction(() => {
      const progress = document.querySelector("progress");
      return progress && progress.value > 0 && progress.value < progress.max;
    });
    await page.locator("#cancel").click();
    await page.getByText(/Download cancelled/).waitFor();
    report("cancel", { records: await page.evaluate(() => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]").length) });
    await throttling.send("Network.emulateNetworkConditions", {
      offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1,
    });
    await throttling.detach();

    await page.route(`**${assetPath}/workspace.zip`, route => route.abort("failed"), { times: 1 });
    await start();
    await page.getByText(/Failed to fetch/).waitFor();
    report("network fault", { fallback: await page.locator("#normal-launch").getAttribute("href"), records: await page.evaluate(() => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]").length) });

    await page.route(`**${assetPath}/workspace.json`, async route => {
      const response = await route.fetch();
      const json = await response.json();
      json.archive.sha256 = "0".repeat(64);
      await route.fulfill({ response, json });
    }, { times: 1 });
    await start();
    await page.getByText(/SHA-256 verification failed/).waitFor();
    report("bad digest", { records: await page.evaluate(() => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]").length) });
  }

  await start();
  await heading("Dashboard").waitFor({ timeout: 90000 });
  const keyFingerprint = await readKeyFingerprint();
  const home = await page.locator("#normal-launch").getAttribute("href");
  await page.locator("#normal-launch").click();
  await heading("Dashboard").waitFor({ timeout: 60000 });
  await guard("normal workspace", async () => {
    const platform = await page.evaluate(async () => {
      const api = await window.__getPlaygroundApi();
      const status = await api.getPhpPlatform();
      const result = await api.sqliteQuery("PRAGMA integrity_check");
      return { php: status.version, intl: status.extensions.includes("intl"), sqlite: result.rows?.[0]?.integrity_check, node: window.__lpNodeRuntime.getStatus() };
    });
    if (!platform.php.startsWith("8.4.") || !platform.intl || platform.sqlite !== "ok" || platform.node !== "idle") {
      throw new Error("Incorrect runtime platform, database, or Node state.");
    }
    if (String(await readKeyFingerprint()) !== String(keyFingerprint)) throw new Error("The saved application key changed on handoff.");
    return platform;
  });

  if (!smoke) {
    let memberGets = [];
    page.on("request", req => {
      if (req.method() === "GET" && req.isNavigationRequest() && /\/preview\/[^/]+\/members$/.test(req.url())) memberGets.push(req.url());
    });
    await guard("navigation and Livewire", async () => {
      for (let i = 0; i < 2; i++) {
        await preview.getByRole("link", { name: "Members", exact: true }).first().click();
        await heading("Members").waitFor();
        await preview.getByRole("link", { name: "Dashboard", exact: true }).first().click();
        await heading("Dashboard").waitFor();
      }
      if (memberGets.length !== 2) throw new Error("Unexpected navigation count: " + memberGets.length);
      await preview.getByRole("link", { name: "Members", exact: true }).first().click();
      await heading("Members").waitFor();
      const posted = page.waitForResponse(r => r.request().method() === "POST" && /\/livewire[^/]*\/update/.test(r.url()));
      await preview.getByPlaceholder("Search", { exact: true }).last().fill("Prepared");
      const r = await posted;
      if (r.status() !== 200) throw new Error("Search status " + r.status());
      const csrf = await browserFrame().evaluate(async () => {
        const uri = document.querySelector("script[data-update-uri]")?.getAttribute("data-update-uri");
        if (!uri) throw new Error("Livewire endpoint unavailable.");
        return (await fetch(uri, { method: "POST", headers: { "content-type": "application/json", "X-Livewire": "1" },
          body: JSON.stringify({ _token: "invalid-test-token", components: [] }) })).status;
      });
      if (csrf !== 419) throw new Error("Unexpected invalid-CSRF status " + csrf);
      return { status: r.status(), csrf, memberNavigations: memberGets.length };
    });
    await guard("Artisan and SQLite", () => page.evaluate(async () => {
      const api = await window.__getPlaygroundApi();
      const artisan = await api.runArtisan(["migrate:status", "--no-ansi"]);
      await api.sqliteQuery("CREATE TABLE IF NOT EXISTS prepared_probe (value TEXT)");
      await api.sqliteQuery("INSERT INTO prepared_probe VALUES ('persistent')");
      const reply = await api.sqliteQuery("SELECT count(*) AS members FROM members");
      if (artisan.exitCode !== 0 || reply.rows?.[0]?.members !== 200) throw new Error("Prepared data checks failed.");
      return { artisan: artisan.exitCode, members: reply.rows[0].members };
    }));
    for (const command of [["require", "psr/link:^2.0"], ["update", "psr/link"], ["remove", "psr/link"]]) {
      await guard("Composer " + command[0], () => page.evaluate(async command => {
        const api = await window.__getPlaygroundApi();
        const r = await api.runComposer([...command, "--no-interaction", "--no-progress"]);
        if (r.exitCode !== 0) throw new Error(r.exitCode + " " + r.stderr.slice(-500) + r.stdout.slice(-1150));
        return { code: r.exitCode };
      }, command));
    }

    await guard("npm and Vite", () => page.evaluate(async () => {
      const api = await window.__getPlaygroundApi();
      const runtime = window.__lpNodeRuntime;
      const before = runtime.getStatus();
      const service = new window.__lpProjectSyncService(api, runtime);
      const npm = await service.runCommand("npm", ["install"]);
      const build = await service.build();
      if (npm.exitCode !== 0 || !build.success) throw new Error(build.error || npm.output || "npm failed");
      return { npm: npm.exitCode, build: build.exitCode, before, after: runtime.getStatus() };
    }));
    await guard("Monaco and Auto Build", async () => {
      const menu = page.getByRole("button", { name: "More actions", exact: true });
      if (!await menu.isVisible()) {
        const editor = page.getByRole("button", { name: "Open Code Editor", exact: true })
          .or(page.getByTitle("Switch to Editor", { exact: true })).filter({ visible: true }).first();
        await editor.click();
      }
      await menu.click();
      const auto = page.getByRole("switch", { name: /Auto Build/ });
      if (await auto.getAttribute("aria-checked") !== "true") await auto.click();
      await page.keyboard.press("Escape");
      await page.keyboard.press("Control+p");
      await page.getByPlaceholder("Search files by name or path...").fill("resources/css/filament/admin/theme.css");
      await page.getByText("theme.css", { exact: true }).last().click();
      await page.waitForFunction(() => window.__lpEditor?.getModel()?.uri.toString().endsWith("/resources/css/filament/admin/theme.css"));
      await page.evaluate(() => {
        const editor = window.__lpEditor;
        const model = editor.getModel();
        const line = model.getLineCount();
        const col = model.getLineMaxColumn(line);
        editor.executeEdits("prepared-workspace-verification", [{
          range: new window.__lpMonaco.Range(line, col, line, col),
          text: '\n@source inline("bg-[#45a3b1]");\n',
        }]);
      });
      await page.keyboard.press("Control+s");
      for (const end = Date.now() + 90000; Date.now() < end; ) {
        const compiled = await page.evaluate(async () => {
          const api = await window.__getPlaygroundApi();
          const manifest = JSON.parse(await api.readText("/workspace/public/build/manifest.json"));
          const css = await api.readText("/workspace/public/build/" + manifest["resources/css/filament/admin/theme.css"].file);
          return css.includes("#45a3b1");
        });
        if (compiled) return { utility: "#45a3b1" };
        await delay(500);
      }
      throw new Error("The edited utility did not appear in the compiled theme.");
    });
    await guard("restart and export", () => page.evaluate(async () => {
      const api = await window.__getPlaygroundApi();
      await api.restartPhpWorker();
      const rows = await api.sqliteQuery("SELECT value FROM prepared_probe");
      const zip = new Uint8Array(await api.exportZip({ includeVendor: true }));
      if (rows.rows?.[0]?.value !== "persistent" || zip[0] !== 80 || zip[1] !== 75) throw new Error("Workspace was lost");
      return { bytes: zip.length };
    }));
    await guard("reload and existing-workspace precedence", async () => {
      await page.goto(new URL(home || "/", origin).href, { waitUntil: "domcontentloaded" });
      await heading("Dashboard").waitFor({ timeout: 60000 });
      const result = await page.evaluate(async () => {
        const api = await window.__getPlaygroundApi();
        return { rows: await api.sqliteQuery("SELECT value FROM prepared_probe"), snapshots: await api.listSnapshots(),
          css: await api.readText("/workspace/resources/css/filament/admin/theme.css") };
      });
      if (result.rows.rows?.[0]?.value !== "persistent") throw new Error("Reload did not restore the SQLite edit.");
      if (!result.css.includes("#45a3b1")) throw new Error("Reload did not restore the editor change.");
      await start();
      await page.getByText(/A saved workspace is available/).waitFor();
      return { snapshots: result.snapshots.map(s => s.name) };
    });
  }
}

try {
  if (process.argv.includes("--prepared-smoke")) await verifyPreparedSmoke();
  else if (process.argv.includes("--launcher")) await verifyLauncher();
  else await verifyExperiment();
} finally {
  await context.close();
}
