/// <reference lib="webworker" />

import {
  SlidingWindowRateLimiter,
  evaluateOutboundRequestPolicy,
  type SwScopeNetworkPolicy,
} from "./networking/networkPolicy";
import { allowsTrustedLocalPreview, getDeploymentConfigValidation, matchesTrustedPreviewRevision } from "./setup/deploymentConfig";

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

const deployment = getDeploymentConfigValidation();
const trustedLocalPreview = import.meta.env.VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW === "true" &&
  allowsTrustedLocalPreview(
    deployment,
    self.location.hostname,
    import.meta.env.DEV && self.location.pathname === "/sw-dev.js",
  );
const hostedTrustEnabled = deployment.valid && deployment.config.trustedPreviewOrigin === self.location.origin;

let previewOutboundAllowlist = new Set<string>();
const DEFAULT_SW_NETWORK_POLICY: SwScopeNetworkPolicy = {
  mode: "disabled",
  approved: false,
  writeApproved: false,
  allowedOrigins: [],
  proxyEnabled: false,
};
let activeNetworkPolicy: SwScopeNetworkPolicy = DEFAULT_SW_NETWORK_POLICY;
const scopeNetworkPolicies = new Map<string, SwScopeNetworkPolicy>();
const swOutboundRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 80, windowMs: 10_000 });
const lastNeedConnectAt = new Map<string, number>();

const PASSIVE_SUBRESOURCE_DESTINATIONS = new Set([
  "image",
  "style",
  "font",
  "audio",
  "video",
  "track",
]);

function normalizeSwNetworkPolicy(raw: any): SwScopeNetworkPolicy {
  if (!raw || typeof raw !== "object") return DEFAULT_SW_NETWORK_POLICY;
  const mode =
    raw.mode === "public" || raw.mode === "restricted" || raw.mode === "disabled"
      ? raw.mode
      : "disabled";
  const approved = Boolean(raw.approved) && mode !== "disabled";
  const allowedOrigins = Array.isArray(raw.allowedOrigins)
    ? raw.allowedOrigins.filter((x: unknown): x is string => typeof x === "string" && x.trim().length > 0)
    : [];
  return {
    mode,
    approved,
    writeApproved: Boolean(raw.writeApproved) && approved,
    allowedOrigins,
    proxyEnabled: approved && (raw.proxyEnabled !== false),
  };
}

function getScopeNetworkPolicy(scope: string): SwScopeNetworkPolicy {
  return scopeNetworkPolicies.get(scope) ?? activeNetworkPolicy;
}

async function emitAppNetworkEvent(payload: {
  scope: string;
  url: string;
  method: string;
  destination?: string;
  status?: number;
  blocked: boolean;
  reason?: string;
  source: "sw" | "proxy";
  message: string;
}) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const c of clients) {
    try {
      const u = new URL((c as any).url ?? "", self.location.origin);
      if (u.pathname.startsWith("/preview/")) continue;
    } catch {
      continue;
    }
    c.postMessage({
      type: "playground/log",
      entry: {
        ts: new Date().toISOString(),
        source: "sw",
        level: payload.blocked ? "warn" : "info",
        message: payload.message,
        data: payload,
      },
    });
    c.postMessage({
      type: "playground/network-event",
      entry: {
        id: crypto.randomUUID(),
        ts: new Date().toISOString(),
        ...payload,
      },
    });
  }
}

function buildIsolatedSubresourceHeaders(rawHeaders: Headers, stripEncoding = false): Headers {
  const out = new Headers();
  rawHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (lower === "set-cookie" || lower === "set-cookie2" || lower === "clear-site-data") return;
    if (stripEncoding && (lower === "content-encoding" || lower === "content-length")) return;
    out.set(key, value);
  });
  out.set("Cross-Origin-Embedder-Policy", "require-corp");
  out.set("Cross-Origin-Resource-Policy", "cross-origin");
  return out;
}

