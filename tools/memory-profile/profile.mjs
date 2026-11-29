import { execFile, spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { parseArgs, promisify } from "node:util";
import { chromium } from "../../apps/playground/node_modules/@playwright/test/index.mjs";

const runCommand = promisify(execFile);
const options = parseArgs({
  options: {
    "app-dir": { type: "string", default: fileURLToPath(new URL("../../apps/playground/", import.meta.url)) },
    "cached-profile": { type: "string" },
    builds: { type: "string", default: "0" },
    "node-probe": { type: "boolean" },
    "node-clean-first": { type: "boolean" },
    "tooling-recovery": { type: "boolean" },
    "hold-setup-node": { type: "boolean" },
    "php-baseline": { type: "boolean" },
    "php-details": { type: "boolean" },
    "fresh-setup": { type: "boolean" },
    prepared: { type: "boolean" },
    "prepared-bundle": { type: "string" },
    "prepared-handoff": { type: "boolean" },
    "prepared-release": { type: "string" },
    "existing-preview": { type: "boolean" },
    "network-kbps": { type: "string" },
    "walk-plan": { type: "string" },
    dist: { type: "string", default: "dist" },
    scenario: { type: "string" },
    runs: { type: "string", default: "3" },
    output: { type: "string" },
    port: { type: "string", default: "43933" },
    "idle-seconds": { type: "string", default: "30" },
  },
}).values;
const runs = Number(options.runs);
const idle = Number(options["idle-seconds"]) * 1000;
const port = Number(options.port);
const cachedProfile = options["cached-profile"];
const builds = Number(options.builds);
const prepared = Boolean(options.prepared);
const networkKbps = Number(options["network-kbps"] || 0);
const walkPlan = options["walk-plan"] ? JSON.parse(await readFile(options["walk-plan"], "utf8")) : null;
if (!["welcome", "gymie"].includes(options.scenario) || !options.output ||
    ((cachedProfile || builds || options["node-probe"] || options["tooling-recovery"]) && options.scenario !== "gymie") ||
    (options["node-clean-first"] && !options["node-probe"]) ||
    (options["hold-setup-node"] && (!options["node-probe"] || cachedProfile)) ||
    (options["php-details"] && !options["php-baseline"]) ||
    (options["fresh-setup"] && (options.scenario !== "gymie" || cachedProfile || builds || options["node-probe"] || options["tooling-recovery"])) ||
    (prepared && !options["fresh-setup"]) ||
    (!prepared && (options["prepared-bundle"] || options["prepared-handoff"] || options["prepared-release"])) ||
    (options["prepared-release"] && (!options["existing-preview"] || !/^playground-[a-f0-9]{40}-[1-9][0-9]{0,15}$/.test(options["prepared-release"]))) ||
    (!Number.isFinite(networkKbps) || networkKbps < 0 || (networkKbps > 0 && !options["fresh-setup"])) ||
    (options["php-baseline"] && (!cachedProfile || builds || options["node-probe"] || options["tooling-recovery"] || walkPlan)) ||
    (walkPlan && (!cachedProfile || !Array.isArray(walkPlan) || walkPlan.some(call => !["allFiles", "listVendorFrontendFiles"].includes(call.method)))) ||
    !Number.isInteger(builds) || builds < 0 ||
    !Number.isInteger(runs) || runs < 1 || !Number.isFinite(idle) || idle < 2000 ||
    !Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error("Specify --scenario welcome|gymie --output DIRECTORY. Optional --runs, --port, --idle-seconds, --app-dir, --dist, --cached-profile, --builds, --node-probe, --node-clean-first, --tooling-recovery, --hold-setup-node, --php-baseline, --php-details, --fresh-setup, --prepared, --prepared-bundle, --prepared-handoff, --prepared-release, --existing-preview, --network-kbps and --walk-plan.");
}
if (process.platform !== "darwin") throw new Error("Whole-browser physical footprint requires the macOS proc_pid_rusage sampler.");
const sha = "41901d0aa47dc9fb66558a131e612ff86b0ce177";
const gymie = options.scenario === "gymie";
const origin = "http://127.0.0.1:" + port;
const preparedPage = new URL("/prebuilt-workspace.html", origin);
if (options["prepared-release"]) preparedPage.searchParams.set("release", options["prepared-release"]);
const appDir = resolve(options["app-dir"]);
const out = resolve(options.output);
await mkdir(out, { recursive: true, mode: 0o700 });
const helperDir = await mkdtemp(resolve(tmpdir(), "lp-footprint-"));
const footprint = resolve(helperDir, "page-memory");
const source = fileURLToPath(new URL("./page-memory.c", import.meta.url));
let server;
const serverEnv = {
  ...process.env,
  ...(prepared ? { VITE_PLAYGROUND_PREBUILT_EXPERIMENT: "true" } : {}),
  ...(options["prepared-bundle"] ? { PLAYGROUND_LOCAL_PREBUILT_DIR: resolve(options["prepared-bundle"]) } : {}),
  VITE_PLAYGROUND_MODE: gymie ? "dedicated" : "standard",
  ...(gymie ? {
    VITE_PLAYGROUND_REPOSITORY: "lubusIN/gymie",
    VITE_PLAYGROUND_REF: sha,
    VITE_PLAYGROUND_NETWORK_MODE: "restricted",
    VITE_PLAYGROUND_NETWORK_APPROVED: "true",
    VITE_PLAYGROUND_NETWORK_ALLOW_WRITES: "false",
    VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS: "https://ui-avatars.com,https://fonts.bunny.net",
  } : {}),
};

async function openCdp(profile) {
  let endpoint;
  for (let attempt = 0; attempt < 60; attempt++) {
    try {
      const [debugPort] = (await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split("\n");
      const response = await fetch("http://127.0.0.1:" + debugPort + "/json/version");
      endpoint = (await response.json()).webSocketDebuggerUrl;
      if (endpoint) break;
    } catch {}
    await delay(150);
  }
  if (!endpoint) throw new Error("Chrome DevTools socket did not start");
  const socket = new WebSocket(endpoint);
  await new Promise((ready, fail) => {
    socket.addEventListener("open", ready, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  const pending = new Map();
  const listeners = new Map();
  let nextId = 0;
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method) {
      listeners.get(message.sessionId + ":" + message.method)?.(message.params);
      return;
    }
    const command = pending.get(message.id);
    if (!command) return;
    clearTimeout(command.timer);
    pending.delete(message.id);
    if (message.error) command.fail(new Error(message.error.message));
    else command.ready(message.result);
  });
  return {
    close: () => socket.close(),
    onEvent(method, sessionId, listener) {
      const key = sessionId + ":" + method;
      listeners.set(key, listener);
      return () => listeners.delete(key);
    },
    send: (method, params = {}, sessionId, timeout = 3500) => new Promise((ready, fail) => {
      const id = ++nextId;
      const timer = setTimeout(() => {
        pending.delete(id);
        fail(new Error(method + " timed out"));
      }, timeout);
      pending.set(id, { timer, ready, fail });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    }),
  };
}

async function recordPhpDetails(cdp, page, path) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  const worker = targetInfos.find(target => target.type === "worker" && target.url.includes("worker-thread"));
  if (!worker) throw new Error("The PHP worker is required for heap diagnostics");
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
  await writeFile(path, "", { flag: "wx", mode: 0o600 });
  const unsubscribe = cdp.onEvent("HeapProfiler.addHeapSnapshotChunk", sessionId, ({ chunk }) => appendFileSync(path, chunk));
  try {
    await cdp.send("HeapProfiler.takeHeapSnapshot", { reportProgress: false }, sessionId, 180000);
  } finally {
    unsubscribe();
    await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
  }
  return page.evaluate(async () => {
    const api = await window.__getPlaygroundApi();
    const inventory = await api.runPhp(["-r", `
      $groups = [];
      $largest = [];
      foreach (['/workspace', '/internal/shared'] as $root) {
        $tree = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($root, FilesystemIterator::SKIP_DOTS));
        foreach ($tree as $file) {
          if ($file->isLink() || !$file->isFile()) continue;
          $path = $file->getPathname();
          $bucket = $root;
          if ($root === '/workspace') {
            $bucket = $root . '/' . explode('/', substr($path, strlen($root) + 1), 2)[0];
          }
          $bytes = $file->getSize();
          $groups[$bucket] ??= ['files' => 0, 'bytes' => 0];
          $groups[$bucket]['files'] += 1;
          $groups[$bucket]['bytes'] += $bytes;
          if ($bytes >= 1024 * 1024) $largest[$path] = $bytes;
        }
      }
      arsort($largest);
      echo json_encode(['groups' => $groups, 'largest' => array_slice($largest, 0, 30, true)]);
    `]);
    if (inventory.exitCode !== 0) throw new Error(inventory.stderr || inventory.stdout || "VFS inventory failed");
    return { inventory: JSON.parse(inventory.stdout), memory: await api.getMemoryConfig(), platform: await api.getPhpPlatform() };
  });
}

async function processMemory(cdp) {
  const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
  const { stdout } = await runCommand(footprint, processInfo.map(({ id }) => String(id)), { timeout: 2000 });
  const types = new Map(processInfo.map(({ id, type }) => [id, type]));
  return {
    expected: types.size,
    processes: stdout.trim().split("\n").filter(Boolean).map(line => {
      const [pid, physicalBytes, rssBytes] = line.split(" ").map(Number);
      return { pid, type: types.get(pid), physicalBytes, rssBytes };
    }),
  };
}

async function workerMemory(cdp) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  const targets = targetInfos.filter(target => ["page", "worker", "service_worker", "shared_worker", "iframe"].includes(target.type));
  return Promise.all(targets.map(async target => {
    const name = target.type === "page" || target.type === "iframe" ? target.type :
      target.type + ":" + new URL(target.url || "about:blank").pathname.split("/").pop();
    let sessionId;
    try {
      ({ sessionId } = await cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true }));
      const heap = await cdp.send("Runtime.getHeapUsage", {}, sessionId);
      const result = target.type === "worker" && name.includes("worker-thread") ?
        await cdp.send("Runtime.evaluate", { expression: "self.__lpPhpSample?.()", returnByValue: true }, sessionId) : null;
      return { name, ...heap, phpRuntimes: result?.result?.value };
    } catch (error) {
      return { name, error: error.message };
    } finally {
      if (sessionId) await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
    }
  }));
}

