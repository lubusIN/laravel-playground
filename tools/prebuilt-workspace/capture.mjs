import { cp, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";

const [sourceProfile, out] = process.argv.slice(2);
if (!sourceProfile || !out) throw new Error("Usage: capture.mjs SAVED_DEV_PROFILE OUTPUT_DIR");
await mkdir(out, { recursive: true });
const profile = await mkdtemp(join(out, "capture-"));
await cp(sourceProfile, profile, { recursive: true });
const context = await chromium.launchPersistentContext(profile, { channel: "chrome", headless: true });
try {
  const page = context.pages()[0];
  await page.goto("http://localhost:5173/?repo=lubusIN/gymie&ref=41901d0aa47dc9fb66558a131e612ff86b0ce177");
  await page.frameLocator('iframe[title="preview"]').getByRole("heading", { name: "Dashboard", exact: true }).first().waitFor({ timeout: 90_000 });

  // Use the ordinary, non-sensitive export. Handle the one reviewed demo database separately.
  const exported = await page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    await api.sqliteQuery("PRAGMA wal_checkpoint(TRUNCATE)");
    const database = await api.readBinary("/workspace/database/database.sqlite");
    const zip = await api.exportZip({ includeVendor: true });
    async function encode(bytes) {
      const reader = new FileReader();
      const result = new Promise((resolve, reject) => {
        reader.onload = () => resolve(reader.result.split(",")[1]);
        reader.onerror = reject;
      });
      reader.readAsDataURL(new Blob([bytes]));
      return result;
    }
    return { source: await encode(zip), database: await encode(database) };
  });
  await writeFile(join(out, "export.zip"), Buffer.from(exported.source, "base64"), { flag: "wx" });
  await writeFile(join(out, "demo-input.sqlite"), Buffer.from(exported.database, "base64"), { flag: "wx" });
} finally {
  await context.close();
}
