import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import fs from "node:fs";
import dns from "node:dns/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import tailwindConfig from "./tailwind.config";
import { validateDeploymentConfig } from "./src/setup/deploymentConfig";
import {
  injectBuildTimeBrandingHtml,
  resolveBuildTimeDedicatedBranding,
} from "./src/setup/buildTimeBranding";
// @ts-expect-error JS Cloudflare Function helper
import { evaluateProxyTargetPolicy, isHostAllowed } from "../../functions/__composer_proxy__.js";
// @ts-expect-error JS Cloudflare Function helper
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

  return {
    name: "php-wasm-icu-data",
    enforce: "pre" as const,
    resolveId(id: string) {
      if (id.includes("shared/icu.dat") || id.includes("icu.dat?url") || id === VIRTUAL_ID) {
        return RESOLVED_ID;
      }
      return null;
    },
    load(id: string) {
      if (id !== RESOLVED_ID) return null;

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

async function resolveIcuData() {
  // 1. Try persistent CacheStorage first for fast offline/reload loads
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(CACHE_NAME);
      const matched = await cache.match(CACHE_KEY);
      if (matched) {
        const buf = await matched.arrayBuffer();
        if (isValidIcuBuffer(buf)) {
          const blob = new Blob([buf], { type: "application/octet-stream" });
          return URL.createObjectURL(blob);
        }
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

  // If a valid buffer was retrieved from any source, cache it and return a Blob URL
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
    try {
      const blob = new Blob([validBuffer], { type: "application/octet-stream" });
      return URL.createObjectURL(blob);
    } catch {
      // fallback to CDN URL string if Blob URL creation fails
    }
  }

  // Final fallback: return primary CDN URL directly
  return CDN_FALLBACKS[0];
}

const icuDataUrl = await resolveIcuData();
export default icuDataUrl;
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

function restrictedComposerProxyPlugin(deploymentConfig: { mode: string; repository?: { fullName: string } }) {
  const handler = async (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith("/__composer_proxy__")) {
      return next();
    }
    try {
      const parsedReq = new URL(req.url, "http://localhost");
      const target = parsedReq.searchParams.get("url");
      if (!target) {
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            service: "laravel-playground-composer-proxy",
            status: "healthy",
            mode: deploymentConfig.mode,
            ...(deploymentConfig.mode === "dedicated" && deploymentConfig.repository?.fullName
              ? { repository: deploymentConfig.repository.fullName.toLowerCase() }
              : {}),
          })
        );
        return;
      }
      let targetUrl: URL;
      try {
        targetUrl = new URL(target);
      } catch {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Invalid target url" }));
        return;
      }
      if (targetUrl.protocol !== "https:" && targetUrl.protocol !== "http:") {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Only http and https protocols allowed" }));
        return;
      }
      if (!isHostAllowed(targetUrl.hostname)) {
        res.statusCode = 403;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: `Host "${targetUrl.hostname}" not permitted by restricted proxy.` }));
        return;
      }
      const policy = evaluateProxyTargetPolicy(targetUrl, {
        mode: deploymentConfig.mode,
        repository: deploymentConfig.repository?.fullName || "",
      });
      if (!policy.allowed) {
        res.statusCode = 403;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: policy.reason || "Target URL is not permitted in dedicated mode." }));
        return;
      }

      const headers: Record<string, string> = {
        "User-Agent": "Composer/2.10.3 (Laravel-Playground-Browser)",
        Accept: req.headers["accept"] || "*/*"
      };
      if (req.headers["if-modified-since"]) {
        headers["If-Modified-Since"] = String(req.headers["if-modified-since"]);
      }
      if (req.headers["if-none-match"]) {
        headers["If-None-Match"] = String(req.headers["if-none-match"]);
      }

      const response = await fetch(targetUrl.toString(), {
        method: req.method || "GET",
        headers,
        redirect: "follow"
      });

      res.statusCode = response.status;
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");

      const ct = response.headers.get("content-type");
      if (ct) res.setHeader("Content-Type", ct);
      const lm = response.headers.get("last-modified");
      if (lm) res.setHeader("Last-Modified", lm);
      const et = response.headers.get("etag");
      if (et) res.setHeader("ETag", et);

      if (response.status === 304) {
        res.end();
        return;
      }

      const arrayBuffer = await response.arrayBuffer();
      res.end(Buffer.from(arrayBuffer));
    } catch (e: any) {
      res.statusCode = 502;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Proxy fetch failed: " + e.message }));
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

function playgroundNetProxyPlugin(deploymentConfig: {
  mode: string;
  repository?: { fullName: string };
  networking?: {
    mode: string;
    approved: boolean;
    allowedOrigins: string[];
    allowWriteMethods: boolean;
  };
}) {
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

      const bodyBuf =
        method === "GET" || method === "HEAD" || method === "OPTIONS"
          ? undefined
          : await new Promise<Buffer>((resolve, reject) => {
              const chunks: Buffer[] = [];
              let total = 0;
              req.on("data", (chunk: Buffer) => {
                total += chunk.length;
                if (total > 2 * 1024 * 1024) {
                  reject(new Error("Request body too large"));
                  return;
                }
                chunks.push(chunk);
              });
              req.on("end", () => resolve(Buffer.concat(chunks)));
              req.on("error", reject);
            });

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
        body: bodyBuf && bodyBuf.length > 0 ? new Uint8Array(bodyBuf) : undefined,
      });

      const netDep = deploymentConfig.networking;
      const deploymentPolicyOverride = {
        deploymentMode: deploymentConfig.mode === "dedicated" ? "dedicated" : "standard",
        networkingMode: netDep?.mode || (deploymentConfig.mode === "dedicated" ? "disabled" : "public"),
        approved: deploymentConfig.mode === "dedicated" ? Boolean(netDep?.approved && netDep?.mode !== "disabled") : true,
        allowedOrigins: netDep?.allowedOrigins || [],
        allowWriteMethods: Boolean(netDep?.allowWriteMethods),
      };

      const proxyRes = await handleNetProxyRequest(fetchReq, {}, {
        resolveAndValidateDns: resolveAndValidateNodeDns,
        deploymentPolicyOverride,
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
    networking?: {
      mode: string;
      approved: boolean;
      allowedOrigins: string[];
      allowWriteMethods: boolean;
    };
  },
  isBuild: boolean,
  disableBuildBranding: boolean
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

  return {
    plugins: [
      phpWasmIcuDataPlugin({ isBuild, icuUrl }),
      phpWasm84AsyncifyPlugin({ isBuild }),
      phpWasmAssetUrlFix(),
      tailwindMonacoIntellisenseData(),
      devScopeFallback(),
      restrictedComposerProxyPlugin(deploymentConfig),
      playgroundNetProxyPlugin(deploymentConfig),
      deploymentMetadataPlugin(
        deploymentConfig,
        isBuild,
        mergedEnv.VITE_DISABLE_BUILD_BRANDING === "true"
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
          app: path.resolve(__dirname, "index.html")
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
