import {
  ATTESTATION_ASSET_NAME, CATALOG_ASSET_NAME, DEFAULT_TOOLING_REPOSITORY,
  DESCRIPTOR_ASSET_NAME, MAX_ATTESTATION_BYTES, MAX_CATALOG_BYTES,
  RELEASE_PATH, SOURCE_SHA, ZIP_ASSET_NAME,
  catalogLatestBrowserUrl, isReleaseTag, isRepository, isTrustedRunProvenance,
  matchManagedRelease, parseReleaseCatalog, preparedDescriptor, readReleaseRegistry,
  readBoundedJson, matchesAsset, releaseAssetBrowserUrl, releaseAssetPath, releaseBrowserUrl,
} from "./_prebuilt_releases.mjs";
import { verifyAttestationBundle } from "./_sigstore_verify.mjs";

const MAX_BODY_TIME_MS = 60_000;
const MAX_ACTIVE_DOWNLOADS = 4;
const DISCOVERY_CACHE_TTL_MS = 60_000;
const STALE_CACHE_TTL_MS = 300_000;
const TRANSIENT_RETRY_DELAYS_MS = [150, 350];
let activeDownloads = 0;
const discoveryCache = new Map();

export function resetDiscoveryCache() {
  discoveryCache.clear();
}
const headers = {
  "Cache-Control": "no-store, no-transform",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Content-Security-Policy": "sandbox; default-src 'none'",
  "X-Content-Type-Options": "nosniff",
};
const zipHeaders = {
  ...headers, "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="workspace.zip"',
  "Accept-Ranges": "none",
};

class DeliveryError extends Error {
  constructor(status, message, { transient = false } = {}) {
    super(message);
    this.status = status;
    this.transient = transient;
  }
}

function getSharedCache() {
  try {
    return typeof caches !== "undefined" && caches?.default ? caches.default : null;
  } catch {
    return null;
  }
}

function isRateLimitResponse(response) {
  return response.status === 429 || (response.status === 403 &&
    (response.headers.get("X-RateLimit-Remaining") === "0" || response.headers.has("Retry-After")));
}

async function fetchWithTransientRetry(url, options, fetcher, { callerSignal = null } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
    if (callerSignal?.aborted) throw callerSignal.reason;
    try {
      const response = await fetcher(url, options);
      if ([502, 503, 504].includes(response.status) && !isRateLimitResponse(response) &&
          attempt < TRANSIENT_RETRY_DELAYS_MS.length) {
        discard(response);
        await new Promise(resolve => setTimeout(resolve, TRANSIENT_RETRY_DELAYS_MS[attempt]));
        continue;
      }
      return response;
    } catch (error) {
      if (callerSignal?.aborted) throw error;
      lastError = error;
      if (attempt < TRANSIENT_RETRY_DELAYS_MS.length) {
        await new Promise(resolve => setTimeout(resolve, TRANSIENT_RETRY_DELAYS_MS[attempt]));
        continue;
      }
    }
  }
  throw new DeliveryError(502, "Upstream release provider request failed.", { transient: true });
}

function discard(response) {
  void response.body?.cancel().catch(() => {});
}

function checkedStatus(response) {
  if (response.status === 404 || response.status === 410) {
    throw new DeliveryError(404, "Release asset is unavailable.");
  }
  if (isRateLimitResponse(response)) {
    throw new DeliveryError(503, "Release provider rate limited the request.", { transient: true });
  }
  if (response.status !== 200) {
    throw new DeliveryError(502, "Release provider did not return the expected asset.", {
      transient: [500, 502, 503, 504].includes(response.status),
    });
  }
}

function assetRedirect(response) {
  const location = response.headers.get("Location") ?? "";
  discard(response);
  if (!location || location.length > 8192) throw new DeliveryError(502, "Unexpected release asset redirect.");
  const target = new URL(location);
  const allowedOrigin = target.origin === "https://release-assets.githubusercontent.com" ||
    target.origin === "https://objects.githubusercontent.com";
  if (!allowedOrigin || target.username || target.password || target.hash) {
    throw new DeliveryError(502, "Unexpected release asset redirect.");
  }
  return target;
}

