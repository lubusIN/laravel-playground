import { createServer } from "node:http";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import archiver from "archiver";
import yauzl from "yauzl";
import { DownloadCache } from "./download-cache.mjs";

const VERSION = "0.2.0";
const API_VERSION = 1;

const COMPANION_MODE = process.env.COMPANION_MODE !== "0";
const configuredPairingCode = process.env.TOOLING_TOKEN?.trim() ?? "";
const PAIRING_CODE = configuredPairingCode || crypto.randomBytes(12).toString("base64url");
delete process.env.TOOLING_TOKEN;
const CORS_ORIGINS = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const MAX_ZIP_BYTES = Number(process.env.MAX_ZIP_BYTES ?? 52_428_800);
const MAX_ZIP_FILES = Number(process.env.MAX_ZIP_FILES ?? 20_000);
const TIMEOUT_MS = Number(process.env.TIMEOUT_MS ?? 900_000);
const MAX_CONCURRENT_JOBS = Number(process.env.MAX_CONCURRENT_JOBS ?? 1);
const SESSION_TTL_MS = Number(process.env.SESSION_TTL_MS ?? 8 * 60 * 60 * 1000);
const DISABLE_COMPOSER_SCRIPTS = process.env.DISABLE_COMPOSER_SCRIPTS === "1";
const DISABLE_NPM_SCRIPTS = process.env.DISABLE_NPM_SCRIPTS === "1";
const EXECUTION_BACKEND = process.env.EXECUTION_BACKEND ?? (COMPANION_MODE ? "docker" : "host");
const WORKER_IMAGE = process.env.WORKER_IMAGE ?? "laravel-playground/tooling-worker:0.2.0";
const WORKER_CPUS = process.env.WORKER_CPUS ?? "2";
const WORKER_MEMORY = process.env.WORKER_MEMORY ?? "2g";
const WORKER_PIDS = process.env.WORKER_PIDS ?? "256";
const JOB_TTL_MS = Number(process.env.JOB_TTL_MS ?? 30 * 60 * 1000);
const downloadCache = new DownloadCache({
  root: process.env.CACHE_DIR ?? path.join(os.homedir(), ".cache", "laravel-playground", "downloads-v1"),
  maxBytes: Number(process.env.CACHE_MAX_BYTES ?? 512 * 1024 * 1024),
  ttlMs: Number(process.env.CACHE_TTL_MS ?? 7 * 24 * 60 * 60 * 1000),
});
const cacheCleanupTimer = setInterval(() => {
  downloadCache.prune().catch((error) => process.stderr.write(`Cache cleanup failed: ${error.message}\n`));
}, 60_000);
cacheCleanupTimer.unref();

const sessions = new Map();
const jobs = new Map();
let activeJobs = 0;

function publicJob(job) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    phase: job.phase,
    message: job.message,
    progress: job.progress,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    error: job.error,
    artifactReady: job.status === "succeeded" && !!job.artifactPath,
  };
}

function emitJobEvent(job, event) {
  const entry = { seq: ++job.sequence, at: new Date().toISOString(), ...event };
  job.updatedAt = entry.at;
  job.events.push(entry);
  if (job.events.length > 1_500) job.events.splice(0, job.events.length - 1_500);
  const line = `${JSON.stringify(entry)}\n`;
  for (const response of job.listeners) {
    try {
      response.write(line);
    } catch {
      job.listeners.delete(response);
    }
  }
  return entry;
}

function setJobPhase(job, phase, message, progress) {
  job.phase = phase;
  job.message = message;
  job.progress = progress;
  emitJobEvent(job, { type: "status", status: job.status, phase, message, progress });
}

function appendJobOutput(job, stream, chunk) {
  const text = String(chunk ?? "");
  for (let offset = 0; offset < text.length; offset += 16_000) {
    emitJobEvent(job, { type: "log", stream, chunk: text.slice(offset, offset + 16_000) });
  }
}

function finishJob(job, status, error = null) {
  job.status = status;
  job.error = error;
  job.phase = status;
  job.message = status === "succeeded" ? "Artifacts are ready" : status === "cancelled" ? "Job cancelled" : "Job failed";
  job.progress = status === "succeeded" ? 1 : job.progress;
  emitJobEvent(job, {
    type: "done",
    status,
    phase: job.phase,
    message: job.message,
    progress: job.progress,
    error,
  });
  for (const response of job.listeners) {
    try {
      response.end();
    } catch {}
  }
  job.listeners.clear();
}

function createJob(req, kind) {
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    kind,
    ownerToken: readBearerToken(req),
    cacheScope: String(req.headers.origin ?? readBearerToken(req)),
    status: "queued",
    phase: "queued",
    message: "Queued",
    progress: 0,
    createdAt: now,
    updatedAt: now,
    error: null,
    artifactPath: null,
    tmpRoot: null,
    sequence: 0,
    events: [],
    listeners: new Set(),
    controller: new AbortController(),
  };
  jobs.set(job.id, job);
  emitJobEvent(job, { type: "status", status: job.status, phase: job.phase, message: job.message, progress: 0 });
  return job;
}

function findOwnedJob(req, id) {
  const job = jobs.get(id);
  if (!job || !safeTokenEqual(job.ownerToken, readBearerToken(req))) return null;
  return job;
}

async function cleanupJob(job) {
  if (job.tmpRoot) {
    await fsp.rm(job.tmpRoot, { recursive: true, force: true }).catch(() => {});
    job.tmpRoot = null;
    job.artifactPath = null;
  }
}

function pruneJobs() {
  const cutoff = Date.now() - JOB_TTL_MS;
  for (const [id, job] of jobs) {
    if (job.status === "running" || job.status === "queued") continue;
    if (Date.parse(job.updatedAt) > cutoff && jobs.size <= 50) continue;
    jobs.delete(id);
    cleanupJob(job).catch(() => {});
  }
}

function randomLaravelAppKey() {
  const bytes = crypto.randomBytes(32);
  return `base64:${bytes.toString("base64")}`;
}

function originAllowed(origin) {
  if (!origin) return true;
  return CORS_ORIGINS.includes(origin);
}

