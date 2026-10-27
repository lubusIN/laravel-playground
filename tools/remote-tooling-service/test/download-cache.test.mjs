import assert from "node:assert/strict";
import { test } from "node:test";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DownloadCache } from "../download-cache.mjs";

async function fixture(context, options = {}) {
  const directory = await fsp.mkdtemp(path.join(os.tmpdir(), "lp-cache-test-"));
  context.after(() => fsp.rm(directory, { recursive: true, force: true }));
  const projectDir = path.join(directory, "workspace", "project");
  await fsp.mkdir(projectDir, { recursive: true });
  await fsp.writeFile(path.join(projectDir, "package.json"), '{"dependencies":{"vite":"7.0.7"}}');
  await fsp.writeFile(path.join(path.dirname(projectDir), "cache-scope"), "origin-one");
  return {
    directory,
    projectDir,
    cache: new DownloadCache({ root: path.join(directory, "cache"), ...options })
  };
}

test("reuses downloads without sharing installed packages", async (context) => {
  const { cache, projectDir } = await fixture(context);
  const first = await cache.acquire("npm", projectDir, "image-one");
  await fsp.writeFile(path.join(first.contentPath, "download"), "cached");
  await first.release();
  const second = await cache.acquire("npm", projectDir, "image-one");
  assert.equal(second.path, first.path);
  assert.equal(await fsp.readFile(path.join(second.contentPath, "download"), "utf8"), "cached");
  assert.equal(await fsp.stat(path.join(projectDir, "node_modules")).catch(() => null), null);
  await second.release();
  assert.equal((await cache.stats()).bytes, 6);
});

test("isolates dependency changes, images, origins, and package managers", async (context) => {
  const { cache, projectDir } = await fixture(context);
  const paths = new Set();
  const acquire = async (manager, image) => {
    const lease = await cache.acquire(manager, projectDir, image);
    paths.add(lease.path);
    await lease.release();
  };
  await acquire("npm", "image-one");
  await acquire("npm", "image-two");
  await acquire("composer", "image-one");
  await fsp.writeFile(path.join(projectDir, "package-lock.json"), '{"lockfileVersion":3}');
  await acquire("npm", "image-one");
  await fsp.writeFile(path.join(path.dirname(projectDir), "cache-scope"), "origin-two");
  await acquire("npm", "image-one");
  assert.equal(paths.size, 5);
});

test("prunes over-budget caches after commands finish and rejects clearing active caches", async (context) => {
  const { cache, projectDir } = await fixture(context, { maxBytes: 4 });
  const lease = await cache.acquire("npm", projectDir, "image-one");
  await fsp.writeFile(path.join(lease.contentPath, "download"), "oversized");
  await cache.prune();
  assert.equal((await cache.stats()).active, true);
  await assert.rejects(cache.clear(), /active installs/);
  assert.equal(await fsp.readFile(path.join(lease.contentPath, "download"), "utf8"), "oversized");
  await lease.release();
  await lease.release();
  assert.equal((await cache.stats()).bytes, 0);
  assert.equal(await fsp.stat(lease.path).catch(() => null), null);
});

test("evicts least recently used namespaces and expires old downloads", async (context) => {
  const { cache, projectDir } = await fixture(context, { maxBytes: 6 });
  const first = await cache.acquire("npm", projectDir, "image-one");
  await fsp.writeFile(path.join(first.contentPath, "download"), "four");
  await first.release();
  const older = new Date(Date.now() - 60_000);
  await fsp.utimes(first.path, older, older);
  const second = await cache.acquire("npm", projectDir, "image-two");
  await fsp.writeFile(path.join(second.contentPath, "download"), "four");
  await second.release();
  assert.equal(await fsp.stat(first.path).catch(() => null), null);
  assert.equal((await cache.stats()).bytes, 4);
  const expired = new Date(Date.now() - cache.ttlMs - 1000);
  await fsp.utimes(second.path, expired, expired);
  await cache.prune();
  assert.equal((await cache.stats()).bytes, 0);
});

test("clear and prune never follow symlinks or remove unrelated directories", async (context) => {
  const { cache, directory, projectDir } = await fixture(context);
  const outside = path.join(directory, "outside");
  await fsp.mkdir(outside);
  await fsp.writeFile(path.join(outside, "keep"), "safe");
  const lease = await cache.acquire("composer", projectDir, "image-one");
  await fsp.symlink(outside, path.join(lease.contentPath, "link"));
  await lease.release();
  assert.equal(await fsp.stat(lease.path).catch(() => null), null);
  await fsp.symlink(outside, path.join(cache.root, `npm-${"a".repeat(64)}`));
  await fsp.mkdir(path.join(cache.root, "unrelated"));
  await cache.clear();
  assert.equal(await fsp.readFile(path.join(outside, "keep"), "utf8"), "safe");
  assert.equal((await fsp.stat(path.join(cache.root, "unrelated"))).isDirectory(), true);
});

test("disabled caches do not acquire mounts and invalid limits fail clearly", async (context) => {
  const { cache, projectDir, directory } = await fixture(context, { maxBytes: 0 });
  assert.equal(await cache.acquire("npm", projectDir, "image-one"), null);
  assert.equal((await cache.stats()).enabled, false);
  assert.throws(() => new DownloadCache({ root: directory, maxBytes: -1 }), /CACHE_MAX_BYTES/);
  assert.throws(() => new DownloadCache({ root: directory, ttlMs: 0 }), /CACHE_TTL_MS/);
});
