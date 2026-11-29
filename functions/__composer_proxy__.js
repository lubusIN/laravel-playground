/**
 * Cloudflare Pages Function for /__composer_proxy__
 *
 * Automatically deployed by Cloudflare Pages to handle:
 * - Packagist search and package metadata queries
 * - GitHub release archives and zipball downloads
 * - Dedicated deployment repository enforcement
 * - Cross-Origin Resource Sharing (CORS) with CORP headers for cross-origin isolation
 */

import { validateOutboundUrl } from "./_net_security.js";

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

let cachedAssetDeploymentConfig = undefined;

export function isHostAllowed(hostname) {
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

function normalizeRepoSlug(rawRepo) {
  if (typeof rawRepo !== "string") return "";
  return rawRepo.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "").toLowerCase();
}

/**
 * Resolves dedicated/standard deployment config from Cloudflare env bindings or build metadata asset.
 */
export async function resolveProxyDeploymentConfig(env, requestUrl) {
  const envMode = typeof env?.VITE_PLAYGROUND_MODE === "string" ? env.VITE_PLAYGROUND_MODE.trim().toLowerCase() : "";
  const envRepo = normalizeRepoSlug(env?.VITE_PLAYGROUND_REPOSITORY);

  if (envMode === "dedicated" || envMode === "standard") {
    return {
      mode: envMode,
      repository: envRepo,
    };
  }

  if (cachedAssetDeploymentConfig !== undefined) {
    return cachedAssetDeploymentConfig;
  }

  if (env?.ASSETS && typeof env.ASSETS.fetch === "function" && requestUrl) {
    try {
      const configUrl = new URL("/__playground_deployment.json", requestUrl).toString();
      const res = await env.ASSETS.fetch(configUrl);
      if (res.ok) {
        const data = await res.json();
        const mode = typeof data?.mode === "string" ? data.mode.trim().toLowerCase() : "standard";
        const repository = normalizeRepoSlug(data?.repository?.fullName || data?.repository || "");
        cachedAssetDeploymentConfig = {
          mode: mode === "dedicated" ? "dedicated" : "standard",
          repository,
        };
        return cachedAssetDeploymentConfig;
      }
    } catch {
      // Fallback to standard mode if metadata asset is absent
    }
  }

  cachedAssetDeploymentConfig = { mode: "standard", repository: "" };
  return cachedAssetDeploymentConfig;
}

/**
 * Evaluates whether a target URL is permitted under the active deployment policy.
 * In dedicated mode:
 * - Packagist metadata queries are allowed (for Composer installs).
 * - GitHub API/raw/archive requests for the dedicated repository are allowed.
 * - Composer package dist zipballs pinned to a 40-char commit SHA are allowed.
 * - Unrelated repository metadata, commits, branches, raw files, and non-SHA archives are blocked (403).
 */
export function evaluateProxyTargetPolicy(parsedTarget, deploymentConfig) {
  const mode = String(deploymentConfig?.mode || "standard").toLowerCase();
  if (mode !== "dedicated") {
    return { allowed: true };
  }

  const dedicatedRepo = normalizeRepoSlug(deploymentConfig?.repository);
  if (!dedicatedRepo || !dedicatedRepo.includes("/")) {
    return {
      allowed: false,
      reason: "Dedicated deployment configuration is missing a valid target repository.",
    };
  }

  const host = parsedTarget.hostname.toLowerCase();
  const pathname = parsedTarget.pathname || "/";

  // 1. Always permit Packagist APIs for Composer dependency resolution
  if (host === "packagist.org" || host === "repo.packagist.org" || host.endsWith(".packagist.org")) {
    return { allowed: true };
  }

  // 2. Permit GitHub CDN object storage (signed release/archive redirects)
  if (host === "objects.githubusercontent.com" || host === "release-assets.githubusercontent.com") {
    return { allowed: true };
  }

  // 3. Enforce dedicated repository rules on GitHub API
  if (host === "api.github.com") {
    const repoMatch = pathname.match(/^\/repos\/([^/]+)\/([^/]+)(\/.*)?$/i);
    if (!repoMatch) {
      return {
        allowed: false,
        reason: `GitHub API path '${pathname}' is not permitted in dedicated mode.`,
      };
    }
    const targetSlug = `${repoMatch[1]}/${repoMatch[2]}`.toLowerCase();
    const subPath = repoMatch[3] || "";
    if (targetSlug === dedicatedRepo) {
      return { allowed: true };
    }
    // Only allow immutable 40-char commit SHA zipballs for Composer package dependencies
    if (/^\/zipball\/[0-9a-f]{40}$/i.test(subPath)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Repository '${repoMatch[1]}/${repoMatch[2]}' is not permitted in dedicated mode for '${dedicatedRepo}'.`,
    };
  }

  // 4. Enforce dedicated repository rules on raw.githubusercontent.com
  if (host === "raw.githubusercontent.com") {
    const rawMatch = pathname.match(/^\/([^/]+)\/([^/]+)\/.+$/i);
    if (rawMatch && `${rawMatch[1]}/${rawMatch[2]}`.toLowerCase() === dedicatedRepo) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Raw GitHub access is restricted to '${dedicatedRepo}' in dedicated mode.`,
    };
  }

  // 5. Enforce dedicated repository rules on codeload.github.com
  if (host === "codeload.github.com") {
    const codeMatch = pathname.match(/^\/([^/]+)\/([^/]+)(\/.*)?$/i);
    if (codeMatch) {
      const targetSlug = `${codeMatch[1]}/${codeMatch[2]}`.toLowerCase();
      const subPath = codeMatch[3] || "";
      if (targetSlug === dedicatedRepo) {
        return { allowed: true };
      }
      if (/^\/(?:legacy\.zip|zip)\/[0-9a-f]{40}$/i.test(subPath)) {
        return { allowed: true };
      }
    }
    return {
      allowed: false,
      reason: `Archive downloads for '${pathname}' are restricted to '${dedicatedRepo}' in dedicated mode.`,
    };
  }

  // 6. Enforce dedicated repository rules on github.com
  if (host === "github.com" || host.endsWith(".github.com")) {
    const ghMatch = pathname.match(/^\/([^/]+)\/([^/]+)(\/.*)?$/i);
    if (ghMatch) {
      const targetSlug = `${ghMatch[1]}/${ghMatch[2]}`.toLowerCase();
      const subPath = ghMatch[3] || "";
      if (targetSlug === dedicatedRepo) {
        return { allowed: true };
      }
      if (/^\/archive\/[0-9a-f]{40}\.zip$/i.test(subPath)) {
        return { allowed: true };
      }
    }
    return {
      allowed: false,
      reason: `GitHub access is restricted to '${dedicatedRepo}' in dedicated mode.`,
    };
  }

  // 7. Disallow unrelated GitLab / Bitbucket repo browsing in dedicated mode
  if (/\.zip$/i.test(pathname)) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: `Host '${host}' target '${pathname}' is not permitted in dedicated mode.`,
  };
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
    "Content-Security-Policy": "sandbox; default-src 'none'",
    "X-Content-Type-Options": "nosniff",
  };
}

