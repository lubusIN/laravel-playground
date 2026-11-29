import assert from "node:assert/strict";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";

const origin = process.env.PLAYGROUND_ORIGIN || "http://localhost:5173";
const profile = await mkdtemp(join(tmpdir(), "lp-runtime-ownership-"));
if (process.env.PLAYGROUND_CACHED_PROFILE) {
  await cp(process.env.PLAYGROUND_CACHED_PROFILE, profile, { recursive: true, filter: path => !/[/]Singleton[^/]*$/.test(path) });
}
const context = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: true, viewport: { width: 1550, height: 950 } });
const page = context.pages()[0];
const pin = "41901d0aa47dc9fb66558a131e612ff86b0ce177";
const gymie = `${origin}/?repo=lubusIN%2Fgymie&ref=${pin}&view=preview`;
const preview = tab => tab.frameLocator('iframe[title="preview"]');
const report = (scenario, result = {}) => console.log(JSON.stringify({ scenario, ...result }));
const route = "/workspace/public/runtime-ownership.txt";
const api = (tab, name, ...args) => tab.evaluate(async ([name, args]) => (await window.__getPlaygroundApi())[name](...args), [name, args]);
const records = tab => tab.evaluate(() => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]"));

async function configure(tab) {
  tab.setDefaultTimeout(20000);
  await tab.addInitScript(() => {
    if (window.top !== window) return;
    const disable = () => {
      const buttons = document.querySelectorAll('[data-testid="network-permission-modal"] button');
      [...buttons].find(button => /^(Keep Disabled|Keep Blocked)$/.test(button.textContent.trim()))?.click();
    };
    new MutationObserver(disable).observe(document, { childList: true, subtree: true });
  });
}

async function openEditor(tab) {
  const options = tab.getByTitle("Project options & recent projects", { exact: true });
  const toggle = tab.getByRole("button", { name: "Open Code Editor", exact: true });
  await options.or(toggle).filter({ visible: true }).first().waitFor();
  if (await toggle.isVisible()) await toggle.click();
  await options.waitFor();
}

async function selectProject(tab, name) {
  await openEditor(tab);
  await tab.getByTitle("Project options & recent projects", { exact: true }).click();
  await tab.getByRole("menuitem", { name, exact: true }).click();
}

async function expectBlockedSwitch(tab, name, message) {
  const dialog = tab.waitForEvent("dialog").then(async dialog => {
    const shown = dialog.message();
    await dialog.accept();
    assert.match(shown, message);
  });
  await selectProject(tab, name);
  await dialog;
}

function phpWorker(tab) {
  const worker = tab.workers().find(worker => /worker-thread/.test(worker.url()));
  assert.ok(worker);
  return worker;
}

async function switchProject(tab, name, id) {
  await selectProject(tab, name);
  await tab.waitForFunction(id => localStorage.getItem("laravel_playground_active_project_id") === id &&
    !!document.querySelector('iframe[title="preview"]'), id, { timeout: 90000 });
  assert.equal((await api(tab, "getOwnerProjectId")).projectId, id);
}

async function verifyDisplacedTab(original) {
  const newer = await context.newPage();
  await configure(newer);
  await newer.goto(origin + "/link-generator");
  await newer.waitForFunction(() => Boolean(window.__getPlaygroundApi));
  const sessionId = await newer.evaluate(() => crypto.randomUUID());
  await api(newer, "beginProjectTransition");
  await api(newer, "setCurrentProject", original.id, original.snapshotName, sessionId);
  await api(newer, "endProjectTransition", {
    projectId: original.id, snapshotName: original.snapshotName, sessionId, phpVersion: "8.4",
  });
  report("newer tab acquired Gymie checkpoint ownership");
  await page.bringToFront();
  await page.getByText("Another tab took over saving for this workspace.", { exact: false }).waitFor();
  await openEditor(page);
  await page.locator(".monaco-editor textarea").first().focus();
  await page.keyboard.press("Control+End");
  await page.keyboard.insertText("\n// unsaved-runtime-draft");
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin });
  await page.getByRole("button", { name: "Copy unsaved edits" }).click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /unsaved-runtime-draft/);
  const blocked = page.waitForEvent("dialog").then(async dialog => {
    const shown = dialog.message();
    await dialog.accept();
    assert.match(shown, /copy your unsaved edits before reopening/);
  });
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /^New Project/ }).click();
  await page.locator('input[type="text"]').filter({ visible: true }).last().fill("Blocked draft loss");
  await page.getByRole("button", { name: "Create Project", exact: true }).click();
  await blocked;
  assert.ok(!(await records(page)).some(record => record.name === "Blocked draft loss"));
  const declined = page.waitForEvent("dialog").then(dialog => dialog.dismiss());
  await page.getByRole("button", { name: "Reopen saved workspace" }).click();
  await declined;
  await page.getByRole("button", { name: "Copy unsaved edits" }).click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /unsaved-runtime-draft/);
  await api(newer, "writeText", route, "newer-durable");
  assert.equal((await api(newer, "persistOverlayNow")).status, "persisted");
  const confirmed = page.waitForEvent("dialog").then(dialog => dialog.accept());
  await page.getByRole("button", { name: "Reopen saved workspace" }).click();
  await confirmed;
  await page.getByText("Another tab took over saving for this workspace.", { exact: false }).waitFor({ state: "hidden" });
  await page.waitForFunction(() => !!document.querySelector('iframe[title="preview"]'));
  assert.equal(await api(page, "readText", route), "newer-durable");
  await newer.close();
  report("displaced tab warns, copies editor draft, and reopens latest checkpoint");
}

