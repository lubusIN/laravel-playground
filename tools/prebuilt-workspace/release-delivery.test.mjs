import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { handleReleaseRequest, resetDiscoveryCache } from "../../functions/_prebuilt_release_delivery.mjs";
import { RELEASE_PATH, releaseAssetPath, releaseBrowserUrl } from "../../functions/_prebuilt_releases.mjs";

const bytes = new Uint8Array([80, 75, 3, 4]);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const commit = "a".repeat(40);
const key = `playground-${commit}-123`;
const release = {
  key, version: 1, repository: "sample/app", commit, php: "8.4", extensions: ["intl", "pdo_sqlite"],
  prepared: { database: true, frontend: true }, releaseRepository: "sample/releases",
  releaseId: 7, assetId: 8, tag: key, filename: "workspace.zip",
  archive: { bytes: bytes.length, sha256 },
};
const base = "https://playground.example" + RELEASE_PATH;
const zipUrl = `${base}/${key}/workspace.zip`;
const index = { version: 1, active: key, previous: null, releases: [release] };
const env = { PLAYGROUND_PREBUILT_RELEASES: JSON.stringify(index), PLAYGROUND_RELEASE_READ_TOKEN: "test-only token" };
const readyZip = (body = bytes, headers = {}) => new Response(body, { headers: { "Content-Type": "application/zip", ...headers } });
const call = (fetcher, options, url = zipUrl, ms = 2000) => handleReleaseRequest({
  request: new Request(url, options), env,
}, fetcher, ms);
const noFetch = () => assert.fail("Unapproved requests must not call GitHub");
const redirect = new Response(null, { status: 302, headers: { Location: "https://release-assets.githubusercontent.com/asset?signature=example" } });

test("exposes only the approved descriptor and compact deployment references", async () => {
  const registry = await call(noFetch, {}, base);
  assert.equal(registry.headers.get("Cache-Control"), "no-store, no-transform");
  assert.deepEqual(await registry.json(), {
    version: 1, active: key, previous: null, releases: [{ key, releaseRepository: "sample/releases", releaseId: 7, assetId: 8 }],
  });
  const descriptor = await call(noFetch, {}, `${base}/${key}/workspace.json`);
  const value = await descriptor.json();
  assert.equal(value.archive.url, "./workspace.zip");
  assert.equal(value.archive.sha256, sha256);
  assert.equal(value.token, undefined);
  assert.equal(descriptor.headers.get("Access-Control-Allow-Origin"), null);
  const head = await call(noFetch, { method: "HEAD" });
  assert.equal(head.headers.get("X-Workspace-Bytes"), "4");
  assert.equal(await head.text(), "");
});

test("rejects disabled delivery, incomplete metadata, unknown releases and query-controlled upstreams before fetching", async () => {
  const input = request => handleReleaseRequest({ request: new Request(zipUrl), env: request }, noFetch);
  assert.equal((await input({})).status, 404);
  for (const entry of [{ ...release, releaseRepository: "sample/.." }, { ...release, commit: "b".repeat(40) },
    { ...release, archive: { ...release.archive, bytes: 1 + 64 * 1024 * 1024 } }]) {
    assert.equal((await input({ PLAYGROUND_PREBUILT_RELEASES: JSON.stringify({ ...index, releases: [entry] }) })).status, 503);
  }
  assert.equal((await call(noFetch, {}, zipUrl.replace("-123", "-124"))).status, 404);
  assert.equal((await call(noFetch, {}, zipUrl + "?repo=other/unapproved")).status, 400);
  assert.equal((await call(noFetch, { method: "POST" })).status, 405);
  assert.equal((await call(noFetch, { headers: { "Content-Length": "8" } })).status, 413);
  assert.equal((await call(noFetch, { headers: { Range: "bytes=0-1" } })).status, 416);
  assert.equal((await call(noFetch, { headers: { "Sec-Fetch-Site": "same-site" } })).status, 403);
  assert.equal((await call(noFetch, { headers: { Origin: "https://other.example" } })).status, 403);
});