function canonicalGitHubArchiveSha(from, to) {
  if (from.origin !== "https://api.github.com" || to.origin !== from.origin || to.search || to.hash) return null;
  const source = from.pathname.match(/^\/repos\/[^/]+\/[^/]+\/zipball\/([a-f0-9]{40})$/i)?.[1].toLowerCase();
  const canonical = to.pathname.match(/^\/repositories\/[1-9]\d*\/zipball\/([a-f0-9]{40})$/i)?.[1].toLowerCase();
  return source && source === canonical ? source : null;
}

export async function handleProxyRequest(
  request,
  env = {},
  { fetchFn = fetch } = {}
) {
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
  const deploymentConfig = await resolveProxyDeploymentConfig(env, request.url);

  if (!targetParam) {
    return new Response(
      JSON.stringify({
        service: "laravel-playground-composer-proxy",
        status: "healthy",
        mode: deploymentConfig.mode,
        ...(deploymentConfig.mode === "dedicated" && deploymentConfig.repository
          ? { repository: deploymentConfig.repository }
          : {}),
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

  const targetCheck = validateOutboundUrl(parsedTarget);
  if (!targetCheck.valid) {
    return new Response(JSON.stringify({ error: targetCheck.error }), {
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

  const policy = evaluateProxyTargetPolicy(parsedTarget, deploymentConfig);
  if (!policy.allowed) {
    return new Response(
      JSON.stringify({
        error: policy.reason || "Target URL is not permitted in dedicated deployment mode.",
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
    let next = parsedTarget;
    let previous = null;
    let canonicalArchiveSha = null;
    let upstreamResponse;
    const signal = AbortSignal.timeout(30_000);
    for (let hop = 0; hop <= 5; hop++) {
      // GitHub can canonicalize a renamed repository by ID before serving its archive.
      const numericArchiveSha = deploymentConfig.mode === "dedicated" && previous && !canonicalArchiveSha
        ? canonicalGitHubArchiveSha(previous, next)
        : null;
      const canonicalDownload = !canonicalArchiveSha || (
        next.origin === "https://codeload.github.com" && !next.search && !next.hash &&
        next.pathname.match(/^\/[^/]+\/[^/]+\/(?:legacy\.zip|zip)\/([a-f0-9]{40})$/i)?.[1].toLowerCase() === canonicalArchiveSha
      );
      if (!validateOutboundUrl(next).valid || !isHostAllowed(next.hostname) ||
          !canonicalDownload || (!numericArchiveSha && !evaluateProxyTargetPolicy(next, deploymentConfig).allowed)) {
        return new Response(JSON.stringify({ error: "Upstream redirect is outside the source proxy policy." }), {
          status: 403,
          headers: { "Content-Type": "application/json", ...corsHeaders(request) },
        });
      }
      upstreamResponse = await fetchFn(next.toString(), {
        method: request.method,
        headers: upstreamHeaders,
        redirect: "manual",
        signal,
      });
      if (![301, 302, 303, 307, 308].includes(upstreamResponse.status)) break;
      const location = upstreamResponse.headers.get("location");
      await upstreamResponse.body?.cancel();
      if (!location || hop === 5) throw new Error("Source proxy redirect limit reached.");
      canonicalArchiveSha ??= numericArchiveSha;
      previous = next;
      next = new URL(location, next);
    }

    const responseHeaders = new Headers(corsHeaders(request));
    const passthroughHeaders = [
      "content-type",
      "content-length",
      "content-range",
      "etag",
      "last-modified",
      "cache-control",
    ];
    const contentEncoding = upstreamResponse.headers.get("content-encoding");
    for (const h of passthroughHeaders) {
      // Fetch can decode the body while retaining the upstream encoded length.
      if (h === "content-length" && contentEncoding && contentEncoding.toLowerCase() !== "identity") continue;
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
  return handleProxyRequest(context.request, context.env);
}

// Standard Worker format fallback
export default {
  async fetch(request, env) {
    return handleProxyRequest(request, env);
  },
};
