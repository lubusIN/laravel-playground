import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { applyRetention, attachToApplicationRelease, buildReleaseCatalog, deploymentReferences, findReusableRelease, planRetention, prepareReleaseCatalogFile, publishBundle, updateReleaseManifest, verifyPreparationRun, verifyReleaseDelivery } from "./release-lifecycle.mjs";

const repository = "sample/app";
const commit = "a".repeat(40);
const playgroundCommit = "b".repeat(40);
const tooling = { repository: "sample/playground", sha: playgroundCommit };
const approval = { approved: true, tooling };
const key = run => `playground-${commit}-${run}`;
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const bundle = Buffer.from([80, 75, 3, 4]);
const manifest = { version: 1, repository, commit, php: "8.4", extensions: ["intl"],
  prepared: { database: true, frontend: true }, archive: { bytes: bundle.length, sha256: digest(bundle) } };

function githubRelease(id, bytes = 47_579_178) {
  const source = { ...manifest, archive: { ...manifest.archive, bytes } };
  return {
    id, tag_name: key(id), author: { login: "github-actions[bot]" }, draft: false, prerelease: true, immutable: true,
    published_at: new Date(Date.UTC(2026, 10, id)).toISOString(),
    body: "Playground managed workspace release v1\n" + JSON.stringify({ ...source, preparationRun: String(id), playgroundCommit }),
    assets: [{ id: id * 10, name: "workspace.zip", state: "uploaded", size: bytes, digest: `sha256:${source.archive.sha256}` },
      { id: id * 10 + 1, name: "workspace.json", state: "uploaded", size: 1400, digest: `sha256:${"c".repeat(64)}` }],
  };
}
const ref = id => ({ key: key(id), releaseRepository: repository, releaseId: id, assetId: id * 10 });
const deployment = (active, previous, supported = [], origin = "https://playground.example") =>
  deploymentReferences(origin, {
    version: 1, active: key(active), previous: key(previous), releases: [active, previous, ...supported].map(ref),
  });
const options = {repository, target: key(10), protectedKeys: [key(3)]};
const releases = Array.from({ length: 10 }, (_, i) => githubRelease(i + 1));
const unrelated = [
  { ...githubRelease(11), id: 41, prerelease: false },
  { ...githubRelease(12), id: 42, body: "Ordinary application release" },
  { ...githubRelease(13), id: 43, author: { login: "a-maintainer" } },
  { ...githubRelease(14), id: 44, draft: true },
  { ...githubRelease(15), id: 45, immutable: false },
];
const deployments = [deployment(10, 9, [4]), deployment(7, 6, [], "https://other.example")];

test("dry-run keeps active, rollback, version-specific and unmanaged releases and estimates reclamation", () => {
  const plan = planRetention([...releases, ...unrelated], deployments, options);
  assert.equal(plan.retain, 3);
  assert.deepEqual(plan.active.sort(), [key(10), key(7)].sort());
  assert.deepEqual(plan.protected.sort(), [3, 4, 6, 7, 9, 10].map(key).sort());
  assert.deepEqual(plan.managed.map(item => item.id), [10,9,8,7,6,5,4,3,2,1]);
  assert.deepEqual(plan.eligible.map(item => item.id), [5,2,1]);
  assert.equal(plan.reclaimBytes, 142_741_734);
  const reduced = planRetention(releases, deployments, { ...options, retain: 1 });
  assert.deepEqual(reduced.eligible.map(item => item.id), [8, 5, 2, 1]);
  assert.deepEqual(planRetention(releases, deployments, { ...options, retain: 0 }).eligible, []);
  console.log(JSON.stringify({ dryRun: { active: [10, 7], protected: [10, 9, 7, 6, 4, 3],
    eligible: [5, 2, 1], reclaimedBytes: plan.reclaimBytes, unmanagedIgnored: unrelated.length } }));
});