async function getUpstream(release, token, signal, fetcher) {
  const options = { method: "GET", redirect: "manual", signal };
  const publicHeaders = { Accept: "application/octet-stream", "Accept-Encoding": "identity", "User-Agent": "Laravel-Playground" };
  let response;
  if (release.manifestVerified) {
    response = await fetchWithTransientRetry(releaseAssetBrowserUrl(release.releaseRepository, release.tag, ZIP_ASSET_NAME), {
      ...options,
      headers: publicHeaders,
    }, fetcher, { callerSignal: signal });
  } else {
    const api = new URL(releaseAssetPath(release), "https://api.github.com");
    response = await fetchWithTransientRetry(api, { ...options, headers: {
      ...publicHeaders, "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    } }, fetcher, { callerSignal: signal });
    const type = response.headers.get("Content-Type") ?? "";
    if (response.status === 200 && /(?:application\/json|\+json)(?:;|$)/i.test(type)) {
      // Anonymous GitHub calls may return asset metadata instead of binary content.
      if (!matchesAsset(await readBoundedJson(response, 16_384), release)) {
        throw new DeliveryError(502, "Release provider metadata differs from the approved asset.");
      }
      response = await fetchWithTransientRetry(releaseBrowserUrl(release), { ...options, headers: publicHeaders }, fetcher, { callerSignal: signal });
    }
  }
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    response = await fetchWithTransientRetry(assetRedirect(response), { ...options, headers: publicHeaders }, fetcher, { callerSignal: signal });
  }
  try {
    checkedStatus(response);
    const length = response.headers.get("Content-Length");
    const contentType = (response.headers.get("Content-Type") ?? "").split(";")[0].trim().toLowerCase();
    const encoding = response.headers.get("Content-Encoding");
    if (!response.body || !["application/zip", "application/octet-stream", "application/x-zip-compressed"].includes(contentType) ||
        (encoding && encoding.toLowerCase() !== "identity") ||
        (length !== null && (!/^[0-9]+$/.test(length) || Number(length) !== release.archive.bytes))) {
      throw new DeliveryError(502, "Release provider returned an unexpected length or content type.");
    }
    return response;
  } catch (error) {
    discard(response);
    throw error;
  }
}

async function download(request, release, token, fetcher, deadline) {
  if (activeDownloads >= MAX_ACTIVE_DOWNLOADS) throw new DeliveryError(429, "Release download capacity reached.");
  activeDownloads++;
  const abort = new AbortController();
  const onDisconnect = () => abort.abort(request.signal.reason);
  request.signal.addEventListener("abort", onDisconnect, { once: true });
  if (request.signal.aborted) onDisconnect();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort.abort(new Error("Release download deadline exceeded."));
  }, deadline);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    activeDownloads--;
    clearTimeout(timer);
    request.signal.removeEventListener("abort", onDisconnect);
  };
  try {
    const response = await getUpstream(release, token, abort.signal, fetcher);
    abort.signal.throwIfAborted();
    const reader = response.body.getReader();
    let bytes = 0;
    const body = new ReadableStream({
      start(controller) {
        abort.signal.addEventListener("abort", () => {
          controller.error(abort.signal.reason);
          void reader.cancel(abort.signal.reason).catch(() => {});
          finish();
        }, { once: true });
      },
      async pull(controller) {
        try {
          const { done, value } = await reader.read();
          if (abort.signal.aborted) return;
          if (done) {
            if (bytes !== release.archive.bytes) throw new Error("Release asset ended before its approved length.");
            finish();
            controller.close();
            return;
          }
          bytes += value.byteLength;
          if (bytes > release.archive.bytes) throw new Error("Release asset exceeded its approved length.");
          controller.enqueue(value);
        } catch (error) {
          if (!abort.signal.aborted) abort.abort(error);
        }
      },
      cancel(reason) {
        finish();
        abort.abort(reason);
      },
    });
    return new Response(body, { headers: { ...zipHeaders, "X-Workspace-Bytes": String(release.archive.bytes) } });
  } catch (error) {
    finish();
    abort.abort();
    if (timedOut) throw new DeliveryError(504, "Release download deadline exceeded.");
    throw error;
  }
}

