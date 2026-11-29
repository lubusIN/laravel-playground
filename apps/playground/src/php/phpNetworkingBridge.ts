import { certificateToPEM, generateCertificate } from "@php-wasm/web";
import {
  SlidingWindowRateLimiter,
  evaluateOutboundRequestPolicy,
  type EffectiveNetworkPolicy,
} from "../networking/networkPolicy";

export const PHP_NET_PROXY_PREFIX = "/__playground_php_net__?url=";
export const PHP_CA_BUNDLE_PATH = "/internal/shared/ca-bundle.crt";
export const PHP_NET_INI_PATH = "/internal/shared/extensions/00-playground-net.ini";

const MAX_RUNTIME_RESPONSE_BYTES = 5 * 1024 * 1024;
const RUNTIME_TIMEOUT_MS = 10_000;

const ALLOWED_STATIC_CDN_URLS = new Set([
  "https://cdn.jsdelivr.net/npm/@php-wasm/web@3.1.1/shared/icu.dat",
  "https://unpkg.com/@php-wasm/web@3.1.1/shared/icu.dat",
]);

const DEFAULT_WORKER_POLICY: EffectiveNetworkPolicy = {
  mode: "disabled",
  effectiveMode: "disabled",
  approved: false,
  writeApproved: false,
  allowedOrigins: [],
  source: "default-disabled",
  needsPermissionPrompt: false,
  requestedMode: "disabled",
  requestedOrigins: [],
};

let activeWorkerPolicy: EffectiveNetworkPolicy = DEFAULT_WORKER_POLICY;
let activeProjectKey = "default";
const workerRateLimiter = new SlidingWindowRateLimiter({ maxRequests: 60, windowMs: 10_000 });

let cachedCaPromise: Promise<{ caRoot: any; caPem: string }> | null = null;
let fetchGuardInstalled = false;

export function setWorkerNetworkPolicy(
  policy: EffectiveNetworkPolicy | null | undefined,
  projectId?: string
): void {
  activeWorkerPolicy = policy ?? DEFAULT_WORKER_POLICY;
  if (projectId) {
    activeProjectKey = projectId;
  }
}

export function getWorkerNetworkPolicy(): EffectiveNetworkPolicy {
  return activeWorkerPolicy;
}

export async function ensurePhpNetworkingCa(): Promise<{ caRoot: any; caPem: string }> {
  if (!cachedCaPromise) {
    cachedCaPromise = generateCertificate({
      subject: {
        commonName: "Playground-CA",
        organizationName: "Playground for Laravel",
        countryName: "US",
      },
      basicConstraints: { ca: true },
    } as any).then((caRoot) => ({
      caRoot,
      caPem: certificateToPEM(caRoot.certificate),
    }));
  }
  return cachedCaPromise;
}

/**
 * Installs the ephemeral Root CA bundle and INI directives in the Emscripten MEMFS
 * so PHP cURL, OpenSSL, Guzzle, and Laravel HTTP client verify TLS handshakes seamlessly.
 */
export function writePhpNetworkingFiles(module: any, caPem: string): void {
  try {
    const fs = module?.FS;
    if (!fs) return;
    if (typeof fs.mkdirTree === "function") {
      fs.mkdirTree("/internal/shared/extensions");
    }
    if (typeof fs.writeFile === "function") {
      fs.writeFile(PHP_CA_BUNDLE_PATH, new TextEncoder().encode(caPem));
      fs.writeFile(
        PHP_NET_INI_PATH,
        new TextEncoder().encode(
          [
            "allow_url_fopen = 1",
            `curl.cainfo = "${PHP_CA_BUNDLE_PATH}"`,
            `openssl.cafile = "${PHP_CA_BUNDLE_PATH}"`,
            "default_socket_timeout = 12",
            "",
          ].join("\n")
        )
      );
    }
  } catch {
    // non-fatal
  }
}

function emitWorkerNetworkEvent(payload: {
  url: string;
  method: string;
  status?: number;
  blocked: boolean;
  reason?: string;
  source: "php" | "proxy";
  message: string;
}): void {
  try {
    self.postMessage({
      type: "playground/network-event",
      entry: {
        id: crypto.randomUUID(),
        ts: new Date().toISOString(),
        destination: "php",
        ...payload,
      },
    });
  } catch {
    // ignore in non-worker test environments
  }
}

function extractPhpNetTarget(inputUrl: string, selfOrigin: string): { isPhpNetCall: boolean; targetUrl: string } {
  let parsed: URL;
  try {
    parsed = new URL(inputUrl, selfOrigin);
  } catch {
    return { isPhpNetCall: true, targetUrl: inputUrl };
  }

  // Direct internal proxy prefix used by TCPOverFetchWebsocket corsProxyUrl
  if (parsed.origin === selfOrigin && parsed.pathname === "/__playground_php_net__") {
    const rawSearch = parsed.search || "";
    if (rawSearch.startsWith("?url=")) {
      const rest = rawSearch.slice(5);
      const targetUrl = /^https?%3A/i.test(rest) ? decodeURIComponent(rest) : rest;
      return { isPhpNetCall: true, targetUrl };
    }
    return { isPhpNetCall: true, targetUrl: parsed.searchParams.get("url") || "" };
  }

  // Known internal Playground runtime URLs pass through untouched
  if (parsed.origin === selfOrigin) {
    return { isPhpNetCall: false, targetUrl: parsed.toString() };
  }
  if (ALLOWED_STATIC_CDN_URLS.has(parsed.toString())) {
    return { isPhpNetCall: false, targetUrl: parsed.toString() };
  }

  return { isPhpNetCall: true, targetUrl: parsed.toString() };
}