test("accepts direct binary replies and streams chunks before the upstream completes", async () => {
  let upstream;
  let requestCount = 0;
  const fetcher = (url, options) => {
    requestCount++;
    assert.equal(url.pathname, releaseAssetPath(release));
    assert.equal(url.origin, "https://api.github.com");
    assert.equal(options.headers.Authorization, "Bearer test-only token");
    assert.equal(options.redirect, "manual");
    return readyZip(new ReadableStream({ start(controller) { upstream = controller; } }));
  };
  const response = await call(fetcher);
  const reader = response.body.getReader();
  upstream.enqueue(bytes.slice(0, 2));
  assert.deepEqual((await reader.read()).value, bytes.slice(0, 2));
  upstream.enqueue(bytes.slice(2));
  upstream.close();
  assert.deepEqual((await reader.read()).value, bytes.slice(2));
  assert.equal((await reader.read()).done, true);
  assert.equal(requestCount, 1);
  assert.equal(response.headers.get("Content-Type"), "application/zip");
  assert.match(response.headers.get("Content-Disposition"), /attachment/);
});

test("validates JSON fallback metadata and strips credentials on both subsequent requests", async () => {
  const visited = [];
  const fetcher = (url, options) => {
    visited.push(String(url));
    if (visited.length !== 1) assert.equal(options.headers.Authorization, undefined);
    if (visited.length === 1) return Response.json({
      id: 8, state: "uploaded", name: "workspace.zip", size: 4, digest: "sha256:" + sha256,
      browser_download_url: releaseBrowserUrl(release),
    });
    if (visited.length === 2) return redirect;
    return readyZip();
  };
  assert.deepEqual(new Uint8Array(await (await call(fetcher)).arrayBuffer()), bytes);
  assert.deepEqual(visited, [
    `https://api.github.com${releaseAssetPath(release)}`, releaseBrowserUrl(release),
    "https://release-assets.githubusercontent.com/asset?signature=example",
  ]);
  for (const invalid of [Response.json({ id: 7 }), Response.json({ data: "x".repeat(17_000) })]) {
    assert.equal((await call(() => invalid)).status, 502);
  }
});

test("allows one exact download-host redirect and blocks unexpected hosts and second redirects", async () => {
  let calls = 0;
  const response = await call((_, options) => {
    if (++calls === 1) return redirect;
    assert.equal(options.headers.Authorization, undefined);
    return readyZip();
  });
  assert.deepEqual(new Uint8Array(await response.arrayBuffer()), bytes);
  assert.equal(calls, 2);
  for (const location of ["https://example.invalid/file", "https://user@release-assets.githubusercontent.com/file",
    "http://release-assets.githubusercontent.com/file", "https://release-assets.githubusercontent.com.invalid/file"]) {
    let count = 0;
    const denied = await call(() => {
      count++;
      return new Response(null, { status: 302, headers: { Location: location } });
    });
    assert.equal(denied.status, 502);
    assert.equal(count, 1);
  }
  assert.equal((await call(() => redirect)).status, 502);
});

test("returns safe statuses for missing assets, GitHub outages and upstream rate limits", async () => {
  for (const [status, expected, headers] of [[404, 404], [410, 404], [500, 502], [403, 502], [429, 503],
    [403, 503, { "X-RateLimit-Remaining": "0" }]]) {
    const response = await call(() => new Response("upstream data", { status, headers }));
    assert.equal(response.status, expected);
    assert.doesNotMatch(await response.text(), /upstream data|test-only token/);
    if (expected === 503) assert.ok(response.headers.has("Retry-After"));
  }
});

test("rejects incorrect declared length, compression, and non-binary content", async () => {
  for (const headers of [{ "Content-Length": "3" }, { "Content-Length": "67108865" },
    { "Content-Encoding": "gzip" }, { "Content-Type": "text/html" }]) {
    assert.equal((await call(() => readyZip(bytes, headers))).status, 502);
  }
});

test("fails truncated, oversized and interrupted bodies even with no upstream Content-Length", async () => {
  for (const body of [bytes.slice(0, 3), new Uint8Array([1, 2, 3, 4, 5]),
    new ReadableStream({ start(controller) { controller.error(new Error("Upstream disconnected")); } })]) {
    const result = await call(() => readyZip(body));
    assert.equal(result.status, 200);
    await assert.rejects(result.arrayBuffer());
  }
});

