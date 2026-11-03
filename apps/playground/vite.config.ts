import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import tailwindConfig from "./tailwind.config";

const browserRuntimeOrigins = process.env.VITE_BROWSER_RUNTIME_URL
  ? [new URL(process.env.VITE_BROWSER_RUNTIME_URL).origin]
  : ["http://127.0.0.1:5499", "http://localhost:5499"];
const isolationHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
  "Permissions-Policy": `cross-origin-isolated=(self ${browserRuntimeOrigins.map(origin => `"${origin}"`).join(" ")})`
};

const require = createRequire(import.meta.url);

function phpWasmIcuDataPlugin(options: { isBuild: boolean; icuUrl?: string }) {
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

      if (options.icuUrl) {
        return `export default ${JSON.stringify(options.icuUrl)};`;
      }

      if (options.isBuild) {
        (this as any).error(
          "Build failed: VITE_ICU_DATA_URL environment variable is required for production builds because icu.dat (29.4 MiB) exceeds Cloudflare Pages' 25 MiB limit.\n" +
          "Upload icu.dat to Cloudflare R2 using `node tools/prepare-r2-icu.mjs` and configure VITE_ICU_DATA_URL in Cloudflare Pages."
        );
      }

      return `export default "/__local_icu_dat__";`;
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
    let finalPath: string | null = null;
    try {
      const pkgPath = require.resolve("@php-wasm/web/package.json");
      const resolved = path.join(path.dirname(pkgPath), "shared", "icu.dat");
      if (fs.existsSync(resolved)) finalPath = resolved;
    } catch {}

    if (!finalPath) {
      const candidates = [
        path.resolve(__dirname, "../../node_modules/.pnpm/@php-wasm+web@3.1.1/node_modules/@php-wasm/web/shared/icu.dat"),
        path.resolve(__dirname, "node_modules/@php-wasm/web/shared/icu.dat")
      ];
      finalPath = candidates.find(c => fs.existsSync(c)) || null;
    }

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

const ALLOWED_COMPOSER_HOSTS = new Set([
  "packagist.org",
  "repo.packagist.org",
  "api.github.com",
  "codeload.github.com",
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "gitlab.com",
  "bitbucket.org"
]);

function isAllowedComposerHost(host: string): boolean {
  if (ALLOWED_COMPOSER_HOSTS.has(host)) return true;
  for (const allowed of ALLOWED_COMPOSER_HOSTS) {
    if (host.endsWith("." + allowed)) return true;
  }
  return false;
}

function restrictedComposerProxyPlugin() {
  const handler = async (req: any, res: any, next: () => void) => {
    if (!req.url?.startsWith("/__composer_proxy__")) {
      return next();
    }
    try {
      const parsedReq = new URL(req.url, "http://localhost");
      const target = parsedReq.searchParams.get("url");
      if (!target) {
        res.statusCode = 400;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: "Missing url parameter" }));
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
      if (!isAllowedComposerHost(targetUrl.hostname)) {
        res.statusCode = 403;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ error: `Host "${targetUrl.hostname}" not permitted by restricted proxy.` }));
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

export default defineConfig(({ command }) => {
  const isBuild = command === "build";
  const icuUrl = process.env.VITE_ICU_DATA_URL;

  return {
    plugins: [
      phpWasmIcuDataPlugin({ isBuild, icuUrl }),
      phpWasmAssetUrlFix(),
      tailwindMonacoIntellisenseData(),
      devScopeFallback(),
      restrictedComposerProxyPlugin(),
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
          find: /^@php-wasm\/web-8-4$/,
          replacement: path.resolve(fileURLToPath(new URL(".", import.meta.url)), "src/shims/php-wasm-8-4-stub.ts")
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
        phpWasmIcuDataPlugin({ isBuild, icuUrl }),
        phpWasmAssetUrlFix()
      ]
    }
  };
});
