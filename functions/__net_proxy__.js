/**
 * Hardened Outbound Runtime Networking Proxy (/ __net_proxy__)
 *
 * Security guarantees:
 * - Never acts as an unrestricted public proxy: requires same-origin browser context
 *   (`X-Playground-Net-Request: 1`, matching Origin/Referer/Sec-Fetch-Site) and enforces
 *   deployment-level approval metadata in dedicated mode.
 * - Blocks private networks, localhost, cloud metadata IPs, non-standard ports, and embedded credentials.
 * - Resolves DNS / DoH and validates every IP & every manual redirect hop against SSRF & allowed origins.
 * - Enforces request timeouts, request/response body size caps, and sliding-window rate limits.
 * - Strips browser/Playground credentials (`Cookie`, `Set-Cookie`) and blocks executable HTML rendering.
 */

import {
  ALLOWED_HTTP_METHODS,
  SlidingWindowRateLimiter,
  isBlockedIpAddress,
  isOriginAllowedByList,
  isWriteHttpMethod,
  normalizeAllowedOriginPattern,
  validateOutboundUrl,
} from "./_net_security.js";

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_REDIRECT_HOPS = 5;
const MAX_REQUEST_BODY_BYTES = 1 * 1024 * 1024; // 1 MiB
const MAX_RESPONSE_BODY_BYTES = 5 * 1024 * 1024; // 5 MiB

const SAFE_FORWARD_REQUEST_HEADERS = [
  "accept",
  "accept-language",
  "cache-control",
  "content-type",
  "if-modified-since",
  "if-none-match",
  "range",
  "user-agent",
];

const RUNTIME_ONLY_FORWARD_HEADERS = ["authorization", "x-requested-with"];

const PASSTHROUGH_RESPONSE_HEADERS = [
  "content-type",
  "cache-control",
  "etag",
  "last-modified",
  "expires",
  "vary",
  "accept-ranges",
  "content-range",
];

const DISALLOWED_RESOURCE_HTML_TYPES = ["text/html", "application/xhtml+xml", "application/x-msdownload"];

const defaultRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 60, windowMs: 10_000 });
let cachedDeploymentMeta = undefined;

function corsHeaders(request) {
  const origin = request.headers.get("Origin");
  const reqOrigin = (() => {
    try {
      return new URL(request.url).origin;
    } catch {
      return "*";
    }
  })();

  return {
    "Access-Control-Allow-Origin": origin && origin === reqOrigin ? origin : reqOrigin,
    "Access-Control-Allow-Methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers":
      "Content-Type, Accept, Authorization, Range, If-None-Match, If-Modified-Since, X-Requested-With, X-Playground-Net-Request, X-Playground-Net-Purpose, X-Playground-Write-Approved, X-Playground-Allowed-Origins",
    "Access-Control-Expose-Headers":
      "Content-Type, Content-Range, ETag, Last-Modified, X-Playground-Cors-Proxy, X-Playground-Net-Final-Url",
    "Access-Control-Max-Age": "600",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "X-Content-Type-Options": "nosniff",
  };
}

function jsonError(request, status, code, message, extraHeaders = {}) {
  return new Response(JSON.stringify({ error: message, code }), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "X-Playground-Cors-Proxy": "1",
      ...corsHeaders(request),
      ...extraHeaders,
    },
  });
}

function parseBooleanFlag(val) {
  return String(val || "").trim().toLowerCase() === "true";
}

function parseOriginsHeaderOrEnv(raw) {
  if (!raw) return [];
  const items = Array.isArray(raw) ? raw : String(raw).split(",");
  const out = [];
  for (const item of items) {
    const check = normalizeAllowedOriginPattern(String(item || ""));
    if (check.valid && check.normalized) {
      out.push(check.normalized);
    }
  }
  return out;
}

/**
 * Resolves deployment networking policy from Cloudflare env bindings or baked __playground_deployment.json.
 */