function setCors(req, res) {
  const origin = req.headers.origin ? String(req.headers.origin) : "";
  if (!origin) return true;
  if (!originAllowed(origin)) return false;
  res.setHeader("access-control-allow-origin", origin);
  res.setHeader("vary", "Origin");
  res.setHeader(
    "access-control-allow-headers",
    "authorization, content-type, x-lp-composer-action, x-lp-composer-package, x-lp-composer-constraint, x-lp-composer-dev, x-lp-php-version, x-lp-php-extensions"
  );
  res.setHeader("access-control-allow-methods", "GET,POST,DELETE,OPTIONS");
  res.setHeader("access-control-max-age", "600");
  if (req.headers["access-control-request-private-network"] === "true") {
    res.setHeader("access-control-allow-private-network", "true");
  }
  return true;
}

function sendJson(res, statusCode, body) {
  const text = JSON.stringify(body);
  res.statusCode = statusCode;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  res.end(text);
}

function readBody(req, { maxBytes }) {
  return new Promise((resolve, reject) => {
    let bytes = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      bytes += chunk.length;
      if (bytes > maxBytes) {
        reject(new Error(`Upload too large (${bytes} bytes)`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", (e) => reject(e));
  });
}

function readBearerToken(req) {
  const raw = req.headers.authorization ? String(req.headers.authorization) : "";
  return raw.startsWith("Bearer ") ? raw.slice("Bearer ".length).trim() : "";
}

function safeTokenEqual(left, right) {
  const leftBuffer = Buffer.from(String(left));
  const rightBuffer = Buffer.from(String(right));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function pairingCodeOk(req) {
  return safeTokenEqual(readBearerToken(req), PAIRING_CODE);
}

function sessionAuthOk(req, { allowPairingCode = false } = {}) {
  const token = readBearerToken(req);
  if (!token) return false;
  if (allowPairingCode && safeTokenEqual(token, PAIRING_CODE)) return true;

  const session = sessions.get(token);
  if (!session) return false;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(token);
    return false;
  }

  const origin = req.headers.origin ? String(req.headers.origin) : "";
  return !session.origin || !origin || session.origin === origin;
}

function hostAllowed(req) {
  if (!COMPANION_MODE) return true;
  const host = String(req.headers.host ?? "").toLowerCase();
  const hostname = host.startsWith("[") ? host.slice(1, host.indexOf("]")) : host.split(":")[0];
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "::1";
}

function safeZipEntryPath(fileName) {
  const p = String(fileName ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!p || p.endsWith("/")) return null;
  if (p.startsWith("__MACOSX/") || p.endsWith(".DS_Store")) return null;

  const normalized = path.posix.normalize(p);
  if (!normalized || normalized === "." || normalized.startsWith("../") || normalized.includes("/../")) return null;
  if (path.posix.isAbsolute(normalized)) return null;
  return normalized;
}

async function extractZip(zipBytes, destDir, cacheScope = "") {
  const zipPath = path.join(destDir, "input.zip");
  await fsp.writeFile(zipPath, zipBytes);

  const totalUncompressedLimit = 512 * 1024 * 1024;
  let totalUncompressed = 0;
  let totalFiles = 0;

  await new Promise((resolve, reject) => {
    yauzl.open(zipPath, { lazyEntries: true }, (err, zipfile) => {
      if (err || !zipfile) return reject(err ?? new Error("Failed to open zip"));
      zipfile.readEntry();
      zipfile.on("entry", (entry) => {
        const rel = safeZipEntryPath(entry.fileName);
        if (!rel) {
          zipfile.readEntry();
          return;
        }

        totalFiles += 1;
        if (totalFiles > MAX_ZIP_FILES) {
          zipfile.close();
          reject(new Error(`Zip contains too many files (maximum ${MAX_ZIP_FILES})`));
          return;
        }
        const mode = (Number(entry.externalFileAttributes ?? 0) >> 16) & 0xf000;
        if (mode === 0xa000) {
          zipfile.close();
          reject(new Error(`Symlinks are not allowed in zip (${rel})`));
          return;
        }

        totalUncompressed += Number(entry.uncompressedSize ?? 0);
        if (totalUncompressed > totalUncompressedLimit) {
          zipfile.close();
          reject(new Error("Zip too large after decompression"));
          return;
        }

        const fullPath = path.join(destDir, "project", rel);
        const fullDir = path.dirname(fullPath);
        fs.mkdirSync(fullDir, { recursive: true });
        zipfile.openReadStream(entry, (streamErr, readStream) => {
          if (streamErr || !readStream) {
            zipfile.close();
            reject(streamErr ?? new Error("Failed to read zip entry"));
            return;
          }
          const writeStream = fs.createWriteStream(fullPath);
          pipeline(readStream, writeStream)
            .then(() => zipfile.readEntry())
            .catch((e) => {
              zipfile.close();
              reject(e);
            });
        });
      });
      zipfile.on("end", () => resolve());
      zipfile.on("error", (e) => reject(e));
    });
  });

  await fsp.writeFile(path.join(destDir, "cache-scope"), crypto.createHash("sha256").update(cacheScope).digest("hex"));
  return path.join(destDir, "project");
}

function sanitizedChildEnv(extra = {}) {
  const allowedKeys = ["PATH", "HOME", "USER", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "TERM"];
  const env = { CI: "1" };
  for (const key of allowedKeys) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function runChildCmd(cmd, args, { cwd, env, signal, onOutput, onAbort } = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: sanitizedChildEnv(env),
    });

    let stdout = "";
    let stderr = "";
    const maxLog = 1_000_000;
    const push = (target, chunk) => {
      if (target.length >= maxLog) return target;
      const next = target + chunk;
      return next.length > maxLog ? next.slice(next.length - maxLog) : next;
    };

    let aborted = false;
    let timedOut = false;
    let abortCleanup = Promise.resolve();
    const terminate = (reason) => {
      if (reason === "cancelled") aborted = true;
      if (reason === "timeout") timedOut = true;
      try {
        abortCleanup = Promise.resolve(onAbort?.(reason)).catch(() => {});
      } catch {}
      try {
        child.kill("SIGKILL");
      } catch {
        // ignore
      }
    };
    const timer = setTimeout(() => terminate("timeout"), TIMEOUT_MS);
    const abortHandler = () => terminate("cancelled");
    if (signal?.aborted) abortHandler();
    else signal?.addEventListener("abort", abortHandler, { once: true });

    child.stdout.on("data", (d) => {
      const chunk = d.toString("utf-8");
      stdout = push(stdout, chunk);
      onOutput?.("stdout", chunk);
    });
    child.stderr.on("data", (d) => {
      const chunk = d.toString("utf-8");
      stderr = push(stderr, chunk);
      onOutput?.("stderr", chunk);
    });
    let spawnError = null;
    child.on("error", (error) => {
      spawnError = error;
    });
    child.on("close", async (code) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abortHandler);
      if (spawnError) stderr = push(stderr, spawnError.message);
      await abortCleanup;
      resolve({ exitCode: typeof code === "number" ? code : 1, stdout, stderr, aborted, timedOut });
    });
  });
}

