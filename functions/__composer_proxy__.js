/**
 * Cloudflare Pages Function for /__composer_proxy__
 *
 * Automatically deployed by Cloudflare Pages to handle:
 * - Packagist search and package metadata queries
 * - GitHub release archives and zipball downloads
 * - Cross-Origin Resource Sharing (CORS) with CORP headers for cross-origin isolation
 */

const ALLOWED_HOSTS = new Set([
  "packagist.org",
  "repo.packagist.org",
  "api.github.com",
  "codeload.github.com",
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "gitlab.com",
  "bitbucket.org",
]);

const ALLOWED_HOST_SUFFIXES = [
  ".github.com",
  ".githubusercontent.com",
  ".packagist.org",
];

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
];

function isHostAllowed(hostname) {
  const host = hostname.toLowerCase();
  for (const pattern of BLOCKED_HOST_PATTERNS) {
    if (pattern.test(host)) return false;
  }
  if (ALLOWED_HOSTS.has(host)) return true;
  for (const suffix of ALLOWED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }
  return false;
}

function corsHeaders(req) {
  const origin = req.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Range, If-None-Match, If-Modified-Since, User-Agent",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Content-Type, ETag, Last-Modified",
    "Access-Control-Max-Age": "86400",
    "Cross-Origin-Resource-Policy": "cross-origin",
  };
}

async function handleProxyRequest(request) {
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(request),
    });
  }

  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method not allowed. Only GET, HEAD, OPTIONS supported." }), {
      status: 405,
      headers: { "Content-Type": "application/json", ...corsHeaders(request) },
    });
  }

  const reqUrl = new URL(request.url);
  const targetParam = reqUrl.searchParams.get("url");

  if (!targetParam) {
    return new Response(
      JSON.stringify({
        service: "laravel-playground-composer-proxy",
        status: "healthy",
        usage: "GET /__composer_proxy__?url=https://repo.packagist.org/p2/psr/log.json",
      }),
      {
        status: 200,
        headers: { "Content-Type": "application/json", ...corsHeaders(request) },
      }
    );
  }

  let parsedTarget;
  try {
    parsedTarget = new URL(targetParam);
  } catch {
    return new Response(JSON.stringify({ error: "Invalid target URL format." }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsHeaders(request) },
    });
  }

  if (parsedTarget.protocol !== "https:" && parsedTarget.protocol !== "http:") {
    return new Response(JSON.stringify({ error: "Only HTTP/HTTPS protocols are permitted." }), {
      status: 400,
      headers: { "Content-Type": "application/json", ...corsHeaders(request) },
    });
  }

  if (!isHostAllowed(parsedTarget.hostname)) {
    return new Response(
      JSON.stringify({
        error: `Host '${parsedTarget.hostname}' is not permitted by proxy security policy.`,
      }),
      {
        status: 403,
        headers: { "Content-Type": "application/json", ...corsHeaders(request) },
      }
    );
  }

  // Forward request with filtered headers
  const upstreamHeaders = new Headers();
  const forwardedHeaders = ["accept", "user-agent", "if-none-match", "if-modified-since", "range"];
  for (const h of forwardedHeaders) {
    const val = request.headers.get(h);
    if (val) upstreamHeaders.set(h, val);
  }
  if (!upstreamHeaders.has("user-agent")) {
    upstreamHeaders.set("user-agent", "Composer/2.10.3 (PHP-WASM; LaravelPlayground)");
  }

  try {
    const upstreamResponse = await fetch(parsedTarget.toString(), {
      method: request.method,
      headers: upstreamHeaders,
      redirect: "follow",
    });

    const responseHeaders = new Headers(corsHeaders(request));
    const passthroughHeaders = [
      "content-type",
      "content-length",
      "content-range",
      "etag",
      "last-modified",
      "cache-control",
    ];
    for (const h of passthroughHeaders) {
      const val = upstreamResponse.headers.get(h);
      if (val) responseHeaders.set(h, val);
    }

    // Cache metadata and distribution archives at edge if not explicitly non-cacheable
    if (!responseHeaders.has("cache-control")) {
      if (parsedTarget.pathname.endsWith(".json")) {
        responseHeaders.set("cache-control", "public, max-age=600, s-maxage=1800");
      } else if (parsedTarget.pathname.includes("zipball") || parsedTarget.pathname.endsWith(".zip")) {
        responseHeaders.set("cache-control", "public, max-age=86400, s-maxage=604800, immutable");
      }
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    return new Response(
      JSON.stringify({
        error: "Failed to fetch upstream URL.",
        details: String(err),
      }),
      {
        status: 502,
        headers: { "Content-Type": "application/json", ...corsHeaders(request) },
      }
    );
  }
}

// Cloudflare Pages Function entry point
export async function onRequest(context) {
  return handleProxyRequest(context.request);
}

// Standard Worker format fallback
export default {
  async fetch(request) {
    return handleProxyRequest(request);
  },
};
