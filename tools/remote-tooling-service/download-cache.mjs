import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";

const NAMESPACE_PATTERN = /^(composer|npm)-[a-f0-9]{64}$/;

async function ensureDirectory(directory) {
  await fsp.mkdir(directory, { recursive: true, mode: 0o700 });
  const stat = await fsp.lstat(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Cache directories must not be symbolic links");
  await fsp.chmod(directory, 0o700);
}

async function directoryBytes(directory) {
  let bytes = 0;
  for (const entry of await fsp.readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    const stat = await fsp.lstat(entryPath);
    if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) {
      throw new Error("Cache contains an unsupported entry");
    }
    bytes += stat.isDirectory() ? await directoryBytes(entryPath) : stat.size;
  }
  return bytes;
}

export class DownloadCache {
  constructor({ root, maxBytes = 512 * 1024 * 1024, ttlMs = 7 * 24 * 60 * 60 * 1000 }) {
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || !Number.isSafeInteger(ttlMs) || ttlMs <= 0) {
      throw new Error("CACHE_MAX_BYTES must be a non-negative integer and CACHE_TTL_MS must be a positive integer");
    }
    this.root = path.resolve(root);
    if (this.root === path.parse(this.root).root) throw new Error("Cache directory must not be a filesystem root");
    this.maxBytes = maxBytes;
    this.ttlMs = ttlMs;
    this.leases = 0;
    this.bytes = 0;
    this.queue = Promise.resolve();
  }

  exclusive(operation) {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  async namespaces() {
    await ensureDirectory(this.root);
    const namespaces = [];
    for (const entry of await fsp.readdir(this.root, { withFileTypes: true })) {
      if (!NAMESPACE_PATTERN.test(entry.name)) continue;
      const namespacePath = path.join(this.root, entry.name);
      const stat = await fsp.lstat(namespacePath);
      let bytes = 0;
      let invalid = !stat.isDirectory() || stat.isSymbolicLink();
      if (!invalid) {
        try {
          bytes = await directoryBytes(namespacePath);
        } catch {
          invalid = true;
        }
      }
      namespaces.push({ path: namespacePath, bytes, usedAt: stat.mtimeMs, invalid });
    }
    return namespaces;
  }

  async pruneUnlocked() {
    if (this.leases) return;
    const namespaces = (await this.namespaces()).sort((left, right) => left.usedAt - right.usedAt);
    const cutoff = Date.now() - this.ttlMs;
    let bytes = namespaces.reduce((sum, namespace) => sum + namespace.bytes, 0);
    for (const namespace of namespaces) {
      if (!namespace.invalid && namespace.usedAt > cutoff && bytes <= this.maxBytes) continue;
      await fsp.rm(namespace.path, { recursive: true, force: true });
      bytes -= namespace.bytes;
    }
    this.bytes = bytes;
  }

  prune() {
    return this.exclusive(() => this.pruneUnlocked());
  }

  stats() {
    return this.exclusive(async () => {
      await this.pruneUnlocked();
      return {
        enabled: this.maxBytes > 0,
        bytes: this.bytes,
        maxBytes: this.maxBytes,
        ttlMs: this.ttlMs,
        active: this.leases > 0
      };
    });
  }

  clear() {
    return this.exclusive(async () => {
      if (this.leases) throw new Error("Wait for active installs to finish before clearing the cache");
      for (const namespace of await this.namespaces()) {
        await fsp.rm(namespace.path, { recursive: true, force: true });
      }
      this.bytes = 0;
    });
  }

  async acquire(manager, projectDir, image) {
    if (!this.maxBytes) return null;
    const manifests = manager === "composer"
      ? ["composer.json", "composer.lock"]
      : ["package.json", "package-lock.json", "npm-shrinkwrap.json", ".npmrc"];
    const hash = crypto.createHash("sha256");
    hash.update(`${manager}\0${image}\0`);
    const scope = await fsp.readFile(path.join(path.dirname(projectDir), "cache-scope")).catch(() => Buffer.from(projectDir));
    hash.update(scope);
    for (const manifest of manifests) {
      const contents = await fsp.readFile(path.join(projectDir, manifest)).catch((error) => {
        if (error.code === "ENOENT") return Buffer.from("missing");
        throw error;
      });
      hash.update(`\0${manifest}\0${contents.length}\0`);
      hash.update(contents);
    }
    const namespacePath = path.join(this.root, `${manager}-${hash.digest("hex")}`);
    const contentPath = path.join(namespacePath, manager === "composer" ? "files" : "_cacache");
    return this.exclusive(async () => {
      await this.pruneUnlocked();
      await ensureDirectory(namespacePath);
      await ensureDirectory(contentPath);
      const now = new Date();
      await fsp.utimes(namespacePath, now, now);
      this.leases += 1;
      let released = false;
      return {
        path: namespacePath,
        contentPath,
        release: () => this.exclusive(async () => {
          if (released) return;
          released = true;
          this.leases -= 1;
          const finishedAt = new Date();
          await fsp.utimes(namespacePath, finishedAt, finishedAt);
          await this.pruneUnlocked();
        })
      };
    });
  }
}