async function runCmd(cmd, args, options = {}) {
  const cacheable = (cmd === "composer" && ["install", "require", "remove"].includes(args[0]))
    || (cmd === "npm" && ["install", "ci"].includes(args[0]));
  let lease = null;
  if (cacheable) {
    try {
      lease = await downloadCache.acquire(cmd, options.cwd, `${EXECUTION_BACKEND}:${WORKER_IMAGE}`);
    } catch (error) {
      options.onOutput?.("stderr", `Download cache unavailable; continuing without it: ${error.message}\n`);
    }
  }
  try {
    const cacheEnv = lease
      ? cmd === "composer"
        ? {
            COMPOSER_CACHE_DIR: EXECUTION_BACKEND === "docker" ? "/tmp/composer-cache" : path.join(options.cwd, ".composer-cache"),
            COMPOSER_CACHE_FILES_DIR: EXECUTION_BACKEND === "docker" ? "/download-cache" : lease.contentPath,
          }
        : {
            npm_config_cache: EXECUTION_BACKEND === "docker" ? "/tmp/npm-cache" : lease.path,
            npm_config_logs_max: "0",
          }
      : {};
    if (lease) options.onOutput?.("stdout", `Using isolated ${cmd} download cache\n`);
    return await runUncachedCmd(cmd, args, {
      ...options,
      env: { ...options.env, ...cacheEnv },
      cacheMount: lease ? {
        source: lease.contentPath,
        target: cmd === "composer" ? "/download-cache" : "/tmp/npm-cache/_cacache",
      } : null,
    });
  } finally {
    await lease?.release().catch((error) => {
      process.stderr.write(`Cache cleanup failed: ${error.message}\n`);
    });
  }
}

function runUncachedCmd(cmd, args, { cwd, env, signal, onOutput, jobId, cacheMount } = {}) {
  if (EXECUTION_BACKEND === "host") {
    if (COMPANION_MODE && process.env.ALLOW_UNSAFE_HOST_EXECUTION !== "1") {
      return Promise.resolve({
        exitCode: 1,
        stdout: "",
        stderr: "Host execution is disabled. Use the Docker backend, or explicitly set ALLOW_UNSAFE_HOST_EXECUTION=1 for trusted projects.",
      });
    }
    return runChildCmd(cmd, args, { cwd, env, signal, onOutput });
  }

  if (EXECUTION_BACKEND !== "docker") {
    return Promise.resolve({ exitCode: 1, stdout: "", stderr: `Unsupported execution backend: ${EXECUTION_BACKEND}` });
  }

  const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
  const gid = typeof process.getgid === "function" ? process.getgid() : 1000;
  const containerName = `lp-${String(jobId ?? crypto.randomUUID()).replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 40)}-${crypto.randomBytes(4).toString("hex")}`;
  const dockerArgs = [
    "run",
    "--rm",
    "--init",
    "--network",
    "bridge",
    "--cpus",
    WORKER_CPUS,
    "--memory",
    WORKER_MEMORY,
    "--pids-limit",
    WORKER_PIDS,
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,nosuid,nodev,size=512m",
    "--user",
    `${uid}:${gid}`,
    "--env",
    "HOME=/tmp",
    "--env",
    "CI=1",
  ];
  if (containerName) dockerArgs.push("--name", containerName);
  if (cacheMount) dockerArgs.push("--mount", `type=bind,source=${cacheMount.source},target=${cacheMount.target}`);
  for (const [key, value] of Object.entries(env ?? {})) {
    dockerArgs.push("--env", `${key}=${value}`);
  }
  dockerArgs.push("--volume", `${cwd}:/workspace:rw`, "--workdir", "/workspace", WORKER_IMAGE, cmd, ...args);
  return runChildCmd("docker", dockerArgs, {
    cwd,
    signal,
    onOutput,
    onAbort: () => runChildCmd("docker", ["rm", "-f", containerName]),
  });
}

let backendCheck = null;
async function executionBackendStatus() {
  if (EXECUTION_BACKEND === "host") {
    const unsafeAllowed = !COMPANION_MODE || process.env.ALLOW_UNSAFE_HOST_EXECUTION === "1";
    return {
      ready: unsafeAllowed,
      backend: "host",
      error: unsafeAllowed ? null : "Unsafe host execution is disabled",
    };
  }
  if (EXECUTION_BACKEND !== "docker") {
    return { ready: false, backend: EXECUTION_BACKEND, error: `Unsupported execution backend: ${EXECUTION_BACKEND}` };
  }

  if (backendCheck && Date.now() - backendCheck.checkedAt < 5_000) return backendCheck.value;
  const result = await runChildCmd("docker", ["image", "inspect", WORKER_IMAGE]);
  const value = {
    ready: result.exitCode === 0,
    backend: "docker",
    image: WORKER_IMAGE,
    error:
      result.exitCode === 0
        ? null
        : `Docker worker image is unavailable. Run \"corepack pnpm worker-image\" in tools/remote-tooling-service. ${result.stderr}`.trim(),
  };
  backendCheck = { checkedAt: Date.now(), value };
  return value;
}

