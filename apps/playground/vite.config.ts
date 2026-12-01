import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import fs from "node:fs";
import dns from "node:dns/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import tailwindConfig from "./tailwind.config";
import { validateDeploymentConfig } from "./src/setup/deploymentConfig";
import {
  injectBuildTimeBrandingHtml,
  resolveBuildTimeDedicatedBranding,
} from "./src/setup/buildTimeBranding";
import { handleProxyRequest } from "../../functions/__composer_proxy__.js";
import { handleNetProxyRequest } from "../../functions/__net_proxy__.js";
import { isBlockedIpAddress } from "../../functions/_net_security.js";

const browserRuntimeOrigins = process.env.VITE_BROWSER_RUNTIME_URL
  ? [new URL(process.env.VITE_BROWSER_RUNTIME_URL).origin]
  : ["http://127.0.0.1:5499", "http://localhost:5499"];
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Permissions-Policy": `cross-origin-isolated=(self ${browserRuntimeOrigins.map(origin => `"${origin}"`).join(" ")})`
};

const require = createRequire(import.meta.url);

function findIcuDat(): string | null {
  try {
    const pkgPath = require.resolve("@php-wasm/web/package.json");
    const resolved = path.join(path.dirname(pkgPath), "shared", "icu.dat");
    if (fs.existsSync(resolved)) return resolved;
  } catch {}

  const candidates = [
    path.resolve(__dirname, "../../node_modules/.pnpm/@php-wasm+web@3.1.1/node_modules/@php-wasm/web/shared/icu.dat"),
    path.resolve(__dirname, "node_modules/@php-wasm/web/shared/icu.dat")
  ];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

function findPhp84AsyncifyWasm(): string | null {
  try {
    const pkgPath = require.resolve("@php-wasm/web-8-4/package.json");
    const resolved = path.join(path.dirname(pkgPath), "asyncify", "8_4_17", "php_8_4.wasm");
    if (fs.existsSync(resolved)) return resolved;
  } catch {}

  const candidates = [
    path.resolve(__dirname, "../../node_modules/.pnpm/@php-wasm+web-8-4@3.1.1/node_modules/@php-wasm/web-8-4/asyncify/8_4_17/php_8_4.wasm"),
    path.resolve(__dirname, "node_modules/@php-wasm/web-8-4/asyncify/8_4_17/php_8_4.wasm")
  ];
  return candidates.find((c) => fs.existsSync(c)) || null;
}

function phpWasm84AsyncifyPlugin(options: { isBuild: boolean; isWorker?: boolean }) {
  const VIRTUAL_ID = "virtual:php-wasm-8-4-asyncify-wasm";
  const RESOLVED_ID = "\0" + VIRTUAL_ID;

  return {
    name: "php-wasm-8-4-asyncify-plugin",
    enforce: "pre" as const,
    resolveId(id: string, importer?: string) {
      if (id === VIRTUAL_ID || id === RESOLVED_ID) {
        return RESOLVED_ID;
      }
      if (
        (id.includes("php_8_4.wasm") || id.includes("8_4_17/php_8_4.wasm")) &&
        (id.includes("asyncify") || (importer && importer.includes("asyncify")))
      ) {
        return RESOLVED_ID;
      }
      return null;
    },
    load(id: string) {
      if (id !== RESOLVED_ID) return null;

      if (!options.isBuild) {
        return `export default "/__local_php84_asyncify_wasm__";`;
      }

      return `
// Resilient PHP 8.4 Asyncify WASM loader for Cloudflare Pages (< 25 MiB limit)
const EXPECTED_SIZE = 26691867;
const CACHE_NAME = "laravel-playground-wasm-8-4-v1";
const CACHE_KEY = "https://laravel-playground.internal/php_8_4_asyncify.wasm";

async function resolvePhp84Wasm() {
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      const matched = await cache.match(CACHE_KEY);
      if (matched) {
        const buf = await matched.arrayBuffer();
        if (buf && buf.byteLength === EXPECTED_SIZE) {
          const blob = new Blob([buf], { type: "application/wasm" });
          return URL.createObjectURL(blob);
        }
      }
    } catch {}
  }

  let validBuffer = null;
  if (typeof location !== "undefined") {
    try {
      const base = location.origin || "";
      const normalized = base ? base.replace(/\\/+$/, "") : "";
      const url1 = \`\${normalized}/assets/php_8_4-asyncify.part1.wasm\`;
      const url2 = \`\${normalized}/assets/php_8_4-asyncify.part2.wasm\`;
      const [res1, res2] = await Promise.all([fetch(url1), fetch(url2)]);
      if (res1.ok && res2.ok) {
        const [b1, b2] = await Promise.all([res1.arrayBuffer(), res2.arrayBuffer()]);
        const total = b1.byteLength + b2.byteLength;
        if (total === EXPECTED_SIZE) {
          const combined = new Uint8Array(total);
          combined.set(new Uint8Array(b1), 0);
          combined.set(new Uint8Array(b2), b1.byteLength);
          validBuffer = combined.buffer;
        }
      }
    } catch {}
  }

  if (validBuffer) {
    if (typeof caches !== "undefined") {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(CACHE_KEY, new Response(validBuffer, {
          headers: {
            "Content-Type": "application/wasm",
            "Content-Length": String(validBuffer.byteLength)
          }
        }));
      } catch {}
    }
    return URL.createObjectURL(new Blob([validBuffer], { type: "application/wasm" }));
  }

  return "/assets/php_8_4-asyncify.part1.wasm";
}

const wasmUrl = await resolvePhp84Wasm();
export default wasmUrl;
`;
    },
    generateBundle(this: any) {
      if (!options.isBuild || options.isWorker) return;
      try {
        const wasmPath = findPhp84AsyncifyWasm();
        if (wasmPath && fs.existsSync(wasmPath)) {
          const fileBuf = fs.readFileSync(wasmPath);
          const half = Math.ceil(fileBuf.length / 2);
          const part1 = fileBuf.subarray(0, half);
          const part2 = fileBuf.subarray(half);
          this.emitFile({
            type: "asset",
            fileName: "assets/php_8_4-asyncify.part1.wasm",
            source: part1
          });
          this.emitFile({
            type: "asset",
            fileName: "assets/php_8_4-asyncify.part2.wasm",
            source: part2
          });
        }
      } catch (e) {
        console.warn("[php-wasm-8-4] Could not emit split WASM parts:", e);
      }
    },
    configureServer(server: any) {
      server.middlewares.use(handleLocalPhp84Wasm);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(handleLocalPhp84Wasm);
    }
  };
}

function handleLocalPhp84Wasm(req: any, res: any, next: any) {
  const url = (req.url?.split("?")[0] ?? "");
  if (url === "/__local_php84_asyncify_wasm__") {
    const finalPath = findPhp84AsyncifyWasm();
    if (!finalPath) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("php_8_4.wasm not found in node_modules");
      return;
    }
    const stat = fs.statSync(finalPath);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/wasm");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");
    fs.createReadStream(finalPath).pipe(res);
    return;
  }
  next();
}