function buildSanitizedPhpResponse(res: Response, bodyBytes: Uint8Array | null): Response {
  const headers = new Headers();
  res.headers.forEach((value, key) => {
    const lower = key.toLowerCase();
    // Strip Content-Encoding/Content-Length because fetch() already decompressed gzip/br streams;
    // Strip Set-Cookie so upstream sites never inject cookies into Playground.
    if (
      lower === "content-encoding" ||
      lower === "content-length" ||
      lower === "set-cookie" ||
      lower === "set-cookie2"
    ) {
      return;
    }
    headers.set(key, value);
  });
  headers.set("X-Playground-Cors-Proxy", "1");

  return new Response(bodyBytes as BodyInit | null, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function readBoundedResponse(res: Response, maxBytes: number): Promise<Uint8Array | null> {
  const cl = res.headers.get("content-length");
  if (cl && Number.parseInt(cl, 10) > maxBytes) {
    throw Object.assign(new Error(`Response exceeds maximum allowed size (${maxBytes} bytes).`), {
      status: 413,
    });
  }
  if (!res.body) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.byteLength > maxBytes) {
    throw Object.assign(new Error(`Response exceeded maximum allowed size (${maxBytes} bytes).`), {
      status: 413,
    });
  }
  return buf;
}

function makePolicyErrorResponse(message: string, status = 403): Response {
  return new Response(message, {
    status,
    statusText: status === 429 ? "Too Many Requests" : status === 413 ? "Payload Too Large" : "Forbidden",
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "X-Playground-Cors-Proxy": "1",
      "X-Playground-Network-Blocked": "1",
    },
  });
}

/**
 * Policy-aware fetch handler for PHP-WASM outbound TCP/HTTP/HTTPS requests.
 * Exported directly so unit tests can exercise all security & fallback paths deterministically.
 */
