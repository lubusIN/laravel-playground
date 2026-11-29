import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";

const origin = process.env.PLAYGROUND_ORIGIN || "http://localhost:5173";
const release = "https://github.com/cli/cli/releases/download/v2.83.2/gh_2.83.2_macOS_arm64.zip";
const apiAsset = "https://api.github.com/repos/cli/cli/releases/assets/326964831";
const gymieSource = "https://api.github.com/repos/lubusIN/gymie/zipball/41901d0aa47dc9fb66558a131e612ff86b0ce177";
const expected = "ba3e0396ebbc8da17256144ddda503e4e79c8b502166335569f8390d6b75fa8d";
const connection = await fetch(release, { redirect: "manual", headers: { Origin: origin } });
const next = new URL(connection.headers.get("location"));
const final = await fetch(next, { method: "HEAD", headers: { Origin: origin } });
console.log(JSON.stringify({
  redirect: connection.status, firstCors: connection.headers.get("access-control-allow-origin"),
  finalOrigin: next.origin, final: final.status, finalCors: final.headers.get("access-control-allow-origin"),
  bytes: final.headers.get("content-length"),
}));
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({ acceptDownloads: true });
  await page.goto(origin + "/rootfs-sample.json");
  const session = await page.context().newCDPSession(page);
  await session.send("Network.enable");
  session.on("Network.loadingFailed", event => {
    if (event.corsErrorStatus) console.log(JSON.stringify({ cors: event.corsErrorStatus.corsError }));
  });
  for (const [name, target, headers] of [
    ["direct", release, {}],
    ["api", apiAsset, { Accept: "application/octet-stream" }],
    ["existing-source-proxy", origin + "/__composer_proxy__?url=" + encodeURIComponent(release), {}],
    ["pinned-gymie-source-archive", origin + "/__composer_proxy__?url=" + encodeURIComponent(gymieSource), {}],
  ]) {
    const result = await page.evaluate(async ({ target, headers }) => {
      try {
        const started = performance.now();
        const response = await fetch(target, { headers, credentials: "omit" });
        const reader = response.body?.getReader();
        let bytes = 0;
        let chunks = 0;
        if (reader) {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            bytes += value.byteLength;
            chunks++;
          }
        }
        return { status: response.status, type: response.headers.get("content-type"), bytes, chunks,
          durationMs: Math.round(performance.now() - started) };
      } catch (error) {
        return { error: String(error) };
      }
    }, { target, headers });
    console.log(JSON.stringify({ name, ...result }));
  }
  const received = page.waitForEvent("download", { timeout: 30000 });
  await page.evaluate(url => { const a = document.createElement("a"); a.href = url; a.click(); }, release);
  const download = await received;
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(await download.path())) hash.update(chunk);
  console.log(JSON.stringify({ name: "browser download manager", exactDigest: hash.digest("hex") === expected }));
} finally {
  await browser.close();
}