function startSampling(interval, sample) {
  const abort = new AbortController();
  const finished = (async () => {
    while (!abort.signal.aborted) {
      await sample();
      await delay(interval, undefined, { signal: abort.signal }).catch(() => {});
    }
  })();
  return async () => {
    abort.abort();
    await finished;
  };
}

async function profile(run) {
  const file = resolve(out, options.scenario + "-" + run + ".jsonl");
  await writeFile(file, "", { flag: "wx", mode: 0o600 });
  const profileDir = await mkdtemp(resolve(tmpdir(), "lp-chrome-profile-"));
  const started = performance.now();
  let phase = "blank", context, cdp, completedAt;
  const stop = [];
  const emit = (kind, value = {}) => appendFileSync(file, JSON.stringify({
    ...value, kind, phase, ms: Math.round(performance.now() - started),
  }) + "\n");
  const mark = (next, value = {}) => { phase = next; emit("mark", value); };
  async function sample(kind, read) {
    const initiated = phase;
    const observedMs = Math.round(performance.now() - started);
    try { emit(kind, { ...(await read()), observedPhase: initiated, observedMs }); }
    catch (error) { emit("sample-error", { metric: kind, error: error.message }); }
  }
  try {
    if (cachedProfile) await cp(resolve(cachedProfile), profileDir, { recursive: true });
    context = await chromium.launchPersistentContext(profileDir, {
      channel: "chrome", headless: true, args: ["--remote-debugging-port=0", "--disable-background-networking"],
    });
    cdp = await openCdp(profileDir);
    const page = context.pages()[0];
    const requests = { count: 0, origins: {} };
    if (options["fresh-setup"]) {
      context.on("request", request => {
        const target = new URL(request.url()).origin;
        requests.count++;
        requests.origins[target] = (requests.origins[target] ?? 0) + 1;
      });
      if (networkKbps) {
        const network = await context.newCDPSession(page);
        await network.send("Network.enable");
        await network.send("Network.emulateNetworkConditions", {
          offline: false, latency: 70, downloadThroughput: networkKbps * 125, uploadThroughput: networkKbps * 125,
        });
      }
    }
    if (options["hold-setup-node"]) {
      await page.addInitScript(() => {
        if (self !== top) return;
        let runtime;
        Object.defineProperty(window, "__lpNodeRuntime", {
          configurable: true,
          get: () => runtime,
          set(value) {
            if (value === runtime) return;
            runtime = value;
            const dispose = value.dispose;
            value.dispose = async function () {
              value.dispose = dispose;
              return false;
            };
          },
        });
      });
    }
    await page.exposeBinding("recordPhpRuntime", ({ frame }, value) => { if (frame === page.mainFrame()) emit("runtime", value); });
    await page.exposeBinding("recordNodeRuntime", ({ frame }, value) => { if (frame === page.mainFrame()) emit("node", value); });
    if (prepared) {
      await page.exposeBinding("recordPreparedWorkspace", ({ frame }, value) => { if (frame === page.mainFrame()) emit("prepared", value); });
      await page.addInitScript(() => {
        if (self !== top) return;
        addEventListener("lp:prepared-workspace", event => void window.recordPreparedWorkspace(event.detail));
      });
    }
    if (options["fresh-setup"]) {
      await page.exposeBinding("recordComposerScript", ({ frame }, action) => { if (frame === page.mainFrame()) emit("composer-script", { action }); });
      await page.addInitScript(() => {
        if (self !== top) return;
        const fragments = new Map();
        addEventListener("lp:composer-output", event => {
          const { stream, chunk } = event.detail ?? {};
          if (typeof chunk !== "string") return;
          const lines = ((fragments.get(stream) ?? "") + chunk).split(/\r?\n/);
          fragments.set(stream, lines.pop().slice(-2048));
          for (const raw of lines) {
            const line = raw.replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, "");
            const command = line.match(/^\s*>\s*@php\s+(?:artisan\s+([\w:-]+)|(-r)(?=\s|$))/);
            if (command) void window.recordComposerScript(command[1] ? "php artisan " + command[1] : "php -r");
          }
        });
      });
    }
    await page.addInitScript(() => {
      if (self !== top) return;
      addEventListener("lp:log", event => {
        if (event.detail?.message === "PHP runtime profile") void window.recordPhpRuntime(event.detail.data);
      });
      addEventListener("lp:node-profile", event => { void window.recordNodeRuntime(event.detail); });
    });
    emit("meta", {
      scenario: cachedProfile ? "gymie-cached" : options.scenario,
      run,
      chrome: context.browser()?.version(),
      node: process.version,
      sha: gymie ? sha : undefined,
      idleMs: idle,
      holdSetupNode: options["hold-setup-node"] || undefined,
      phpBaseline: options["php-baseline"] || undefined,
      freshSetup: options["fresh-setup"] || undefined,
      prepared,
      networkKbps,
    });
    stop.push(startSampling(options["fresh-setup"] ? 350 : 900, () => sample("process", () => processMemory(cdp))));
    stop.push(startSampling(options["fresh-setup"] ? 1150 : 3200, () => sample("workers", async () => ({ targets: await workerMemory(cdp) }))));
    await delay(cachedProfile && !options["php-baseline"] ? 2500 : idle);
    if (!gymie) {
      mark("welcome");
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { name: "Get started.", exact: true }).waitFor({ timeout: 45000 });
      mark("welcome-idle");
      await delay(idle);
      completedAt = Math.round(performance.now() - started);
      return;
    }

    for (const visit of cachedProfile ? ["cached"] : options["fresh-setup"] ? ["cold"] : ["cold", "cached"]) {
      mark(visit);
      await page.goto(prepared ? preparedPage.href : origin, { waitUntil: "domcontentloaded" });
      if (prepared) {
        await page.getByRole("button", { name: "Restore prepared workspace" }).click();
        await page.locator('iframe[title="preview"]').waitFor({ timeout: 120000 }).catch(async error => {
          throw new Error((await page.locator("#status").innerText()) + " " + error.message);
        });
      }
      const preview = page.frameLocator('iframe[title="preview"]');
      await preview.getByRole("heading", { name: "Dashboard", exact: true }).waitFor({ timeout: visit === "cold" ? 420000 : 60000 });
      const iframe = await page.locator('iframe[title="preview"]').elementHandle();
      const frame = await iframe?.contentFrame();
      await frame?.waitForFunction(() => Boolean(window.Livewire), undefined, { timeout: 45000 });
      const health = await frame?.evaluate(() => ({
        origin: self.origin,
        livewire: Boolean(window.Livewire),
        title: document.title,
      }));
      if (!health?.livewire || health.origin !== origin) throw new Error("Gymie did not load the trusted interactive workload");
      const nodeStatus = await page.evaluate(() => window.__lpNodeRuntime.getStatus());
      mark(visit + "-first-preview", { ...health, nodeStatus });
      if (options["prepared-handoff"]) {
        mark("editor-handoff");
        await page.locator("#normal-launch").click();
        await page.waitForURL(url => url.pathname === "/");
        await preview.getByRole("heading", { name: "Dashboard", exact: true }).waitFor({ timeout: 60_000 });
        const editor = page.getByRole("button", { name: "Open Code Editor", exact: true })
          .or(page.getByTitle("Switch to Editor", { exact: true })).filter({ visible: true }).first();
        const model = page.locator(".monaco-editor").first();
        if (!await model.isVisible()) await editor.click();
        await model.waitFor({ timeout: 30_000 });
        mark("editor-interactive");
      }
      if (options["fresh-setup"]) {
        emit("network-count", requests);
        await sample("storage", () => page.evaluate(() => navigator.storage.estimate()));
      }
      if (options["php-baseline"] || options["fresh-setup"]) {
        const expectedNodeStatus = options["fresh-setup"] && !prepared ? "disposed" : "idle";
        if (nodeStatus !== expectedNodeStatus) throw new Error("Unexpected Node state at idle: " + nodeStatus);
        const readyAt = performance.now();
        for (const seconds of [30, 60, 120]) {
          await delay(Math.max(0, readyAt + seconds * 1000 - performance.now()));
          mark("php-idle-" + seconds);
          await sample("process", () => processMemory(cdp));
          await sample("workers", async () => ({ targets: await workerMemory(cdp) }));
          if (seconds === 120 && options["fresh-setup"]) {
            await sample("storage", () => page.evaluate(() => navigator.storage.estimate()));
          }
        }
        if (await page.evaluate(() => window.__lpNodeRuntime.getStatus()) !== expectedNodeStatus) {
          throw new Error("Node became active during PHP idle profiling");
        }
        mark(visit + "-idle-end");
        if (options["php-details"]) {
          await Promise.all(stop.splice(0).map(end => end()));
          emit("php-details", await recordPhpDetails(cdp, page, file.replace(/\.jsonl$/, ".heapsnapshot")));
        }
        continue;
      }
      await delay(idle);
      mark(visit + "-idle-end");
      await sample("process", () => processMemory(cdp));
      await sample("workers", async () => ({ targets: await workerMemory(cdp) }));
      if (visit !== (cachedProfile ? "cached" : "cold")) continue;

      if (walkPlan) {
        const { targetInfos } = await cdp.send("Target.getTargets");
        const worker = targetInfos.find(target => target.type === "worker" && target.url.includes("worker-thread"));
        if (!worker) throw new Error("PHP worker is required to sample traversal allocations");
        const { sessionId } = await cdp.send("Target.attachToTarget", { targetId: worker.targetId, flatten: true });
        const started = performance.now();
        try {
          await cdp.send("HeapProfiler.startSampling", {
            samplingInterval: 32768, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true,
          }, sessionId);
          const paths = await page.evaluate(async calls => {
            const api = await window.__getPlaygroundApi();
            let paths = 0;
            for (const { method, root } of calls) paths += (await api[method](root)).length;
            return paths;
          }, walkPlan);
          const { profile } = await cdp.send("HeapProfiler.stopSampling", {}, sessionId, 15000);
          emit("walk-allocations", {
            durationMs: performance.now() - started, paths, requests: walkPlan.length,
            sampledBytes: profile.samples.reduce((sum, sample) => sum + sample.size, 0),
          });
        } finally {
          await cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
        }
      }

      const recordAssets = async label => {
        const assets = await page.evaluate(async () => {
          const api = await window.__getPlaygroundApi();
          const manifest = await api.readText("/workspace/public/build/manifest.json");
          const paths = new Set(Object.values(JSON.parse(manifest)).flatMap(entry => [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]));
          const hash = async data => Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", data)), b => b.toString(16).padStart(2, "0")).join("");
          return { manifest: await hash(new TextEncoder().encode(manifest)), files: await Promise.all([...paths].sort().map(async path => {
            const bytes = await api.readBinary("/workspace/public/build/" + path);
            if (!bytes?.byteLength) throw new Error("Missing build output " + path);
            return { path, bytes: bytes.byteLength, sha256: await hash(bytes) };
          })) };
        });
        emit("assets", { label, ...assets });
      };
      const build = async label => {
        mark(label);
        const result = await page.evaluate(async () => {
          const api = await window.__getPlaygroundApi();
          const service = new window.__lpProjectSyncService(api, window.__lpNodeRuntime);
          const result = await service.build();
          return { success: result.success, error: result.error, output: result.success ? undefined : result.output.slice(-2500) };
        });
        if (!result.success) throw new Error(`${label}: ${result.error}\n${result.output}`);
        mark(label + "-end");
        await recordAssets(label);
      };
      if (builds || options["node-probe"]) await recordAssets("setup");
      if (options["tooling-recovery"]) {
        await page.getByTitle("Artisan & PHP Terminal", { exact: true }).first().evaluate(button => button.click());
        const terminal = page.locator('input[placeholder][class*="font-mono"][class*="focus:ring-0"]').filter({ visible: true }).first();
        await terminal.fill("npm --version");
        mark("first-node-command");
        await terminal.press("Enter");
        const result = await page.getByText(/Process exited with code|Node runtime is not booted/).last().innerText({ timeout: 45000 });
        mark("first-node-command-end", { result });
        if (!/Process exited with code 0(?:\s|$)/i.test(result)) throw new Error("Terminal npm --version failed: " + result);
      }
      for (let index = 1; index <= builds; index++) await build(`build-${index}`);
      if (builds) {
        mark("build-idle");
        await delay(idle);
        mark("build-idle-end");
      }
      if (options["node-probe"]) {
        const ready = await page.evaluate(async () => {
          const api = await window.__getPlaygroundApi();
          const owner = await api.getOwnerProjectId();
          const checkpoint = await api.persistOverlayNow(owner);
          return checkpoint.status === "persisted" && window.__lpNodeRuntime.isReady();
        });
        if (!ready) throw new Error("Disposal probe requires a booted Node runtime and a saved checkpoint");
        mark("node-before-dispose");
        await delay(idle);
        if (options["node-clean-first"]) {
          mark("node-clean");
          await page.evaluate(() => window.__lpNodeRuntime.cleanProject());
          await delay(idle);
          mark("node-clean-idle-end");
        }
        mark("node-dispose");
        const disposed = await page.evaluate(async () => {
          const runtime = window.__lpNodeRuntime;
          return await runtime.dispose() !== false && !runtime.isReady();
        });
        if (!disposed) throw new Error("Disposal probe could not release Node");
        await preview.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
        await delay(idle);
        mark("node-dispose-idle-end");
        const status = await frame.evaluate(async () => {
          const response = await fetch(location.href);
          return { status: response.status, dashboard: (await response.text()).includes("Dashboard") };
        });
        if (status.status !== 200 || !status.dashboard) throw new Error("Gymie could not serve its dashboard after Node teardown");
        emit("preview-check", status);
        await recordAssets("after-dispose");
        await build("node-restart");
      }
    }
    completedAt = Math.round(performance.now() - started);
  } catch (error) {
    emit("failure", { error: error.message });
    throw error;
  } finally {
    try {
      try { await Promise.all(stop.map(end => end())); }
      finally {
        cdp?.close();
        await context?.close();
      }
    } finally {
      await rm(profileDir, { recursive: true, force: true });
    }
    if (completedAt !== undefined) emit("complete", { completedAt });
  }
}

try {
  await runCommand("clang", ["-O2", source, "-o", footprint]);
  let previewOutput = "";
  if (!options["existing-preview"]) {
    server = spawn(process.execPath, [
      "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort",
      "--outDir", options.dist,
    ], { cwd: appDir, env: serverEnv, stdio: ["ignore", "pipe", "inherit"] });
    server.stdout.on("data", chunk => {
      process.stdout.write(chunk);
      previewOutput = (previewOutput + chunk).slice(-1000);
    });
  }
  for (let attempt = 0; ; attempt++) {
    if ((server && server.exitCode !== null) || attempt === 80) throw new Error("Loopback preview is unavailable");
    if (options["existing-preview"] || previewOutput.includes(origin)) {
      const response = await fetch(origin, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (response?.ok) break;
    }
    await delay(150);
  }
  for (let run = 1; run <= runs; run++) {
    console.log(`Profiling ${options.scenario} ${run}/${runs}`);
    await profile(run);
  }
} finally {
  server?.kill();
  await rm(helperDir, { recursive: true, force: true });
}
