import assert from "node:assert/strict";
import { cp, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";

const origin = process.env.PLAYGROUND_ORIGIN ?? "http://localhost:5173";
const sourceProfile = process.env.PLAYGROUND_CACHED_PROFILE;
const prepared = process.argv[2] === "prepared";
const folder = await mkdtemp(join(tmpdir(), "lp-snapshot-integrity-"));
if (sourceProfile) await cp(sourceProfile, folder, {
  recursive: true,
  filter: path => !/[/]Singleton[^/]*$/.test(path),
});
const context = await chromium.launchPersistentContext(folder, { channel: "chrome", headless: true, viewport: { width: 1600, height: 1000 } });
const page = context.pages()[0];
const workerTrace = [];
await page.exposeBinding("recordSnapshotTrace", (_, entry) => {
  workerTrace.push(entry);
  if (workerTrace.length > 30) workerTrace.shift();
});
await page.addInitScript(() => {
  if (window.top === window) window.addEventListener("lp:log", event => {
    if (/snapshot|checkpoint|restor|overlay|runtime|transition/i.test(event.detail?.message ?? "")) {
      void window.recordSnapshotTrace({ message: event.detail.message, level: event.detail.level });
    }
  });
});
const pin = "41901d0aa47dc9fb66558a131e612ff86b0ce177";
const launchUrl = `${origin}/?repo=lubusIN%2Fgymie&ref=${pin}&view=preview`;
const marker = "/workspace/snapshot-integrity.txt";
const projectRecords = tab => tab.evaluate(() => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]"));
const say = (scenario, evidence = {}) => console.log(JSON.stringify({ scenario, ...evidence }));
const dashboard = tab => tab.frameLocator('iframe[title="preview"]').getByRole("heading", { name: "Dashboard", exact: true }).first();
const keys = tab => tab.evaluate(() => new Promise((resolve, reject) => {
  const open = indexedDB.open("laravel-playground", 1);
  open.onupgradeneeded = () => open.result.createObjectStore("snapshots");
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const db = open.result;
    const gets = db.transaction("snapshots").objectStore("snapshots").getAllKeys();
    gets.onsuccess = () => { resolve(gets.result); db.close(); };
    gets.onerror = () => { reject(gets.error); db.close(); };
  };
}));
const digest = (tab, name) => tab.evaluate(async name => {
  const api = await window.__getPlaygroundApi();
  const bytes = await api.exportSnapshot(name);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), n => n.toString(16).padStart(2, "0")).join("");
}, name);
async function armWorkerFault(tab, method, key, skip = 0) {
  const worker = tab.workers().find(worker => /worker-thread/.test(worker.url()));
  assert.ok(worker, `PHP profiling worker not found: ${tab.workers().map(worker => worker.url())}`);
  await worker.evaluate(({ method, key, skip }) => {
    const original = IDBObjectStore.prototype[method];
    IDBObjectStore.prototype[method] = function (...args) {
      if (this.name === "snapshots" && args[method === "put" ? 1 : 0] === key && skip-- === 0) {
        IDBObjectStore.prototype[method] = original;
        throw new DOMException("Injected snapshot-write failure", "QuotaExceededError");
      }
      return original.apply(this, args);
    };
  }, { method, key, skip });
}
async function setupTab(tab) {
  tab.setDefaultTimeout(25000);
  await tab.addInitScript(() => {
    if (window.top !== window) return;
    const keepNetworkingDisabled = () => {
      const buttons = document.querySelectorAll('[data-testid="network-permission-modal"] button');
      const deny = [...buttons].find(button => /^(Keep Disabled|Keep Blocked)$/.test(button.textContent.trim()));
      if (deny && !deny.disabled) deny.click();
    };
    new MutationObserver(keepNetworkingDisabled).observe(document, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"],
    });
  });
  await tab.addLocatorHandler(tab.getByText("Service Worker Updated", { exact: true }), async () => {
    await tab.getByRole("button", { name: /Later|Dismiss|Close/ }).first().click();
  });
}
async function runtime(tab, action, args) {
  return tab.evaluate(async ([action, args]) => {
    const api = await window.__getPlaygroundApi();
    return api[action](...args);
  }, [action, args ?? []]);
}
async function edit(tab, value) {
  await runtime(tab, "writeText", [marker, value]);
  const changed = await runtime(tab, "sqliteQuery", ["UPDATE snapshot_integrity_probe SET value='" + value + "'"]);
  assert.ok(changed.ok, JSON.stringify(changed));
}
async function read(tab, value) {
  assert.equal(await runtime(tab, "readText", [marker]), value);
  const query = await runtime(tab, "sqliteQuery", ["SELECT value FROM snapshot_integrity_probe"]);
  assert.equal(query.rows?.[0]?.value, value, JSON.stringify(query));
}
async function jump(tab, name, id) {
  await tab.getByTitle("Project options & recent projects", { exact: true }).click();
  await tab.getByRole("menuitem", { name, exact: true }).click();
  await tab.waitForFunction(id => JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]")
    .some(record => record.id === id) && Object.entries(localStorage).some(([key, value]) => key.includes("active_project") && value === id), id);
  await tab.waitForFunction(() => Boolean(document.querySelector('iframe[title="preview"]')), undefined, { timeout: 90000 });
  assert.equal((await runtime(tab, "getOwnerProjectId")).projectId, id);
}
try {
  await setupTab(page);
  say("browser", { chrome: await context.newCDPSession(page).then(session => session.send("Browser.getVersion")).then(v => v.product), origin, profile: folder, sourceProfile });
  if (prepared) {
    const start = async () => {
      await page.goto(origin + "/prebuilt-workspace.html");
      await page.getByRole("button", { name: "Restore prepared workspace" }).waitFor();
    };
    await start();
    const preparedId = "gh-lubusin-gymie-" + pin.slice(0, 10);
    // Connect and arm the worker before the UI can send the archive.
    await page.evaluate(async () => { await window.__getPlaygroundApi(); });
    await armWorkerFault(page, "put", "named-v1:proj-vendor-" + preparedId);
    await page.getByRole("button", { name: "Restore prepared workspace" }).click();
    await page.getByText(/Injected snapshot-write failure/).waitFor({ timeout: 90000 });
    assert.equal((await runtime(page, "getOwnerProjectId")).projectId, "");
    let found = (await keys(page)).filter(key => /^(overlay-v1$|named-v1:|checkpoint-)/.test(key));
    assert.deepEqual(found, []);
    assert.deepEqual(await projectRecords(page), []);
    say("prebuilt archive transaction rollback", { partialKeys: found, records: 0 });

    await start();
    await page.evaluate(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "laravel_playground_projects_meta_v1") throw new Error("Injected project record write failure");
        return original.call(this, key, value);
      };
    });
    await page.getByRole("button", { name: "Restore prepared workspace" }).click();
    await page.getByText(/Injected project record write failure/).waitFor({ timeout: 90000 });
    found = await keys(page);
    assert.deepEqual(await projectRecords(page), []);
    assert.ok(found.includes("overlay-v1"));
    assert.ok(found.includes("named-v1:proj-snap-" + preparedId));
    assert.ok(found.includes("named-v1:proj-vendor-" + preparedId));
    assert.ok(found.includes("checkpoint-record:" + preparedId));
    say("prebuilt metadata interruption after atomic write", { durable: found });

    await page.goto(launchUrl);
    await dashboard(page).waitFor({ timeout: 90000 });
    assert.equal((await projectRecords(page)).length, 1);
    assert.equal((await projectRecords(page))[0].id, preparedId);
    assert.ok(!(await keys(page)).includes("checkpoint-record:" + preparedId));
    const integrity = await runtime(page, "sqliteQuery", ["PRAGMA quick_check"]);
    assert.ok(integrity.ok && integrity.kind === "rows");
    assert.deepEqual(integrity.rows, [{ quick_check: "ok" }]);
    assert.equal((await runtime(page, "persistOverlayNow")).status, "persisted");
    const vendorFile = "/workspace/vendor/snapshot-integrity-probe.txt";
    const vendorSnapshot = "proj-vendor-" + preparedId;
    const beforeVendor = await digest(page, vendorSnapshot);
    const cliEdit = await runtime(page, "runPhp", [["-r", "file_put_contents('./vendor/snapshot-integrity-probe.txt', 'PHP write');"]]);
    assert.equal(cliEdit.exitCode, 0, cliEdit.stderr);
    assert.equal((await runtime(page, "persistOverlayNow")).status, "persisted");
    assert.notEqual(await digest(page, vendorSnapshot), beforeVendor);
    await runtime(page, "restartPhpWorker");
    assert.equal(await runtime(page, "readText", [vendorFile]), "PHP write");
    const artisanEdit = await runtime(page, "runArtisan", [["tinker", "--execute=file_put_contents('./vendor/snapshot-integrity-probe.txt', 'Artisan write');"]]);
    assert.equal(artisanEdit.exitCode, 0, artisanEdit.stderr);
    assert.equal((await runtime(page, "persistOverlayNow")).status, "persisted");
    await runtime(page, "restartPhpWorker");
    assert.equal(await runtime(page, "readText", [vendorFile]), "Artisan write");
    say("PHP CLI and Artisan vendor writes persisted across restart");
    await runtime(page, "beginProjectTransition");
    const source = await digest(page, "proj-snap-" + preparedId);
    await start();
    await page.getByRole("button", { name: "Restore prepared workspace" }).click();
    await page.getByText(/A saved workspace is available/).waitFor();
    assert.equal(await digest(page, "proj-snap-" + preparedId), source);
    await assert.rejects(runtime(page, "setCurrentProject", [
      preparedId, "proj-snap-" + preparedId, "fresh-import-collision", true,
    ]), /already exists/);
    assert.equal(await digest(page, "proj-snap-" + preparedId), source);
    say("prebuilt recovered by normal launcher and existing checkpoint retained", { source });
  } else {
    await page.goto(launchUrl);
    await Promise.race([
      dashboard(page).waitFor({ timeout: 360000 }),
      page.getByText("Setup encountered an error.", { exact: true }).waitFor({ timeout: 360000 }).then(async () => {
        throw new Error((await page.locator("body").innerText()).slice(0, 1200));
      }),
    ]);
    const records = await projectRecords(page);
    const original = records.find(record => record.gitHubRepo?.commitSha === pin);
    assert.ok(original, JSON.stringify(records));
    const owner = await runtime(page, "getOwnerProjectId");
    assert.equal(owner.projectId, original.id);
    const sourceVendor = "proj-vendor-" + original.id;
    const preview = page.frameLocator('iframe[title="preview"]');
    await preview.getByRole("link", { name: "Members", exact: true }).first().click();
    await preview.getByRole("heading", { name: "Members", exact: true }).first().waitFor();
    const update = page.waitForResponse(response => response.request().method() === "POST" && /\/livewire[^/]*\/update/.test(response.url()));
    await preview.getByPlaceholder("Search", { exact: true }).last().fill("Snapshot integrity");
    assert.equal((await update).status(), 200);
    say("real Gymie loaded with Livewire", { project: original.id, pin });

    assert.ok((await runtime(page, "sqliteQuery", ["CREATE TABLE IF NOT EXISTS snapshot_integrity_probe(value TEXT)"])).ok);
    assert.ok((await runtime(page, "sqliteQuery", ["INSERT INTO snapshot_integrity_probe SELECT 'snapshot' WHERE NOT EXISTS (SELECT 1 FROM snapshot_integrity_probe)"])).ok);
    await edit(page, "snapshot");
    await runtime(page, "saveSnapshot", ["integrity-manual", { manual: true }]);
    const backup = await digest(page, "integrity-manual");
    await edit(page, "after-manual");
    assert.equal((await runtime(page, "persistOverlayNow", [owner])).status, "persisted");
    assert.equal(await digest(page, "integrity-manual"), backup);
    await armWorkerFault(page, "put", "named-v1:integrity-failed");
    await assert.rejects(runtime(page, "saveSnapshot", ["integrity-failed", { manual: true }]), /storage|quota/i);
    await edit(page, "after-failure");
    assert.equal((await runtime(page, "persistOverlayNow", [owner])).status, "persisted");
    assert.ok(!(await keys(page)).includes("named-v1:integrity-failed"));
    assert.equal(await digest(page, "integrity-manual"), backup);
    say("manual capture and failed write keep autosave ownership", { backup, active: original.snapshotName });

    await armWorkerFault(page, "delete", "named-v1:integrity-manual");
    await assert.rejects(runtime(page, "renameSnapshot", ["integrity-manual", "integrity-renamed"]), /Injected/);
    assert.equal(await digest(page, "integrity-manual"), backup);
    assert.ok(!(await keys(page)).includes("named-v1:integrity-renamed"));
    await runtime(page, "renameSnapshot", ["integrity-manual", "integrity-renamed"]);
    await assert.rejects(runtime(page, "loadSnapshot", ["wrong-checkpoint"]), /not found/i);
    await read(page, "after-failure");
    await armWorkerFault(page, "put", "named-v1:" + original.snapshotName, 1);
    await assert.rejects(runtime(page, "loadSnapshot", ["integrity-renamed"]), /Injected/);
    await read(page, "after-failure");
    assert.equal((await runtime(page, "getOwnerProjectId")).sessionId, owner.sessionId);
    await runtime(page, "loadSnapshot", ["integrity-renamed"]);
    await read(page, "snapshot");
    await edit(page, "live-source");
    assert.equal((await runtime(page, "persistOverlayNow", [owner])).status, "persisted");
    assert.equal(await digest(page, "integrity-renamed"), backup);
    say("manual rename rolls back mid-transaction and restore keeps original writer", { backup });

    const openEditor = page.getByRole("button", { name: "Open Code Editor", exact: true });
    if (await openEditor.isVisible()) await openEditor.click();
    const menu = () => page.getByTitle("Project options & recent projects", { exact: true }).click();
    await menu();
    await page.getByRole("menuitem", { name: /^Duplicate/ }).click();
    await page.getByRole("button", { name: "Duplicate Project", exact: true }).click();
    await page.getByRole("heading", { name: "Project duplicated successfully" }).waitFor();
    const copy = (await projectRecords(page)).find(record => record.id !== original.id);
    assert.ok(copy && copy.id !== copy.snapshotName);
    assert.equal(await digest(page, "proj-vendor-" + copy.id), await digest(page, sourceVendor));
    assert.equal((await runtime(page, "getOwnerProjectId")).projectId, original.id);
    await page.getByRole("button", { name: "Stay Here", exact: true }).click();
    await jump(page, copy.name, copy.id);
    await read(page, "live-source");
    await edit(page, "copy-edit");
    assert.equal((await runtime(page, "persistOverlayNow")).status, "persisted");
    const inactiveCopyId = "snapshot-test-" + Date.now();
    const inactiveCopy = { ...copy, id: inactiveCopyId, name: "Inactive copy", snapshotName: "proj-snap-" + inactiveCopyId };
    const change = { id: inactiveCopyId, kind: "add", record: inactiveCopy };
    const source = { projectId: original.id, snapshotName: original.snapshotName };
    await armWorkerFault(page, "put", "named-v1:proj-vendor-" + inactiveCopyId);
    await assert.rejects(runtime(page, "duplicateProjectCheckpoint", [source, change]), /Injected/);
    assert.ok(!(await keys(page)).includes("named-v1:" + inactiveCopy.snapshotName));
    assert.ok(!(await keys(page)).includes("checkpoint-record:" + inactiveCopyId));
    await assert.rejects(runtime(page, "duplicateProjectCheckpoint", [{ ...source, snapshotName: "missing" }, change]), /no usable checkpoint/);
    await runtime(page, "duplicateProjectCheckpoint", [source, change]);
    assert.equal(await digest(page, inactiveCopy.snapshotName), await digest(page, original.snapshotName));
    assert.equal(await digest(page, "proj-vendor-" + inactiveCopyId), await digest(page, sourceVendor));
    await jump(page, original.name, original.id);
    await read(page, "live-source");
    say("inactive copy and injected vendor write rollback", { source: original.id, copy: inactiveCopyId });
    say("active UI duplicate, split vendor, bidirectional source and SQLite switching", { original: original.id, copy: copy.id });

    const second = await context.newPage();
    await setupTab(second);
    await second.goto(launchUrl);
    await dashboard(second).waitFor({ timeout: 90000 });
    await read(second, "live-source");
    await edit(second, "new-writer");
    assert.equal((await runtime(second, "persistOverlayNow")).status, "persisted");
    await edit(page, "stale-writer");
    const stale = await runtime(page, "persistOverlayNow");
    assert.equal(stale.status, "failed", JSON.stringify(stale));
    await second.reload();
    await dashboard(second).waitFor({ timeout: 90000 });
    await read(second, "new-writer");
    await second.close();
    say("older tab cannot overwrite newer checkpoint", { error: stale.error });

    await jump(page, copy.name, copy.id);
    await read(page, "copy-edit");
    assert.equal((await runtime(page, "persistOverlayNow")).status, "persisted");
    await runtime(page, "beginProjectTransition");
    const duringTransition = await runtime(page, "request", [{ url: origin + "/dashboard", method: "GET" }]);
    assert.equal(duringTransition.httpStatusCode, 409);
    const copySha = await digest(page, copy.snapshotName);
    await armWorkerFault(page, "delete", "named-v1:proj-vendor-" + copy.id);
    await assert.rejects(runtime(page, "deleteProjectCheckpoints", [copy.id, [copy.snapshotName]]), /Injected/);
    assert.equal(await digest(page, copy.snapshotName), copySha);
    assert.ok((await projectRecords(page)).some(record => record.id === copy.id));
    await menu();
    await page.getByRole("menuitem", { name: /^Delete/ }).click();
    await page.getByRole("button", { name: "Delete Project", exact: true }).click();
    await page.waitForFunction(id => !JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") || "[]").some(record => record.id === id), copy.id);
    await page.waitForFunction(() => Boolean(document.querySelector('iframe[title="preview"]')), undefined, { timeout: 90000 });
    await read(page, "new-writer");
    assert.equal((await runtime(page, "getOwnerProjectId")).projectId, original.id);
    const after = await keys(page);
    assert.ok(!after.includes("named-v1:" + copy.snapshotName));
    assert.ok(!after.includes("named-v1:proj-vendor-" + copy.id));
    say("deletion preserves source workspace and activates verified owner", { remaining: original.id });
  }
} catch (error) {
  say("failed", {
    url: page.url(),
    summary: (await page.locator("body").innerText().catch(() => "")).slice(0, 2500),
    preview: await page.locator('iframe[title="preview"]').getAttribute("src", { timeout: 500 }).catch(() => null),
    workerTrace,
    projectRecords: await projectRecords(page).catch(() => []),
  });
  throw error;
} finally {
  await context.close();
}