async function fileExists(p) {
  try {
    await fsp.stat(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureLaravelRuntimeDirs(projectDir) {
  const dirs = [
    path.join(projectDir, "bootstrap", "cache"),
    path.join(projectDir, "storage"),
    path.join(projectDir, "storage", "framework", "cache"),
    path.join(projectDir, "storage", "framework", "cache", "data"),
    path.join(projectDir, "storage", "framework", "sessions"),
    path.join(projectDir, "storage", "framework", "views"),
    path.join(projectDir, "storage", "logs"),
  ];
  for (const dir of dirs) {
    await fsp.mkdir(dir, { recursive: true }).catch(() => {});
  }

  // Best-effort writeability. In containers this is usually sufficient.
  await fsp.chmod(path.join(projectDir, "bootstrap", "cache"), 0o777).catch(() => {});
  await fsp.chmod(path.join(projectDir, "storage"), 0o777).catch(() => {});
}

async function ensureLaravelEnvFile(projectDir) {
  const envPath = path.join(projectDir, ".env");
  if (await fileExists(envPath)) return;

  // Minimal env that lets `php artisan package:discover` run during Composer scripts.
  const databaseDir = path.join(projectDir, "database");
  await fsp.mkdir(databaseDir, { recursive: true });
  const hostSqlitePath = path.join(databaseDir, "database.sqlite");
  const sqlitePath = EXECUTION_BACKEND === "docker" ? "/workspace/database/database.sqlite" : hostSqlitePath;
  await fsp.writeFile(hostSqlitePath, "").catch(() => {});

  const env = [
    "APP_NAME=Laravel",
    "APP_ENV=production",
    "APP_DEBUG=false",
    `APP_KEY=${randomLaravelAppKey()}`,
    "",
    "LOG_CHANNEL=stack",
    "",
    "DB_CONNECTION=sqlite",
    `DB_DATABASE=${sqlitePath}`,
    "",
    // Avoid file permission issues during install-time Artisan.
    "CACHE_STORE=array",
    "SESSION_DRIVER=array",
    "QUEUE_CONNECTION=sync",
    "",
  ].join("\n");
  await fsp.writeFile(envPath, env, "utf-8");
}

function formatCmdFailure(prefix, res) {
  const parts = [`${prefix} (exit ${res.exitCode})`];
  const out = String(res.stdout ?? "").trim();
  const err = String(res.stderr ?? "").trim();
  if (err) parts.push("", "stderr:", err);
  if (out) parts.push("", "stdout:", out);
  return parts.join("\n");
}

const COMPOSER_PACKAGE_PATTERN = /^[a-z0-9](?:[a-z0-9_.-]*\/[a-z0-9][a-z0-9_.-]*)$/;

function parseComposerAction(req) {
  const action = String(req.headers["x-lp-composer-action"] ?? "");
  const packageName = String(req.headers["x-lp-composer-package"] ?? "").trim().toLowerCase();
  const constraint = String(req.headers["x-lp-composer-constraint"] ?? "").trim();
  const dev = String(req.headers["x-lp-composer-dev"] ?? "") === "1";

  if (action !== "require" && action !== "remove") throw new Error("Unsupported Composer action");
  if (!COMPOSER_PACKAGE_PATTERN.test(packageName) || packageName.length > 180) throw new Error("Invalid Composer package name");
  if (constraint.length > 120 || /[\u0000-\u001f\u007f]/.test(constraint)) throw new Error("Invalid Composer version constraint");
  if (action === "remove" && packageName === "laravel/framework") throw new Error("laravel/framework cannot be removed from the Playground");

  return { action, packageName, constraint, dev };
}

function parsePhpPlatform(req) {
  const version = String(req.headers["x-lp-php-version"] ?? "").trim();
  const rawExtensions = String(req.headers["x-lp-php-extensions"] ?? "");
  if (!/^8\.3(?:\.\d+)?$/.test(version)) throw new Error("The package manager requires the PHP-WASM 8.3 platform");
  if (rawExtensions.length > 8_000) throw new Error("PHP extension list is too large");
  const extensions = [...new Set(rawExtensions.split(",").map((item) => item.trim().toLowerCase()).filter((item) => /^[a-z0-9_-]+$/.test(item)))];
  if (!extensions.length) throw new Error("PHP-WASM extension information is missing");
  return { version, extensions };
}

async function inspectComposerPlatform(projectDir, packageName, platform) {
  const composer = JSON.parse(await fsp.readFile(path.join(projectDir, "composer.json"), "utf-8"));
  const lock = JSON.parse(await fsp.readFile(path.join(projectDir, "composer.lock"), "utf-8"));
  const packages = [...(Array.isArray(lock.packages) ? lock.packages : []), ...(Array.isArray(lock["packages-dev"]) ? lock["packages-dev"] : [])];
  const requirements = new Map();
  const provided = new Set();

  const collectRequirements = (values) => {
    if (!values || typeof values !== "object") return;
    for (const [name, constraint] of Object.entries(values)) {
      if (!name.startsWith("ext-")) continue;
      const extension = name.slice(4).toLowerCase();
      const constraints = requirements.get(extension) ?? new Set();
      constraints.add(String(constraint));
      requirements.set(extension, constraints);
    }
  };
  const collectProvided = (values) => {
    if (!values || typeof values !== "object") return;
    for (const name of Object.keys(values)) {
      if (name.startsWith("ext-")) provided.add(name.slice(4).toLowerCase());
    }
  };

  collectRequirements(composer.require);
  collectRequirements(composer["require-dev"]);
  collectProvided(composer.provide);
  for (const item of packages) {
    collectRequirements(item?.require);
    collectProvided(item?.provide);
  }

  const available = new Set(platform.extensions);
  const requiredExtensions = [...requirements.entries()]
    .map(([name, constraints]) => ({ name, constraints: [...constraints] }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const missingExtensions = requiredExtensions
    .filter((item) => !available.has(item.name) && !provided.has(item.name))
    .map((item) => item.name);
  const selected = packages.find((item) => String(item?.name ?? "").toLowerCase() === packageName);

  return {
    compatible: missingExtensions.length === 0,
    selectedVersion: typeof selected?.version === "string" ? selected.version : null,
    phpVersion: platform.version,
    requiredExtensions,
    missingExtensions,
    warnings: ["Declared Composer requirements passed. Package runtime behavior and undeclared native dependencies cannot be guaranteed."],
  };
}

async function runComposerPreflight(projectDir, operation, platform) {
  const composerJson = path.join(projectDir, "composer.json");
  if (!(await fileExists(composerJson))) throw new Error("composer.json was not found in the workspace");

  const phpVersionResult = await runCmd("php", ["-r", "echo PHP_VERSION;"], { cwd: projectDir });
  const executionPhpVersion = String(phpVersionResult.stdout ?? "").trim();
  const runtimeWarnings = executionPhpVersion && executionPhpVersion !== platform.version
    ? [`The companion is using PHP ${executionPhpVersion}; dependency resolution is emulating PHP-WASM ${platform.version}, but installation requires the pinned Docker worker.`]
    : [];

  const composer = JSON.parse(await fsp.readFile(composerJson, "utf-8"));
  composer.config = composer.config && typeof composer.config === "object" ? composer.config : {};
  composer.config.platform = composer.config.platform && typeof composer.config.platform === "object" ? composer.config.platform : {};
  composer.config.platform.php = platform.version;
  await fsp.writeFile(composerJson, `${JSON.stringify(composer, null, 4)}\n`, "utf-8");

  const target = operation.constraint ? `${operation.packageName}:${operation.constraint}` : operation.packageName;
  const args = ["require", target, "--no-install", "--no-interaction", "--no-progress", "--no-scripts", "--no-plugins"];
  if (operation.dev) args.push("--dev");
  const result = await runCmd("composer", args, {
    cwd: projectDir,
    env: { COMPOSER_ALLOW_SUPERUSER: "1", COMPOSER_DISABLE_XDEBUG_WARN: "1" },
  });
  const output = { stdout: String(result.stdout ?? "").trim().slice(-20_000), stderr: String(result.stderr ?? "").trim().slice(-20_000) };
  if (result.exitCode !== 0) {
    return {
      compatible: false,
      selectedVersion: null,
      phpVersion: platform.version,
      requiredExtensions: [],
      missingExtensions: [],
      warnings: runtimeWarnings,
      errors: [formatCmdFailure("Composer dependency resolution", result)],
      output,
    };
  }

  const inspection = await inspectComposerPlatform(projectDir, operation.packageName, platform);
  return {
    ...inspection,
    warnings: [...runtimeWarnings, ...inspection.warnings],
    errors: inspection.missingExtensions.length ? [`Missing PHP-WASM extensions: ${inspection.missingExtensions.join(", ")}`] : [],
    output,
  };
}

async function runComposerAction(projectDir, operation, platform, options = {}) {
  const composerJson = path.join(projectDir, "composer.json");
  if (!(await fileExists(composerJson))) throw new Error("composer.json was not found in the workspace");

  options.onPhase?.("checking-platform", "Checking PHP-WASM platform", 0.2);
  const commandOptions = {
    cwd: projectDir,
    signal: options.signal,
    onOutput: options.onOutput,
    jobId: options.jobId,
  };
  const phpVersionResult = await runCmd("php", ["-r", "echo PHP_VERSION;"], commandOptions);
  if (phpVersionResult.aborted || options.signal?.aborted) throw new Error("Job cancelled");
  const executionPhpVersion = String(phpVersionResult.stdout ?? "").trim();
  if (phpVersionResult.exitCode !== 0 || executionPhpVersion !== platform.version) {
    throw new Error(`Companion PHP ${executionPhpVersion || "unknown"} does not match PHP-WASM ${platform.version}. Rebuild and use the pinned Docker worker.`);
  }

  await ensureLaravelRuntimeDirs(projectDir);
  await ensureLaravelEnvFile(projectDir);

  const args = [operation.action];
  if (operation.action === "require") {
    args.push(operation.constraint ? `${operation.packageName}:${operation.constraint}` : operation.packageName);
    if (operation.dev) args.push("--dev");
  } else {
    args.push(operation.packageName);
    if (operation.dev) args.push("--dev");
  }
  args.push("--no-interaction", "--no-progress", "--prefer-dist", "--optimize-autoloader");
  if (DISABLE_COMPOSER_SCRIPTS) args.push("--no-scripts");

  options.onPhase?.("composer", `Running composer ${operation.action}`, 0.35);
  options.onLog?.(`$ composer ${args.join(" ")}`);
  const result = await runCmd("composer", args, {
    ...commandOptions,
    env: {
      COMPOSER_ALLOW_SUPERUSER: "1",
      COMPOSER_DISABLE_XDEBUG_WARN: "1",
    },
  });
  if (result.aborted || options.signal?.aborted) throw new Error("Job cancelled");
  if (result.exitCode !== 0) throw new Error(formatCmdFailure(`composer ${operation.action}`, result));

  options.onPhase?.("validating", "Validating installed platform requirements", 0.75);
  options.onLog?.("$ composer check-platform-reqs");
  const platformResult = await runCmd("composer", ["check-platform-reqs"], commandOptions);
  if (platformResult.aborted || options.signal?.aborted) throw new Error("Job cancelled");
  if (platformResult.exitCode !== 0) {
    throw new Error(formatCmdFailure("Composer platform compatibility check", platformResult));
  }

  if (operation.action === "require") {
    const inspection = await inspectComposerPlatform(projectDir, operation.packageName, platform);
    if (!inspection.compatible) throw new Error(`Package requires unavailable PHP-WASM extensions: ${inspection.missingExtensions.join(", ")}`);
  }

  return {
    vendorDir: (await fileExists(path.join(projectDir, "vendor"))) ? path.join(projectDir, "vendor") : null,
    publicBuildDir: null,
    files: [composerJson, path.join(projectDir, "composer.lock")],
  };
}

async function searchPackagist(query) {
  const normalized = String(query ?? "").trim();
  if (normalized.length < 2 || normalized.length > 100) throw new Error("Search must contain between 2 and 100 characters");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(`https://packagist.org/search.json?q=${encodeURIComponent(normalized)}&per_page=30`, {
      headers: { accept: "application/json", "user-agent": "Laravel-Playground-Companion/0.2" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Packagist search failed (${response.status})`);
    const payload = await response.json();
    const results = Array.isArray(payload?.results) ? payload.results : [];
    return results.slice(0, 30).map((item) => ({
      name: typeof item?.name === "string" ? item.name : "",
      description: typeof item?.description === "string" ? item.description : "",
      url: typeof item?.url === "string" ? item.url : "",
      repository: typeof item?.repository === "string" ? item.repository : "",
      downloads: Number.isFinite(item?.downloads) ? item.downloads : 0,
      favers: Number.isFinite(item?.favers) ? item.favers : 0,
    })).filter((item) => COMPOSER_PACKAGE_PATTERN.test(item.name));
  } finally {
    clearTimeout(timer);
  }
}

async function buildArtifacts(projectDir, options = {}) {
  const composerJson = path.join(projectDir, "composer.json");
  const packageJson = path.join(projectDir, "package.json");

  const logs = [];
  const commandOptions = {
    cwd: projectDir,
    signal: options.signal,
    onOutput: options.onOutput,
    jobId: options.jobId,
  };

  if (await fileExists(composerJson)) {
    await ensureLaravelRuntimeDirs(projectDir);
    await ensureLaravelEnvFile(projectDir);

    const args = ["install", "--no-interaction", "--no-progress", "--prefer-dist", "--optimize-autoloader"];
    if (DISABLE_COMPOSER_SCRIPTS) args.push("--no-scripts");
    options.onPhase?.("composer", "Installing Composer dependencies", 0.15);
    options.onLog?.(`$ composer ${args.join(" ")}`);
    logs.push({ step: "composer", cmd: `composer ${args.join(" ")}` });
    const res = await runCmd("composer", args, {
      ...commandOptions,
      env: {
        COMPOSER_ALLOW_SUPERUSER: "1",
        COMPOSER_DISABLE_XDEBUG_WARN: "1",
      },
    });
    if (res.aborted || options.signal?.aborted) throw new Error("Job cancelled");
    logs.push({ step: "composer", ...res });
    if (res.exitCode !== 0 && !DISABLE_COMPOSER_SCRIPTS) {
      const combined = `${res.stderr ?? ""}\n${res.stdout ?? ""}`;
      const looksLikeScriptFailure =
        combined.includes("post-autoload-dump") ||
        combined.includes("post-install-cmd") ||
        combined.includes("post-update-cmd") ||
        combined.includes("Script @php artisan") ||
        combined.includes("artisan package:discover");
      if (looksLikeScriptFailure) {
        const retryArgs = [...args, "--no-scripts"];
        logs.push({
          step: "composer",
          warn: "composer scripts failed; retrying with --no-scripts (package discovery will run at app runtime)",
          cmd: `composer ${retryArgs.join(" ")}`,
        });
        options.onLog?.("Composer scripts failed; retrying with --no-scripts", "stderr");
        options.onLog?.(`$ composer ${retryArgs.join(" ")}`);
        const retryRes = await runCmd("composer", retryArgs, {
          ...commandOptions,
          env: {
            COMPOSER_ALLOW_SUPERUSER: "1",
            COMPOSER_DISABLE_XDEBUG_WARN: "1",
          },
        });
        if (retryRes.aborted || options.signal?.aborted) throw new Error("Job cancelled");
        logs.push({ step: "composer", ...retryRes });
        if (retryRes.exitCode !== 0) {
          throw new Error(`composer install failed\n\n${formatCmdFailure("composer install", retryRes)}`);
        }
      } else {
        throw new Error(`composer install failed\n\n${formatCmdFailure("composer install", res)}`);
      }
    } else if (res.exitCode !== 0) {
      throw new Error(`composer install failed\n\n${formatCmdFailure("composer install", res)}`);
    }
  }

  if (await fileExists(packageJson)) {
    const lock = path.join(projectDir, "package-lock.json");
    const hasLock = await fileExists(lock);
    const installArgs = hasLock ? ["ci"] : ["install"];
    if (DISABLE_NPM_SCRIPTS) installArgs.push("--ignore-scripts");
    options.onPhase?.("npm-install", "Installing npm dependencies", 0.5);
    options.onLog?.(`$ npm ${installArgs.join(" ")}`);
    logs.push({ step: "npm", cmd: `npm ${installArgs.join(" ")}` });
    const installRes = await runCmd("npm", installArgs, commandOptions);
    if (installRes.aborted || options.signal?.aborted) throw new Error("Job cancelled");
    logs.push({ step: "npm", ...installRes });
    if (installRes.exitCode !== 0) throw new Error(`npm install failed\n\n${installRes.stderr || installRes.stdout}`);

    let scripts = null;
    try {
      scripts = JSON.parse(await fsp.readFile(packageJson, "utf-8"))?.scripts ?? null;
    } catch {
      scripts = null;
    }
    if (scripts && typeof scripts.build === "string") {
      options.onPhase?.("npm-build", "Building frontend assets", 0.75);
      options.onLog?.("$ npm run build");
      logs.push({ step: "npm", cmd: "npm run build" });
      const buildRes = await runCmd("npm", ["run", "build"], commandOptions);
      if (buildRes.aborted || options.signal?.aborted) throw new Error("Job cancelled");
      logs.push({ step: "npm", ...buildRes });
      if (buildRes.exitCode !== 0) throw new Error(`npm run build failed\n\n${buildRes.stderr || buildRes.stdout}`);
    }
  }

  const vendorDir = path.join(projectDir, "vendor");
  const publicBuildDir = path.join(projectDir, "public", "build");

  return {
    logs,
    vendorDir: (await fileExists(vendorDir)) ? vendorDir : null,
    publicBuildDir: (await fileExists(publicBuildDir)) ? publicBuildDir : null,
  };
}

async function streamArtifactZip(res, { vendorDir, publicBuildDir, files = [] }) {
  res.statusCode = 200;
  res.setHeader("content-type", "application/zip");
  res.setHeader("cache-control", "no-store");

  const archive = archiver("zip", { zlib: { level: 6 } });
  const responseFinished = new Promise((resolve, reject) => {
    res.once("finish", resolve);
    res.once("error", reject);
  });
  archive.on("error", (err) => {
    try {
      res.destroy(err);
    } catch {
      // ignore
    }
  });
  archive.pipe(res);

  if (vendorDir) archive.directory(vendorDir, "vendor");
  if (publicBuildDir) archive.directory(publicBuildDir, "public/build");
  for (const filePath of files) {
    if (!(await fileExists(filePath))) continue;
    archive.file(filePath, { name: path.basename(filePath) });
  }

  await archive.finalize();
  await responseFinished;
}

async function writeArtifactZip(outputPath, { vendorDir, publicBuildDir, files = [] }) {
  const output = fs.createWriteStream(outputPath);
  const archive = archiver("zip", { zlib: { level: 6 } });
  const outputFinished = new Promise((resolve, reject) => {
    output.once("close", resolve);
    output.once("error", reject);
    archive.once("error", reject);
  });
  archive.pipe(output);

  if (vendorDir) archive.directory(vendorDir, "vendor");
  if (publicBuildDir) archive.directory(publicBuildDir, "public/build");
  for (const filePath of files) {
    if (!(await fileExists(filePath))) continue;
    archive.file(filePath, { name: path.basename(filePath) });
  }

  await archive.finalize();
  await outputFinished;
}

async function runBackgroundJob(job, zipBytes, runner) {
  try {
    job.status = "running";
    setJobPhase(job, "extracting", "Preparing workspace", 0.05);
    job.tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `lp-job-${job.kind}-`));
    const projectDir = await extractZip(zipBytes, job.tmpRoot, job.cacheScope);
    if (job.controller.signal.aborted) throw new Error("Job cancelled");

    const artifacts = await runner(projectDir, {
      signal: job.controller.signal,
      jobId: job.id,
      onOutput: (stream, chunk) => appendJobOutput(job, stream, chunk),
      onLog: (message, stream = "stdout") => appendJobOutput(job, stream, `${message}\n`),
      onPhase: (phase, message, progress) => setJobPhase(job, phase, message, progress),
    });
    if (job.controller.signal.aborted) throw new Error("Job cancelled");

    setJobPhase(job, "packing", "Packaging generated artifacts", 0.9);
    const artifactPath = path.join(job.tmpRoot, "artifact.zip");
    await writeArtifactZip(artifactPath, artifacts);
    if (job.controller.signal.aborted) throw new Error("Job cancelled");
    job.artifactPath = artifactPath;
    finishJob(job, "succeeded");
  } catch (error) {
    const cancelled = job.controller.signal.aborted || (error instanceof Error && error.message === "Job cancelled");
    const message = error instanceof Error ? error.message : String(error);
    if (!cancelled) appendJobOutput(job, "stderr", `${message}\n`);
    finishJob(job, cancelled ? "cancelled" : "failed", cancelled ? null : message.slice(-20_000));
  } finally {
    activeJobs = Math.max(0, activeJobs - 1);
    if (job.status !== "succeeded") await cleanupJob(job);
  }
}

const server = createServer(async (req, res) => {
  if (!hostAllowed(req)) {
    sendJson(res, 421, { ok: false, error: "Companion only accepts localhost requests" });
    return;
  }

  if (!setCors(req, res)) {
    sendJson(res, 403, { ok: false, error: "Origin is not allowed" });
    return;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  const url = new URL(req.url ?? "/", "http://localhost");
  pruneJobs();
  if (req.method === "GET" && url.pathname === "/health") {
    sendJson(res, 200, { ok: true, version: VERSION, apiVersion: API_VERSION, mode: COMPANION_MODE ? "companion" : "remote" });
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/pair") {
    const origin = req.headers.origin ? String(req.headers.origin) : "";
    if (!origin || !pairingCodeOk(req)) {
      sendJson(res, 401, { ok: false, error: "Invalid pairing code" });
      return;
    }
    const token = crypto.randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + SESSION_TTL_MS;
    sessions.set(token, { origin, expiresAt });
    sendJson(res, 200, { ok: true, token, expiresAt: new Date(expiresAt).toISOString(), apiVersion: API_VERSION });
    return;
  }

  if (req.method === "GET" && url.pathname === "/v1/health") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Pairing required" });
      return;
    }
    const execution = await executionBackendStatus();
    sendJson(res, execution.ready ? 200 : 503, {
      ok: execution.ready,
      version: VERSION,
      apiVersion: API_VERSION,
      mode: COMPANION_MODE ? "companion" : "remote",
      execution,
      cache: await downloadCache.stats().catch(() => null),
    });
    return;
  }

  if (req.method === "GET" && url.pathname === "/v1/composer/search") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Pairing required" });
      return;
    }
    try {
      const results = await searchPackagist(url.searchParams.get("q"));
      sendJson(res, 200, { ok: true, results });
    } catch (error) {
      sendJson(res, 502, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if ((req.method === "GET" || req.method === "DELETE") && url.pathname === "/v1/cache") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Pairing required" });
      return;
    }
    if (req.method === "DELETE" && activeJobs > 0) {
      sendJson(res, 409, { ok: false, error: "Wait for active jobs to finish before clearing the cache" });
      return;
    }
    try {
      if (req.method === "DELETE") await downloadCache.clear();
      sendJson(res, 200, { ok: true, cache: await downloadCache.stats() });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "GET" && url.pathname === "/v1/jobs") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Pairing required" });
      return;
    }
    const ownerToken = readBearerToken(req);
    const ownedJobs = [...jobs.values()]
      .filter((job) => safeTokenEqual(job.ownerToken, ownerToken))
      .sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt))
      .slice(0, 20)
      .map(publicJob);
    sendJson(res, 200, { ok: true, jobs: ownedJobs });
    return;
  }

  const jobRoute = url.pathname.match(/^\/v1\/jobs\/([a-zA-Z0-9-]+)(?:\/(events|artifact))?$/);
  if (jobRoute && (req.method === "GET" || req.method === "DELETE")) {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Pairing required" });
      return;
    }
    const job = findOwnedJob(req, jobRoute[1]);
    if (!job) {
      sendJson(res, 404, { ok: false, error: "Job not found" });
      return;
    }

    if (req.method === "GET" && !jobRoute[2]) {
      sendJson(res, 200, { ok: true, job: publicJob(job) });
      return;
    }

    if (req.method === "GET" && jobRoute[2] === "events") {
      res.statusCode = 200;
      res.setHeader("content-type", "application/x-ndjson; charset=utf-8");
      res.setHeader("cache-control", "no-store, no-transform");
      res.setHeader("x-content-type-options", "nosniff");
      res.setHeader("x-accel-buffering", "no");
      res.flushHeaders?.();
      for (const event of job.events) res.write(`${JSON.stringify(event)}\n`);
      if (job.status === "succeeded" || job.status === "failed" || job.status === "cancelled") {
        res.end();
      } else {
        job.listeners.add(res);
        const heartbeat = setInterval(() => {
          try {
            res.write("\n");
          } catch {}
        }, 15_000);
        res.on("close", () => {
          clearInterval(heartbeat);
          job.listeners.delete(res);
        });
      }
      return;
    }

    if (req.method === "GET" && jobRoute[2] === "artifact") {
      if (job.status !== "succeeded" || !job.artifactPath || !(await fileExists(job.artifactPath))) {
        sendJson(res, 409, { ok: false, error: "Job artifact is not ready" });
        return;
      }
      const stat = await fsp.stat(job.artifactPath);
      res.statusCode = 200;
      res.setHeader("content-type", "application/zip");
      res.setHeader("content-length", String(stat.size));
      res.setHeader("cache-control", "no-store");
      try {
        await pipeline(fs.createReadStream(job.artifactPath), res);
      } catch (error) {
        res.destroy(error instanceof Error ? error : new Error(String(error)));
      }
      return;
    }

    if (req.method === "DELETE" && !jobRoute[2]) {
      if (job.status === "queued" || job.status === "running") {
        setJobPhase(job, "cancelling", "Stopping the active process", job.progress);
        job.controller.abort();
        sendJson(res, 202, { ok: true, job: publicJob(job) });
      } else {
        sendJson(res, 200, { ok: true, job: publicJob(job) });
      }
      return;
    }

    sendJson(res, 405, { ok: false, error: "Method not allowed" });
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/jobs/composer") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.setHeader("retry-after", "5");
      sendJson(res, 429, { ok: false, error: "Companion is already running the maximum number of jobs" });
      return;
    }

    activeJobs += 1;
    try {
      const operation = parseComposerAction(req);
      const platform = parsePhpPlatform(req);
      const zipBytes = await readBody(req, { maxBytes: MAX_ZIP_BYTES });
      const job = createJob(req, "composer");
      sendJson(res, 202, { ok: true, job: publicJob(job) });
      void runBackgroundJob(job, zipBytes, (projectDir, options) => runComposerAction(projectDir, operation, platform, options));
    } catch (error) {
      activeJobs = Math.max(0, activeJobs - 1);
      sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/jobs/build") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.setHeader("retry-after", "5");
      sendJson(res, 429, { ok: false, error: "Companion is already running the maximum number of jobs" });
      return;
    }

    activeJobs += 1;
    try {
      const zipBytes = await readBody(req, { maxBytes: MAX_ZIP_BYTES });
      const job = createJob(req, "build");
      sendJson(res, 202, { ok: true, job: publicJob(job) });
      void runBackgroundJob(job, zipBytes, (projectDir, options) => buildArtifacts(projectDir, options));
    } catch (error) {
      activeJobs = Math.max(0, activeJobs - 1);
      sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/composer") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.setHeader("retry-after", "5");
      sendJson(res, 429, { ok: false, error: "Companion is already running the maximum number of jobs" });
      return;
    }

    let tmpRoot = null;
    activeJobs += 1;
    try {
      const operation = parseComposerAction(req);
      const platform = parsePhpPlatform(req);
      const zipBytes = await readBody(req, { maxBytes: MAX_ZIP_BYTES });
      tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lp-composer-"));
      const projectDir = await extractZip(zipBytes, tmpRoot, String(req.headers.origin ?? readBearerToken(req)));
      const artifacts = await runComposerAction(projectDir, operation, platform);
      res.setHeader("x-lp-composer-package", operation.packageName);
      res.setHeader("x-lp-composer-action", operation.action);
      await streamArtifactZip(res, artifacts);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: message });
      else res.destroy(error instanceof Error ? error : new Error(message));
    } finally {
      activeJobs -= 1;
      if (tmpRoot) fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  if (req.method === "POST" && url.pathname === "/v1/composer/preflight") {
    if (!sessionAuthOk(req, { allowPairingCode: !COMPANION_MODE })) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }
    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.setHeader("retry-after", "5");
      sendJson(res, 429, { ok: false, error: "Companion is already running the maximum number of jobs" });
      return;
    }

    let tmpRoot = null;
    activeJobs += 1;
    try {
      const operation = parseComposerAction(req);
      if (operation.action !== "require") throw new Error("Preflight only supports package installation");
      const platform = parsePhpPlatform(req);
      const zipBytes = await readBody(req, { maxBytes: MAX_ZIP_BYTES });
      tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lp-composer-preflight-"));
      const projectDir = await extractZip(zipBytes, tmpRoot, String(req.headers.origin ?? readBearerToken(req)));
      const result = await runComposerPreflight(projectDir, operation, platform);
      sendJson(res, 200, { ok: true, result });
    } catch (error) {
      sendJson(res, 500, { ok: false, error: error instanceof Error ? error.message : String(error) });
    } finally {
      activeJobs -= 1;
      if (tmpRoot) fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
    return;
  }

  if (req.method === "POST" && (url.pathname === "/v1/build" || url.pathname === "/build")) {
    const allowLegacyPairingCode = !COMPANION_MODE && url.pathname === "/build";
    if (!sessionAuthOk(req, { allowPairingCode: allowLegacyPairingCode })) {
      sendJson(res, 401, { ok: false, error: "Unauthorized" });
      return;
    }

    if (activeJobs >= MAX_CONCURRENT_JOBS) {
      res.setHeader("retry-after", "5");
      sendJson(res, 429, { ok: false, error: "Companion is already running the maximum number of jobs" });
      return;
    }

    let tmpRoot = null;
    activeJobs += 1;
    try {
      const zipBytes = await readBody(req, { maxBytes: MAX_ZIP_BYTES });
      tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lp-tooling-"));
      const projectDir = await extractZip(zipBytes, tmpRoot, String(req.headers.origin ?? readBearerToken(req)));
      const { vendorDir, publicBuildDir } = await buildArtifacts(projectDir);
      await streamArtifactZip(res, { vendorDir, publicBuildDir });
      return;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: msg });
      else res.destroy(e instanceof Error ? e : new Error(msg));
      return;
    } finally {
      activeJobs -= 1;
      if (tmpRoot) fsp.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
    }
  }

  sendJson(res, 404, { ok: false, error: "Not found" });
});

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? (COMPANION_MODE ? "127.0.0.1" : "0.0.0.0");
server.on("error", (error) => {
  process.stderr.write(`Companion failed to start: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
server.listen(PORT, HOST, () => {
  process.stdout.write(`Laravel Playground Companion v${VERSION}\n`);
  process.stdout.write(`Listening on http://${HOST}:${server.address().port}\n`);
  process.stdout.write(`Execution backend: ${EXECUTION_BACKEND}\n`);
  if (!configuredPairingCode) process.stdout.write(`Pairing code: ${PAIRING_CODE}\n`);
  if (!CORS_ORIGINS.length) process.stdout.write("Browser pairing is disabled until CORS_ORIGINS is configured.\n");
});
