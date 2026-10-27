/// <reference lib="webworker" />

import type { PHP } from "@php-wasm/universal";
import {
  PHP as PHPWeb,
  fileExists,
  listFiles,
  loadWebRuntime,
  mkdir,
  readFileAsBuffer,
  readFileAsText,
  rm,
  writeFile
} from "@php-wasm/web";
import { buildDefaultEnv } from "./laravelEnv";
import { createIdbfsMount } from "./idbfs";
import { artisanWrapperPhp } from "./artisanWrapper";
import { installRootfsSample, installRootfsZip, type RootfsSample } from "./rootfs";
import type {
  ArtisanResult,
  FsEntry,
  RpcErr,
  RpcRequest,
  RpcResponse,
  StatusResult
} from "./rpc";

type Runtime = {
  phpWeb: PHP;
  syncWorkspace: (populate: boolean) => Promise<void>;
  mode: "laravel" | "stub";
  hasRootfsZip: boolean;
};

let initPromise: Promise<Runtime> | null = null;
let lock: Promise<void> = Promise.resolve();

function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function fetchRootfsZip(): Promise<Uint8Array | null> {
  const res = await fetch("/rootfs.zip", { cache: "no-store" });
  if (!res.ok) return null;
  return new Uint8Array(await res.arrayBuffer());
}

async function fetchRootfsSample(): Promise<RootfsSample> {
  const res = await fetch("/rootfs-sample.json", { cache: "no-store" });
  if (!res.ok) {
    return {
      files: {
        "public/index.php": `<?php header('Content-Type: text/html; charset=utf-8'); ?><!doctype html><html><body><h1>Laravel Playground</h1><p>rootfs.zip not found. Run <code>pnpm base-image</code> to build a real Laravel 12 filesystem.</p></body></html>`,
        "routes/web.php": "<?php\n\n// Run `pnpm base-image` for real Laravel routes.\n"
      }
    };
  }
  return (await res.json()) as RootfsSample;
}

async function ensureWorkspaceBootstrapped(php: PHP, syncWorkspace: (populate: boolean) => Promise<void>): Promise<Runtime> {
  const marker = "/workspace/.playground_bootstrapped";
  const hasMarker = await fileExists(php, marker);
  let mode: "laravel" | "stub" = "laravel";
  let hasRootfsZip = false;

  if (!hasMarker) {
    await mkdir(php, "/workspace", { recursive: true });
    await mkdir(php, "/workspace/database", { recursive: true });
    await mkdir(php, "/workspace/storage", { recursive: true });
    await mkdir(php, "/workspace/bootstrap/cache", { recursive: true });

    const zipBytes = await fetchRootfsZip();
    if (zipBytes) {
      hasRootfsZip = true;
      await installRootfsZip(php, zipBytes);
    } else {
      mode = "stub";
      const sample = await fetchRootfsSample();
      await installRootfsSample(php, sample);
    }

    const envPath = "/workspace/.env";
    if (!(await fileExists(php, envPath))) {
      const env = buildDefaultEnv(self.location.origin);
      await writeFile(php, envPath, new TextEncoder().encode(env));
    }

    const dbPath = "/workspace/database/database.sqlite";
    if (!(await fileExists(php, dbPath))) {
      await writeFile(php, dbPath, new Uint8Array());
    }

    await writeFile(php, marker, new TextEncoder().encode(new Date().toISOString()));
    await syncWorkspace(false);
  } else {
    // Best-effort detection so the UI can display hints.
    hasRootfsZip = (await fileExists(php, "/workspace/vendor/autoload.php")) || (await fetch("/rootfs.zip").then((r) => r.ok, () => false));
    mode = (await fileExists(php, "/workspace/vendor/autoload.php")) ? "laravel" : "stub";
  }

  return { phpWeb: php, syncWorkspace, mode, hasRootfsZip };
}

