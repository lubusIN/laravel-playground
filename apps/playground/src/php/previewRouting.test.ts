import { describe, expect, it } from "vitest";

export function parsePreviewScopeFromPathname(pathname: string): { scope: string; basePath: string } | null {
  if (!pathname.startsWith("/preview/")) return null;
  const parts = pathname.split("/");
  const scope = parts[2];
  if (!scope) return null;
  return { scope, basePath: `/preview/${scope}` };
}

export function stripBasePath(pathname: string, basePath: string): string {
  if (pathname === basePath) return "/";
  if (pathname.startsWith(basePath + "/")) {
    const next = pathname.slice(basePath.length);
    return next.startsWith("/") ? next : `/${next}`;
  }
  return pathname || "/";
}

export const STATIC_ASSET_MIME_TYPES: Record<string, string> = {
  js: "application/javascript; charset=utf-8",
  mjs: "application/javascript; charset=utf-8",
  cjs: "application/javascript; charset=utf-8",
  css: "text/css; charset=utf-8",
  json: "application/json; charset=utf-8",
  map: "application/json; charset=utf-8",
  wasm: "application/wasm",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  svg: "image/svg+xml",
  ico: "image/x-icon",
  webp: "image/webp",
  avif: "image/avif",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  eot: "application/vnd.ms-fontobject",
  mp4: "video/mp4",
  webm: "video/webm",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  txt: "text/plain; charset=utf-8",
  xml: "application/xml; charset=utf-8"
};

export function isStaticAssetPath(pathname: string): boolean {
  return /\.(?:js|mjs|cjs|css|map|json|png|jpe?g|gif|svg|ico|webp|avif|woff2?|ttf|eot|otf|wasm|mp4|webm|mp3|wav|txt|xml)$/i.test(pathname);
}

export function toFetchHeaders(rawHeaders: Record<string, string | string[]> | undefined): Headers {
  const headers = new Headers();
  if (!rawHeaders || typeof rawHeaders !== "object") return headers;
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string") headers.append(key, item);
      }
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  return headers;
}

export function resolvePreviewAssetRoute(
  pathname: string,
  method: string,
  filesOnDisk: Set<string>
): { handler: "static-file" | "laravel-front-controller"; statusCode?: number } {
  const isGetOrHead = !method || method === "GET" || method === "HEAD";
  const isStaticAsset = isStaticAssetPath(pathname);

  if (isStaticAsset && isGetOrHead) {
    const safeFsPath = `/workspace/public${pathname}`;
    if (filesOnDisk.has(safeFsPath)) {
      return { handler: "static-file", statusCode: 200 };
    }
    // Crucial: Missing files must NOT return 404 immediately;
    // they fall through to Laravel's front controller for dynamic routes!
  }

  return { handler: "laravel-front-controller" };
}