async function resolveApprovedTarget(env, requestUrl) {
  const envTooling = isRepository(env?.PLAYGROUND_TOOLING_REPOSITORY)
    ? env.PLAYGROUND_TOOLING_REPOSITORY : DEFAULT_TOOLING_REPOSITORY;
  if (env?.PLAYGROUND_PREBUILT_AUTO_DISCOVER === "true" && isRepository(env.PLAYGROUND_PREBUILT_REPOSITORY)) {
    const tracking = String(env.PLAYGROUND_RELEASE_TRACKING || "").toLowerCase() === "latest" ? "latest" : "pinned";
    const rawRef = typeof env.PLAYGROUND_PREBUILT_REF === "string" ? env.PLAYGROUND_PREBUILT_REF.trim() : "";
    const ref = rawRef.toLowerCase();
    if (tracking === "latest") {
      return { repository: env.PLAYGROUND_PREBUILT_REPOSITORY, commit: null, tag: null, tracking, toolingRepository: envTooling };
    }
    if (SOURCE_SHA.test(ref)) {
      return { repository: env.PLAYGROUND_PREBUILT_REPOSITORY, commit: ref, tag: null, tracking, toolingRepository: envTooling };
    }
    if (isReleaseTag(rawRef)) {
      return { repository: env.PLAYGROUND_PREBUILT_REPOSITORY, commit: null, tag: rawRef, tracking, toolingRepository: envTooling };
    }
  }
  if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
    try {
      const res = await env.ASSETS.fetch(new URL("/__playground_deployment.json", requestUrl).toString());
      if (!res.ok) return null;
      const meta = await readBoundedJson(res, 16_384);
      const repo = meta?.repository?.fullName;
      const rawRef = typeof meta?.ref === "string" ? meta.ref.trim() : "";
      const ref = rawRef.toLowerCase();
      const tracking = meta?.releaseTracking === "latest" ? "latest" : "pinned";
      const toolingRepository = isRepository(meta?.toolingRepository) ? meta.toolingRepository : envTooling;
      if (meta?.mode === "dedicated" && meta?.prebuiltActivation === true && isRepository(repo)) {
        if (tracking === "latest") {
          return { repository: repo, commit: null, tag: null, tracking, toolingRepository };
        }
        if (SOURCE_SHA.test(ref)) {
          return { repository: repo, commit: ref, tag: null, tracking, toolingRepository };
        }
        if (isReleaseTag(rawRef)) {
          return { repository: repo, commit: null, tag: rawRef, tracking, toolingRepository };
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchGitHubApiJson(path, token, fetcher, maxBytes) {
  const response = await fetchWithTransientRetry(new URL(path, "https://api.github.com"), {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Laravel-Playground",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  }, fetcher);
  if (response.status >= 300 && response.status < 400) {
    discard(response);
    throw new DeliveryError(502, "Unexpected release discovery redirect.");
  }
  if (response.status === 404) {
    discard(response);
    return null;
  }
  if (isRateLimitResponse(response)) {
    discard(response);
    throw new DeliveryError(503, "Release provider rate limited the request.", { transient: true });
  }
  if (!response.ok) {
    discard(response);
    throw new DeliveryError(502, "Release discovery failed.", {
      transient: [500, 502, 503, 504].includes(response.status),
    });
  }
  return readBoundedJson(response, maxBytes);
}

async function fetchDiscoveredRegistry(target, token, fetcher) {
  const items = await fetchGitHubApiJson(`/repos/${target.repository}/releases?per_page=30`, token, fetcher, 524_288);
  if (items === null) {
    return { active: null, previous: null, releases: new Map() };
  }
  if (!Array.isArray(items)) throw new DeliveryError(502, "Invalid release discovery payload.");
  const matched = items
    .map(matchManagedRelease)
    .filter(item => item &&
      item.source.repository.toLowerCase() === target.repository.toLowerCase() &&
      (target.tracking === "latest" || item.source.commit === target.commit))
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || b.id - a.id);
  const releases = new Map();
  let repoMeta;
  for (const item of matched) {
    if (releases.has(item.key)) continue;
    if (target.tracking === "latest") {
      if (repoMeta === undefined) {
        repoMeta = await fetchGitHubApiJson(`/repos/${target.repository}`, token, fetcher, 65_536);
      }
      const run = repoMeta
        ? await fetchGitHubApiJson(`/repos/${target.repository}/actions/runs/${item.preparationRun}`, token, fetcher, 131_072)
        : null;
      if (!isTrustedRunProvenance(repoMeta, run, {
        repository: target.repository,
        commit: item.source.commit,
        preparationRun: item.preparationRun,
        playgroundCommit: item.playgroundCommit,
        toolingRepository: target.toolingRepository,
      })) {
        continue;
      }
    }
    releases.set(item.key, {
      ...item.source,
      key: item.key,
      releaseRepository: target.repository,
      releaseId: item.id,
      assetId: item.assetId,
      tag: item.key,
      filename: ZIP_ASSET_NAME,
    });
    if (target.tracking === "latest" && releases.size >= 2) break;
  }
  const keys = [...releases.keys()];
  return { active: keys[0] ?? null, previous: keys[1] ?? null, releases };
}

async function readBoundedBytes(response, maxBytes) {
  const contentLength = response.headers.get("Content-Length");
  if (contentLength !== null && (!/^[0-9]+$/.test(contentLength) || Number(contentLength) > maxBytes)) {
    discard(response);
    throw new DeliveryError(502, "Release provider payload exceeded size limit.");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new DeliveryError(502, "Release provider returned an empty response.");
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new DeliveryError(502, "Release provider payload exceeded size limit.");
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof DeliveryError) throw error;
    throw new DeliveryError(502, "Upstream release asset stream was interrupted.", { transient: true });
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
}

function releaseTagFromLatestRedirect(location, repository, filename) {
  if (!location || location.length > 8192) throw new DeliveryError(502, "Unexpected release discovery redirect.");
  const target = new URL(location);
  if (target.origin !== "https://github.com" || target.username || target.password || target.hash || target.search) {
    throw new DeliveryError(502, "Unexpected release discovery redirect.");
  }
  const prefix = `/${repository.toLowerCase()}/releases/download/`;
  const suffix = `/${filename}`;
  const lowerPath = target.pathname.toLowerCase();
  if (!lowerPath.startsWith(prefix) || !target.pathname.endsWith(suffix)) {
    throw new DeliveryError(502, "Unexpected release discovery redirect.");
  }
  const rawTag = decodeURIComponent(target.pathname.slice(prefix.length, target.pathname.length - suffix.length));
  if (!isReleaseTag(rawTag)) throw new DeliveryError(502, "Unexpected release tag in redirect.");
  return { url: target, tag: rawTag };
}

async function fetchPublicReleaseFile(initialUrl, repository, filename, maxBytes, fetcher, { allowLatestRedirect = false } = {}) {
  const publicHeaders = { Accept: "application/json", "Accept-Encoding": "identity", "User-Agent": "Laravel-Playground" };
  let response = await fetchWithTransientRetry(initialUrl, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: publicHeaders,
  }, fetcher);
  let resolvedTag = null;
  if (allowLatestRedirect && [301, 302, 303, 307, 308].includes(response.status)) {
    const location = response.headers.get("Location") ?? "";
    discard(response);
    let parsed;
    try {
      const target = new URL(location);
      if (target.origin === "https://release-assets.githubusercontent.com" || target.origin === "https://objects.githubusercontent.com") {
        parsed = { url: target, tag: null };
      } else {
        parsed = releaseTagFromLatestRedirect(location, repository, filename);
      }
    } catch (err) {
      if (err instanceof DeliveryError) throw err;
      throw new DeliveryError(502, "Unexpected release discovery redirect.");
    }
    resolvedTag = parsed.tag;
    response = await fetchWithTransientRetry(parsed.url, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: publicHeaders,
    }, fetcher);
  }
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    response = await fetchWithTransientRetry(assetRedirect(response), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: publicHeaders,
    }, fetcher);
  }
  if (response.status >= 300 && response.status < 400) {
    discard(response);
    throw new DeliveryError(502, "Unexpected release asset redirect.");
  }
  if (response.status === 404 || response.status === 410) {
    discard(response);
    return null;
  }
  checkedStatus(response);
  const bytes = await readBoundedBytes(response, maxBytes);
  return { bytes, resolvedTag };
}

async function verifyPublicTagRelease(target, tag, fetcher, cachedAttestation = null) {
  const descRes = await fetchPublicReleaseFile(
    releaseAssetBrowserUrl(target.repository, tag, DESCRIPTOR_ASSET_NAME),
    target.repository,
    DESCRIPTOR_ASSET_NAME,
    16_384,
    fetcher,
  );
  if (!descRes) {
    throw new DeliveryError(404, `Release ${tag} does not include Playground workspace assets.`);
  }
  const descriptorSha256 = await sha256Hex(descRes.bytes);
  let descriptor;
  try {
    descriptor = preparedDescriptor(JSON.parse(new TextDecoder().decode(descRes.bytes)));
  } catch {
    throw new DeliveryError(502, "Release workspace descriptor failed validation.");
  }
  if (descriptor.repository.toLowerCase() !== target.repository.toLowerCase()) {
    throw new DeliveryError(502, "Release workspace descriptor repository mismatch.");
  }
  if (target.commit && descriptor.commit.toLowerCase() !== target.commit.toLowerCase()) {
    return null;
  }
  let attBytes = cachedAttestation;
  if (!attBytes) {
    const attRes = await fetchPublicReleaseFile(
      releaseAssetBrowserUrl(target.repository, tag, ATTESTATION_ASSET_NAME),
      target.repository,
      ATTESTATION_ASSET_NAME,
      MAX_ATTESTATION_BYTES,
      fetcher,
    );
    if (!attRes) {
      throw new DeliveryError(404, `Release ${tag} is missing its provenance attestation.`);
    }
    attBytes = attRes.bytes;
  }
  const attestationSha256 = await sha256Hex(attBytes);
  try {
    await verifyAttestationBundle(new TextDecoder().decode(attBytes), {
      repository: target.repository,
      commit: descriptor.commit,
      toolingRepository: target.toolingRepository,
      subjects: [
        { name: ZIP_ASSET_NAME, sha256: descriptor.archive.sha256 },
        { name: DESCRIPTOR_ASSET_NAME, sha256: descriptorSha256 },
      ],
    });
  } catch {
    throw new DeliveryError(502, "Release attestation verification failed.");
  }
  return {
    ...descriptor,
    key: tag,
    releaseRepository: target.repository,
    tag,
    filename: ZIP_ASSET_NAME,
    attestationSha256,
    manifestVerified: true,
  };
}

async function fetchCatalogRegistry(target, fetcher) {
  const releases = new Map();
  let selectedTag = target.tag || null;
  let latestTag = null;
  let latestAttBytes = null;

  if (target.tracking === "latest" || (!selectedTag && target.commit)) {
    const catalogRes = await fetchPublicReleaseFile(
      catalogLatestBrowserUrl(target.repository),
      target.repository,
      CATALOG_ASSET_NAME,
      MAX_CATALOG_BYTES,
      fetcher,
      { allowLatestRedirect: true },
    );
    if (!catalogRes) {
      throw new DeliveryError(404, "The latest application release does not include Playground assets.");
    }
    let catalog;
    try {
      catalog = parseReleaseCatalog(new TextDecoder().decode(catalogRes.bytes));
    } catch {
      throw new DeliveryError(502, "Release catalog failed validation.");
    }
    latestTag = catalogRes.resolvedTag || catalog.default;
    const catalogSha256 = await sha256Hex(catalogRes.bytes);
    const attRes = await fetchPublicReleaseFile(
      releaseAssetBrowserUrl(target.repository, latestTag, ATTESTATION_ASSET_NAME),
      target.repository,
      ATTESTATION_ASSET_NAME,
      MAX_ATTESTATION_BYTES,
      fetcher,
    );
    if (!attRes) {
      throw new DeliveryError(502, "Latest release is missing catalog provenance attestation.");
    }
    latestAttBytes = attRes.bytes;
    try {
      await verifyAttestationBundle(new TextDecoder().decode(latestAttBytes), {
        repository: target.repository,
        toolingRepository: target.toolingRepository,
        subjects: [{ name: CATALOG_ASSET_NAME, sha256: catalogSha256 }],
      });
    } catch {
      throw new DeliveryError(502, "Release catalog attestation verification failed.");
    }

    if (target.tracking === "latest") {
      selectedTag = catalog.default;
    } else if (target.commit) {
      for (const candidateTag of [catalog.default, ...catalog.versions.filter(v => v !== catalog.default)]) {
        const verified = await verifyPublicTagRelease(
          target,
          candidateTag,
          fetcher,
          candidateTag === latestTag ? latestAttBytes : null,
        );
        if (verified) {
          releases.set(verified.key, verified);
          return { active: verified.key, previous: null, releases };
        }
      }
      throw new DeliveryError(404, "No prepared application release matches the pinned commit.");
    }
  }

  if (!selectedTag) {
    throw new DeliveryError(404, "No release tag was resolved for Playground delivery.");
  }
  const verified = await verifyPublicTagRelease(
    target,
    selectedTag,
    fetcher,
    selectedTag === latestTag ? latestAttBytes : null,
  );
  if (!verified) {
    throw new DeliveryError(404, "Selected release does not match the pinned revision.");
  }
  releases.set(verified.key, verified);
  return { active: verified.key, previous: null, releases };
}

async function readCachedDiscovery(cacheKey) {
  const mem = discoveryCache.get(cacheKey);
  if (mem) return mem;
  const shared = getSharedCache();
  if (!shared) return null;
  try {
    const hit = await shared.match(`https://playground-cache.internal/__prebuilt_release_discovery__/v1/${encodeURIComponent(cacheKey)}`);
    if (!hit) return null;
    const payload = await hit.json();
    if (!payload || !Number.isFinite(payload.cachedAt) || !Array.isArray(payload.entries)) return null;
    const restored = {
      cachedAt: payload.cachedAt,
      registry: { active: payload.active ?? null, previous: payload.previous ?? null, releases: new Map(payload.entries) },
    };
    discoveryCache.set(cacheKey, restored);
    return restored;
  } catch {
    return null;
  }
}

async function writeCachedDiscovery(cacheKey, registry) {
  const cachedAt = Date.now();
  const entry = { cachedAt, registry };
  discoveryCache.set(cacheKey, entry);
  const shared = getSharedCache();
  if (!shared) return;
  try {
    const body = JSON.stringify({
      cachedAt,
      active: registry.active ?? null,
      previous: registry.previous ?? null,
      entries: [...registry.releases.entries()],
    });
    await shared.put(
      `https://playground-cache.internal/__prebuilt_release_discovery__/v1/${encodeURIComponent(cacheKey)}`,
      new Response(body, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": `public, max-age=${Math.floor(STALE_CACHE_TTL_MS / 1000)}`,
        },
      }),
    );
  } catch {
    // Ignore edge cache write failures; verified in-memory registry remains valid.
  }
}