function phpWasmIcuDataPlugin(options: { isBuild: boolean; icuUrl?: string; isWorker?: boolean }) {
  const VIRTUAL_ID = "virtual:php-wasm-icu-data";
  const RESOLVED_ID = "\0" + VIRTUAL_ID;
  const BYTES_ID = "virtual:php-wasm-icu-bytes";
  const RESOLVED_BYTES_ID = "\0" + BYTES_ID;

  return {
    name: "php-wasm-icu-data",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (id === BYTES_ID || id === RESOLVED_BYTES_ID) return RESOLVED_BYTES_ID;
      if (id.includes("shared/icu.dat") || id.includes("icu.dat?url") || id === VIRTUAL_ID) {
        return RESOLVED_ID;
      }
      return null;
    },
    load(id: string) {
      if (id === RESOLVED_ID) {
        return `
import { loadIcuData, ICU_CDN_FALLBACK } from "${BYTES_ID}";
const url = await loadIcuData()
  .then(bytes => URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" })))
  .catch(() => ICU_CDN_FALLBACK);
export default url;
`;
      }
      if (id !== RESOLVED_BYTES_ID) return null;

      const configuredUrl = options.icuUrl ? JSON.stringify(options.icuUrl) : "null";

      return `
// Resilient ICU 74 Data Loader for PHP-WASM
const CONFIGURED_URL = ${configuredUrl};
const EXPECTED_SIZE = 30782896;
const CACHE_NAME = "laravel-playground-icu-v1";
const CACHE_KEY = "https://laravel-playground.internal/icu-74l-dc778b9f.dat";

const CDN_FALLBACKS = [
  "https://cdn.jsdelivr.net/npm/@php-wasm/web@3.1.1/shared/icu.dat",
  "https://unpkg.com/@php-wasm/web@3.1.1/shared/icu.dat"
];
export const ICU_CDN_FALLBACK = CDN_FALLBACKS[0];

function isValidIcuBuffer(buf) {
  if (!buf || buf.byteLength !== EXPECTED_SIZE) return false;
  const u8 = new Uint8Array(buf);
  // Byte 12-15 must be ASCII 'CmnD' in ICU Common Data files
  return u8[12] === 0x43 && u8[13] === 0x6d && u8[14] === 0x6e && u8[15] === 0x44;
}

async function tryFetchBuffer(url) {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("text/html")) return null;
    const buf = await res.arrayBuffer();
    return isValidIcuBuffer(buf) ? buf : null;
  } catch {
    return null;
  }
}

async function tryFetchSplitParts(base) {
  try {
    const normalized = base ? base.replace(/\\/+$/, "") : "";
    const url1 = \`\${normalized}/assets/icu-74l-dc778b9f.part1.dat\`;
    const url2 = \`\${normalized}/assets/icu-74l-dc778b9f.part2.dat\`;
    const [res1, res2] = await Promise.all([fetch(url1), fetch(url2)]);
    if (!res1.ok || !res2.ok) return null;
    const ct1 = res1.headers.get("content-type") || "";
    const ct2 = res2.headers.get("content-type") || "";
    if (ct1.includes("text/html") || ct2.includes("text/html")) return null;
    const [b1, b2] = await Promise.all([res1.arrayBuffer(), res2.arrayBuffer()]);
    const total = b1.byteLength + b2.byteLength;
    if (total !== EXPECTED_SIZE) return null;
    const combined = new Uint8Array(total);
    combined.set(new Uint8Array(b1), 0);
    combined.set(new Uint8Array(b2), b1.byteLength);
    return isValidIcuBuffer(combined.buffer) ? combined.buffer : null;
  } catch {
    return null;
  }
}

export async function loadIcuData() {
  // 1. Try persistent CacheStorage first for fast offline/reload loads
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      const matched = await cache.match(CACHE_KEY);
      if (matched) {
        const buf = await matched.arrayBuffer();
        if (isValidIcuBuffer(buf)) return buf;
      }
    } catch {
      // cache lookup error is non-fatal
    }
  }

  let validBuffer = null;

  // 2. Try user-configured URL if provided (e.g. custom R2 URL)
  if (CONFIGURED_URL) {
    validBuffer = await tryFetchBuffer(CONFIGURED_URL);
    if (!validBuffer) {
      console.warn("[php-wasm-icu] Configured URL (" + CONFIGURED_URL + ") failed or returned invalid data. Falling back to alternative sources.");
    }
  }

  // 3. Try local dev / preview endpoint
  if (!validBuffer) {
    validBuffer = await tryFetchBuffer("/__local_icu_dat__");
  }

  // 4. Try same-origin split static assets (hosted directly on Cloudflare Pages)
  if (!validBuffer && typeof location !== "undefined") {
    const origin = location.origin || "";
    validBuffer = await tryFetchSplitParts(origin);
  }

  // 5. Try public CDN fallbacks
  if (!validBuffer) {
    for (const cdnUrl of CDN_FALLBACKS) {
      validBuffer = await tryFetchBuffer(cdnUrl);
      if (validBuffer) break;
    }
  }

  // Keep the validated data available to later runtimes and offline recovery.
  if (validBuffer) {
    if (typeof caches !== "undefined") {
      try {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(CACHE_KEY, new Response(validBuffer, {
          headers: {
            "Content-Type": "application/octet-stream",
            "Content-Length": String(validBuffer.byteLength)
          }
        }));
      } catch {
        // caching failure is non-fatal
      }
    }
    return validBuffer;
  }

  throw new Error("Unable to load valid ICU 74 data.");
}
`;
    },
    generateBundle(this: any) {
      if (!options.isBuild || options.isWorker) return;
      try {
        const icuPath = findIcuDat();
        if (icuPath && fs.existsSync(icuPath)) {
          const fileBuf = fs.readFileSync(icuPath);
          const half = Math.ceil(fileBuf.length / 2);
          const part1 = fileBuf.subarray(0, half);
          const part2 = fileBuf.subarray(half);
          this.emitFile({
            type: "asset",
            fileName: "assets/icu-74l-dc778b9f.part1.dat",
            source: part1
          });
          this.emitFile({
            type: "asset",
            fileName: "assets/icu-74l-dc778b9f.part2.dat",
            source: part2
          });
        }
      } catch (e) {
        console.warn("[php-wasm-icu] Could not emit split ICU data parts:", e);
      }
    },
    configureServer(server: any) {
      server.middlewares.use(handleLocalIcu);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(handleLocalIcu);
    }
  };
}