test("blocks deletion when a deployment is unreachable, activation fails, or asset identities disagree", () => {
  for (const plan of [
    planRetention(releases, deployments, { ...options, referencesComplete: false }),
    planRetention(releases, deployments, { ...options, target: key(8) }),
    planRetention(releases, deployments, { ...options, target: key(11) }),
    planRetention(releases, [{ ...deployments[0], previous: null }], options),
    planRetention(releases, [{ ...deployments[0], releases: deployments[0].releases.map(item => ({ ...item, assetId: 1 })) }], options),
  ]) {
    assert.ok(plan.skipped);
    assert.deepEqual(plan.eligible, []);
  }
  assert.throws(() => deploymentReferences("https://example.test", { ...deployments[0], active: key(55), version: 1 }), /Invalid/);
});

test("cleanup does not start without a current plan and succeeds only after delivery verification", async () => {
  const plan = planRetention(releases, deployments, options);
  const changes = [];
  const remove = id => changes.push(id);
  await assert.rejects(applyRetention(plan, "wrong", assert.fail, assert.fail, remove), /approve/);
  await assert.rejects(applyRetention(plan, plan.id, () => { throw new Error("Delivery failed"); }, assert.fail, remove), /Delivery failed/);
  assert.deepEqual(changes, []);
  await applyRetention(plan, plan.id, () => changes.push("verified"), () => plan, remove);
  assert.deepEqual(changes, ["verified", 5, 2, 1]);
});

test("cleanup stops on reference changes and interrupted deletion can be rerun with a fresh plan", async () => {
  let available = releases.slice();
  const calc = () => planRetention(available, deployments, options);
  const startingPlan = calc();
  const wrongReferences = planRetention(available, [deployment(10, 9, [4, 5]), deployments[1]], options);
  await assert.rejects(applyRetention(startingPlan, startingPlan.id, () => {}, () => wrongReferences, assert.fail), /protection changed/);
  const deleted = [];
  const remove = id => {
    deleted.push(id);
    available = available.filter(item => item.id !== id);
  };
  await assert.rejects(applyRetention(startingPlan, startingPlan.id, () => {}, calc, id => {
    if (deleted.length) throw new Error("Interrupted cleanup");
    remove(id);
  }), /Interrupted/);
  assert.deepEqual(deleted, [5]);
  const retry = calc();
  await applyRetention(retry, retry.id, () => {}, calc, remove);
  assert.deepEqual(deleted, [5, 2, 1]);
  assert.ok(available.some(item => item.id === 4));
});

test("delivery preflight checks descriptor identity and consumes a matching full ZIP before cleanup", async () => {
  const plan = planRetention(releases.map(item => githubRelease(item.id, bundle.length)), deployments, options);
  const describe = overrides => Response.json({ ...manifest, releaseRepository: repository, releaseId: 10, assetId: 100, ...overrides });
  let count = 0;
  await verifyReleaseDelivery(plan, url => {
    count++;
    return url.endsWith(".json") ? describe() : new Response(bundle);
  });
  assert.equal(count, 2);
  await assert.rejects(verifyReleaseDelivery(plan, () => describe({ assetId: 555 })), /differs/);
  await assert.rejects(verifyReleaseDelivery(plan, url =>
    url.endsWith(".json") ? describe() : new Response("1234")), /integrity/);
});

async function publicationFixture(source = manifest) {
  const directory = await mkdtemp(join(tmpdir(), "lp-release-test-"));
  const metadata = JSON.stringify(source);
  await writeFile(join(directory, "workspace.json"), metadata);
  await writeFile(join(directory, "workspace.zip"), bundle);
  return { artifact: { directory, runId: "10", expectedSha: digest(bundle), approvedSha: digest(bundle) }, metadata };
}