test("enforces the same deadline before headers and during a stalled body", async () => {
  const slow = (_, { signal }) => new Promise((resolve, reject) =>
    signal.addEventListener("abort", () => reject(signal.reason), { once: true }));
  assert.equal((await call(slow, {}, zipUrl, 10)).status, 504);
  const stalled = await call(() => readyZip(new ReadableStream({})), {}, zipUrl, 10);
  await assert.rejects(stalled.arrayBuffer(), /deadline/);
});

test("aborting the client request or cancelling the streamed response releases the upstream", async () => {
  for (const cancelRequest of [true, false]) {
    const source = new AbortController();
    let upstreamSignal;
    let cancelled = false;
    const response = await call((_, options) => {
      upstreamSignal = options.signal;
      return readyZip(new ReadableStream({ cancel() { cancelled = true; } }));
    }, { signal: source.signal });
    if (cancelRequest) {
      source.abort();
      await assert.rejects(response.arrayBuffer());
    } else {
      await response.body.cancel();
    }
    assert.equal(upstreamSignal.aborted, true);
    assert.equal(cancelled, true);
  }
});

test("bounds open downloads in one isolate without adding upstream traffic", async () => {
  const active = [];
  for (let i = 0; i < 4; i++) {
    active.push(await call(() => readyZip(new ReadableStream({}))));
  }
  assert.equal((await call(noFetch)).status, 429);
  await Promise.all(active.map(response => response.body.cancel()));
  assert.equal((await (await call(() => readyZip())).arrayBuffer()).byteLength, 4);
});

test("discovers approved immutable releases from __playground_deployment.json when static registry is omitted", async () => {
  const deploymentMeta = {
    mode: "dedicated",
    repository: { owner: "sample", repo: "app", fullName: "sample/app" },
    ref: commit,
    prebuiltActivation: true,
  };
  const managedBody = (runId, overrides = {}) => "Playground managed workspace release v1\n" + JSON.stringify({
    version: 1, repository: "sample/app", commit, php: "8.4", extensions: ["intl", "pdo_sqlite"],
    prepared: { database: true, frontend: true }, archive: { bytes: bytes.length, sha256 },
    preparationRun: String(runId), playgroundCommit: "b".repeat(40), ...overrides,
  });
  const ghRelease = (runId, opts = {}) => ({
    id: runId, tag_name: `playground-${commit}-${runId}`, author: { login: "github-actions[bot]" },
    draft: false, prerelease: true, immutable: true,
    published_at: new Date(Date.UTC(2026, 10, runId)).toISOString(),
    body: managedBody(runId),
    assets: [
      { id: runId * 10, name: "workspace.zip", state: "uploaded", size: bytes.length, digest: `sha256:${sha256}` },
      { id: runId * 10 + 1, name: "workspace.json", state: "uploaded", size: 512, digest: `sha256:${"c".repeat(64)}` },
    ],
    ...opts,
  });
  const discoveryEnv = {
    PLAYGROUND_RELEASE_READ_TOKEN: "ghp_private_test",
    ASSETS: {
      fetch: async () => Response.json(deploymentMeta),
    },
  };
  const fetcher = url => {
    const u = String(url);
    if (u === "https://api.github.com/repos/sample/app/releases?per_page=30") {
      return Response.json([
        ghRelease(10, { immutable: false }),
        ghRelease(12),
        ghRelease(15),
      ]);
    }
    if (u.startsWith("https://api.github.com/repos/sample/app/releases/assets/150")) {
      return readyZip();
    }
    throw new Error(`Unexpected fetch ${u}`);
  };
  const invRes = await handleReleaseRequest({ request: new Request(base), env: discoveryEnv }, fetcher);
  assert.equal(invRes.status, 200);
  const inv = await invRes.json();
  assert.equal(inv.active, `playground-${commit}-15`);
  assert.equal(inv.previous, `playground-${commit}-12`);
  assert.equal(inv.releases.length, 2);

  const zipRes = await handleReleaseRequest({
    request: new Request(`${base}/playground-${commit}-15/workspace.zip`),
    env: discoveryEnv,
  }, fetcher);
  assert.equal(zipRes.status, 200);
  assert.deepEqual(new Uint8Array(await zipRes.arrayBuffer()), bytes);

  // Disabled when prebuiltActivation is false or mode is standard
  const disabledRes = await handleReleaseRequest({
    request: new Request(base),
    env: { ASSETS: { fetch: async () => Response.json({ ...deploymentMeta, prebuiltActivation: false }) } },
  }, noFetch);
  assert.equal(disabledRes.status, 404);
});