async function discoverReleaseRegistry(target, token, fetcher, deploymentOrigin = "") {
  const cacheKey = `${deploymentOrigin}:${target.repository.toLowerCase()}:${target.tracking}:${target.commit || ""}:${target.tag || ""}:${target.toolingRepository.toLowerCase()}:${Boolean(token)}`;
  const now = Date.now();
  const cached = await readCachedDiscovery(cacheKey);
  if (cached && now - cached.cachedAt < DISCOVERY_CACHE_TTL_MS) {
    return cached.registry;
  }
  try {
    const registry = token
      ? await fetchDiscoveredRegistry(target, token, fetcher)
      : await fetchCatalogRegistry(target, fetcher);
    await writeCachedDiscovery(cacheKey, registry);
    return registry;
  } catch (error) {
    if (error instanceof DeliveryError && error.transient && cached && (now - cached.cachedAt < STALE_CACHE_TTL_MS)) {
      return cached.registry;
    }
    throw error;
  }
}

export async function handleReleaseRequest({ request, env }, fetcher = fetch, deadline = MAX_BODY_TIME_MS) {
  const respond = (status, body, extra) => new Response(request.method === "HEAD" ? null : body, {
    status, headers: { ...headers, ...extra },
  });
  try {
    const url = new URL(request.url);
    if (url.search) return respond(400, "Unexpected release request parameters.");
    if (request.method !== "GET" && request.method !== "HEAD") {
      return respond(405, "Method not allowed.", { Allow: "GET, HEAD" });
    }
    if (request.headers.has("Transfer-Encoding") || Number(request.headers.get("Content-Length")) !== 0) {
      return respond(413, "Release requests do not accept a body.");
    }
    if (request.headers.has("Range")) return respond(416, "Partial release downloads are unavailable.");
    const source = request.headers.get("Sec-Fetch-Site");
    const origin = request.headers.get("Origin");
    if ((source && source !== "same-origin" && source !== "none") || (origin && origin !== url.origin)) {
      return respond(403, "Cross-origin release access is unavailable.");
    }
    let registry;
    if (env?.PLAYGROUND_PREBUILT_RELEASES) {
      try {
        registry = readReleaseRegistry(env.PLAYGROUND_PREBUILT_RELEASES);
      } catch {
        return respond(503, "Approved release configuration is unavailable.");
      }
    } else {
      const target = await resolveApprovedTarget(env, url.origin);
      if (!target) return respond(404, "Release delivery is disabled.");
      registry = await discoverReleaseRegistry(target, env?.PLAYGROUND_RELEASE_READ_TOKEN, fetcher, url.origin);
    }
    const json = value => respond(200, JSON.stringify(value), { "Content-Type": "application/json; charset=utf-8" });
    if (url.pathname === RELEASE_PATH || url.pathname === RELEASE_PATH + "/") {
      return json({ version: 1, active: registry.active, previous: registry.previous,
        releases: [...registry.releases.values()].map(entry => entry.manifestVerified
          ? { key: entry.key, releaseRepository: entry.releaseRepository, tag: entry.tag, attestationSha256: entry.attestationSha256 }
          : { key: entry.key, releaseRepository: entry.releaseRepository, releaseId: entry.releaseId, assetId: entry.assetId }) });
    }
    const [rawKey, filename, ...rest] = url.pathname.slice(RELEASE_PATH.length + 1).split("/");
    let key = "";
    try {
      key = decodeURIComponent(rawKey || "");
    } catch {
      key = "";
    }
    const entry = url.pathname.startsWith(RELEASE_PATH + "/") && isReleaseTag(key) && registry.releases.get(key);
    if (!entry || rest.length || !["workspace.json", "workspace.zip"].includes(filename)) {
      return respond(404, "Release bundle is not approved.");
    }
    if (filename === "workspace.json") return json({ ...entry, archive: { ...entry.archive, url: "./workspace.zip" } });
    if (request.method === "HEAD") return respond(200, null, { ...zipHeaders, "X-Workspace-Bytes": String(entry.archive.bytes) });
    return await download(request, entry, env.PLAYGROUND_RELEASE_READ_TOKEN, fetcher, deadline);
  } catch (error) {
    const status = error instanceof DeliveryError ? error.status : 502;
    if (!(error instanceof DeliveryError)) {
      let pathname = "";
      try {
        pathname = new URL(request.url).pathname;
      } catch {
        // ignore invalid URL in diagnostic logging
      }
      console.error("[prebuilt_release_delivery] unexpected error", {
        name: error instanceof Error ? error.name : "Error",
        message: error instanceof Error ? error.message : String(error),
        pathname,
      });
    }
    return respond(status, error instanceof DeliveryError ? error.message : "Release asset could not be delivered.",
      status === 503 || status === 429 ? { "Retry-After": "60" } : undefined);
  }
}