function fakeGitHub(metadata, failure) {
  const operations = [];
  const assets = [];
  const run = {
    id: 10, path: ".github/workflows/release-demo.yml", conclusion: "success", event: "workflow_dispatch",
    head_branch: failure === "branch" ? "preview" : "main",
    repository: { full_name: failure === "foreign-run" ? "elsewhere/app" : repository },
    head_repository: { full_name: failure === "fork" ? "fork/app" : repository },
    head_sha: commit,
    referenced_workflows: [{
      path: `${tooling.repository}/.github/workflows/prebuilt-workspace.yml@${failure === "unpinned" ? "main" : tooling.sha}`,
      sha: failure === "tooling" ? commit : tooling.sha,
    }],
  };
  return { operations, github: (path, options = {}) => {
    if (path === "/immutable-releases") return { enabled: failure !== "mutable" };
    if (path === "") return { full_name: repository, default_branch: "main", visibility: failure === "public" ? "public" : "private" };
    if (path === "/actions/runs/10") return { ...run, conclusion: failure === "generation" ? "failure" : "success" };
    if (path.startsWith("/releases?")) return failure === "existing" ? [{ id: 10, tag_name: key(10), draft: true }] : [];
    if (path.startsWith("/git/ref/tags/")) return null;
    operations.push([path, options.method]);
    if (path === "/releases") {
      assert.equal(options.body.draft, true);
      assert.equal(options.body.prerelease, true);
      assert.equal(options.body.make_latest, "false");
      assert.equal(options.body.target_commitish, commit);
      assert.equal(options.body.tag_name, key(10));
      assert.equal(JSON.parse(options.body.body.split("\n").at(-1)).playgroundCommit, tooling.sha);
      return { id: 10, draft: true, tag_name: key(10) };
    }
    if (path.includes("/assets?")) {
      if (failure === "upload") throw new Error("Failed upload");
      const name = path.split("name=").at(-1);
      const value = name === "workspace.zip" ? bundle : metadata;
      const asset = { id: 100 + assets.length, state: "uploaded", name, size: value.length, digest: `sha256:${digest(value)}` };
      assets.push(asset);
      return asset;
    }
    assert.equal(options.method, "PATCH");
    return { ...githubRelease(10, bundle.length), assets };
  }};
}

test("publication requires approval, a successful source build, and an unused immutable release identity", async () => {
  const { artifact, metadata } = await publicationFixture();
  for (const failure of ["mutable", "generation", "existing", "foreign-run", "fork", "branch", "tooling", "unpinned"]) {
    const { github, operations } = fakeGitHub(metadata, failure);
    await assert.rejects(publishBundle(github, repository, artifact, approval));
    assert.deepEqual(operations, []);
  }
  const { github, operations } = fakeGitHub(metadata);
  await assert.rejects(publishBundle(github, repository, artifact, { ...approval, approved: false }), /requires approval/);
  await assert.rejects(publishBundle(github, repository, { ...artifact, approvedSha: "a".repeat(64) }, approval), /requires approval/);
  assert.deepEqual(operations, []);
  const published = await publishBundle(github, repository, artifact, approval);
  assert.equal(published.releaseRepository, repository);
  assert.equal(published.assetId, 100);
  assert.deepEqual(operations.map(item => item[1]), ["POST", "POST", "POST", "PATCH"]);
});

test("publication blocks a different caller or source revision and defaults to no public distribution", async () => {
  for (const source of [{ ...manifest, repository: "sample/other" }, { ...manifest, commit: tooling.sha }]) {
    const { artifact, metadata } = await publicationFixture(source);
    const { github, operations } = fakeGitHub(metadata);
    await assert.rejects(publishBundle(github, repository, artifact, approval), /exact source revision/);
    assert.deepEqual(operations, []);
  }
  const { artifact, metadata } = await publicationFixture();
  const { github, operations } = fakeGitHub(metadata, "public");
  await assert.rejects(publishBundle(github, repository, artifact, approval), /licensing approval/);
  assert.deepEqual(operations, []);
  const released = await publishBundle(github, repository, artifact, { ...approval, publicDistributionApproved: true });
  assert.equal(released.releaseRepository, repository);
});

