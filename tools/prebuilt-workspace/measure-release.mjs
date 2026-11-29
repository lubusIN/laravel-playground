import assert from "node:assert/strict";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";
import { RELEASE_KEY, RELEASE_PATH } from "../../functions/_prebuilt_releases.mjs";

const origin = new URL(process.env.PLAYGROUND_ORIGIN || "http://127.0.0.1:43990");
const key = process.env.PLAYGROUND_RELEASE_KEY;
if (!RELEASE_KEY.test(key)) throw new Error("Supply a reviewed PLAYGROUND_RELEASE_KEY.");
const descriptor = new URL(`${RELEASE_PATH}/${key}/workspace.json`, origin).href;
const browser = await chromium.launch({ channel: process.env.CI ? undefined : "chrome", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(new URL("/rootfs-sample.json", origin).href);
  for (let request = 1; request <= 3; request++) {
    const result = await page.evaluate(async descriptor => {
      const opts = { credentials: "omit", redirect: "error", cache: "no-store" };
      const metadata = await fetch(descriptor, opts);
      if (!metadata.ok) throw new Error(`Manifest HTTP ${metadata.status}`);
      const { archive } = await metadata.json();
      const start = performance.now();
      const response = await fetch(new URL(archive.url, descriptor), opts);
      if (!response.ok || !response.body) throw new Error(`Download HTTP ${response.status}`);
      const headersMs = performance.now() - start;
      const reader = response.body.getReader();
      const data = new Uint8Array(archive.bytes);
      let firstByteMs;
      let bytes = 0;
      let chunks = 0;
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          firstByteMs ??= performance.now() - start;
          data.set(value, bytes);
          bytes += value.byteLength;
          chunks++;
        }
      } finally {
        reader.releaseLock();
      }
      const totalMs = performance.now() - start;
      const digestStarted = performance.now();
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
      const digest = [...hash].map(byte => byte.toString(16).padStart(2, "0")).join("");
      return { bytes, chunks, headersMs, firstByteMs, totalMs, digestMs: performance.now() - digestStarted,
        bodyMiBPerSecond: bytes / (1024 * 1024) / ((totalMs - firstByteMs) / 1000),
        integrity: digest === archive.sha256 && bytes === archive.bytes,
        cache: response.headers.get("Cache-Control"), cfCache: response.headers.get("CF-Cache-Status") };
    }, descriptor);
    assert.equal(result.integrity, true);
    console.log(JSON.stringify({ request, browser: browser.version(), origin: origin.origin, ...result }));
  }
} finally {
  await browser.close();
}