function makeBlockedResponse(message: string, status = 403): Response {
  return new Response(message, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "Cross-Origin-Embedder-Policy": "require-corp",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Playground-Network-Blocked": "1",
    },
  });
}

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

    const raw = Array.isArray(data.previewOutboundAllowlist) ? data.previewOutboundAllowlist : null;
    if (raw) {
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
    }

    if ("networkPolicy" in data) {
      const normalizedPolicy = normalizeSwNetworkPolicy(data.networkPolicy);
      const targetScope = typeof data.scope === "string" && data.scope.trim() ? data.scope.trim() : null;
      if (targetScope) {
        scopeNetworkPolicies.set(targetScope, normalizedPolicy);
      } else {
        activeNetworkPolicy = normalizedPolicy;
        for (const knownScope of connections.keys()) {
          scopeNetworkPolicies.set(knownScope, normalizedPolicy);
        }
      }
    }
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

  if (data.type === "playground/disconnect") {
    const connection = connections.get(data.scope);
    if (connection && connection.clientId === source?.id && connection.token === data.token) {
      connections.delete(data.scope);
      scopeNetworkPolicies.delete(data.scope);
      lastNeedConnectAt.delete(data.scope);
    }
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
    const sourceUrl = hostedTrustEnabled && source.type === "window" ? new URL(source.url) : null;
    const trustedPreview = sourceUrl?.origin === self.location.origin &&
      (sourceUrl.pathname === "/" || sourceUrl.pathname === "/index.html") &&
      matchesTrustedPreviewRevision(deployment.config, data.trustedPreviewRevision);
    pending.resolve({ raw: data.response, trustedPreview });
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
    url.pathname.startsWith("/__net_proxy__") ||
    url.pathname === "/__playground_deployment.json" ||
    url.pathname.startsWith("/__tools__/") ||
    url.pathname.endsWith(".dat") ||
    url.pathname.endsWith(".wasm") ||
    url.pathname.endsWith(".so")
  ) {
    return;
  }

  // 1. Direct preview scope from URL pathname
  const direct = parsePreviewScopeFromPathname(url.pathname);
  const isShellClient = event.clientId
    ? Array.from(connections.values()).some((connection) => connection.clientId === event.clientId)
    : false;
  // The shell can explicitly fetch a scoped asset without becoming a preview client.
  if (isShellClient && !direct) return;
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

  // Fast-path: if neither scope nor potential preview client, let Vite/host handle synchronously
  const mightBePreviewClient = !scope && !!event.clientId && url.origin === self.location.origin;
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

      // A scoped URL alone does not identify the document requesting it.
      if (event.clientId && !isShellClient && scopeSource !== "direct") {
        previewClients.set(event.clientId, { scope, basePath });
      }

      // Sandbox: outbound networking from preview is strictly gated by network policy.
      if (url.origin !== self.location.origin) {
        if (previewOutboundAllowlist.has(url.origin)) {
          return fetch(event.request);
        }

        const policy = getScopeNetworkPolicy(scope);
        const method = String(event.request.method || "GET").toUpperCase();
        const evalResult = evaluateOutboundRequestPolicy(url, method, policy);

        if (!evalResult.allowed) {
          const reasonMsg = evalResult.error || "Outbound networking is disabled for this Playground project.";
          await emitAppNetworkEvent({
            scope,
            url: url.toString(),
            method,
            destination: event.request.destination,
            blocked: true,
            reason: evalResult.reason,
            source: "sw",
            message: `blocked outbound request (${evalResult.reason || "denied"}): ${url.toString()}`,
          });
          return makeBlockedResponse(reasonMsg, 403);
        }

        const rateCheck = swOutboundRateLimiter.check(scope);
        if (!rateCheck.allowed) {
          await emitAppNetworkEvent({
            scope,
            url: url.toString(),
            method,
            destination: event.request.destination,
            blocked: true,
            reason: "rate_limited",
            source: "sw",
            message: `rate-limited outbound request: ${url.toString()}`,
          });
          return makeBlockedResponse("Outbound request rate limit exceeded. Please try again shortly.", 429);
        }

        // Handle approved external navigations cleanly without breaking COEP fetch rules
        if (event.request.mode === "navigate") {
          await emitAppNetworkEvent({
            scope,
            url: url.toString(),
            method,
            destination: "document",
            status: 302,
            blocked: false,
            source: "sw",
            message: `allowed outbound navigation: ${url.toString()}`,
          });
          return Response.redirect(url.toString(), 302);
        }

        const reqBody =
          method === "POST" || method === "PUT" || method === "PATCH" || method === "DELETE"
            ? new Uint8Array(await event.request.clone().arrayBuffer())
            : undefined;
        const forwardHeaders = new Headers();
        const ct = event.request.headers.get("content-type");
        if (ct) forwardHeaders.set("Content-Type", ct);
        const accept = event.request.headers.get("accept");
        if (accept) forwardHeaders.set("Accept", accept);

        // 1. Prefer native browser CORS networking (returns non-opaque Response with CORP header for COEP)
        try {
          const controller = new AbortController();
          const timer = self.setTimeout(() => controller.abort(), 10_000);
          let upstreamRes: Response;
          try {
            upstreamRes = await fetch(url.toString(), {
              method,
              headers: forwardHeaders,
              body: reqBody,
              mode: "cors",
              credentials: "omit",
              cache: event.request.cache === "only-if-cached" ? "default" : event.request.cache,
              redirect: "error",
              signal: controller.signal,
            });
          } finally {
            self.clearTimeout(timer);
          }

          if (upstreamRes.url) {
            const finalEval = evaluateOutboundRequestPolicy(upstreamRes.url, method, policy);
            if (!finalEval.allowed) {
              await emitAppNetworkEvent({
                scope,
                url: upstreamRes.url,
                method,
                destination: event.request.destination,
                blocked: true,
                reason: finalEval.reason,
                source: "sw",
                message: `blocked outbound redirect destination: ${upstreamRes.url}`,
              });
              return makeBlockedResponse(finalEval.error || "Redirected destination is blocked.", 403);
            }
          }

          const clHeader = upstreamRes.headers.get("content-length");
          if (clHeader && Number.parseInt(clHeader, 10) > 5 * 1024 * 1024) {
            return makeBlockedResponse("Outbound resource exceeds 5 MiB size limit.", 413);
          }

          const nullBodyStatus = [101, 204, 205, 304].includes(upstreamRes.status) || method === "HEAD";
          const resBody = nullBodyStatus ? null : upstreamRes.body;
          const headers = buildIsolatedSubresourceHeaders(upstreamRes.headers, true);

          await emitAppNetworkEvent({
            scope,
            url: url.toString(),
            method,
            destination: event.request.destination,
            status: upstreamRes.status,
            blocked: false,
            source: "sw",
            message: `loaded outbound resource (${upstreamRes.status}): ${url.toString()}`,
          });

          return new Response(resBody, {
            status: upstreamRes.status,
            statusText: upstreamRes.statusText,
            headers,
          });
        } catch (directErr) {
          // 2. Fallback to hardened server-side proxy ONLY for safe GET/HEAD passive subresources (images, CSS, fonts)
          //    when upstream lacks CORS/CORP headers required by COEP: require-corp.
          //    JS fetch()/XHR stays strictly subject to browser CORS and is never bypassed via proxy.
          const isPassive =
            PASSIVE_SUBRESOURCE_DESTINATIONS.has(event.request.destination) &&
            (method === "GET" || method === "HEAD");

          if (isPassive && policy.proxyEnabled) {
            try {
              const proxyHeaders = new Headers({
                "X-Playground-Net-Request": "1",
                "X-Playground-Net-Purpose": "resource",
              });
              if (policy.mode === "restricted" && policy.allowedOrigins.length > 0) {
                proxyHeaders.set("X-Playground-Allowed-Origins", policy.allowedOrigins.join(","));
              }
              if (accept) proxyHeaders.set("Accept", accept);

              const proxyRes = await fetch(
                `/__net_proxy__?url=${encodeURIComponent(url.toString())}`,
                {
                  method,
                  headers: proxyHeaders,
                  credentials: "same-origin",
                }
              );

              const nullBodyStatus = [101, 204, 205, 304].includes(proxyRes.status) || method === "HEAD";
              const headers = buildIsolatedSubresourceHeaders(proxyRes.headers, true);

              await emitAppNetworkEvent({
                scope,
                url: url.toString(),
                method,
                destination: event.request.destination,
                status: proxyRes.status,
                blocked: !proxyRes.ok && proxyRes.status === 403,
                reason: proxyRes.status === 403 ? "proxy_policy_blocked" : undefined,
                source: "proxy",
                message: `loaded outbound resource via proxy (${proxyRes.status}): ${url.toString()}`,
              });

              return new Response(nullBodyStatus ? null : proxyRes.body, {
                status: proxyRes.status,
                statusText: proxyRes.statusText,
                headers,
              });
            } catch {
              // fall through to 502 error response
            }
          }

          await emitAppNetworkEvent({
            scope,
            url: url.toString(),
            method,
            destination: event.request.destination,
            blocked: true,
            reason: "cors_or_network_error",
            source: "sw",
            message: `outbound request failed (CORS or network error): ${url.toString()}`,
          });

          return makeBlockedResponse(
            `Outbound request to ${url.origin} failed: ${directErr instanceof Error ? directErr.message : "CORS or network error"}`,
            502
          );
        }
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

      const { raw, trustedPreview } = await waitForReply(requestId, scope, conn.token, connected.client.id);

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
      // Also isolate project documents opened directly, outside the shell iframe.
      const sameOrigin = trustedPreview || trustedLocalPreview ? " allow-same-origin" : "";
      headers.append("Content-Security-Policy", `sandbox allow-scripts allow-forms allow-downloads${sameOrigin}; frame-ancestors 'self'`);
      headers.set("X-Content-Type-Options", "nosniff");
      headers.set("x-laravel-playground-sw", "1");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      headers.set("Access-Control-Allow-Origin", "*");
      return new Response(body, { status: raw.httpStatusCode, headers });
    })()
  );
});