async function verifyStartup() {
  const recovery = await context.newPage();
  await recovery.goto(origin + "/link-generator");
  const failedWorker = await recovery.evaluate(async () => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor(url, options) {
        if (String(url).includes("worker-thread")) throw new Error("injected worker construction failure");
        super(url, options);
      }
    };
    try { await window.__getPlaygroundApi(); return ""; }
    catch (error) { return error.message; }
    finally { window.Worker = NativeWorker; }
  });
  assert.match(failedWorker, /injected worker construction/);
  await recovery.evaluate(() => window.__getPlaygroundApi().then(() => true));
  await phpWorker(recovery).evaluate(() => {
    const nativeFetch = self.fetch;
    self.fetch = function(input, options) {
      if (/\/intl(?:-[\w-]+)?\.so(?:[?#]|$)/.test(String(input))) {
        self.fetch = nativeFetch;
        return Promise.resolve(new Response(null, { status: 503 }));
      }
      return nativeFetch.call(self, input, options);
    };
  });
  const failedPhp = await api(recovery, "getPhpPlatform").then(() => "", error => error.message);
  assert.match(failedPhp, /Intl asset returned HTTP 503/);
  assert.ok((await api(recovery, "getPhpPlatform")).extensions.includes("intl"));
  const failedNode = await recovery.evaluate(async () => {
    const NativeWorker = window.Worker;
    window.Worker = class extends NativeWorker {
      constructor() { throw new Error("injected Node worker failure"); }
    };
    try { await window.__nodeRuntime.ensureBooted(); return ""; }
    catch (error) { return error.message; }
    finally { window.Worker = NativeWorker; }
  });
  assert.ok(failedNode);
  const node = await recovery.evaluate(() => window.__nodeRuntime.spawn("node", ["--version"], { cwd: "/" }));
  assert.equal(node.exitCode, 0);
  await recovery.close();
  report("PHP worker, Intl load, and Node boot failures followed by retry", { failedWorker, failedPhp, failedNode, node: node.stdout.trim() });
}

async function verifyAutoBuild(original) {
  const second = (await records(page)).find(record => record.id !== original.id && record.name === "Independent Laravel");
  assert.ok(second, "Use the saved two-workspace profile printed by the full suite.");
  await openEditor(page);
  await page.getByRole("button", { name: "More actions", exact: true }).first().click();
  const auto = page.getByRole("switch", { name: /Auto Build/ });
  if (await auto.getAttribute("aria-checked") !== "true") await auto.click();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+p");
  await page.getByPlaceholder("Search files by name or path...").fill("resources/css/filament/admin/theme.css");
  await page.getByText("theme.css", { exact: true }).last().click();
  await page.waitForFunction(() => window.__lpEditor?.getModel()?.uri.toString().endsWith("/resources/css/filament/admin/theme.css"));
  await page.evaluate(() => {
    const node = window.__nodeRuntime;
    const original = node.runProjectOperation;
    window.autoBuildOutputForTest = "";
    window.addEventListener("lp:node-output", event => { window.autoBuildOutputForTest += event.detail.chunk; });
    node.runProjectOperation = function(operation) {
      node.runProjectOperation = original;
      return original.call(node, async () => {
        await new Promise(resolve => { window.releaseAutoBuildForTest = resolve; });
        return operation();
      });
    };
    const editor = window.__lpEditor;
    const model = editor.getModel();
    const line = model.getLineCount();
    const column = model.getLineMaxColumn(line);
    editor.executeEdits("runtime-ownership", [{
      range: new window.__lpMonaco.Range(line, column, line, column),
      text: '\n@source inline("bg-[#396aac]");\n',
    }]);
  });
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => Boolean(window.releaseAutoBuildForTest), undefined, { timeout: 45000 });
  report("Auto Build reached the held Node operation");
  await expectBlockedSwitch(page, second.name, /active Node command or build/);
  await page.evaluate(() => window.releaseAutoBuildForTest());
  await page.waitForFunction(() => /Frontend build completed successfully|Frontend build failed|Build error:/.test(window.autoBuildOutputForTest), undefined, { timeout: 240000 });
  const output = await page.evaluate(() => window.autoBuildOutputForTest);
  assert.match(output, /Frontend build completed successfully/);
  await page.waitForFunction(async () => {
    const api = await window.__getPlaygroundApi();
    const manifest = JSON.parse(await api.readText("/workspace/public/build/manifest.json"));
    const css = await api.readText("/workspace/public/build/" + manifest["resources/css/filament/admin/theme.css"].file);
    return css.includes("#396aac");
  }, undefined, { timeout: 30000 });
  report("Auto Build synchronized its Tailwind output");
  await switchProject(page, second.name, second.id);
  assert.equal(await api(page, "readText", route), "independent-source");
  report("switch blocked by Auto Build and the compiled Tailwind utility stayed in Gymie");
}