function handleLocalIcu(req: any, res: any, next: any) {
  const url = (req.url?.split("?")[0] ?? "");
  if (url === "/__local_icu_dat__") {
    const finalPath = findIcuDat();

    if (!finalPath) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain");
      res.end("icu.dat not found in node_modules");
      return;
    }

    const stat = fs.statSync(finalPath);
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", stat.size);
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Access-Control-Allow-Origin", "*");
    fs.createReadStream(finalPath).pipe(res);
    return;
  }
  next();
}

function phpWasmAssetUrlFix() {
  const shouldPatch = (id: string) =>
    id.includes("node_modules") && id.includes("@php-wasm") && id.split("?")[0]!.endsWith(".js");

  const addUrlQuery = (specifier: string) => {
    if (specifier.includes("?")) return specifier;
    if (specifier.endsWith("icu.dat")) return specifier;
    if (specifier.endsWith(".wasm") || specifier.endsWith(".dat") || specifier.endsWith(".so")) return `${specifier}?url`;
    return specifier;
  };

  return {
    name: "php-wasm-asset-url-fix",
    enforce: "pre" as const,
    transform(code: string, id: string) {
      if (!shouldPatch(id)) return null;
      if (!code.includes(".wasm") && !code.includes(".dat") && !code.includes(".so")) return null;

      let out = code;

      // static imports: import x from '...'
      out = out.replace(/from\s+(['"])([^'"]+)\1/g, (m, q, spec) => {
        const next = addUrlQuery(spec);
        return next === spec ? m : `from ${q}${next}${q}`;
      });

      // dynamic imports: import('...')
      out = out.replace(/import\(\s*(['"])([^'"]+)\1\s*\)/g, (m, q, spec) => {
        const next = addUrlQuery(spec);
        return next === spec ? m : `import(${q}${next}${q})`;
      });

      if (out === code) return null;
      return { code: out, map: null };
    }
  };
}

function tailwindMonacoIntellisenseData() {
  const VIRTUAL_ID = "virtual:tailwind-intellisense";
  const RESOLVED = "\0" + VIRTUAL_ID;

  return {
    name: "tailwind-monaco-intellisense-data",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (id === VIRTUAL_ID || id === RESOLVED || id.endsWith(VIRTUAL_ID)) return RESOLVED;
      return null;
    },
    load(id: string) {
      if (id !== RESOLVED && !id.endsWith(VIRTUAL_ID)) return null;
      try {
        const resolveConfig = require("tailwindcss/resolveConfig");
        const setupContextUtils = require("tailwindcss/lib/lib/setupContextUtils.js");

        const resolved = resolveConfig.default ? resolveConfig.default(tailwindConfig) : resolveConfig(tailwindConfig);
        const ctx = setupContextUtils.createContext(resolved);
        const raw = ctx.getClassList({ includeMetadata: false });
        const classes = (Array.isArray(raw) ? raw : []).filter((x: any) => typeof x === "string");

        const rawVariants = typeof ctx.getVariants === "function" ? ctx.getVariants() : [];
        const variants = (Array.isArray(rawVariants) ? rawVariants : [])
          .map((v: any) => String(v?.name ?? ""))
          .filter(Boolean);

        return `
export const tailwindClasses = ${JSON.stringify(classes)};
export const tailwindVariants = ${JSON.stringify(variants)};
`;
      } catch (e: any) {
        // Fail soft: the editor still works without Tailwind suggestions.
        return `
export const tailwindClasses = [];
export const tailwindVariants = [];
export const tailwindIntellisenseError = ${JSON.stringify(String(e))};
`;
      }
    }
  };
}

function devScopeFallback() {
  return {
    name: "dev-scope-fallback",
    apply: "serve" as const,
    configureServer(server: any) {
      server.middlewares.use((req: any, res: any, next: any) => {
        const url = (req.url?.split("?")[0] ?? "") as string;
        if (url.startsWith("/preview/")) {
          res.statusCode = 200;
          res.setHeader("content-type", "text/html; charset=utf-8");
          res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
          res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
          res.end(`<!doctype html>
<html>
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1" /></head>
  <body style="font-family: ui-sans-serif, system-ui; padding: 24px;">
    <h1 style="margin:0 0 8px 0;">Preview is booting…</h1>
    <p style="margin:0 0 12px 0;">The preview URL is handled by a Service Worker. If you see this page, a Service Worker is not intercepting <code>/preview/…</code> requests yet.</p>
    <ol>
      <li>Go back to the main Playground tab</li>
      <li>Hard reload once</li>
      <li>Ensure the header shows <strong>SW: active</strong></li>
      <li>Try Preview again</li>
    </ol>
    <p style="margin:0;"><a href="/" style="color:#2563eb;">Back to Playground</a></p>
  </body>
</html>`);
          return;
        }
        next();
      });
    }
  };
}

function prebuiltWorkspaceExperiment() {
  const bundleDirectory = path.resolve(__dirname, process.env.PLAYGROUND_LOCAL_PREBUILT_DIR || "scratch/prebuilt");
  const handler = async (req: any, res: any, next: () => void) => {
    const filename = /^\/__prebuilt_workspace__\/(workspace\.(?:json|zip))$/.exec(req.url ?? "")?.[1];
    if (!filename) return next();
    if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress) ||
        !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(req.headers.host ?? "")) {
      res.statusCode = 404;
      return res.end();
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.statusCode = 405;
      return res.end();
    }
    const file = path.join(bundleDirectory, filename);
    try {
      const info = await fs.promises.stat(file);
      res.setHeader("Content-Type", filename.endsWith(".zip") ? "application/zip" : "application/json");
      res.setHeader("Content-Length", info.size);
      res.setHeader("Cache-Control", "no-store");
      if (req.method === "HEAD") return res.end();
      await pipeline(fs.createReadStream(file), res);
    } catch {
      if (!res.headersSent && !res.destroyed) {
        res.statusCode = 404;
        res.end("Prepare the experimental workspace bundle first.");
      }
    }
  };
  return {
    name: "prebuilt-workspace-experiment",
    configureServer(server: any) { server.middlewares.use(handler); },
    configurePreviewServer(server: any) { server.middlewares.use(handler); },
  };
}

