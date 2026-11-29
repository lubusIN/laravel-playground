import { randomBytes } from "node:crypto";
import { readFile as readFixture } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import type { PlaygroundApi } from "../src/php/client";

declare global {
  interface Window {
    __getPlaygroundApi(): Promise<PlaygroundApi>;
  }
}

test.skip(!process.env.E2E, "Set E2E=1 to run against the real PHP-WASM runtime.");

async function waitForPreview(page: Page) {
  const preview = page.frameLocator('iframe[title="preview"]');
  await expect(preview.getByRole("heading", { name: "Let's get started" }))
    .toBeVisible({ timeout: 30_000 });
}

async function openEditor(page: Page) {
  const switchToEditor = page.getByTitle("Switch to Editor");
  if (await switchToEditor.isVisible()) await switchToEditor.click();
  await expect(page.locator(".monaco-editor").first()).toBeVisible();
}

async function readFile(page: Page, path: string): Promise<string> {
  return page.evaluate(async (file) => {
    const api = await window.__getPlaygroundApi();
    return api.readText(`/workspace/${file}`);
  }, path);
}

async function expectCheckpoint(page: Page, path: string, text: string) {
  await expect.poll(async () => {
    const zips = await page.evaluate(async () => {
      const activeId = localStorage.getItem("laravel_playground_active_project_id");
      if (!activeId) return [];
      const projects: Array<{ id: string; snapshotName?: string }> =
        JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") ?? "[]");
      const snapshot = projects.find((project) => project.id === activeId)?.snapshotName;
      if (!snapshot) return [];

      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("laravel-playground", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const store = db.transaction("snapshots").objectStore("snapshots");
        return await Promise.all(["overlay-v1", `named-v1:${snapshot}`].map(
          (key) => new Promise<number[] | null>((resolve, reject) => {
            const request = store.get(key);
            request.onsuccess = () => {
              const zip = request.result?.zip;
              resolve(zip instanceof ArrayBuffer ? Array.from(new Uint8Array(zip)) : null);
            };
            request.onerror = () => reject(request.error);
          }),
        ));
      } finally {
        db.close();
      }
    });
    return zips.map((zip) => {
      const entry = zip && unzipSync(Uint8Array.from(zip))[path];
      return entry ? strFromU8(entry) : null;
    });
  }, { message: `Both IndexedDB checkpoints must contain ${path}`, timeout: 7_000 })
    .toEqual([text, text]);
}

async function editFile(page: Page, path: string, marker: string) {
  const before = await readFile(page, path);
  const editor = page.locator(".monaco-editor textarea").first();
  await editor.focus();
  await page.keyboard.press("Control+Home");
  await page.keyboard.press("End");
  await page.keyboard.insertText(marker);
  await page.keyboard.press("Control+s");
  const lineEnd = before.indexOf("\n");
  const expected = before.slice(0, lineEnd) + marker + before.slice(lineEnd);
  await expect.poll(() => readFile(page, path)).toBe(expected);
  return expected;
}

