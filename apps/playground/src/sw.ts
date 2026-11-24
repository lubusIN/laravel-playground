/// <reference lib="webworker" />

type PlaygroundConnection = {
  clientId: string;
  token: string;
  connectedAt: number;
  lastSeenAt: number;
};

type PendingReply = {
  scope: string;
  token: string;
  clientId: string;
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
  timeoutId: number;
};

// Workbox (vite-plugin-pwa) injectManifest entrypoint.
// @ts-expect-error __WB_MANIFEST is injected at build time by Workbox.
self.__precacheManifest = self.__WB_MANIFEST;

const connections = new Map<string, PlaygroundConnection>();
const pendingReplies = new Map<string, PendingReply>();
const previewClients = new Map<string, { scope: string; basePath: string }>();

let previewOutboundAllowlist = new Set<string>();
const lastNeedConnectAt = new Map<string, number>();

function parsePreviewScopeFromPathname(pathname: string): { scope: string; basePath: string } | null {
  if (!pathname.startsWith("/preview/")) return null;
  const parts = pathname.split("/");
  // ["", "preview", "<scope>", ...]
  const scope = parts[2];
  if (!scope) return null;
  return { scope, basePath: `/preview/${scope}` };
}

function stripBasePath(pathname: string, basePath: string): string {
  if (pathname === basePath) return "/";
  if (pathname.startsWith(basePath + "/")) {
    const next = pathname.slice(basePath.length);
    return next.startsWith("/") ? next : `/${next}`;
  }
  return pathname || "/";
}

function toScopedLocation(location: string, requestUrl: string, basePath: string): string {
  try {
    const req = new URL(requestUrl, self.location.origin);
    const loc = new URL(location, req);
    if (loc.origin !== req.origin) {
      // If the redirect points to localhost / 127.0.0.1 (common when Laravel default APP_URL is unset),
      // normalize it to the current origin and scope so it does not fail with connection refused.
      if (loc.hostname === req.hostname || loc.hostname === "localhost" || loc.hostname === "127.0.0.1") {
        loc.protocol = req.protocol;
        loc.host = req.host;
      } else {
        return loc.toString();
      }
    }

    if (loc.pathname === basePath || loc.pathname.startsWith(basePath + "/")) return loc.toString();
    loc.pathname = `${basePath}${loc.pathname}`.replace(/\/{2,}/g, "/");
    return loc.toString();
  } catch {
    return location;
  }
}

function removeCspDirective(directiveName: string, policy: string): string {
  const leadingWs = /^[\u{9}\u{A}\u{C}\u{D}\u{20}]+/u;
  const trailingWs = /[\u{9}\u{A}\u{C}\u{D}\u{20}]+$/u;
  const ws = /[\u{9}\u{A}\u{C}\u{D}\u{20}]/u;
  return policy
    .split(";")
    .filter((part) => {
      const trimmed = part.replace(leadingWs, "").replace(trailingWs, "");
      const [name] = trimmed.split(ws, 1);
      return name.toLowerCase() !== directiveName.toLowerCase();
    })
    .join(";");
}

function upsertFrameAncestorsSelf(policy: string): string {
  const cleaned = removeCspDirective("frame-ancestors", policy).trim().replace(/;{2,}/g, ";");
  if (!cleaned) return "frame-ancestors 'self'";
  return `${cleaned.replace(/;+\s*$/g, "")}; frame-ancestors 'self'`;
}

function toFetchHeaders(rawHeaders: Record<string, string | string[]> | undefined): Headers {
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

async function getConnectedClient(scope: string): Promise<{ conn: PlaygroundConnection; client: Client } | null> {
  const conn = connections.get(scope);
  if (!conn) return null;
  const client = (await self.clients.get(conn.clientId)) as Client | undefined;
  if (!client) {
    connections.delete(scope);
    return null;
  }
  return { conn, client };
}

async function requestConnect(scope: string) {
  const now = Date.now();
  const last = lastNeedConnectAt.get(scope) ?? 0;
  if (now - last < 1500) return;
  lastNeedConnectAt.set(scope, now);

  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) {
    try {
      const u = new URL((c as any).url ?? "", self.location.origin);
      if (u.pathname.startsWith("/preview/")) continue;
    } catch {
      continue;
    }
    c.postMessage({ type: "playground/need-connect", scope });
  }
}