test("supports releaseTracking=latest with workflow provenance verification and discovery caching", async () => {
  resetDiscoveryCache();
  const commitB = "b".repeat(40);
  const commitUntrusted = "e".repeat(40);
  const toolingCommit = "c".repeat(40);
  const deploymentMeta = {
    mode: "dedicated",
    repository: { owner: "sample", repo: "app", fullName: "sample/app" },
    ref: null,
    releaseTracking: "latest",
    prebuiltActivation: true,
    toolingRepository: "lubusIN/laravel-playground",
  };
  const ghRelease = (runId, targetCommit) => ({
    id: runId, tag_name: `playground-${targetCommit}-${runId}`, author: { login: "github-actions[bot]" },
    draft: false, prerelease: true, immutable: true,
    published_at: new Date(Date.UTC(2026, 10, runId)).toISOString(),
    body: "Playground managed workspace release v1\n" + JSON.stringify({
      version: 1, repository: "sample/app", commit: targetCommit, php: "8.4", extensions: ["intl", "pdo_sqlite"],
      prepared: { database: true, frontend: true }, archive: { bytes: bytes.length, sha256 },
      preparationRun: String(runId), playgroundCommit: toolingCommit,
    }),
    assets: [
      { id: runId * 10, name: "workspace.zip", state: "uploaded", size: bytes.length, digest: `sha256:${sha256}` },
      { id: runId * 10 + 1, name: "workspace.json", state: "uploaded", size: 512, digest: `sha256:${"d".repeat(64)}` },
    ],
  });
  const ghRun = (runId, headSha, workflowPath) => ({
    id: runId,
    event: "workflow_dispatch",
    head_branch: "main",
    head_sha: headSha,
    conclusion: "success",
    repository: { full_name: "sample/app" },
    head_repository: { full_name: "sample/app" },
    referenced_workflows: [{ sha: toolingCommit, path: workflowPath }],
  });
  let listCalls = 0;
  const discoveryEnv = { PLAYGROUND_RELEASE_READ_TOKEN: "ghp_private_test", ASSETS: { fetch: async () => Response.json(deploymentMeta) } };
  const fetcher = url => {
    const u = String(url);
    if (u === "https://api.github.com/repos/sample/app/releases?per_page=30") {
      listCalls++;
      return Response.json([
        ghRelease(12, commit),
        ghRelease(18, commitB),
        ghRelease(20, commitUntrusted),
      ]);
    }
    if (u === "https://api.github.com/repos/sample/app") {
      return Response.json({ full_name: "sample/app", default_branch: "main" });
    }
    if (u === "https://api.github.com/repos/sample/app/actions/runs/20") {
      return Response.json(ghRun(20, commitUntrusted, "evil/fork/.github/workflows/playground-prebuilt.yml@" + toolingCommit));
    }
    if (u === "https://api.github.com/repos/sample/app/actions/runs/18") {
      return Response.json(ghRun(18, commitB, "lubusIN/laravel-playground/.github/workflows/playground-prebuilt.yml@" + toolingCommit));
    }
    if (u === "https://api.github.com/repos/sample/app/actions/runs/12") {
      return Response.json(ghRun(12, commit, "lubusIN/laravel-playground/.github/workflows/prebuilt-workspace.yml@" + toolingCommit));
    }
    if (u.startsWith("https://api.github.com/repos/sample/app/releases/assets/180")) {
      return readyZip();
    }
    throw new Error(`Unexpected fetch ${u}`);
  };
  const invRes = await handleReleaseRequest({ request: new Request(base), env: discoveryEnv }, fetcher);
  assert.equal(invRes.status, 200);
  const inv = await invRes.json();
  assert.equal(inv.active, `playground-${commitB}-18`);
  assert.equal(inv.previous, `playground-${commit}-12`);

  const descRes = await handleReleaseRequest({
    request: new Request(`${base}/playground-${commitB}-18/workspace.json`),
    env: discoveryEnv,
  }, fetcher);
  assert.equal(descRes.status, 200);
  const zipRes = await handleReleaseRequest({
    request: new Request(`${base}/playground-${commitB}-18/workspace.zip`),
    env: discoveryEnv,
  }, fetcher);
  assert.equal(zipRes.status, 200);
  assert.deepEqual(new Uint8Array(await zipRes.arrayBuffer()), bytes);
  assert.equal(listCalls, 1);
});