for (const phpVersion of ["8.3", "8.4"]) {
  test(`saves to both checkpoints before and after reopening on PHP ${phpVersion}`, async ({ page }) => {
    test.skip(process.env.PLAYGROUND_E2E_DEDICATED === "1", "New Project is a standard deployment flow.");
    test.setTimeout(120_000);
    await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async (modal) => {
      await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
    });
    await page.goto("/");
    await page.getByText("New Project", { exact: true }).click();
    await page.locator('select').filter({ has: page.locator('option[value="8.4"]') }).selectOption(phpVersion);
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await waitForPreview(page);
    expect(await page.evaluate(async () => (await (await window.__getPlaygroundApi()).getPhpPlatform()).version))
      .toMatch(new RegExp(`^${phpVersion.replace(".", "[.]")}[.]`));
    await openEditor(page);
    const first = await editFile(page, "routes/web.php", " /* first durable edit */");
    await expectCheckpoint(page, "routes/web.php", first);
    if (phpVersion === "8.4") {
      const dependencySave = await page.evaluate(async () => {
        const api = await window.__getPlaygroundApi();
        const owner = await api.getOwnerProjectId?.();
        if (!owner || !api.saveProjectDependencies) throw new Error("Dependency checkpoint API unavailable");
        await api.writeText("/workspace/vendor/stabilization-fixture.txt", "PHP 8.4 fixture", owner);
        return api.saveProjectDependencies(owner.projectId);
      });
      expect(dependencySave.ok).toBe(true);
    }

    await page.reload();
    await waitForPreview(page);
    expect(await readFile(page, "routes/web.php")).toBe(first);
    if (phpVersion === "8.4") {
      expect(await readFile(page, "vendor/stabilization-fixture.txt")).toBe("PHP 8.4 fixture");
    }
    await openEditor(page);
    const routes = page.getByTitle("/workspace/routes", { exact: true });
    if (await routes.getAttribute("aria-expanded") === "false") await routes.click();
    await page.getByTitle("/workspace/routes/console.php", { exact: true }).click();
    await expect(page.locator(".monaco-editor .view-lines")).toContainText("Inspiring");
    const second = await editFile(page, "routes/console.php", " /* second durable edit */");
    await expectCheckpoint(page, "routes/console.php", second);

    await page.reload();
    await waitForPreview(page);
    expect(await readFile(page, "routes/web.php")).toBe(first);
    expect(await readFile(page, "routes/console.php")).toBe(second);
    await expectCheckpoint(page, "routes/web.php", first);
    await expectCheckpoint(page, "routes/console.php", second);

    if (phpVersion === "8.3") {
      const result = await page.evaluate(async () => {
        const api = await window.__getPlaygroundApi();
        await api.beginProjectTransition?.();
        return api.persistOverlayNow();
      });
      expect(result).toEqual({ status: "skipped", reason: "transition" });
      await expectCheckpoint(page, "routes/console.php", second);

      await page.evaluate(async () => {
        const api = await window.__getPlaygroundApi();
        const owner = await api.getOwnerProjectId?.();
        const records = JSON.parse(localStorage.getItem("laravel_playground_projects_meta_v1") ?? "[]");
        const checkpoint = records.find((record: { id: string }) => record.id === owner?.projectId)?.snapshotName;
        if (!checkpoint) throw new Error("Missing fixture checkpoint");
        const denied = await api.deleteSnapshot(checkpoint).then(() => false, error => /belongs to a project/.test(String(error)));
        if (!denied) throw new Error("The manual snapshot API must protect the project checkpoint");

        // Simulate storage loss below the application API.
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const open = indexedDB.open("laravel-playground", 1);
          open.onsuccess = () => resolve(open.result);
          open.onerror = () => reject(open.error);
        });
        try {
          await new Promise<void>((resolve, reject) => {
            const transaction = db.transaction("snapshots", "readwrite");
            transaction.oncomplete = () => resolve();
            transaction.onabort = () => reject(transaction.error);
            transaction.objectStore("snapshots").delete(`named-v1:${checkpoint}`);
          });
        } finally {
          db.close();
        }
      });
      await page.reload();
      await expect(page.getByText(/Saved workspace checkpoint.*is missing or invalid/).first()).toBeVisible();
      expect(await page.evaluate(async () => (await window.__getPlaygroundApi()).persistOverlayNow()))
        .toEqual({ status: "skipped", reason: "transition" });
    }
  });
}

test("restores a combined cached GitHub checkpoint and durably saves edits", async ({ context, page }) => {
  test.setTimeout(90_000);
  const sha = "1111111111111111111111111111111111111111";
  const workspace = unzipSync(await readFixture(new URL("../public/rootfs.zip", import.meta.url)));
  workspace[".env"] = strToU8([
    "APP_NAME=Laravel",
    "APP_ENV=local",
    `APP_KEY=base64:${randomBytes(32).toString("base64")}`,
    "DB_CONNECTION=sqlite",
    "SESSION_DRIVER=file",
    "CACHE_STORE=file",
    "QUEUE_CONNECTION=sync",
    "",
  ].join("\n"));
  const checkpointZip = zipSync(workspace, { level: 1 });
  await context.route("**/__cached_checkpoint_fixture__.zip", (route) =>
    route.fulfill({ contentType: "application/zip", body: Buffer.from(checkpointZip) }));
  await context.route((url) => url.hostname === "api.github.com" &&
    url.pathname.startsWith("/repos/fixture/laravel"), async (route) => {
    const path = new URL(route.request().url()).pathname;
    const cors = { "Access-Control-Allow-Origin": "*" };
    if (path === "/repos/fixture/laravel") {
      return route.fulfill({ json: { default_branch: "main" }, headers: cors });
    }
    if (path.startsWith("/repos/fixture/laravel/commits/")) {
      return route.fulfill({ json: { sha }, headers: cors });
    }
    return route.fulfill({ status: 404, headers: cors });
  });
  await context.route("https://raw.githubusercontent.com/fixture/laravel/**", (route) =>
    route.fulfill({ status: 404, headers: { "Access-Control-Allow-Origin": "*" } }));
  await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async (modal) => {
    await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
  });

  await page.goto("/rootfs-sample.json");
  await page.evaluate(async (sha) => {
    const id = "gh-fixture-laravel-1111111111";
    const snapshotName = `proj-snap-${id}`;
    const record = {
      id,
      name: "Cached Laravel fixture",
      snapshotName,
      lastOpenedAt: Date.now(),
      createdAt: Date.now(),
      projectType: "github",
      environment: { laravelVersion: "12.x", phpVersion: "8.3", database: "sqlite" },
      gitHubRepo: { owner: "fixture", repo: "laravel", ref: sha, commitSha: sha },
    };
    const zip = await (await fetch("/__cached_checkpoint_fixture__.zip")).arrayBuffer();
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("laravel-playground", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("snapshots");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("snapshots", "readwrite");
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        tx.objectStore("snapshots").put({
          version: 1, name: snapshotName, zip, updatedAt: new Date().toISOString(),
        }, `named-v1:${snapshotName}`);
      });
    } finally {
      db.close();
    }
    localStorage.setItem("laravel_playground_projects_meta_v1", JSON.stringify([record]));
  }, sha);

  const launch = process.env.PLAYGROUND_E2E_DEDICATED === "1" ? "/" : `/?repo=fixture/laravel&ref=${sha}`;
  await page.goto(launch);
  await waitForPreview(page);
  const frame = page.frames().find((candidate) => new URL(candidate.url()).pathname.startsWith("/preview/"));
  if (!frame) throw new Error("Missing Laravel frame");
  expect(await frame.evaluate(() => self.origin)).toBe("null");
  const direct = await context.newPage();
  const documentResponse = await direct.goto(frame.url());
  expect(documentResponse?.headers()["content-security-policy"]).toMatch(/sandbox allow-scripts/);
  expect(await direct.evaluate(() => self.origin)).toBe("null");
  await direct.close();
  await openEditor(page);
  const change = await editFile(page, "routes/web.php", " /* cached launcher edit */");
  await expectCheckpoint(page, "routes/web.php", change);
  await page.reload();
  await waitForPreview(page);
  expect(await readFile(page, "routes/web.php")).toBe(change);
});

