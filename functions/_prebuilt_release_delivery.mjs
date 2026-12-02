import {
  ATTESTATION_ASSET_NAME, DEFAULT_TOOLING_REPOSITORY, MAX_ATTESTATION_BYTES, MAX_MANIFEST_BYTES,
  RELEASE_PATH, RELEASE_KEY, SOURCE_SHA, ZIP_ASSET_NAME,
  isRepository, isTrustedRunProvenance, manifestRawUrl, matchManagedRelease,
  parseReleaseManifest, readReleaseRegistry, readBoundedJson, matchesAsset,
  releaseAssetBrowserUrl, releaseAssetPath, releaseBrowserUrl,
} from "./_prebuilt_releases.mjs";
import { verifyAttestationBundle } from "./_sigstore_verify.mjs";

const MAX_BODY_TIME_MS = 60_000;
const MAX_ACTIVE_DOWNLOADS = 4;
const DISCOVERY_CACHE_TTL_MS = 60_000;
let activeDownloads = 0;
const discoveryCache = new Map();
const discoveryInFlight = new Map();

export function resetDiscoveryCache() {
  discoveryCache.clear();
  discoveryInFlight.clear();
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
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function discard(response) {
  void response.body?.cancel().catch(() => {});
}

function checkedStatus(response) {
  if (response.status === 404 || response.status === 410) {
    throw new DeliveryError(404, "Release asset is unavailable.");
  }
  if (response.status === 429 || (response.status === 403 &&
      (response.headers.get("X-RateLimit-Remaining") === "0" || response.headers.has("Retry-After")))) {
    throw new DeliveryError(503, "Release provider rate limited the request.");
  }
  if (response.status !== 200) throw new DeliveryError(502, "Release provider did not return the expected asset.");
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
    response = await fetcher(releaseAssetBrowserUrl(release.releaseRepository, release.tag, ZIP_ASSET_NAME), {
      ...options,
      headers: publicHeaders,
    });
  } else {
    const api = new URL(releaseAssetPath(release), "https://api.github.com");
    response = await fetcher(api, { ...options, headers: {
      ...publicHeaders, "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    } });
    const type = response.headers.get("Content-Type") ?? "";
    if (response.status === 200 && /(?:application\/json|\+json)(?:;|$)/i.test(type)) {
      // Anonymous GitHub calls may return asset metadata instead of binary content.
      if (!matchesAsset(await readBoundedJson(response, 16_384), release)) {
        throw new DeliveryError(502, "Release provider metadata differs from the approved asset.");
      }
      response = await fetcher(releaseBrowserUrl(release), { ...options, headers: publicHeaders });
    }
  }
  if ([301, 302, 303, 307, 308].includes(response.status)) {
    response = await fetcher(assetRedirect(response), { ...options, headers: publicHeaders });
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
    const ref = typeof env.PLAYGROUND_PREBUILT_REF === "string" ? env.PLAYGROUND_PREBUILT_REF.toLowerCase() : "";
    if (tracking === "latest") {
      return { repository: env.PLAYGROUND_PREBUILT_REPOSITORY, commit: null, tracking, toolingRepository: envTooling };
    }
    if (SOURCE_SHA.test(ref)) {
      return { repository: env.PLAYGROUND_PREBUILT_REPOSITORY, commit: ref, tracking, toolingRepository: envTooling };
    }
  }
  if (env?.ASSETS && typeof env.ASSETS.fetch === "function") {
    try {
      const res = await env.ASSETS.fetch(new URL("/__playground_deployment.json", requestUrl).toString());
      if (!res.ok) return null;
      const meta = await readBoundedJson(res, 16_384);
      const repo = meta?.repository?.fullName;
      const ref = typeof meta?.ref === "string" ? meta.ref.toLowerCase() : "";
      const tracking = meta?.releaseTracking === "latest" ? "latest" : "pinned";
      const toolingRepository = isRepository(meta?.toolingRepository) ? meta.toolingRepository : envTooling;
      if (meta?.mode === "dedicated" && meta?.prebuiltActivation === true && isRepository(repo)) {
        if (tracking === "latest") {
          return { repository: repo, commit: null, tracking, toolingRepository };
        }
        if (SOURCE_SHA.test(ref)) {
          return { repository: repo, commit: ref, tracking, toolingRepository };
        }
      }
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchGitHubApiJson(path, token, fetcher, maxBytes) {
  const response = await fetcher(new URL(path, "https://api.github.com"), {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "Laravel-Playground",
      "X-GitHub-Api-Version": "2022-11-28",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });
  if (response.status >= 300 && response.status < 400) {
    discard(response);
    throw new DeliveryError(502, "Unexpected release discovery redirect.");
  }
  if (response.status === 404) {
    discard(response);
    return null;
  }
  if (response.status === 429 || (response.status === 403 &&
      (response.headers.get("X-RateLimit-Remaining") === "0" || response.headers.has("Retry-After")))) {
    discard(response);
    throw new DeliveryError(503, "Release provider rate limited the request.");
  }
  if (!response.ok) {
    discard(response);
    throw new DeliveryError(502, "Release discovery failed.");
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

async function fetchManifestRegistry(target, fetcher) {
  const manifestResponse = await fetcher(manifestRawUrl(target.repository), {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: "application/json", "User-Agent": "Laravel-Playground" },
  });
  if (manifestResponse.status >= 300 && manifestResponse.status < 400) {
    discard(manifestResponse);
    throw new DeliveryError(502, "Unexpected release manifest redirect.");
  }
  if (manifestResponse.status === 404) {
    discard(manifestResponse);
    return { active: null, previous: null, releases: new Map() };
  }
  checkedStatus(manifestResponse);
  const manifestBytes = await readBoundedBytes(manifestResponse, MAX_MANIFEST_BYTES);
  let manifest;
  try {
    manifest = parseReleaseManifest(new TextDecoder().decode(manifestBytes));
  } catch {
    throw new DeliveryError(502, "Release manifest failed validation.");
  }
  if (manifest.repository.toLowerCase() !== target.repository.toLowerCase() ||
      manifest.workflow.repository.toLowerCase() !== target.toolingRepository.toLowerCase()) {
    throw new DeliveryError(502, "Release manifest identity mismatch.");
  }
  const candidates = [manifest.active, manifest.previous]
    .filter(entry => entry && (target.tracking === "latest" || entry.commit === target.commit));
  const releases = new Map();
  for (const entry of candidates) {
    if (releases.has(entry.key)) continue;
    const publicHeaders = { Accept: "application/json", "Accept-Encoding": "identity", "User-Agent": "Laravel-Playground" };
    let attResponse = await fetcher(releaseAssetBrowserUrl(target.repository, entry.tag, ATTESTATION_ASSET_NAME), {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
      headers: publicHeaders,
    });
    if ([301, 302, 303, 307, 308].includes(attResponse.status)) {
      attResponse = await fetcher(assetRedirect(attResponse), {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
        headers: publicHeaders,
      });
    }
    checkedStatus(attResponse);
    const attBytes = await readBoundedBytes(attResponse, MAX_ATTESTATION_BYTES);
    if (attBytes.byteLength !== entry.attestation.bytes ||
        await sha256Hex(attBytes) !== entry.attestation.sha256) {
      throw new DeliveryError(502, "Release attestation checksum mismatch.");
    }
    try {
      await verifyAttestationBundle(new TextDecoder().decode(attBytes), {
        repository: target.repository,
        commit: entry.commit,
        archiveSha256: entry.descriptor.archive.sha256,
        archiveName: ZIP_ASSET_NAME,
        toolingRepository: target.toolingRepository,
        playgroundCommit: entry.playgroundCommit,
      });
    } catch {
      throw new DeliveryError(502, "Release attestation verification failed.");
    }
    releases.set(entry.key, {
      ...entry.descriptor,
      key: entry.key,
      releaseRepository: target.repository,
      tag: entry.tag,
      filename: ZIP_ASSET_NAME,
      attestationSha256: entry.attestation.sha256,
      manifestVerified: true,
    });
  }
  const keys = [...releases.keys()];
  return { active: keys[0] ?? null, previous: keys[1] ?? null, releases };
}

async function discoverReleaseRegistry(target, token, fetcher) {
  const cacheKey = `${target.repository.toLowerCase()}:${target.tracking}:${target.commit || ""}:${target.toolingRepository.toLowerCase()}:${Boolean(token)}`;
  const cached = discoveryCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.registry;
  }
  let pending = discoveryInFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const registry = token
          ? await fetchDiscoveredRegistry(target, token, fetcher)
          : await fetchManifestRegistry(target, fetcher);
        discoveryCache.set(cacheKey, { registry, expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS });
        return registry;
      } catch (error) {
        if (error instanceof DeliveryError && error.status === 503 && cached?.registry) {
          discoveryCache.set(cacheKey, { registry: cached.registry, expiresAt: Date.now() + DISCOVERY_CACHE_TTL_MS });
          return cached.registry;
        }
        throw error;
      } finally {
        discoveryInFlight.delete(cacheKey);
      }
    })();
    discoveryInFlight.set(cacheKey, pending);
  }
  return pending;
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
      registry = await discoverReleaseRegistry(target, env?.PLAYGROUND_RELEASE_READ_TOKEN, fetcher);
    }
    const json = value => respond(200, JSON.stringify(value), { "Content-Type": "application/json; charset=utf-8" });
    if (url.pathname === RELEASE_PATH || url.pathname === RELEASE_PATH + "/") {
      return json({ version: 1, active: registry.active, previous: registry.previous,
        releases: [...registry.releases.values()].map(entry => entry.manifestVerified
          ? { key: entry.key, releaseRepository: entry.releaseRepository, tag: entry.tag, attestationSha256: entry.attestationSha256 }
          : { key: entry.key, releaseRepository: entry.releaseRepository, releaseId: entry.releaseId, assetId: entry.assetId }) });
    }
    const [key, filename, ...rest] = url.pathname.slice(RELEASE_PATH.length + 1).split("/");
    const entry = url.pathname.startsWith(RELEASE_PATH + "/") && RELEASE_KEY.test(key) && registry.releases.get(key);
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