function restrictedComposerProxyPlugin(deploymentConfig: { mode: string; repository?: { fullName: string } }) {
  const handler = async (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith("/__composer_proxy__")) {
      return next();
    }
    try {
      const request = new Request(new URL(req.url, "http://localhost"), {
        method: req.method,
        headers: req.headers,
      });
      const response = await handleProxyRequest(request, {
        VITE_PLAYGROUND_MODE: deploymentConfig.mode,
        VITE_PLAYGROUND_REPOSITORY: deploymentConfig.repository?.fullName,
      });
      res.statusCode = response.status;
      response.headers.forEach((value, name) => res.setHeader(name, value));
      if (!response.body) {
        res.end();
        return;
      }
      const reader = response.body.getReader();
      async function* chunks() {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            yield value;
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
      }
      await pipeline(Readable.from(chunks()), res);
    } catch (error) {
      if (res.headersSent || res.destroyed) return;
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: error instanceof Error ? error.message : "Proxy fetch failed." }));
    }
  };

  return {
    name: "restricted-composer-proxy",
    configureServer(server: any) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(handler);
    }
  };
}

function playgroundNetProxyPlugin(env: Record<string, string | undefined>) {
  const resolveAndValidateNodeDns = async (hostname: string) => {
    const clean = String(hostname || "").trim().replace(/^\[|\]$/g, "");
    if (!clean) return { ok: false, error: "Empty hostname." };
    if (isBlockedIpAddress(clean)) {
      return { ok: false, error: `Blocked private or internal IP '${clean}'.` };
    }
    if (/^\d+\.\d+\.\d+\.\d+$/.test(clean) || clean.includes(":")) {
      return { ok: true };
    }
    try {
      const records = await dns.lookup(clean, { all: true, verbatim: true });
      if (!records || records.length === 0) {
        return { ok: false, error: `Failed to resolve DNS for '${clean}'.` };
      }
      for (const rec of records) {
        if (isBlockedIpAddress(rec.address)) {
          return {
            ok: false,
            error: `DNS resolution for '${clean}' resolved to blocked private/internal IP '${rec.address}'.`,
          };
        }
      }
      return { ok: true };
    } catch {
      return { ok: false, error: `DNS lookup failed for '${clean}'.` };
    }
  };

  const handler = async (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith("/__net_proxy__")) {
      return next();
    }
    try {
      const proto = req.socket?.encrypted ? "https" : "http";
      const host = req.headers?.host || "localhost";
      const fullUrl = new URL(req.url, `${proto}://${host}`).toString();
      const method = String(req.method || "GET").toUpperCase();

      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers || {})) {
        if (Array.isArray(v)) {
          for (const item of v) headers.append(k, String(item));
        } else if (v !== undefined) {
          headers.set(k, String(v));
        }
      }

      const fetchReq = new Request(fullUrl, {
        method,
        headers,
      });

      const proxyRes = await handleNetProxyRequest(fetchReq, env, {
        resolveAndValidateDns: resolveAndValidateNodeDns,
      });

      res.statusCode = proxyRes.status;
      proxyRes.headers.forEach((value: string, key: string) => {
        res.setHeader(key, value);
      });
      const resBuf = Buffer.from(await proxyRes.arrayBuffer());
      res.end(resBuf);
    } catch (e: any) {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Outbound net proxy failed: " + (e?.message || String(e)) }));
    }
  };

  return {
    name: "playground-net-proxy",
    configureServer(server: any) {
      server.middlewares.use(handler);
    },
    configurePreviewServer(server: any) {
      server.middlewares.use(handler);
    },
  };
}

