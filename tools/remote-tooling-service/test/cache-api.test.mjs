import assert from "node:assert/strict";
import { test } from "node:test";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

test("cache API requires pairing, enforces CORS, and clears only companion downloads", async (context) => {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "lp-cache-api-"));
  const cacheRoot = path.join(directory, "cache");
  const origin = "http://localhost:5173";
  const child = spawn(process.execPath, [fileURLToPath(new URL("../server.mjs", import.meta.url))], {
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      COMPANION_MODE: "1",
      EXECUTION_BACKEND: "host",
      ALLOW_UNSAFE_HOST_EXECUTION: "1",
      TOOLING_TOKEN: "cache-api-test-code",
      CORS_ORIGINS: origin,
      CACHE_DIR: cacheRoot,
      CACHE_MAX_BYTES: "1024",
      CACHE_TTL_MS: "3600000"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const closed = once(child, "close");
  context.after(async () => {
    child.kill("SIGTERM");
    await closed;
    await fsp.rm(directory, { recursive: true, force: true });
  });
  const base = await new Promise((resolve, reject) => {
    let output = "";
    let errors = "";
    const timer = setTimeout(() => reject(new Error(`Companion startup timed out: ${errors}`)), 10_000);
    child.stderr.on("data", (chunk) => { errors += chunk.toString(); });
    child.on("error", reject);
    child.on("close", () => {
      clearTimeout(timer);
      reject(new Error(`Companion exited before startup: ${errors}`));
    });
    child.stdout.on("data", (chunk) => {
      output += chunk.toString();
      const match = output.match(/Listening on (http:\/\/127\.0\.0\.1:\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(match[1]);
    });
  });

  assert.equal((await fetch(`${base}/v1/cache`)).status, 401);
  assert.equal((await fetch(`${base}/v1/cache`, { method: "DELETE" })).status, 401);
  assert.equal((await fetch(`${base}/v1/cache`, { headers: { Origin: "https://untrusted.example" } })).status, 403);
  const pair = await fetch(`${base}/v1/pair`, {
    method: "POST",
    headers: { Origin: origin, Authorization: "Bearer cache-api-test-code" }
  });
  assert.equal(pair.status, 200);
  const { token } = await pair.json();
  const headers = { Origin: origin, Authorization: `Bearer ${token}` };
  const initial = await fetch(`${base}/v1/cache`, { headers });
  assert.equal(initial.status, 200);
  assert.equal(initial.headers.get("access-control-allow-origin"), origin);
  assert.equal((await initial.json()).cache.bytes, 0);
  const downloads = path.join(cacheRoot, `npm-${"a".repeat(64)}`, "_cacache");
  await fsp.mkdir(downloads, { recursive: true });
  await fsp.writeFile(path.join(downloads, "package"), "download");
  await fsp.writeFile(path.join(directory, "workspace-file"), "keep");
  const health = await fetch(`${base}/v1/health`, { headers });
  assert.equal((await health.json()).cache.bytes, 8);
  const cleared = await fetch(`${base}/v1/cache`, { method: "DELETE", headers });
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).cache.bytes, 0);
  assert.equal(await fsp.readFile(path.join(directory, "workspace-file"), "utf8"), "keep");
  const preflight = await fetch(`${base}/v1/cache`, {
    method: "OPTIONS",
    headers: { Origin: origin, "Access-Control-Request-Method": "DELETE" }
  });
  assert.equal(preflight.status, 204);
  assert.match(preflight.headers.get("access-control-allow-methods"), /DELETE/);
});
