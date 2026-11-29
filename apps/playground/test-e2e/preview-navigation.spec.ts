import { expect, test, type Response } from "@playwright/test";
import type { PlaygroundApi } from "../src/php/client";

declare global {
  interface Window {
    __getPlaygroundApi(): Promise<PlaygroundApi>;
  }
}

test.skip(!process.env.E2E || process.env.PLAYGROUND_E2E_DEDICATED === "1", "Requires the standard PHP-WASM preview.");

test("commits toolbar navigation only on Enter and keeps the standard preview sandboxed", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async (modal) => {
    await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
  });
  await page.goto("/");
  await page.getByText("New Project", { exact: true }).click();
  await page.getByRole("button", { name: "Create Project", exact: true }).click();
  const frame = page.locator('iframe[title="preview"]');
  await expect(frame.contentFrame().getByRole("heading", { name: "Let's get started" })).toBeVisible({ timeout: 30_000 });
  const initialSource = await frame.getAttribute("src");
  const address = page.getByTitle("Preview path (Press Enter to navigate)").first();

  const healthUrl = /\/preview\/[^/]+\/up$/;
  const isHealthPage = (response: Response) =>
    response.request().isNavigationRequest() && healthUrl.test(response.url());
  let healthRequests = 0;
  page.on("request", (request) => {
    if (request.isNavigationRequest() && healthUrl.test(request.url())) healthRequests++;
  });

  await address.fill("/up");
  await expect(frame).toHaveAttribute("src", initialSource!);
  expect(healthRequests).toBe(0);

  const navigation = page.waitForResponse(isHealthPage);
  await address.press("Enter");
  const response = await navigation;
  expect(response.status()).toBe(200);
  expect(response.headers()["content-security-policy"]).toMatch(/sandbox [^;]*allow-scripts/);
  expect(response.headers()["content-security-policy"]).not.toContain("allow-same-origin");
  expect(healthRequests).toBe(1);

  // Shell tools can read a scoped resource without sending their own assets to PHP.
  const delivery = await page.evaluate(async (source) => {
    if (!source) throw new Error("Preview source unavailable");
    const preview = await fetch(source, { cache: "no-store" });
    const shell = await fetch("/rootfs-sample.json", { cache: "no-store" });
    return {
      preview: preview.headers.get("x-laravel-playground-sw"),
      shell: shell.headers.get("x-laravel-playground-sw"),
      shellStatus: shell.status,
      shellType: shell.headers.get("content-type"),
    };
  }, await frame.getAttribute("src"));
  expect(delivery).toEqual({
    preview: "1",
    shell: null,
    shellStatus: 200,
    shellType: expect.stringContaining("application/json"),
  });

  const refresh = page.waitForResponse(isHealthPage);
  await page.getByTitle("Reload preview", { exact: true }).first().click();
  expect((await refresh).status()).toBe(200);
  expect(healthRequests).toBe(2);
});

test("keeps a file session across in-place recovery without storing it in the checkpoint", async ({ page }) => {
  test.setTimeout(90_000);
  await page.addLocatorHandler(page.getByTestId("network-permission-modal"), async (modal) => {
    await modal.getByRole("button", { name: /Keep (Disabled|Blocked)/ }).click();
  });
  await page.goto("/");
  await page.getByText("New Project", { exact: true }).click();
  await page.getByRole("button", { name: "Create Project", exact: true }).click();
  const welcome = page.frameLocator('iframe[title="preview"]').getByRole("heading", { name: "Let's get started" });
  await expect(welcome).toBeVisible({ timeout: 30_000 });

  const worker = page.workers().find(worker => worker.url().includes("worker-thread"));
  if (!worker) throw new Error("PHP worker unavailable");
  await worker.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value, key) {
      if (this.name === "snapshots" && String(key).startsWith("named-v1:proj-snap-")) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Injected checkpoint failure before restart", "QuotaExceededError");
      }
      return put.call(this, value, key);
    };
  });
  expect(await page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    const path = "/workspace/restart-probe.txt";
    await api.writeText(path, "unsaved restart probe");
    try { await api.restartPhpWorker(); } catch (error) {
      return { error: String(error), contents: await api.readText(path) };
    }
    throw new Error("Restart accepted a failed checkpoint");
  })).toEqual({ error: expect.stringContaining("Injected checkpoint failure"), contents: "unsaved restart probe" });

  const directory = "/workspace/storage/framework/sessions";
  const path = directory + "/" + "a".repeat(40);
  const contents = '{"_token":"phase5a-session-fixture"}';
  expect(await page.evaluate(async ({ directory, path, contents }) => {
    const api = await window.__getPlaygroundApi();
    const owner = await api.getOwnerProjectId?.();
    if (!owner?.projectId || !api.restartPhpWorker) throw new Error("Workspace recovery API unavailable");
    await api.mkdir(directory, owner);
    await api.writeText(path, contents, owner);
    await api.restartPhpWorker();
    return api.readText(path, owner);
  }, { directory, path, contents })).toBe(contents);

  await page.reload();
  await expect(welcome).toBeVisible({ timeout: 30_000 });
  const sessionFiles = await page.evaluate(async (directory) => {
    const api = await window.__getPlaygroundApi();
    return api.list(directory);
  }, directory);
  expect(sessionFiles.map((file) => file.path)).not.toContain(path);
});