function deploymentMetadataPlugin(
  deploymentConfig: {
    mode: string;
    repository?: { owner: string; repo: string; fullName: string };
    ref?: string;
    releaseTracking?: string;
    trustedPreviewOrigin?: string;
    networking?: {
      mode: string;
      approved: boolean;
      allowedOrigins: string[];
      allowWriteMethods: boolean;
    };
  },
  isBuild: boolean,
  disableBuildBranding: boolean,
  prebuiltActivation = false,
  toolingRepository = "lubusIN/laravel-playground"
) {
  let cachedBuildBranding: Awaited<ReturnType<typeof resolveBuildTimeDedicatedBranding>> = null;
  let brandingLookupAttempted = false;

  return {
    name: "playground-deployment-metadata",
    async transformIndexHtml(html: string) {
      if (!isBuild || disableBuildBranding || deploymentConfig.mode !== "dedicated") {
        return html;
      }
      if (!brandingLookupAttempted) {
        brandingLookupAttempted = true;
        cachedBuildBranding = await resolveBuildTimeDedicatedBranding(deploymentConfig as any).catch(
          () => null
        );
      }
      if (!cachedBuildBranding) {
        return html;
      }
      return injectBuildTimeBrandingHtml(html, cachedBuildBranding);
    },
    generateBundle(this: any) {
      this.emitFile({
        type: "asset",
        fileName: "__playground_deployment.json",
        source: JSON.stringify(
          {
            mode: deploymentConfig.mode,
            repository: deploymentConfig.repository || null,
            ref: deploymentConfig.ref || null,
            releaseTracking: deploymentConfig.releaseTracking || "pinned",
            trustedPreviewOrigin: deploymentConfig.trustedPreviewOrigin || null,
            prebuiltActivation: deploymentConfig.mode === "dedicated" && prebuiltActivation,
            toolingRepository,
            networking: deploymentConfig.networking || null,
          },
          null,
          2
        ),
      });
    },
  };
}