export async function handlePhpWorkerFetch(
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  rawFetch: typeof fetch,
  selfOrigin: string,
  options?: {
    policy?: EffectiveNetworkPolicy;
    rateLimiter?: SlidingWindowRateLimiter;
    emitEvent?: (evt: {
      url: string;
      method: string;
      status?: number;
      blocked: boolean;
      reason?: string;
      source: "php" | "proxy";
      message: string;
    }) => void;
  }
): Promise<Response> {
  const rawUrl = input instanceof Request ? input.url : String(input);
  const { isPhpNetCall, targetUrl } = extractPhpNetTarget(rawUrl, selfOrigin);

  if (!isPhpNetCall) {
    return rawFetch(input, init);
  }

  const method = String((input instanceof Request ? input.method : init?.method) || "GET").toUpperCase();
  const policy = options?.policy ?? activeWorkerPolicy;
  const rateLimiter = options?.rateLimiter ?? workerRateLimiter;
  const emitEvent = options?.emitEvent ?? emitWorkerNetworkEvent;

  const evalResult = evaluateOutboundRequestPolicy(targetUrl, method, policy);
  if (!evalResult.allowed) {
    const errMsg = evalResult.error || "Outbound networking is disabled for this Playground project.";
    emitEvent({
      url: targetUrl,
      method,
      blocked: true,
      reason: evalResult.reason,
      source: "php",
      message: `blocked PHP outbound request (${evalResult.reason || "denied"}): ${method} ${targetUrl}`,
    });
    return makePolicyErrorResponse(errMsg, 403);
  }

  const rateCheck = rateLimiter.check(activeProjectKey);
  if (!rateCheck.allowed) {
    emitEvent({
      url: targetUrl,
      method,
      blocked: true,
      reason: "rate_limited",
      source: "php",
      message: `rate-limited PHP outbound request: ${method} ${targetUrl}`,
    });
    return makePolicyErrorResponse("Outbound request rate limit exceeded. Please wait before retrying.", 429);
  }

  const forwardHeaders = new Headers();
  const rawHeaders = new Headers(input instanceof Request ? input.headers : init?.headers);
  rawHeaders.forEach((val, key) => {
    const lower = key.toLowerCase();
    // Never forward browser/Playground cookies or forbidden host/origin headers
    if (
      lower === "cookie" ||
      lower === "cookie2" ||
      lower === "host" ||
      lower === "origin" ||
      lower === "referer" ||
      lower === "user-agent" ||
      lower === "content-length" ||
      lower === "connection" ||
      lower === "accept-encoding"
    ) {
      return;
    }
    forwardHeaders.set(key, val);
  });

  let reqBody: Uint8Array | undefined = undefined;
  if (method !== "GET" && method !== "HEAD") {
    if (input instanceof Request) {
      const ab = await input.clone().arrayBuffer();
      if (ab.byteLength > 0) reqBody = new Uint8Array(ab);
    } else if (init?.body) {
      if (typeof init.body === "string") {
        reqBody = new TextEncoder().encode(init.body);
      } else if (init.body instanceof Uint8Array) {
        reqBody = init.body;
      } else if (init.body instanceof ArrayBuffer) {
        reqBody = new Uint8Array(init.body);
      }
    }
  }

  const forceProxyOnly = rawUrl.includes("/__playground_php_net__");

  // 1. Try native browser CORS fetch first (unless already retrying via proxy prefix).
  if (!forceProxyOnly) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), RUNTIME_TIMEOUT_MS);
      let directRes: Response;
      try {
        directRes = await rawFetch(targetUrl, {
          method,
          headers: forwardHeaders,
          body: reqBody as BodyInit | undefined,
          mode: "cors",
          credentials: "omit",
          // Cross-origin redirect locations are opaque to browser fetch. Only the
          // allowlisted server proxy can validate every redirect hop.
          redirect: "error",
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      if (directRes.url) {
        const redirectCheck = evaluateOutboundRequestPolicy(directRes.url, method, policy);
        if (!redirectCheck.allowed) {
          emitEvent({
            url: directRes.url,
            method,
            blocked: true,
            reason: redirectCheck.reason,
            source: "php",
            message: `blocked PHP outbound redirect to ${directRes.url}`,
          });
          return makePolicyErrorResponse(redirectCheck.error || "Redirected destination is blocked.", 403);
        }
      }

      const bodyBytes =
        method === "HEAD" || [101, 204, 205, 304].includes(directRes.status)
          ? null
          : await readBoundedResponse(directRes, MAX_RUNTIME_RESPONSE_BYTES);

      emitEvent({
        url: targetUrl,
        method,
        status: directRes.status,
        blocked: false,
        source: "php",
        message: `PHP outbound ${method} ${targetUrl} -> ${directRes.status}`,
      });

      return buildSanitizedPhpResponse(directRes, bodyBytes);
    } catch (directErr: any) {
      if (directErr?.status === 413) {
        return makePolicyErrorResponse(directErr.message || "Response exceeded 5 MiB limit.", 413);
      }
      if (method !== "GET" && method !== "HEAD") {
        return makePolicyErrorResponse("The direct outbound request failed and may have reached its destination.", 502);
      }
      // Fall through to hardened /__net_proxy__ on CORS failure or network restriction
    }
  }

  // 2. Fallback to hardened server-side /__net_proxy__ (validates DNS rebinding, redirects, size, rate, writes)
  try {
    const proxyHeaders = new Headers(forwardHeaders);
    proxyHeaders.set("X-Playground-Net-Request", "1");
    proxyHeaders.set("X-Playground-Net-Purpose", "runtime");
    if (policy.writeApproved) {
      proxyHeaders.set("X-Playground-Write-Approved", "1");
    }
    if (policy.effectiveMode === "restricted" && policy.allowedOrigins.length > 0) {
      proxyHeaders.set("X-Playground-Allowed-Origins", policy.allowedOrigins.join(","));
    }

    const proxyRes = await rawFetch(`${selfOrigin}/__net_proxy__?url=${encodeURIComponent(targetUrl)}`, {
      method,
      headers: proxyHeaders,
      body: reqBody as BodyInit | undefined,
      credentials: "same-origin",
    });

    const bodyBytes =
      method === "HEAD" || [101, 204, 205, 304].includes(proxyRes.status)
        ? null
        : await readBoundedResponse(proxyRes, MAX_RUNTIME_RESPONSE_BYTES);

    emitEvent({
      url: targetUrl,
      method,
      status: proxyRes.status,
      blocked: proxyRes.status === 403 || proxyRes.status === 429,
      reason: proxyRes.status === 403 ? "proxy_policy_blocked" : undefined,
      source: "proxy",
      message: `PHP outbound via proxy ${method} ${targetUrl} -> ${proxyRes.status}`,
    });

    return buildSanitizedPhpResponse(proxyRes, bodyBytes);
  } catch (proxyErr: any) {
    emitEvent({
      url: targetUrl,
      method,
      blocked: true,
      reason: "network_error",
      source: "php",
      message: `PHP outbound request failed for ${targetUrl}: ${proxyErr?.message || String(proxyErr)}`,
    });
    return makePolicyErrorResponse(
      `Outbound request to '${targetUrl}' failed: ${proxyErr?.message || "Network error"}`,
      502
    );
  }
}

export function installPhpWorkerFetchGuard(selfOrigin: string): void {
  if (fetchGuardInstalled) return;
  fetchGuardInstalled = true;
  const rawFetch = globalThis.fetch.bind(globalThis);
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) =>
    handlePhpWorkerFetch(input, init, rawFetch, selfOrigin);
}