async function waitForConnectedClient(scope: string, timeoutMs: number): Promise<{ conn: PlaygroundConnection; client: Client } | null> {
  const deadline = Date.now() + Math.max(50, timeoutMs);
  while (Date.now() < deadline) {
    const connected = await getConnectedClient(scope);
    if (connected) return connected;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

function waitForReply(requestId: string, scope: string, token: string, clientId: string): Promise<any> {
  const timeoutMs = 25_000;
  return new Promise((resolve, reject) => {
    const timeoutId = self.setTimeout(() => {
      pendingReplies.delete(requestId);
      reject(new Error("Request timed out"));
    }, timeoutMs);
    pendingReplies.set(requestId, { scope, token, clientId, resolve, reject, timeoutId });
  });
}

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      await self.clients.claim();
      const clients = await self.clients.matchAll({ includeUncontrolled: true });
      for (const c of clients) {
        c.postMessage({ type: "playground/sw-active", scriptURL: self.location.href });
      }
    })()
  );
});

self.addEventListener("message", async (event: ExtendableMessageEvent) => {
  const data = (event as any).data as any;
  const source = (event as any).source as Client | null;
  if (!data) return;

  if (data.type === "playground/ping") {
    if (source) {
      source.postMessage({ type: "playground/sw-active", scriptURL: self.location.href });
    } else {
      self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
        for (const c of clients) {
          c.postMessage({ type: "playground/sw-active", scriptURL: self.location.href });
        }
      });
    }
    return;
  }

  if (data.type === "playground/config") {
    if (!source) return;

    // Only allow the main app to configure, not preview clients.
    try {
      const u = new URL((source as any).url ?? "", self.location.origin);
      if (u.pathname.startsWith("/preview/")) return;
    } catch {
      return;
    }

    const raw = Array.isArray(data.previewOutboundAllowlist) ? data.previewOutboundAllowlist : [];
    const next = new Set<string>();
    for (const v of raw) {
      if (typeof v !== "string") continue;
      try {
        const origin = new URL(v).origin;
        if (origin && origin !== "null") next.add(origin);
      } catch {
        // ignore invalid
      }
    }
    previewOutboundAllowlist = next;
    return;
  }

  if (data.type === "playground/connect") {
    const scope = typeof data.scope === "string" ? data.scope : "";
    const token = typeof data.token === "string" ? data.token : "";
    if (!scope || !token) return;

    // If source is not directly available (e.g. initial claim handoff), find the active app client
    let targetClient: Client | null = source;
    if (!targetClient) {
      try {
        const windowClients = await self.clients.matchAll({ includeUncontrolled: true, type: "window" });
        targetClient =
          windowClients.find((c) => {
            try {
              const u = new URL((c as any).url ?? "", self.location.origin);
              return !u.pathname.startsWith("/preview/");
            } catch {
              return false;
            }
          }) ?? null;
      } catch {
        targetClient = null;
      }
    }
    if (!targetClient) return;

    // Only allow the main app to connect, not preview clients.
    try {
      const u = new URL((targetClient as any).url ?? "", self.location.origin);
      if (u.pathname.startsWith("/preview/")) return;
    } catch {
      return;
    }

    connections.set(scope, { clientId: targetClient.id, token, connectedAt: Date.now(), lastSeenAt: Date.now() });
    targetClient.postMessage({ type: "playground/connected", scope });
    return;
  }

  if (data.type === "playground/response") {
    const requestId = typeof data.requestId === "string" ? data.requestId : "";
    const scope = typeof data.scope === "string" ? data.scope : "";
    const token = typeof data.token === "string" ? data.token : "";
    if (!requestId || !scope || !token || !source) return;
    const pending = pendingReplies.get(requestId);
    if (!pending) return;
    if (pending.scope !== scope || pending.token !== token || pending.clientId !== source.id) return;
    clearTimeout(pending.timeoutId);
    pendingReplies.delete(requestId);
    pending.resolve(data.response);
    return;
  }
});