export default defineConfig(({ command, mode }) => {
  const isBuild = command === "build";
  const rootEnv = loadEnv(mode, path.resolve(__dirname, "../.."), "");
  const appEnv = loadEnv(mode, process.cwd(), "");
  const mergedEnv: Record<string, string | undefined> = {
    ...rootEnv,
    ...appEnv,
    ...process.env,
  };

  const deploymentValidation = validateDeploymentConfig(mergedEnv);
  if (!deploymentValidation.valid) {
    throw new Error(
      `Invalid Playground deployment configuration:\n- ${deploymentValidation.errors.join("\n- ")}`
    );
  }
  const deploymentConfig = deploymentValidation.config;
  const icuUrl = mergedEnv.VITE_ICU_DATA_URL;
  const prebuiltExperiment = mergedEnv.VITE_PLAYGROUND_PREBUILT_EXPERIMENT === "true";

  return {
    plugins: [
      phpWasmIcuDataPlugin({ isBuild, icuUrl }),
      phpWasm84AsyncifyPlugin({ isBuild }),
      phpWasmAssetUrlFix(),
      tailwindMonacoIntellisenseData(),
      devScopeFallback(),
      ...(prebuiltExperiment ? [prebuiltWorkspaceExperiment()] : []),
      restrictedComposerProxyPlugin(deploymentConfig),
      playgroundNetProxyPlugin(mergedEnv),
      deploymentMetadataPlugin(
        deploymentConfig,
        isBuild,
        mergedEnv.VITE_DISABLE_BUILD_BRANDING === "true",
        mergedEnv.VITE_PLAYGROUND_PREBUILT_ACTIVATION === "true",
        mergedEnv.VITE_PLAYGROUND_TOOLING_REPOSITORY || "lubusIN/laravel-playground"
      ),
      react(),
      VitePWA({
        strategies: "injectManifest",
        srcDir: "src",
        filename: "sw.ts",
        injectRegister: null,
        manifest: {
          name: "Laravel Playground",
          short_name: "Laravel",
          theme_color: "#ff2d20",
          background_color: "#f6f7f9",
          display: "standalone",
          start_url: "/",
          scope: "/"
        },
        injectManifest: {
          // PHP wasm is large; allow it (and other large assets) to be precached if desired.
          // We explicitly ignore the base image zip to avoid slowing SW install.
          maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
          globIgnores: ["**/rootfs*.zip", "**/vendor/**", "**/assets/*worker*.js"]
        },
        devOptions: {
          enabled: false,
          type: "module"
        }
      })
    ],
    resolve: {
      alias: [
        {
          find: /^ini$/,
          replacement: path.resolve(fileURLToPath(new URL(".", import.meta.url)), "src/shims/ini.ts")
        },
        {
          find: /^@php-wasm\/web-8-5$/,
          replacement: path.resolve(fileURLToPath(new URL(".", import.meta.url)), "src/shims/php-wasm-8-5-stub.ts")
        }
      ]
    },
    assetsInclude: ["**/*.dat", "**/*.so", "**/*.wasm"],
    build: {
      target: "es2022",
      rollupOptions: {
        input: {
          app: path.resolve(__dirname, "index.html"),
          ...(prebuiltExperiment ? { prebuilt: path.resolve(__dirname, "prebuilt-workspace.html") } : {}),
        }
      }
    },
    server: {
      headers: isolationHeaders,
      fs: {
        allow: [path.resolve(__dirname, "../..")]
      },
      proxy: {
        "/__artisan_page__": {
          target: "https://artisan.page",
          changeOrigin: true,
          secure: true,
          rewrite: (p) => p.replace(/^\/__artisan_page__/, "/api")
        }
      }
    },
    preview: {
      headers: isolationHeaders
    },
    optimizeDeps: {
      exclude: [
        "@php-wasm/web",
        "@php-wasm/universal",
        "@php-wasm/web-7-4",
        "@php-wasm/web-8-0",
        "@php-wasm/web-8-1",
        "@php-wasm/web-8-2",
        "@php-wasm/web-8-3",
        "@php-wasm/web-8-4",
        "@php-wasm/web-8-5"
      ],
      esbuildOptions: {
        loader: {
          ".so": "binary",
          ".dat": "binary"
        }
      }
    },
    worker: {
      format: "es",
      plugins: () => [
        phpWasmIcuDataPlugin({ isBuild, icuUrl, isWorker: true }),
        phpWasm84AsyncifyPlugin({ isBuild, isWorker: true }),
        phpWasmAssetUrlFix()
      ]
    }
  };
});