test("failed publishing leaves the draft for review, with no activation or deletion", async () => {
  const { artifact, metadata } = await publicationFixture();
  const { github, operations } = fakeGitHub(metadata, "upload");
  await assert.rejects(publishBundle(github, repository, artifact, approval), /Failed upload/);
  assert.deepEqual(operations.map(item => item[1]), ["POST", "POST"]);
});

test("findReusableRelease reuses newest valid immutable release for matching app and tooling revisions", () => {
  const older = githubRelease(4);
  const newer = githubRelease(9);
  const differentTooling = {
    ...githubRelease(11),
    body: "Playground managed workspace release v1\n" + JSON.stringify({
      ...manifest, preparationRun: "11", playgroundCommit: "d".repeat(40),
    }),
  };
  const reused = findReusableRelease([older, ...unrelated, differentTooling, newer], {
    repository, commit, playgroundCommit,
  });
  assert.ok(reused);
  assert.equal(reused.key, key(9));
  assert.equal(reused.releaseId, 9);
  assert.equal(reused.assetId, 90);
  assert.equal(findReusableRelease([differentTooling, ...unrelated], { repository, commit, playgroundCommit }), null);
});

test("verifyPreparationRun supports same-run one-click workflow provenance", async () => {
  const github = async path => {
    if (path === "") return { full_name: repository, default_branch: "main", visibility: "private" };
    if (path === "/actions/runs/99") {
      return {
        id: 99, status: "in_progress", conclusion: null, event: "workflow_dispatch",
        head_branch: "main", head_sha: commit,
        repository: { full_name: repository }, head_repository: { full_name: repository },
        referenced_workflows: [{ sha: playgroundCommit, path: `${tooling.repository}/.github/workflows/playground-prebuilt.yml@${playgroundCommit}` }],
      };
    }
    throw new Error(`Unexpected path ${path}`);
  };
  await assert.rejects(verifyPreparationRun(github, repository, "99", tooling), /Expected a successful/);
  const verified = await verifyPreparationRun(github, repository, "99", tooling, {
    sameRun: true, workflowFile: "playground-prebuilt.yml",
  });
  assert.equal(verified.commit, commit);
});

test("requireCleanAudit blocks automatic publication when composer or npm audit fails", async () => {
  const { artifact, metadata } = await publicationFixture();
  const { github, operations } = fakeGitHub(metadata);
  await assert.rejects(
    publishBundle(github, repository, artifact, { ...approval, requireCleanAudit: true }),
    /audit-status\.json/,
  );
  await writeFile(join(artifact.directory, "audit-status.json"), JSON.stringify({ composer: 1, npm: 0 }));
  await assert.rejects(
    publishBundle(github, repository, artifact, { ...approval, requireCleanAudit: true }),
    /security audits failed/,
  );
  assert.deepEqual(operations, []);
  await writeFile(join(artifact.directory, "audit-status.json"), JSON.stringify({ composer: 0, npm: 0 }));
  const published = await publishBundle(github, repository, artifact, { ...approval, requireCleanAudit: true });
  assert.equal(published.assetId, 100);
});