self.addEventListener("fetch", (event: FetchEvent) => {
  const url = new URL(event.request.url);

  // 0. Static assets and runtime binaries bypass:
  // Never intercept ICU binary data, WASM binaries, shared libraries, or local dev ICU endpoints.
  if (
    url.pathname.includes("__local_icu_dat__") ||
    url.pathname.includes("__local_php84_asyncify_wasm__") ||
    url.pathname.includes("icu-74l") ||
    url.pathname.includes("php_8_4-asyncify") ||
    url.pathname.startsWith("/__composer_proxy__") ||
    url.pathname.startsWith("/__tools__/") ||
    url.pathname.endsWith(".dat") ||
    url.pathname.endsWith(".wasm") ||
    url.pathname.endsWith(".so")
  ) {
    return;
  }

  // 1. Direct preview scope from URL pathname
  const direct = parsePreviewScopeFromPathname(url.pathname);
  let scope = direct?.scope ?? null;
  let basePath = direct?.basePath ?? null;
  let scopeSource: "direct" | "referrer" | "client" | null = direct ? "direct" : null;

  // Track resultingClientId on navigations to a preview URL
  if (event.request.mode === "navigate" && direct && (event as any).resultingClientId) {
    previewClients.set((event as any).resultingClientId, direct);
  }

  // 2. Scope from referrer
  if (!scope || !basePath) {
    try {
      const ref = new URL(event.request.referrer);
      const fromRef = parsePreviewScopeFromPathname(ref.pathname);
      if (fromRef) {
        scope = fromRef.scope;
        basePath = fromRef.basePath;
        scopeSource = "referrer";
      }
    } catch {
      // ignore invalid referrer
    }
  }

  // 3. Scope from cached preview client
  if (!scope && event.clientId && previewClients.has(event.clientId)) {
    const cached = previewClients.get(event.clientId)!;
    scope = cached.scope;
    basePath = cached.basePath;
    scopeSource = "client";
  }

  // Do not intercept non-preview host traffic:
  // If the request originates from a known main app client window, do not treat it as a preview request.
  const isKnownMainAppClient = event.clientId
    ? Array.from(connections.values()).some((c) => c.clientId === event.clientId)
    : false;

  // Fast-path: if neither scope nor potential preview client, let Vite/host handle synchronously
  const mightBePreviewClient = !scope && !!event.clientId && !isKnownMainAppClient && url.origin === self.location.origin;
  if (!scope && !mightBePreviewClient) {
    return;
  }

  event.respondWith(
    (async () => {
      // 4. Asynchronous client lookup if scope was not resolved synchronously
      if (!scope && event.clientId) {
        try {
          const client = await self.clients.get(event.clientId);
          if (client && client.url) {
            const clientUrl = new URL(client.url, self.location.origin);
            const fromClient = parsePreviewScopeFromPathname(clientUrl.pathname);
            if (fromClient) {
              scope = fromClient.scope;
              basePath = fromClient.basePath;
              scopeSource = "client";
              previewClients.set(event.clientId, fromClient);
            }
          }
        } catch {
          // ignore
        }
      }

      // If still no scope found, pass through to network
      if (!scope || !basePath) {
        return fetch(event.request);
      }

      // Register this client for future preview subresource requests (e.g. dynamic imports, fonts, images)
      if (event.clientId) {
        previewClients.set(event.clientId, { scope, basePath });
      }

      // Sandbox: outbound networking from the preview is blocked by default.
      if (url.origin !== self.location.origin) {
        if (previewOutboundAllowlist.has(url.origin)) {
          return fetch(event.request);
        }

        const clients = await self.clients.matchAll({ includeUncontrolled: true });
        for (const c of clients) {
          c.postMessage({
            type: "playground/log",
            entry: {
              ts: new Date().toISOString(),
              source: "sw",
              level: "warn",
              message: `blocked outbound request: ${url.toString()}`,
              data: { url: url.toString(), method: event.request.method }
            }
          });
        }

        return new Response("Outbound networking is disabled in this playground (MVP).", {
          status: 403,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "Cross-Origin-Embedder-Policy": "require-corp",
            "Cross-Origin-Resource-Policy": "cross-origin"
          }
        });
      }

      // Keep iframe navigations scoped: if a navigation goes to an unscoped same-origin URL
      // (e.g. clicking `<a href="/login">`), redirect it into `/preview/<scope>/...` so
      // subsequent subresource requests keep a scoped referrer.
      // Note: Only redirect idempotent GET requests; redirecting a POST with 302 converts it to a GET (HTTP spec).
      if (
        event.request.mode === "navigate" &&
        event.request.method === "GET" &&
        (scopeSource === "referrer" || scopeSource === "client")
      ) {
        if (!(url.pathname === basePath || url.pathname.startsWith(basePath + "/"))) {
          const redirectUrl = new URL(self.location.origin);
          redirectUrl.pathname = `${basePath}${url.pathname}`.replace(/\/{2,}/g, "/");
          redirectUrl.search = url.search;
          return new Response(null, {
            status: 302,
            headers: {
              Location: redirectUrl.toString(),
              "Cross-Origin-Embedder-Policy": "require-corp",
              "Cross-Origin-Resource-Policy": "cross-origin"
            }
          });
        }
      }

      const effectiveUrl = (() => {
        if (url.pathname.startsWith(basePath + "/") || url.pathname === basePath) return url;
        const next = new URL(url);
        next.pathname = `${basePath}${url.pathname}`.replace(/\/{2,}/g, "/");
        return next;
      })();

      let connected = await getConnectedClient(scope);
      if (!connected) {
        event.waitUntil(requestConnect(scope));
        connected = await waitForConnectedClient(scope, 2500);
      }
      if (!connected) {
        return new Response("Playground runtime is not connected. Reload the app tab and try again.", {
          status: 503,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "Cross-Origin-Embedder-Policy": "require-corp",
            "Cross-Origin-Resource-Policy": "cross-origin"
          }
        });
      }

      const contentType = event.request.headers.get("content-type") ?? "";
      const bodyBytes =
        event.request.method === "POST" || event.request.method === "PUT" || event.request.method === "PATCH" || event.request.method === "DELETE"
          ? new Uint8Array(await event.request.clone().arrayBuffer())
          : undefined;

      const headersObj: Record<string, string> = {};
      for (const [k, v] of event.request.headers.entries()) headersObj[k] = v;

      const phpUrl = new URL(effectiveUrl);
      phpUrl.pathname = stripBasePath(phpUrl.pathname, basePath);

      const requestId = crypto.randomUUID();
      const conn = connected.conn;

      connected.client.postMessage({
        type: "playground/request",
        requestId,
        scope,
        token: conn.token,
        req: {
          body: bodyBytes,
          url: phpUrl.toString(),
          method: event.request.method,
          headers: {
            ...headersObj,
            Host: phpUrl.host,
            // Safari and Firefox don't expose User-Agent in fetch events.
            "User-agent": self.navigator.userAgent,
            "Content-type": contentType
          }
        }
      });

      const raw = await waitForReply(requestId, scope, conn.token, connected.client.id);

      // Allow embedding the preview in a same-origin iframe (do not allow cross-origin framing).
      raw.headers["x-frame-options"] = ["SAMEORIGIN"];
      if (Array.isArray(raw.headers["content-security-policy"]) && raw.headers["content-security-policy"].length) {
        raw.headers["content-security-policy"] = raw.headers["content-security-policy"].map((p: string) => upsertFrameAncestorsSelf(p));
      } else {
        raw.headers["content-security-policy"] = ["frame-ancestors 'self'"];
      }

      const locHeader = raw.headers?.location || raw.headers?.Location;
      if (raw.httpStatusCode >= 300 && raw.httpStatusCode <= 399 && locHeader) {
        const locVal = Array.isArray(locHeader) ? locHeader[0] : String(locHeader);
        const next = toScopedLocation(locVal, effectiveUrl.toString(), basePath);
        const headers = toFetchHeaders(raw.headers);
        headers.set("Location", next);
        headers.set("Cross-Origin-Embedder-Policy", "require-corp");
        headers.set("Cross-Origin-Resource-Policy", "cross-origin");
        return new Response(null, {
          status: raw.httpStatusCode,
          headers
        });
      }

      const body = [101, 103, 204, 205, 304].includes(raw.httpStatusCode) ? null : raw.bytes;
      const headers = toFetchHeaders(raw.headers);
      headers.set("x-laravel-playground-sw", "1");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      headers.set("Access-Control-Allow-Origin", "*");
      return new Response(body, { status: raw.httpStatusCode, headers });
    })()
  );
});