export async function resolveNetProxyDeploymentPolicy(env = {}, requestUrl = "") {
  const envMode = typeof env?.VITE_PLAYGROUND_MODE === "string" ? env.VITE_PLAYGROUND_MODE.trim().toLowerCase() : "";
  const rawEnvNetMode =
    (typeof env?.VITE_PLAYGROUND_NETWORK_MODE === "string" && env.VITE_PLAYGROUND_NETWORK_MODE.trim()) ||
    (typeof env?.VITE_PLAYGROUND_NETWORKING_MODE === "string" && env.VITE_PLAYGROUND_NETWORKING_MODE.trim()) ||
    "";
  const envNetModeRaw = rawEnvNetMode.toLowerCase();
  const rawEnvNetApproved =
    env?.VITE_PLAYGROUND_NETWORK_APPROVED ?? env?.VITE_PLAYGROUND_NETWORKING_APPROVED;
  const hasExplicitEnvNet = Boolean(envNetModeRaw || rawEnvNetApproved);
  const envApproved = parseBooleanFlag(rawEnvNetApproved);
  const envAllowWrites = parseBooleanFlag(
    env?.VITE_PLAYGROUND_NETWORK_ALLOW_WRITES ?? env?.VITE_PLAYGROUND_NETWORKING_ALLOW_WRITES
  );
  const envAllowedOrigins = parseOriginsHeaderOrEnv(
    env?.VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS ?? env?.VITE_PLAYGROUND_NETWORKING_ALLOWED_ORIGINS
  );

  if ((envMode === "dedicated" || envMode === "standard") && (hasExplicitEnvNet || envMode === "standard")) {
    const netMode =
      envNetModeRaw === "public" || envNetModeRaw === "restricted" || envNetModeRaw === "disabled"
        ? envNetModeRaw
        : envApproved
        ? "public"
        : "disabled";
    return {
      deploymentMode: envMode,
      networkingMode: envMode === "standard" && !hasExplicitEnvNet ? "public" : netMode,
      approved: envMode === "dedicated" ? netMode !== "disabled" && String(rawEnvNetApproved ?? "").trim().toLowerCase() !== "false" : true,
      allowedOrigins: envAllowedOrigins,
      allowWriteMethods: envAllowWrites,
    };
  }

  if (cachedDeploymentMeta !== undefined) {
    return cachedDeploymentMeta;
  }

  if (env?.ASSETS && typeof env.ASSETS.fetch === "function" && requestUrl) {
    try {
      const configUrl = new URL("/__playground_deployment.json", requestUrl).toString();
      const res = await env.ASSETS.fetch(configUrl);
      if (res.ok) {
        const data = await res.json();
        const mode = String(data?.mode || "standard").toLowerCase() === "dedicated" ? "dedicated" : "standard";
        const net = data?.networking || {};
        const netMode =
          net.mode === "public" || net.mode === "restricted" || net.mode === "disabled" ? net.mode : "disabled";
        cachedDeploymentMeta = {
          deploymentMode: mode,
          networkingMode: netMode,
          approved: mode === "dedicated" ? Boolean(net.approved && netMode !== "disabled") : true,
          allowedOrigins: parseOriginsHeaderOrEnv(net.allowedOrigins),
          allowWriteMethods: Boolean(net.allowWriteMethods),
        };
        return cachedDeploymentMeta;
      }
    } catch {
      // fall back below
    }
  }

  if (envMode === "dedicated") {
    return {
      deploymentMode: "dedicated",
      networkingMode: "disabled",
      approved: false,
      allowedOrigins: envAllowedOrigins,
      allowWriteMethods: envAllowWrites,
    };
  }

  cachedDeploymentMeta = {
    deploymentMode: "standard",
    networkingMode: "public",
    approved: true,
    allowedOrigins: [],
    allowWriteMethods: false,
  };
  return cachedDeploymentMeta;
}

/**
 * Default DNS-over-HTTPS A/AAAA check for Cloudflare Workers/Edge environments to catch DNS rebinding.
 */