test("updateReleaseManifest creates orphan playground-releases branch, skips unchanged commits, and retries concurrent updates", async () => {
  const workflow = { repository: "lubusIN/laravel-playground", file: "playground-prebuilt.yml", commit: playgroundCommit };
  const makeEntry = (runId, sha = commit) => ({
    version: 1,
    repository,
    commit: sha,
    php: "8.4",
    extensions: ["intl"],
    prepared: { database: true, frontend: true },
    archive: { bytes: 123, sha256: "d".repeat(64) },
    key: `playground-${sha}-${runId}`,
    tag: `playground-${sha}-${runId}`,
    preparationRun: String(runId),
    playgroundCommit,
    publishedAt: `2026-12-01T00:0${runId}:00Z`,
    attestation: { asset: "workspace.zip.sigstore.json", sha256: "e".repeat(64), bytes: 512 },
  });

  let refSha = null;
  let storedText = null;
  let patchConflicts = 1;
  const commits = [];

  const github = async (path, options = {}) => {
    if (path === "/git/ref/heads/playground-releases" && !options.method) {
      return refSha ? { object: { sha: refSha } } : null;
    }
    if (path === "/contents/latest.json?ref=playground-releases") {
      return storedText ? { content: Buffer.from(storedText, "utf8").toString("base64") } : null;
    }
    if (path === "/git/blobs" && options.method === "POST") {
      return { sha: "blob-" + commits.length, content: options.body.content };
    }
    if (path === "/git/trees" && options.method === "POST") {
      assert.equal(options.body.tree.length, 1);
      assert.equal(options.body.tree[0].path, "latest.json");
      return { sha: "tree-" + commits.length, content: options.body };
    }
    if (path === "/git/commits" && options.method === "POST") {
      const sha = "commit-" + (commits.length + 1);
      commits.push({ sha, parents: options.body.parents });
      return { sha };
    }
    if (path === "/git/refs" && options.method === "POST") {
      assert.equal(options.body.ref, "refs/heads/playground-releases");
      refSha = options.body.sha;
      return { ref: options.body.ref, object: { sha: refSha } };
    }
    if (path === "/git/refs/heads/playground-releases" && options.method === "PATCH") {
      if (patchConflicts > 0) {
        patchConflicts -= 1;
        throw new Error("GitHub release operation returned HTTP 422.");
      }
      refSha = options.body.sha;
      return { object: { sha: refSha } };
    }
    throw new Error(`Unexpected call ${options.method || "GET"} ${path}`);
  };

  // Monkey-patch blob content tracking via wrapped github
  let pendingContent = "";
  const trackedGithub = async (path, options = {}) => {
    if (path === "/git/blobs" && options.method === "POST") {
      pendingContent = options.body.content;
    }
    const res = await github(path, options);
    if ((path === "/git/refs" && options.method === "POST") ||
        (path === "/git/refs/heads/playground-releases" && options.method === "PATCH")) {
      storedText = pendingContent;
    }
    return res;
  };

  // 1. First publication creates orphan branch (parents: [])
  const first = await updateReleaseManifest(trackedGithub, repository, makeEntry(1), workflow);
  assert.equal(first.updated, true);
  assert.deepEqual(commits[0].parents, []);
  assert.equal(first.manifest.active.key, `playground-${commit}-1`);
  assert.equal(first.manifest.previous, null);

  // 2. Identical manifest skips commit
  const same = await updateReleaseManifest(trackedGithub, repository, makeEntry(1), workflow);
  assert.equal(same.updated, false);

  // 3. Second publication retries HTTP 422 conflict and sets previous
  const second = await updateReleaseManifest(trackedGithub, repository, makeEntry(2), workflow);
  assert.equal(second.updated, true);
  assert.equal(second.manifest.active.key, `playground-${commit}-2`);
  assert.equal(second.manifest.previous.key, `playground-${commit}-1`);
});