test("keeps both workspaces isolated through a UI project switch", async ({ page }) => {
  test.skip(process.env.PLAYGROUND_E2E_DEDICATED === "1", "Project switching is a standard deployment flow.");
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async (modal) => {
    await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
  });

  async function createProject(name: string) {
    await page.getByPlaceholder("My Laravel Project").fill(name);
    await page.getByRole("button", { name: "Create Project", exact: true }).click();
    await waitForPreview(page);
    await openEditor(page);
    await expect(page.getByTitle("Project options & recent projects")).toHaveText(name);
  }

  const firstProject = "Checkpoint Alpha";
  const secondProject = "Checkpoint Beta";
  await page.goto("/");
  await page.getByText("New Project", { exact: true }).click();
  await createProject(firstProject);
  const alpha = await editFile(page, "routes/web.php", " /* alpha workspace */");
  await expectCheckpoint(page, "routes/web.php", alpha);

  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: /^New Project/ }).click();
  await createProject(secondProject);
  expect(await readFile(page, "routes/web.php")).not.toContain("alpha workspace");
  const beta = await editFile(page, "routes/web.php", " /* beta workspace */");
  await expectCheckpoint(page, "routes/web.php", beta);

  const terminalToggle = page.getByTitle("Artisan & PHP Terminal", { exact: true }).first();
  const openTerminal = () => terminalToggle.evaluate(button => (button as HTMLElement).click());
  await openTerminal();
  const terminal = page.locator('input[placeholder][class*="font-mono"][class*="focus:ring-0"]').filter({ visible: true }).first();
  await terminal.fill('node -e "console.log(692503); setInterval(() => {}, 250)"');
  await terminal.press("Enter");
  await expect(page.getByText("692503", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Close terminal", exact: true }).click();

  const project = page.getByTitle("Project options & recent projects");
  await project.click();
  const blocked = page.waitForEvent("dialog").then(async dialog => {
    const message = dialog.message();
    await dialog.accept();
    return message;
  });
  await page.getByRole("menuitem", { name: firstProject }).click();
  expect(await blocked).toContain("active Node command or build");
  await expect(project).toHaveText(secondProject);

  await openTerminal();
  await page.keyboard.press("Control+c");
  await expect(page.getByText("^C [cancelling Node command]", { exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const runtime = (window as any).__lpNodeRuntime;
    const release = runtime.reserveProjectSwitch();
    if (!release) return false;
    release();
    return true;
  })).toBe(true);
  await page.getByRole("button", { name: "Close terminal", exact: true }).click();

  for (const [name, contents] of [[firstProject, alpha], [secondProject, beta]]) {
    await project.click();
    await page.getByRole("menuitem", { name }).click();
    await expect(project).toHaveText(name);
    await waitForPreview(page);
    expect(await readFile(page, "routes/web.php")).toBe(contents);
  }
});