test("uses redirect=manual and explicitly rejects unexpected discovery redirects", async () => {
  resetDiscoveryCache();
  const discoveryEnv = {
    PLAYGROUND_RELEASE_READ_TOKEN: "ghp_private_test",
    ASSETS: {
      fetch: async () => Response.json({
        mode: "dedicated",
        repository: { owner: "sample", repo: "app", fullName: "sample/app" },
        ref: null,
        releaseTracking: "latest",
        prebuiltActivation: true,
      }),
    },
  };
  let seenRedirect = "";
  const res = await handleReleaseRequest({ request: new Request(base), env: discoveryEnv }, (_url, options) => {
    seenRedirect = options.redirect;
    return new Response(null, { status: 302, headers: { Location: "https://evil.example/releases" } });
  });
  assert.equal(seenRedirect, "manual");
  assert.equal(res.status, 502);
  assert.equal(await res.text(), "Unexpected release discovery redirect.");
});

test("public API-free release catalog delivery rejects redirects, missing catalogs, and invalid attestations without calling api.github.com", async () => {
  resetDiscoveryCache();
  const env = {
    ASSETS: {
      fetch: async () => Response.json({
        mode: "dedicated",
        repository: { owner: "sample", repo: "app", fullName: "sample/app" },
        ref: null,
        releaseTracking: "latest",
        prebuiltActivation: true,
        toolingRepository: "lubusIN/laravel-playground",
      }),
    },
  };

  // 1. Rejects unexpected catalog redirect without touching api.github.com
  const redirectRes = await handleReleaseRequest({ request: new Request(base), env }, url => {
    assert.ok(!String(url).includes("api.github.com"));
    return new Response(null, { status: 302, headers: { Location: "https://evil.example/playground-releases.json" } });
  });
  assert.equal(redirectRes.status, 502);
  assert.equal(await redirectRes.text(), "Unexpected release discovery redirect.");

  // 2. Returns clear 404 when latest application release lacks playground-releases.json
  resetDiscoveryCache();
  const missingRes = await handleReleaseRequest({ request: new Request(base), env }, url => {
    assert.equal(String(url), "https://github.com/sample/app/releases/latest/download/playground-releases.json");
    return new Response(null, { status: 404 });
  });
  assert.equal(missingRes.status, 404);
  assert.equal(await missingRes.text(), "The latest application release does not include Playground assets.");

  // 3. Rejects invalid catalog schema without falling back to unrelated releases
  resetDiscoveryCache();
  const badCatalogRes = await handleReleaseRequest({ request: new Request(base), env }, url => {
    const u = String(url);
    assert.ok(!u.includes("api.github.com"));
    if (u.endsWith("/releases/latest/download/playground-releases.json")) {
      return new Response(null, { status: 302, headers: { Location: "https://github.com/sample/app/releases/download/v3.2.0/playground-releases.json" } });
    }
    if (u.endsWith("/releases/download/v3.2.0/playground-releases.json")) {
      return Response.json({ schemaVersion: 1, default: "v9.9.9", versions: ["v3.2.0"] });
    }
    throw new Error(`Unexpected fetch ${u}`);
  });
  assert.equal(badCatalogRes.status, 502);
  assert.equal(await badCatalogRes.text(), "Release catalog failed validation.");

  // 4. Rejects unattested catalog on latest release (zero api.github.com calls)
  resetDiscoveryCache();
  const fakeAtt = JSON.stringify({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" });
  const badAttRes = await handleReleaseRequest({ request: new Request(base), env }, url => {
    const u = String(url);
    assert.ok(!u.includes("api.github.com"));
    if (u.endsWith("/releases/latest/download/playground-releases.json")) {
      return new Response(null, { status: 302, headers: { Location: "https://github.com/sample/app/releases/download/v3.2.0/playground-releases.json" } });
    }
    if (u.endsWith("/releases/download/v3.2.0/playground-releases.json")) {
      return Response.json({ schemaVersion: 1, default: "v3.2.0", versions: ["v3.2.0", "v3.1.0"] });
    }
    if (u.endsWith("/releases/download/v3.2.0/workspace.zip.sigstore.json")) {
      return new Response(fakeAtt, { status: 200 });
    }
    throw new Error(`Unexpected fetch ${u}`);
  });
  assert.equal(badAttRes.status, 502);
  assert.equal(await badAttRes.text(), "Release catalog attestation verification failed.");

  // 5. Pinned application tag fetches workspace.json directly without /releases/latest
  resetDiscoveryCache();
  const pinnedEnv = {
    ASSETS: {
      fetch: async () => Response.json({
        mode: "dedicated",
        repository: { owner: "sample", repo: "app", fullName: "sample/app" },
        ref: "v3.0.0",
        releaseTracking: "pinned",
        prebuiltActivation: true,
        toolingRepository: "lubusIN/laravel-playground",
      }),
    },
  };
  const pinnedMissing = await handleReleaseRequest({ request: new Request(base), env: pinnedEnv }, url => {
    const u = String(url);
    assert.ok(!u.includes("api.github.com"));
    assert.equal(u, "https://github.com/sample/app/releases/download/v3.0.0/workspace.json");
    return new Response(null, { status: 404 });
  });
  assert.equal(pinnedMissing.status, 404);
  assert.equal(await pinnedMissing.text(), "Release v3.0.0 does not include Playground workspace assets.");
});

test("retries transient upstream fetch failures and never falls back to stale cache on verification failures", async () => {
  resetDiscoveryCache();
  const env = {
    ASSETS: {
      fetch: async () => Response.json({
        mode: "dedicated",
        repository: { owner: "sample", repo: "app", fullName: "sample/app" },
        ref: "v3.0.0",
        releaseTracking: "pinned",
        prebuiltActivation: true,
        toolingRepository: "lubusIN/laravel-playground",
      }),
    },
  };
  let attempts = 0;
  const retryRes = await handleReleaseRequest({ request: new Request(base), env }, () => {
    attempts += 1;
    if (attempts === 1) throw new TypeError("Network connection lost");
    if (attempts === 2) return new Response("bad gateway", { status: 502 });
    return new Response(null, { status: 404 });
  });
  assert.equal(attempts, 3);
  assert.equal(retryRes.status, 404);
  assert.equal(await retryRes.text(), "Release v3.0.0 does not include Playground workspace assets.");

  // Verification failures must never be retried or masked as transient.
  resetDiscoveryCache();
  let verifyAttempts = 0;
  const badAttRes = await handleReleaseRequest({ request: new Request(base), env }, url => {
    const u = String(url);
    if (u.endsWith("/workspace.json")) {
      return Response.json({
        version: 1, repository: "sample/app", commit, php: "8.4", extensions: ["intl"],
        prepared: { database: true, frontend: true }, archive: { bytes: bytes.length, sha256 },
      });
    }
    if (u.endsWith("/workspace.zip.sigstore.json")) {
      verifyAttempts += 1;
      return Response.json({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" });
    }
    throw new Error(`Unexpected fetch ${u}`);
  });
  assert.equal(verifyAttempts, 1);
  assert.equal(badAttRes.status, 502);
  assert.equal(await badAttRes.text(), "Release attestation verification failed.");
});