export async function defaultDohResolveAndValidate(hostname, fetchFn = fetch) {
  const cleanHost = String(hostname || "").trim().replace(/^\[|\]$/g, "");
  if (!cleanHost) return { ok: false, error: "Empty hostname." };
  if (isBlockedIpAddress(cleanHost)) {
    return { ok: false, error: `IP '${cleanHost}' is blocked.` };
  }

  // If hostname is already a valid non-blocked IP literal, no DNS needed
  if (/^\d+\.\d+\.\d+\.\d+$/.test(cleanHost) || cleanHost.includes(":")) {
    return { ok: true };
  }

  const queryType = async (type) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
      const res = await fetchFn(
        `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(cleanHost)}&type=${type}`,
        {
          headers: { Accept: "application/dns-json" },
          signal: controller.signal,
        }
      );
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data?.Answer)
        ? data.Answer.map((a) => String(a?.data || "").trim()).filter(Boolean)
        : [];
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [aRecords, aaaaRecords] = await Promise.all([queryType("A"), queryType("AAAA")]);
  const allIps = [...(aRecords || []), ...(aaaaRecords || [])];
  for (const ip of allIps) {
    if (isBlockedIpAddress(ip)) {
      return {
        ok: false,
        error: `DNS resolution for '${cleanHost}' returned a blocked private/internal IP (${ip}).`,
      };
    }
  }
  return { ok: true };
}

function verifySameOriginCaller(request) {
  const reqUrl = new URL(request.url);
  if (request.headers.get("X-Playground-Net-Request") !== "1") {
    return {
      ok: false,
      error: "Missing X-Playground-Net-Request header; direct browser navigation to proxy is blocked.",
    };
  }

  const secFetchSite = (request.headers.get("Sec-Fetch-Site") || "").trim().toLowerCase();
  if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
    return {
      ok: false,
      error: `Cross-site proxy access denied (Sec-Fetch-Site=${secFetchSite}).`,
    };
  }

  const origin = request.headers.get("Origin");
  if (origin && origin !== "null" && origin !== reqUrl.origin) {
    return {
      ok: false,
      error: `Cross-origin proxy request denied (${origin}).`,
    };
  }

  const referer = request.headers.get("Referer");
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (refOrigin !== reqUrl.origin) {
        return {
          ok: false,
          error: `Cross-origin Referer '${refOrigin}' is not permitted.`,
        };
      }
    } catch {
      return { ok: false, error: "Invalid Referer header." };
    }
  }

  return { ok: true };
}