async function initRuntime(): Promise<Runtime> {
  const absoluteUrl = `${self.location.origin}/preview`;
  // Preload the runtime so subsequent PHP.load calls are faster.
  await loadWebRuntime("8.3");

  const phpWeb = (await (PHPWeb as any).load("8.3", {
    requestHandler: {
      documentRoot: "/workspace/public",
      absoluteUrl,
      getFileNotFoundAction: () => ({ type: "internal-redirect", url: "/index.php" })
    }
  })) as PHP;

  const idbfs = createIdbfsMount();
  await (phpWeb as any).mount("/workspace", idbfs.handler);
  await idbfs.sync(true);

  return ensureWorkspaceBootstrapped(phpWeb, idbfs.sync);
}

async function getRuntime(): Promise<Runtime> {
  if (!initPromise) initPromise = initRuntime();
  return initPromise;
}

function toHeadersObject(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

async function handlePreviewFetch(request: Request): Promise<Response> {
  const runtime = await getRuntime();
  const url = new URL(request.url);
  const internalPath = url.pathname.replace(/^\/preview/, "") || "/";
  const internalUrl = `${internalPath}${url.search}`;
  const method = request.method.toUpperCase();
  const headers = toHeadersObject(request.headers);
  const body = method === "GET" || method === "HEAD" ? undefined : new Uint8Array(await request.arrayBuffer());

  const phpResponse = await (runtime.phpWeb as any).request({
    url: internalUrl,
    method,
    headers,
    body
  });

  const responseHeaders = new Headers();
  for (const [k, v] of Object.entries(phpResponse.headers ?? {})) {
    if (Array.isArray(v)) v.forEach((vv) => responseHeaders.append(k, vv));
    else responseHeaders.set(k, v);
  }

  return new Response(phpResponse.bytes, {
    status: phpResponse.httpStatusCode ?? 200,
    headers: responseHeaders
  });
}

async function listEntries(path: string): Promise<FsEntry[]> {
  const runtime = await getRuntime();
  const names = await listFiles(runtime.phpWeb, path);
  const out: FsEntry[] = [];
  for (const name of names) {
    if (name === "." || name === "..") continue;
    const entryPath = path.endsWith("/") ? `${path}${name}` : `${path}/${name}`;
    // listFiles returns names in a directory; if listFiles succeeds on entryPath, it's a dir.
    let type: "file" | "dir" = "file";
    try {
      await listFiles(runtime.phpWeb, entryPath);
      type = "dir";
    } catch {
      type = "file";
    }
    out.push({ name, path: entryPath, type });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function runArtisan(args: string[]): Promise<ArtisanResult> {
  const runtime = await getRuntime();

  const phpCli = (await (PHPWeb as any).load("8.3")) as PHP;
  const idbfs = createIdbfsMount();
  await (phpCli as any).mount("/workspace", idbfs.handler);
  await idbfs.sync(true);

  const argsPath = "/workspace/.playground_artisan_args.json";
  const wrapperPath = "/workspace/.playground_artisan_wrapper.php";

  await writeFile(phpCli, argsPath, new TextEncoder().encode(JSON.stringify(args)));
  await writeFile(phpCli, wrapperPath, new TextEncoder().encode(artisanWrapperPhp(argsPath)));

  let stdout = "";
  let stderr = "";
  try {
    const result = await (phpCli as any).run({
      scriptPath: wrapperPath
    });
    stdout = result?.stdout ?? "";
    stderr = result?.stderr ?? "";
  } catch (e) {
    stderr = String(e);
    await idbfs.sync(false);
    return { exitCode: 1, stdout, stderr };
  }

  await idbfs.sync(false);
  await runtime.syncWorkspace(false);
  return { exitCode: 0, stdout, stderr };
}

async function resetWorkspace(): Promise<void> {
  const runtime = await getRuntime();
  // Brutal wipe: remove everything under /workspace except the mount root, then re-bootstrap.
  const entries = await listFiles(runtime.phpWeb, "/workspace");
  for (const name of entries) {
    if (name === "." || name === "..") continue;
    if (name === "lost+found") continue;
    const p = `/workspace/${name}`;
    await rm(runtime.phpWeb, p, { recursive: true, force: true });
  }
  await runtime.syncWorkspace(false);

  // Force re-init on next request/message
  initPromise = null;
}

async function exportWorkspaceZip(): Promise<ArrayBuffer> {
  const runtime = await getRuntime();
  const { zipSync } = await import("fflate");
  const files: Record<string, Uint8Array> = {};

  const walk = async (dir: string, rel: string) => {
    const entries = await listFiles(runtime.phpWeb, dir);
    for (const name of entries) {
      if (name === "." || name === "..") continue;
      const abs = `${dir}/${name}`.replace(/\/+/g, "/");
      const childRel = rel ? `${rel}/${name}` : name;
      try {
        await listFiles(runtime.phpWeb, abs);
        await walk(abs, childRel);
      } catch {
        files[childRel] = await readFileAsBuffer(runtime.phpWeb, abs);
      }
    }
  };

  await walk("/workspace", "");
  const zipped = zipSync(files, { level: 6 });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength);
}

function reply<T>(port: MessagePort, message: RpcResponse<T>) {
  port.postMessage(message);
}

function err(id: string, error: unknown): RpcErr {
  return { id, ok: false, error: error instanceof Error ? error.message : String(error) };
}

async function handleRpc(req: RpcRequest): Promise<RpcResponse<any>> {
  try {
    if (req.type === "runtime/status") {
      const runtime = await getRuntime();
      const result: StatusResult = { ready: true, hasRootfsZip: runtime.hasRootfsZip, mode: runtime.mode };
      return { id: req.id, ok: true, result };
    }
    if (req.type === "fs/list") {
      const result = await listEntries(req.path);
      return { id: req.id, ok: true, result };
    }
    if (req.type === "fs/readText") {
      const runtime = await getRuntime();
      const result = await readFileAsText(runtime.phpWeb, req.path);
      return { id: req.id, ok: true, result };
    }
    if (req.type === "fs/writeText") {
      const runtime = await getRuntime();
      await writeFile(runtime.phpWeb, req.path, new TextEncoder().encode(req.text));
      await runtime.syncWorkspace(false);
      return { id: req.id, ok: true, result: true };
    }
    if (req.type === "artisan/run") {
      const result = await runArtisan(req.args);
      return { id: req.id, ok: true, result };
    }
    if (req.type === "workspace/reset") {
      await resetWorkspace();
      return { id: req.id, ok: true, result: true };
    }
    if (req.type === "workspace/exportZip") {
      const result = await exportWorkspaceZip();
      return { id: req.id, ok: true, result };
    }
    const _exhaustive: never = req;
    return { id: (req as any).id ?? "unknown", ok: false, error: `Unknown request: ${(req as any).type}` };
  } catch (e) {
    return err(req.id, e);
  }
}

export function initLaravelPlaygroundServiceWorker() {
  self.addEventListener("install", (event) => {
    event.waitUntil(self.skipWaiting());
  });
  self.addEventListener("activate", (event) => {
    event.waitUntil(self.clients.claim());
  });

  self.addEventListener("fetch", (event: FetchEvent) => {
    const url = new URL(event.request.url);
    if (!url.pathname.startsWith("/preview")) return;
    event.respondWith(
      withLock(async () => {
        const runtime = await getRuntime();
        // Ensure latest FS state is available for requests.
        await runtime.syncWorkspace(true);
        const response = await handlePreviewFetch(event.request);
        // Persist any changes (sessions/cache/logs).
        await runtime.syncWorkspace(false);
        return response;
      })
    );
  });

  self.addEventListener("message", (event: ExtendableMessageEvent) => {
    const port = event.ports?.[0];
    if (!port) return;
    const req = event.data as RpcRequest;
    event.waitUntil(
      withLock(async () => {
        const res = await handleRpc(req);
        reply(port, res);
      })
    );
  });
}