try {
  await configure(page);
  report("browser", { origin, profile, pin, version: await context.newCDPSession(page).then(s => s.send("Browser.getVersion")).then(r => r.product) });
  if (process.argv[2] === "startup-only") {
    await verifyStartup();
  } else {
    await page.goto(gymie);
    await preview(page).getByRole("heading", { name: "Dashboard", exact: true }).first().waitFor({ timeout: 360000 });
    report("pinned Gymie dashboard rendered");
    const original = (await records(page)).find(record => record.gitHubRepo?.commitSha === pin);
    assert.ok(original);
    if (process.argv[2] === "fresh-github") {
      const platform = await api(page, "getPhpPlatform");
      assert.match(platform.version, /^8\.4\./);
      assert.ok(platform.extensions.includes("intl"));
      const members = (await api(page, "sqliteQuery", "SELECT COUNT(*) AS count FROM members")).rows[0].count;
      assert.ok(Number(members) > 0);
      await preview(page).locator(".fi-sidebar").first().evaluate(sidebar => {
        if (getComputedStyle(sidebar).display !== "flex" || !window.Livewire) throw new Error("Filament styles or Livewire are unavailable.");
      });
      report("fresh pinned GitHub import has Gymie styling, Livewire, Intl, and seeded SQLite", { php: platform.version, members });
    } else if (process.argv[2] === "auto-build") {
      await verifyAutoBuild(original);
    } else if (process.argv[2] === "cancel-zip") {
      assert.ok(process.env.PLAYGROUND_IMPORT_ZIP, "Set PLAYGROUND_IMPORT_ZIP to the real pinned Gymie source archive.");
      await api(page, "writeText", route, "original-before-cancel");
      assert.equal((await api(page, "persistOverlayNow")).status, "persisted");
      const before = (await records(page)).map(record => record.id);
      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: /^Import ZIP/ }).click();
      await page.locator('input[type="file"]').setInputFiles(process.env.PLAYGROUND_IMPORT_ZIP);
      await page.getByTestId("import-and-setup-button").click();
      await page.getByTestId("cancel-setup-button").click();
      await page.getByRole("button", { name: "Cancel", exact: true }).last().click({ timeout: 90000 });
      await page.waitForFunction(id => !!document.querySelector('iframe[title="preview"]') &&
        localStorage.getItem("laravel_playground_active_project_id") === id, original.id);
      assert.equal((await api(page, "getOwnerProjectId")).projectId, original.id);
      assert.equal(await api(page, "readText", route), "original-before-cancel");
      assert.deepEqual((await records(page)).map(record => record.id), before);
      report("cancelled real ZIP import recovered saved Gymie and left project records intact");
    } else if (process.argv[2] === "tab-only") {
      await verifyDisplacedTab(original);
      await verifyStartup();
    } else {
      await api(page, "writeText", route, "gymie-source");
      await api(page, "sqliteQuery", "CREATE TABLE IF NOT EXISTS runtime_ownership (value TEXT)");
      await api(page, "sqliteQuery", "INSERT INTO runtime_ownership SELECT 'gymie-db' WHERE NOT EXISTS (SELECT 1 FROM runtime_ownership)");
      assert.equal((await api(page, "persistOverlayNow")).status, "persisted");
      const sourceUrl = await api(page, "getPreviewUrl");

      await page.getByRole("button", { name: "New", exact: true }).click();
      await page.getByRole("menuitem", { name: /^New Project/ }).click();
      await page.locator('input[type="text"]').filter({ visible: true }).last().fill("Independent Laravel");
      await page.getByRole("button", { name: "Create Project", exact: true }).click();
      await preview(page).getByRole("heading", { name: "Let's get started" }).waitFor({ timeout: 120000 });
      const second = (await records(page)).find(record => record.name === "Independent Laravel");
      assert.ok(second, JSON.stringify(await records(page)));
      await api(page, "writeText", route, "independent-source");
      assert.equal((await api(page, "persistOverlayNow")).status, "persisted");
      const secondUrl = await api(page, "getPreviewUrl");
      const getAsset = url => page.evaluate(async url => {
        const response = await fetch(url + "runtime-ownership.txt", { cache: "no-store" });
        return { status: response.status, body: await response.text() };
      }, url);
      const previous = await getAsset(sourceUrl);
      const active = await getAsset(secondUrl);
      report("old preview after separate project activation", { sourceUrl, secondUrl, previous, active });
      if (process.argv[2] === "observe") process.exitCode = previous.body === "independent-source" ? 2 : 0;
      else {
        assert.notEqual(sourceUrl, secondUrl);
        assert.equal(active.body, "independent-source");
        assert.ok(previous.status >= 400);
        assert.ok(!previous.body.includes("independent-source"));
        // Delay real Composer's archive fetch before its normal command runs.
        const worker = phpWorker(page);
        await worker.evaluate(() => {
          const nativeFetch = self.fetch;
          self.fetch = async function(input, options) {
            if (String(input).includes("/composer.zip")) {
              self.fetch = nativeFetch;
              await new Promise(resolve => { self.releaseComposerForTest = resolve; });
            }
            return nativeFetch.call(self, input, options);
          };
        });
        const composer = api(page, "runComposer", ["--version"]);
        await page.waitForFunction(async () => (await window.__getPlaygroundApi()).isPhpBusy());
        await expectBlockedSwitch(page, original.name, /active PHP command/);
        await worker.evaluate(async () => {
          const deadline = performance.now() + 10000;
          while (!self.releaseComposerForTest && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          if (!self.releaseComposerForTest) throw new Error("Composer did not reach the test barrier.");
          self.releaseComposerForTest();
        });
        assert.equal((await composer).exitCode, 0);

        await page.evaluate(() => {
          const node = window.__nodeRuntime;
          const spawn = node.spawnAndDrain;
          node.spawnAndDrain = async function (...args) {
            node.spawnAndDrain = spawn;
            await new Promise(resolve => { window.releaseNpmForTest = resolve; });
            return spawn.apply(node, args);
          };
        });
        const npm = page.evaluate(() => window.__nodeRuntime.spawn("npm", ["--version"], { cwd: "/" }));
        await page.waitForFunction(() => Boolean(window.releaseNpmForTest));
        await expectBlockedSwitch(page, original.name, /active Node command or build/);
        await page.evaluate(() => window.releaseNpmForTest());
        assert.equal((await npm).exitCode, 0);
        report("switch blocked during real Composer and npm operations");

        for (const version of ["8.4", "8.3"]) {
          const changed = await api(page, "setPhpVersion", version);
          assert.ok(changed.ok, JSON.stringify(changed));
          assert.ok((await api(page, "getPhpPlatform")).version.startsWith(version + "."));
        }
        const restart = await page.evaluate(async () => {
          const api = await window.__getPlaygroundApi();
          const url = await api.getPreviewUrl();
          const restarted = api.restartPhpWorker();
          const current = await fetch(url + "runtime-ownership.txt", { cache: "no-store" });
          await restarted;
          return { status: current.status, body: await current.text(), scope: await api.getPreviewUrl() };
        });
        assert.deepEqual(restart, { status: 200, body: "independent-source", scope: secondUrl });
        report("PHP 8.3 and 8.4 and same-session preview restart", restart);

        const recoveryOwner = await api(page, "getOwnerProjectId");
        await worker.evaluate(() => {
          const open = indexedDB.open;
          indexedDB.open = function (...args) {
            indexedDB.open = open;
            const request = open.apply(this, args);
            return new Proxy(request, {
              set(target, field, receiver) {
                if (field === "onsuccess") {
                  target.onsuccess = event => { self.releaseCheckpointForTest = () => receiver(event); };
                  return true;
                }
                return Reflect.set(target, field, receiver);
              },
              get(target, field) { return Reflect.get(target, field); },
            });
          };
        });
        const pending = api(page, "persistOverlayNow", recoveryOwner);
        await worker.evaluate(async () => {
          const deadline = performance.now() + 10000;
          while (!self.releaseCheckpointForTest && performance.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 10));
          }
          if (!self.releaseCheckpointForTest) throw new Error("Checkpoint did not reach the test barrier.");
        });
        await selectProject(page, original.name);
        assert.equal((await api(page, "getOwnerProjectId")).projectId, second.id);
        await worker.evaluate(() => self.releaseCheckpointForTest());
        const pendingResult = await pending;
        await page.waitForFunction(id => localStorage.getItem("laravel_playground_active_project_id") === id &&
          !!document.querySelector('iframe[title="preview"]') && !window.__nodeRuntime.isBusy(), original.id);
        assert.equal(await api(page, "readText", route), "gymie-source");
        await switchProject(page, second.name, second.id);
        assert.equal(await api(page, "readText", route), "independent-source");
        report("pending checkpoint and rapid successive project switches stay isolated", { pending: pendingResult.status });

        await worker.evaluate(name => {
          const put = IDBObjectStore.prototype.put;
          self.releaseSourceFaultForTest = () => { IDBObjectStore.prototype.put = put; };
          IDBObjectStore.prototype.put = function(value, key) {
            if (key === "named-v1:" + name) throw new DOMException("Injected source quota failure", "QuotaExceededError");
            return put.call(this, value, key);
          };
        }, second.snapshotName);
        await expectBlockedSwitch(page, original.name, /storage|quota/i);
        await worker.evaluate(() => self.releaseSourceFaultForTest());
        assert.equal((await api(page, "getOwnerProjectId")).projectId, second.id);
        assert.equal(await api(page, "readText", route), "independent-source");
        report("source checkpoint failure aborts switch before rebinding PHP");

        const failedSnapshot = original.snapshotName;
        await worker.evaluate(name => {
          const original = IDBObjectStore.prototype.get;
          let matches = 0;
          IDBObjectStore.prototype.get = function (key) {
            if (this.transaction.mode === "readonly" && key === "named-v1:" + name && ++matches === 2) {
              IDBObjectStore.prototype.get = original;
              throw new Error("Injected target checkpoint read failure");
            }
            return original.call(this, key);
          };
        }, failedSnapshot);
        await selectProject(page, original.name);
        await page.getByText("Injected target checkpoint read failure", { exact: false }).first().waitFor({ timeout: 60000 });
        assert.equal(await page.evaluate(() => localStorage.getItem("laravel_playground_active_project_id")), second.id);
        await page.getByRole("button", { name: "Return to previous project" }).click();
        await page.waitForFunction(async () => Boolean(document.querySelector('iframe[title="preview"]')) &&
          (await (await window.__getPlaygroundApi()).getOwnerProjectId()).projectId ===
          localStorage.getItem("laravel_playground_active_project_id"), undefined, { timeout: 60000 });
        assert.equal(await api(page, "readText", route), "independent-source");
        report("failed target restore keeps selection and returns to the source project");

        await switchProject(page, original.name, original.id);
        assert.equal(await api(page, "readText", route), "gymie-source");
        assert.equal((await api(page, "sqliteQuery", "SELECT value FROM runtime_ownership")).rows[0].value, "gymie-db");
        report("separate workspace source and database after switch");
        await verifyDisplacedTab(original);
        await verifyStartup();
      }
    }
  }
} catch (error) {
  report("failed", { message: error.message, body: (await page.locator("body").innerText().catch(() => "")).slice(0, 1800) });
  process.exitCode = 1;
} finally {
  await context.close();
}
