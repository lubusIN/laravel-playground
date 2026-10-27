import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E, "Set E2E=1 to run the playground E2E tests (requires wasm runtime + a rootfs).");

test("loads UI and preview", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Laravel Playground" })).toBeVisible();

  // Service workers usually require one navigation to take control.
  await page.reload();

  const frame = page.frameLocator("iframe");
  await expect(frame.locator("body")).toContainText("Laravel", { timeout: 120_000 });
});