async function readResponseWithLimit(upstreamResponse, maxBytes) {
  const clHeader = upstreamResponse.headers.get("content-length");
  if (clHeader) {
    const parsedLen = Number.parseInt(clHeader, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw Object.assign(new Error(`Response exceeds maximum allowed size (${maxBytes} bytes).`), {
        code: "response_too_large",
        status: 413,
      });
    }
  }

  if (!upstreamResponse.body) {
    return new Uint8Array(0);
  }

  const reader = upstreamResponse.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        try {
          await reader.cancel();
        } catch {}
        throw Object.assign(new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`), {
          code: "response_too_large",
          status: 413,
        });
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

/**
 * Main handler for /__net_proxy__ shared across Cloudflare Pages and Vite middleware.
 */
export async function handleNetProxyRequest(
  request,
  env = {},
  {
    fetchFn = fetch,
    resolveAndValidateDns = (hostname) => defaultDohResolveAndValidate(hostname, fetchFn),
    rateLimiter = defaultRateLimiter,
    deploymentPolicyOverride = null,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxResponseBytes = MAX_RESPONSE_BODY_BYTES,
  } = {}
) {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const method = String(request.method || "GET").toUpperCase();
  if (!ALLOWED_HTTP_METHODS.has(method)) {
    return jsonError(request, 405, "method_not_allowed", `HTTP method '${method}' is not allowed.`);
  }

  const callerCheck = verifySameOriginCaller(request);
  if (!callerCheck.ok) {
    return jsonError(request, 403, "unauthorized_proxy_caller", callerCheck.error);
  }

  const clientKey =
    request.headers.get("CF-Connecting-IP") ||
    request.headers.get("X-Forwarded-For")?.split(",")[0]?.trim() ||
    "local";
  const rateCheck = rateLimiter.check(clientKey);
  if (!rateCheck.allowed) {
    return jsonError(
      request,
      429,
      "rate_limited",
      "Outbound proxy rate limit exceeded. Please wait before retrying.",
      { "Retry-After": String(rateCheck.retryAfterSec) }
    );
  }

  const deploymentPolicy =
    deploymentPolicyOverride || (await resolveNetProxyDeploymentPolicy(env, request.url));

  if (deploymentPolicy.deploymentMode === "dedicated" && (!deploymentPolicy.approved || deploymentPolicy.networkingMode === "disabled")) {
    return jsonError(
      request,
      403,
      "deployment_networking_disabled",
      "Outbound networking is not approved for this dedicated deployment."
    );
  }

  const isWrite = isWriteHttpMethod(method);
  if (isWrite) {
    if (request.headers.get("X-Playground-Write-Approved") !== "1") {
      return jsonError(
        request,
        403,
        "write_approval_required",
        `External write operation (${method}) requires explicit approval.`
      );
    }
    if (deploymentPolicy.deploymentMode === "dedicated" && !deploymentPolicy.allowWriteMethods) {
      return jsonError(
        request,
        403,
        "deployment_writes_disabled",
        `External write operations (${method}) are disabled by deployment policy.`
      );
    }
  }

  const reqUrl = new URL(request.url);
  const rawSearch = reqUrl.search || "";
  let targetParam = reqUrl.searchParams.get("url");
  // Handle unencoded concatenation `/?url=https://a.com?x=1&y=2` cleanly
  if (rawSearch.startsWith("?url=")) {
    const afterPrefix = rawSearch.slice(5);
    if (/^https?:\/\//i.test(afterPrefix)) {
      targetParam = afterPrefix;
    }
  }

  if (!targetParam) {
    return jsonError(request, 400, "missing_url", "Missing 'url' query parameter.");
  }

  const purpose = (request.headers.get("X-Playground-Net-Purpose") || "runtime").toLowerCase();
  const headerAllowedOrigins = parseOriginsHeaderOrEnv(request.headers.get("X-Playground-Allowed-Origins"));
  const hasHeaderRestrictedOrigins = headerAllowedOrigins.length > 0;
  const hasDeploymentRestrictedOrigins =
    deploymentPolicy.deploymentMode === "dedicated" && deploymentPolicy.networkingMode === "restricted";

  let currentUrl = targetParam;
  let currentMethod = method;
  let currentBodyBytes = undefined;

  if (isWrite && method !== "HEAD") {
    const rawBuf = new Uint8Array(await request.arrayBuffer());
    if (rawBuf.byteLength > MAX_REQUEST_BODY_BYTES) {
      return jsonError(
        request,
        413,
        "request_too_large",
        `Request body exceeds maximum allowed size (${MAX_REQUEST_BODY_BYTES} bytes).`
      );
    }
    if (rawBuf.byteLength > 0) {
      currentBodyBytes = rawBuf;
    }
  }

  const upstreamHeaders = new Headers();
  for (const h of SAFE_FORWARD_REQUEST_HEADERS) {
    const val = request.headers.get(h);
    if (val) upstreamHeaders.set(h, val);
  }
  if (purpose === "runtime") {
    for (const h of RUNTIME_ONLY_FORWARD_HEADERS) {
      const val = request.headers.get(h);
      if (val) upstreamHeaders.set(h, val);
    }
  }
  if (!upstreamHeaders.has("user-agent")) {
    upstreamHeaders.set("user-agent", "LaravelPlayground-Net/1.0");
  }

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const urlCheck = validateOutboundUrl(currentUrl);
    if (!urlCheck.valid || !urlCheck.url) {
      return jsonError(request, 403, urlCheck.reason || "blocked_destination", urlCheck.error);
    }

    if (hasHeaderRestrictedOrigins && !isOriginAllowedByList(urlCheck.url, headerAllowedOrigins)) {
      return jsonError(
        request,
        403,
        "origin_not_allowed",
        `Origin '${urlCheck.url.origin}' is not permitted by restricted networking policy.`
      );
    }

    if (hasDeploymentRestrictedOrigins && !isOriginAllowedByList(urlCheck.url, deploymentPolicy.allowedOrigins)) {
      return jsonError(
        request,
        403,
        "origin_not_allowed",
        `Origin '${urlCheck.url.origin}' is not permitted by dedicated deployment policy.`
      );
    }

    const dnsCheck = await resolveAndValidateDns(urlCheck.url.hostname);
    if (!dnsCheck.ok) {
      return jsonError(
        request,
        403,
        "dns_rebinding_blocked",
        dnsCheck.error || `Host '${urlCheck.url.hostname}' failed DNS security validation.`
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let upstreamRes;
    try {
      upstreamRes = await fetchFn(urlCheck.url.toString(), {
        method: currentMethod,
        headers: upstreamHeaders,
        body: currentMethod === "GET" || currentMethod === "HEAD" ? undefined : currentBodyBytes,
        redirect: "manual",
        credentials: "omit",
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      const isTimeout = err && (err.name === "AbortError" || String(err).includes("aborted"));
      return jsonError(
        request,
        isTimeout ? 504 : 502,
        isTimeout ? "upstream_timeout" : "upstream_fetch_failed",
        isTimeout
          ? `Outbound request timed out after ${timeoutMs}ms.`
          : `Failed to reach upstream host '${urlCheck.url.hostname}'.`
      );
    }
    clearTimeout(timer);

    if (upstreamRes.status >= 300 && upstreamRes.status <= 399) {
      const loc = upstreamRes.headers.get("location");
      if (!loc) {
        return jsonError(request, 502, "invalid_redirect", "Upstream redirect response missing Location header.");
      }
      if (hop === MAX_REDIRECT_HOPS) {
        return jsonError(request, 508, "too_many_redirects", "Exceeded maximum outbound redirect limit.");
      }
      let nextUrl;
      try {
        nextUrl = new URL(loc, urlCheck.url).toString();
      } catch {
        return jsonError(request, 502, "invalid_redirect", "Upstream returned malformed redirect URL.");
      }
      if ([301, 302, 303].includes(upstreamRes.status)) {
        currentMethod = "GET";
        currentBodyBytes = undefined;
      }
      // Strip sensitive headers across cross-origin redirects
      if (new URL(nextUrl).origin !== urlCheck.url.origin) {
        upstreamHeaders.delete("authorization");
      }
      currentUrl = nextUrl;
      continue;
    }

    const rawCt = (upstreamRes.headers.get("content-type") || "").toLowerCase();
    if (purpose === "resource" && DISALLOWED_RESOURCE_HTML_TYPES.some((t) => rawCt.includes(t))) {
      return jsonError(
        request,
        403,
        "disallowed_resource_content_type",
        `HTML responses cannot be loaded via subresource proxy ('${rawCt}').`
      );
    }

    let bodyBytes;
    try {
      bodyBytes =
        currentMethod === "HEAD" || [101, 204, 205, 304].includes(upstreamRes.status)
          ? null
          : await readResponseWithLimit(upstreamRes, maxResponseBytes);
    } catch (sizeErr) {
      return jsonError(
        request,
        sizeErr?.status || 413,
        sizeErr?.code || "response_too_large",
        sizeErr?.message || "Upstream response exceeded maximum size limit."
      );
    }

    const resHeaders = new Headers(corsHeaders(request));
    for (const h of PASSTHROUGH_RESPONSE_HEADERS) {
      const val = upstreamRes.headers.get(h);
      if (val) resHeaders.set(h, val);
    }
    resHeaders.set("Content-Security-Policy", "sandbox; default-src 'none'");
    resHeaders.set("Referrer-Policy", "no-referrer");
    resHeaders.set("X-Playground-Cors-Proxy", "1");
    resHeaders.set("X-Playground-Net-Final-Url", urlCheck.url.toString());

    return new Response(bodyBytes, {
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: resHeaders,
    });
  }

  return jsonError(request, 508, "too_many_redirects", "Exceeded maximum outbound redirect limit.");
}

export async function onRequest(context) {
  return handleNetProxyRequest(context.request, context.env);
}

export default {
  async fetch(request, env) {
    return handleNetProxyRequest(request, env);
  },
};