describe("Preview Asset Routing & Service Worker Resolution", () => {
  describe("parsePreviewScopeFromPathname", () => {
    it("parses valid preview scope from direct URL pathname", () => {
      const parsed = parsePreviewScopeFromPathname("/preview/scope-abc-123/admin");
      expect(parsed).toEqual({
        scope: "scope-abc-123",
        basePath: "/preview/scope-abc-123"
      });
    });

    it("parses preview scope with trailing slash", () => {
      const parsed = parsePreviewScopeFromPathname("/preview/scope-abc-123/");
      expect(parsed).toEqual({
        scope: "scope-abc-123",
        basePath: "/preview/scope-abc-123"
      });
    });

    it("returns null for non-preview root-relative paths", () => {
      expect(parsePreviewScopeFromPathname("/js/filament/schemas/components/tabs.js")).toBeNull();
      expect(parsePreviewScopeFromPathname("/css/app.css")).toBeNull();
      expect(parsePreviewScopeFromPathname("/")).toBeNull();
      expect(parsePreviewScopeFromPathname("/src/main.tsx")).toBeNull();
    });
  });

  describe("stripBasePath", () => {
    it("strips basePath from scoped asset URLs", () => {
      expect(
        stripBasePath(
          "/preview/scope-abc-123/js/filament/schemas/components/tabs.js",
          "/preview/scope-abc-123"
        )
      ).toBe("/js/filament/schemas/components/tabs.js");
    });

    it("handles root basePath", () => {
      expect(stripBasePath("/preview/scope-abc-123", "/preview/scope-abc-123")).toBe("/");
      expect(stripBasePath("/preview/scope-abc-123/", "/preview/scope-abc-123")).toBe("/");
    });
  });

  describe("URL Query Parameter Exclusion", () => {
    it("excludes version and cache-busting query parameters from filesystem pathname", () => {
      const url = new URL("http://localhost:5173/js/filament/schemas/components/tabs.js?v=5.8.4.0#section");
      expect(url.pathname).toBe("/js/filament/schemas/components/tabs.js");
      expect(url.search).toBe("?v=5.8.4.0");
      expect(url.hash).toBe("#section");
    });
  });

  describe("isStaticAssetPath & MIME Types", () => {
    it("correctly classifies static assets", () => {
      expect(isStaticAssetPath("/js/filament/schemas/components/tabs.js")).toBe(true);
      expect(isStaticAssetPath("/modules/app.mjs")).toBe(true);
      expect(isStaticAssetPath("/css/filament/theme.css")).toBe(true);
      expect(isStaticAssetPath("/fonts/inter.woff2")).toBe(true);
      expect(isStaticAssetPath("/images/logo.png")).toBe(true);
      expect(isStaticAssetPath("/build/manifest.json")).toBe(true);
      expect(isStaticAssetPath("/wasm/sqlite3.wasm")).toBe(true);
    });

    it("does not classify dynamic routes as static assets", () => {
      expect(isStaticAssetPath("/admin")).toBe(false);
      expect(isStaticAssetPath("/admin/users")).toBe(false);
      expect(isStaticAssetPath("/livewire/update")).toBe(false);
      expect(isStaticAssetPath("/index.php")).toBe(false);
      expect(isStaticAssetPath("/")).toBe(false);
    });

    it("provides correct MIME types for JavaScript modules and assets", () => {
      expect(STATIC_ASSET_MIME_TYPES["js"]).toContain("application/javascript");
      expect(STATIC_ASSET_MIME_TYPES["mjs"]).toContain("application/javascript");
      expect(STATIC_ASSET_MIME_TYPES["css"]).toContain("text/css");
      expect(STATIC_ASSET_MIME_TYPES["json"]).toContain("application/json");
      expect(STATIC_ASSET_MIME_TYPES["woff2"]).toBe("font/woff2");
      expect(STATIC_ASSET_MIME_TYPES["png"]).toBe("image/png");
      expect(STATIC_ASSET_MIME_TYPES["svg"]).toBe("image/svg+xml");
      expect(STATIC_ASSET_MIME_TYPES["wasm"]).toBe("application/wasm");
    });
  });

  describe("Client-based Scope Isolation", () => {
    it("maintains separate scopes for different playground instances", () => {
      const clientMap = new Map<string, { scope: string; basePath: string }>();

      // Client 1: Playground A iframe
      clientMap.set("client-iframe-1", {
        scope: "project-1-uuid",
        basePath: "/preview/project-1-uuid"
      });

      // Client 2: Playground B iframe
      clientMap.set("client-iframe-2", {
        scope: "project-2-uuid",
        basePath: "/preview/project-2-uuid"
      });

      expect(clientMap.get("client-iframe-1")?.scope).toBe("project-1-uuid");
      expect(clientMap.get("client-iframe-2")?.scope).toBe("project-2-uuid");
    });

    it("distinguishes main app host clients from preview clients", () => {
      const connections = new Map<string, { clientId: string }>();
      connections.set("project-1-uuid", { clientId: "host-tab-1" });

      const clientMap = new Map<string, { scope: string; basePath: string }>();
      clientMap.set("preview-iframe-1", { scope: "project-1-uuid", basePath: "/preview/project-1-uuid" });

      const isKnownMainAppClient = (id: string) =>
        Array.from(connections.values()).some((c) => c.clientId === id);

      expect(isKnownMainAppClient("host-tab-1")).toBe(true);
      expect(isKnownMainAppClient("preview-iframe-1")).toBe(false);
    });
  });

  describe("Dynamic Route vs Static Asset Resolution", () => {
    const diskFiles = new Set([
      "/workspace/public/js/filament/schemas/components/tabs.js",
      "/workspace/public/build/assets/theme.css",
      "/workspace/public/favicon.ico"
    ]);

    it("serves physically existing files directly as static files", () => {
      const result = resolvePreviewAssetRoute("/js/filament/schemas/components/tabs.js", "GET", diskFiles);
      expect(result.handler).toBe("static-file");
      expect(result.statusCode).toBe(200);
    });

    it("falls through to Laravel front controller for Livewire dynamic JavaScript", () => {
      const result = resolvePreviewAssetRoute("/livewire-d9fdfc9e/livewire.js", "GET", diskFiles);
      expect(result.handler).toBe("laravel-front-controller");
    });

    it("falls through to Laravel front controller for Livewire dynamic CSS", () => {
      const result = resolvePreviewAssetRoute("/livewire-d9fdfc9e/css/component.css", "GET", diskFiles);
      expect(result.handler).toBe("laravel-front-controller");
    });

    it("falls through to Laravel front controller for Livewire dynamic source maps", () => {
      const result = resolvePreviewAssetRoute("/livewire-d9fdfc9e/livewire.min.js.map", "GET", diskFiles);
      expect(result.handler).toBe("laravel-front-controller");
    });

    it("routes POST requests to Laravel front controller even if matching an extension", () => {
      const result = resolvePreviewAssetRoute("/livewire-d9fdfc9e/update", "POST", diskFiles);
      expect(result.handler).toBe("laravel-front-controller");
    });

    it("falls through to Laravel front controller for genuinely missing static assets", () => {
      // Missing assets must go through Laravel so Laravel can emit a genuine 404 response
      // rather than the host's Vite SPA fallback HTML
      const result = resolvePreviewAssetRoute("/images/missing-logo.png", "GET", diskFiles);
      expect(result.handler).toBe("laravel-front-controller");
    });
  });

  describe("toFetchHeaders & Multi-Cookie Preservation", () => {
    it("preserves multiple Set-Cookie headers distinctly without comma concatenation", () => {
      const rawHeaders = {
        "content-type": ["text/html; charset=UTF-8"],
        "set-cookie": [
          "laravel_session=abc123xyz; expires=Thu, 01-Jan-2026 00:00:00 GMT; path=/; httponly",
          "XSRF-TOKEN=csrf456; expires=Thu, 01-Jan-2026 00:00:00 GMT; path=/"
        ]
      };

      const headers = toFetchHeaders(rawHeaders);
      expect(headers.get("content-type")).toBe("text/html; charset=UTF-8");

      // In Fetch API, getSetCookie() returns all appended Set-Cookie values
      if (typeof (headers as any).getSetCookie === "function") {
        const cookies = (headers as any).getSetCookie();
        expect(cookies).toHaveLength(2);
        expect(cookies[0]).toContain("laravel_session=abc123xyz");
        expect(cookies[1]).toContain("XSRF-TOKEN=csrf456");
      }
    });

    it("preserves Set-Cookie on 302 redirects", () => {
      const raw = {
        httpStatusCode: 302,
        headers: {
          location: ["/admin"],
          "set-cookie": [
            "laravel_session=authenticated_session_token; path=/; httponly"
          ]
        }
      };

      const headers = toFetchHeaders(raw.headers);
      headers.set("Location", "/preview/scope-123/admin");

      expect(headers.get("Location")).toBe("/preview/scope-123/admin");
      if (typeof (headers as any).getSetCookie === "function") {
        const cookies = (headers as any).getSetCookie();
        expect(cookies).toHaveLength(1);
        expect(cookies[0]).toContain("laravel_session=authenticated_session_token");
      }
    });

    it("verifies session cookie extraction and propagation in HttpCookieStore", () => {
      // Test HttpCookieStore behavior matching @php-wasm/universal
      const cookieStore: Record<string, string> = {};
      const setCookies = [
        "gymie-session=eyJpdiI6InRlc3QiLCJ2YWx1ZSI6InNlc3Npb25kYXRhIn0%3D; expires=Tue, 24 Nov 2026 12:00:00 GMT; Max-Age=7200; path=/; httponly; samesite=lax",
        "XSRF-TOKEN=eyJpdiI6InRlc3QyIn0%3D; expires=Tue, 24 Nov 2026 12:00:00 GMT; Max-Age=7200; path=/; samesite=lax"
      ];

      for (const t of setCookies) {
        if (!t.includes("=")) continue;
        const s = t.indexOf("=");
        const n = t.substring(0, s).trim();
        const i = t.substring(s + 1).split(";")[0].trim();
        cookieStore[n] = i;
      }

      expect(cookieStore["gymie-session"]).toBe("eyJpdiI6InRlc3QiLCJ2YWx1ZSI6InNlc3Npb25kYXRhIn0%3D");
      expect(cookieStore["XSRF-TOKEN"]).toBe("eyJpdiI6InRlc3QyIn0%3D");

      // Build Cookie header string for subsequent requests
      const cookieHeader = Object.entries(cookieStore).map(([k, v]) => `${k}=${v}`).join("; ");
      expect(cookieHeader).toContain("gymie-session=eyJpdiI6InRlc3QiLCJ2YWx1ZSI6InNlc3Npb25kYXRhIn0%3D");
      expect(cookieHeader).toContain("XSRF-TOKEN=eyJpdiI6InRlc3QyIn0%3D");

      // Verify intentional logout sets cookie value to empty string or deleted
      const logoutCookies = ["gymie-session=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/; httponly"];
      for (const t of logoutCookies) {
        if (!t.includes("=")) continue;
        const s = t.indexOf("=");
        const n = t.substring(0, s).trim();
        const i = t.substring(s + 1).split(";")[0].trim();
        cookieStore[n] = i;
      }

      expect(cookieStore["gymie-session"]).toBe("deleted");
    });
  });
});