test("prepareReleaseCatalogFile and attachToApplicationRelease handle first, subsequent, and immutable draft releases", async () => {
  const dir = await mkdtemp(join(tmpdir(), "playground-app-release-"));
  const zip = Buffer.from("app-release-zip");
  const descriptor = Buffer.from(JSON.stringify({
    version: 1, repository, commit, php: "8.4", extensions: ["intl"],
    prepared: { database: true, frontend: true }, archive: { bytes: zip.length, sha256: digest(zip) },
  }));
  const attestation = Buffer.from(JSON.stringify({ mediaType: "application/vnd.dev.sigstore.bundle.v0.3+json" }));
  await writeFile(join(dir, "workspace.zip"), zip);
  await writeFile(join(dir, "workspace.json"), descriptor);
  await writeFile(join(dir, "workspace.zip.sigstore.json"), attestation);
  await writeFile(join(dir, "audit-status.json"), JSON.stringify({ composer: 0, npm: 0 }));

  // 1. First release (no prior /releases/latest) creates initial catalog
  const firstCatalog = await prepareReleaseCatalogFile(async path => {
    if (path === "/releases/latest") return null;
    throw new Error(`Unexpected ${path}`);
  }, dir, "v1.0.0");
  assert.deepEqual(firstCatalog, { schemaVersion: 1, default: "v1.0.0", versions: ["v1.0.0"] });

  // 2. Subsequent release preserves previous versions, supports removal and non-default
  const secondCatalog = await prepareReleaseCatalogFile(
    async path => path === "/releases/latest"
      ? { assets: [{ id: 55, name: "playground-releases.json", state: "uploaded" }] }
      : null,
    dir,
    "v1.1.0",
    {
      setDefault: true,
      removeVersions: ["v0.9.0"],
      fetchAsset: async () => ({ schemaVersion: 1, default: "v1.0.0", versions: ["v1.0.0", "v0.9.0"] }),
    },
  );
  assert.deepEqual(secondCatalog, { schemaVersion: 1, default: "v1.1.0", versions: ["v1.1.0", "v1.0.0"] });
  assert.deepEqual(
    buildReleaseCatalog({ releaseTag: "v1.1.1-rc1", currentCatalog: secondCatalog, setDefault: false }),
    { schemaVersion: 1, default: "v1.1.0", versions: ["v1.1.1-rc1", "v1.1.0", "v1.0.0"] },
  );

  // 3. Attaching to draft release uploads all 4 assets and leaves draft=true by default
  const uploaded = [];
  let publishedPatched = false;
  const githubDraft = async (path, options = {}) => {
    if (path === "") return { full_name: repository, default_branch: "main", visibility: "public" };
    if (path === "/actions/runs/99") {
      return {
        id: 99, status: "completed", conclusion: "success", event: "release",
        head_branch: "v1.1.0", head_sha: commit,
        repository: { full_name: repository }, head_repository: { full_name: repository },
        referenced_workflows: [{ sha: playgroundCommit, path: `${tooling.repository}/.github/workflows/playground-prebuilt.yml@${playgroundCommit}` }],
      };
    }
    if (path === "/releases?per_page=100&page=1") {
      return [{ id: 700, tag_name: "v1.1.0", draft: true, immutable: false, assets: [] }];
    }
    if (path.startsWith("/releases/700/assets?name=")) {
      const name = decodeURIComponent(path.split("name=")[1]);
      uploaded.push(name);
      return { id: 800 + uploaded.length, name, state: "uploaded", size: options.body.length, digest: `sha256:${digest(options.body)}` };
    }
    if (path === "/releases/700" && options.method === "PATCH") {
      publishedPatched = true;
      return { id: 700, draft: false, immutable: true };
    }
    throw new Error(`Unexpected ${options.method || "GET"} ${path}`);
  };

  const attached = await attachToApplicationRelease(githubDraft, repository, "v1.1.0", {
    directory: dir, runId: "99", expectedSha: digest(zip), approvedSha: digest(zip),
  }, {
    approved: true,
    publicDistributionApproved: true,
    tooling,
    verifyOptions: { workflowFile: "playground-prebuilt.yml" },
    publishRelease: false,
  });
  assert.equal(attached.draft, true);
  assert.equal(publishedPatched, false);
  assert.deepEqual(uploaded, ["workspace.zip", "workspace.json", "playground-releases.json", "workspace.zip.sigstore.json"]);

  // 4. Refuses to modify an already-published immutable release
  await assert.rejects(
    attachToApplicationRelease(async (path, options = {}) => {
      if (path === "/releases?per_page=100&page=1") {
        return [{ id: 701, tag_name: "v1.1.0", draft: false, immutable: true, assets: [] }];
      }
      return githubDraft(path, options);
    }, repository, "v1.1.0", {
      directory: dir, runId: "99", expectedSha: digest(zip), approvedSha: digest(zip),
    }, {
      approved: true,
      publicDistributionApproved: true,
      tooling,
      verifyOptions: { workflowFile: "playground-prebuilt.yml" },
    }),
    /already published and immutable/,
  );
});
