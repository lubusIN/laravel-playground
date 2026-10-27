import { expect, test } from "@playwright/test";

test.skip(!process.env.E2E_BROWSER_BUILD, "Set E2E_BROWSER_BUILD=1 and start the prepared browser runtime on port 5499.");

test("exports frontend sources to the isolated browser runtime", async ({ page }) => {
  await page.goto("/");
  await page.getByText("workspace", { exact: true }).waitFor({ timeout: 120_000 });
  await page.getByRole("button", { name: "Workspace" }).click();
  await page.getByRole("menuitem", { name: /Browser Build/ }).click();

  await expect(page.getByRole("button", { name: "Build assets" })).toBeEnabled({ timeout: 30_000 });
  expect(await page.frameLocator('iframe[title="Experimental browser build runtime"]').locator("body").evaluate(() => crossOriginIsolated)).toBe(true);

  await page.getByRole("button", { name: "Build assets" }).click();
  await expect(page.locator('pre[aria-label="Browser build logs"]')).toContainText("Validated Laravel workspace ZIP", { timeout: 30_000 });
  await page.getByRole("button", { name: "Stop runtime" }).click();
  await expect(page.getByText("Browser runtime stopped. No build artifacts were applied.")).toBeVisible();
});
