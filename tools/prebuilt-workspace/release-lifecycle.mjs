import { createHash } from "node:crypto";
import { open, readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  isId, isRepository, MAX_ARCHIVE_BYTES, preparedDescriptor, readBoundedJson, RELEASE_KEY, RELEASE_PATH, SHA256,
} from "../../functions/_prebuilt_releases.mjs";

const MANAGED = "Playground managed workspace release v1\n";
const BOT = "github-actions[bot]";
const ZIP = "workspace.zip";
const DESCRIPTOR = "workspace.json";
const SOURCE_SHA = /^[a-f0-9]{40}$/;
const RUN_ID = /^[1-9][0-9]{0,15}$/;
const sha256 = value => createHash("sha256").update(value).digest("hex");
const tagFor = (source, run) => `playground-${source.commit}-${run}`;

function matchManagedRelease(release) {
  if (!isId(release.id) || release.draft || release.prerelease !== true || release.immutable !== true ||
      release.author?.login !== BOT || !RELEASE_KEY.test(release.tag_name) || !release.body?.startsWith(MANAGED)) return null;
  try {
    const marker = JSON.parse(release.body.slice(MANAGED.length));
    const source = preparedDescriptor(marker);
    const zip = release.assets.find(asset => asset.name === ZIP && asset.state === "uploaded");
    const descriptor = release.assets.find(asset => asset.name === DESCRIPTOR && asset.state === "uploaded");
    if (tagFor(source, marker.preparationRun) !== release.tag_name || !RUN_ID.test(marker.preparationRun) ||
        !SOURCE_SHA.test(marker.playgroundCommit) || !zip || !descriptor || release.assets.length !== 2 ||
        !isId(zip.id) || zip.size !== source.archive.bytes || zip.digest !== `sha256:${source.archive.sha256}` ||
        !isId(descriptor.size) || descriptor.size > 16_384 || !SHA256.test(descriptor.digest?.slice(7)) ||
        !descriptor.digest.startsWith("sha256:") || !Number.isFinite(Date.parse(release.published_at))) return null;
    return { key: release.tag_name, id: release.id, assetId: zip.id, source, bytes: zip.size + descriptor.size,
      published: release.published_at };
  } catch {
    return null;
  }
}

export function deploymentReferences(origin, value) {
  if (value?.version !== 1 || !Array.isArray(value.releases) || value.releases.length > 32) {
    throw new Error("Invalid deployed workspace registry.");
  }
  const items = new Map();
  for (const { key, releaseRepository, releaseId, assetId } of value.releases) {
    if (!RELEASE_KEY.test(key) || !isRepository(releaseRepository) || !isId(releaseId) || !isId(assetId) || items.has(key)) {
      throw new Error("Invalid deployed release reference.");
    }
    items.set(key, { key, releaseRepository: releaseRepository.toLowerCase(), releaseId, assetId });
  }
  const { active, previous } = value;
  if ((active !== null && !items.has(active)) ||
      (previous !== null && (!active || active === previous || !items.has(previous)))) {
    throw new Error("Invalid deployed active or rollback reference.");
  }
  return { origin, active, previous, releases: [...items.values()].sort((a, b) => a.key.localeCompare(b.key)) };
}

export function planRetention(releases, deployments, {
  repository, target = "", retain = 3, protectedKeys = [], referencesComplete = true,
}) {
  if (!isRepository(repository) || !Number.isInteger(retain) || retain < 0 || retain > 100 ||
      (target && !RELEASE_KEY.test(target)) || protectedKeys.some(key => !RELEASE_KEY.test(key))) {
    throw new Error("Invalid retention settings.");
  }
  const managed = releases.map(matchManagedRelease).filter(Boolean)
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || b.id - a.id);
  const byKey = new Map(managed.map(release => [release.key, release]));
  const protectedSet = new Set(protectedKeys);
  const active = new Set();
  const verifiedTargetOrigins = [];
  let referencesVerified = referencesComplete && deployments.length > 0;
  for (const deployment of deployments) {
    for (const reference of deployment.releases) {
      if (reference.releaseRepository !== repository.toLowerCase()) continue;
      protectedSet.add(reference.key);
      const release = byKey.get(reference.key);
      if (!release || release.id !== reference.releaseId || release.assetId !== reference.assetId) {
        referencesVerified = false;
        continue;
      }
      if (reference.key === deployment.active) {
        active.add(reference.key);
        // Skip cleanup if a previous deployment was not accounted for.
        if (!deployment.previous) referencesVerified = false;
        if (reference.key === target) verifiedTargetOrigins.push(deployment.origin);
      }
    }
  }
  const next = byKey.get(target);
  const scoped = next ? managed.filter(item =>
    item.source.repository.toLowerCase() === next.source.repository.toLowerCase()) : [];
  const retainSet = new Set(scoped.slice(0, retain).map(item => item.key));
  const eligible = retain && referencesVerified && verifiedTargetOrigins.length
    ? scoped.filter(item => !retainSet.has(item.key) && !protectedSet.has(item.key)) : [];
  const plan = {
    repository, target, retain, managed, active: [...active].sort(), protected: [...protectedSet].sort(),
    referenceFingerprint: sha256(JSON.stringify(deployments)),
    referencesVerified, verifiedTargetOrigins: verifiedTargetOrigins.sort(),
    skipped: !retain ? "Retention disabled." : !referencesVerified ? "Deployment references or rollback could not be verified."
      : !verifiedTargetOrigins.length ? "The candidate is not an active managed release." : null,
    eligible, reclaimBytes: eligible.reduce((sum, item) => sum + item.bytes, 0),
  };
  const id = sha256(JSON.stringify([repository, target, retain, plan.protected, deployments, eligible.map(item => item.id)]));
  return { id, ...plan };
}

export async function applyRetention(plan, confirmation, verifyDelivery, checkReferences, remove) {
  if (plan.skipped || plan.id !== confirmation) throw new Error("Review and approve a current, verified retention plan.");
  if (!plan.eligible.length) return;
  await verifyDelivery();
  for (const release of plan.eligible) {
    // A new inventory protects releases activated or pinned after the plan was printed.
    const current = await checkReferences();
    if (current.skipped || current.referenceFingerprint !== plan.referenceFingerprint ||
        JSON.stringify(current.active) !== JSON.stringify(plan.active) ||
        JSON.stringify(current.protected) !== JSON.stringify(plan.protected) ||
        !current.eligible.some(item => item.id === release.id && item.key === release.key)) {
      throw new Error("Release protection changed. Generate a new dry run before continuing.");
    }
    await remove(release.id);
  }
}

export function githubApi(repository, token, fetcher = fetch) {
  if (!isRepository(repository) || !token) throw new Error("A repository and a job-scoped GitHub token are required.");
  return async (path, options = {}) => {
    const upload = options.contentType !== undefined;
    const endpoint = new URL(`/repos/${repository}${path}`, upload ? "https://uploads.github.com" : "https://api.github.com");
    const response = await fetcher(endpoint, {
      method: options.method || "GET",
      redirect: "error",
      signal: AbortSignal.timeout(upload ? 120_000 : 15_000),
      headers: {
        Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "Laravel-Playground-release",
        "X-GitHub-Api-Version": "2026-03-10",
        ...(options.body ? { "Content-Type": options.contentType || "application/json" } : {}),
      },
      body: options.body && (upload ? options.body : JSON.stringify(options.body)),
    });
    if (response.status === 404 && options.allowMissing) return null;
    if (!response.ok) throw new Error(`GitHub release operation returned HTTP ${response.status}.`);
    return response.status === 204 ? null : response.json();
  };
}

export async function verifyPreparationRun(github, repository, runId, tooling) {
  if (!RUN_ID.test(runId)) throw new Error("Supply a numeric preparation run ID.");
  if (!isRepository(tooling?.repository) || !SOURCE_SHA.test(tooling.sha)) {
    throw new Error("An exact Playground tooling revision is required.");
  }
  const [repo, run] = await Promise.all([github(""), github(`/actions/runs/${runId}`)]);
  const caller = repository.toLowerCase();
  const reusable = `${tooling.repository.toLowerCase()}/.github/workflows/prebuilt-workspace.yml@${tooling.sha}`;
  if (repo.full_name?.toLowerCase() !== caller || run.repository?.full_name?.toLowerCase() !== caller ||
      run.id !== Number(runId) ||
      run.conclusion !== "success" || run.event !== "workflow_dispatch" ||
      run.head_branch !== repo.default_branch || run.head_repository?.full_name?.toLowerCase() !== caller ||
      !SOURCE_SHA.test(run.head_sha) || !run.referenced_workflows?.some(
        workflow => workflow.sha === tooling.sha && workflow.path?.toLowerCase() === reusable,
      )) {
    throw new Error("Expected a successful default-branch preparation run in the application repository using this pinned Playground workflow.");
  }
  return { commit: run.head_sha, visibility: repo.visibility };
}

async function readArtifact(directory, name, max) {
  const handle = await open(join(directory, name), "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > max) throw new Error(`Invalid ${name} artifact size.`);
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

export async function publishBundle(github, repository, artifact, {
  approved, publicDistributionApproved, tooling, checkImmutability = () => github("/immutable-releases"),
}) {
  const { expectedSha, approvedSha, directory, runId } = artifact;
  if (SHA256.test(expectedSha) === false || approvedSha !== expectedSha || approved !== true) {
    throw new Error("Publishing requires approval for the exact reviewed archive SHA-256.");
  }
  const { commit, visibility } = await verifyPreparationRun(github, repository, runId, tooling);
  if (visibility !== "private" && publicDistributionApproved !== true) {
    throw new Error("Non-private release distribution requires dependency and licensing approval.");
  }
  const repositoryState = await checkImmutability();
  if (repositoryState?.enabled !== true) throw new Error("Enable immutable releases before publishing bundles.");
  const metadata = await readArtifact(directory, DESCRIPTOR, 16_384);
  const source = preparedDescriptor(JSON.parse(metadata));
  if (source.repository.toLowerCase() !== repository.toLowerCase() || source.commit !== commit) {
    throw new Error("Preparation artifact must identify the application repository and exact source revision from the run.");
  }
  const zip = await readArtifact(directory, ZIP, MAX_ARCHIVE_BYTES);
  if (source.archive.sha256 !== expectedSha || zip.length !== source.archive.bytes || sha256(zip) !== expectedSha) {
    throw new Error("Preparation artifact differs from the reviewed bytes.");
  }
  const key = tagFor(source, runId);
  if ((await listReleases(github)).some(release => release.tag_name === key) ||
      await github(`/git/ref/tags/${key}`, { allowMissing: true })) {
    throw new Error("Release or tag already exists. Prepare a new run instead of overwriting it.");
  }
  const draft = await github("/releases", {
    method: "POST",
    body: { tag_name: key, name: `Playground workspace · ${source.repository} · ${source.commit.slice(0, 12)} · ${runId}`,
      target_commitish: commit, draft: true, prerelease: true, make_latest: "false",
      body: MANAGED + JSON.stringify({ ...source, preparationRun: runId, playgroundCommit: tooling.sha }) },
  });
  if (!isId(draft.id) || draft.draft !== true || draft.tag_name !== key) throw new Error("GitHub did not create the expected draft.");
  const upload = async (filename, data, contentType) => {
    const asset = await github(`/releases/${draft.id}/assets?name=${filename}`, { method: "POST", body: data, contentType });
    if (!isId(asset.id) || asset.state !== "uploaded" || asset.name !== filename || asset.size !== data.length ||
        asset.digest !== `sha256:${sha256(data)}`) throw new Error("GitHub did not confirm the uploaded artifact bytes.");
  };
  await upload(ZIP, zip, "application/zip");
  await upload(DESCRIPTOR, metadata, "application/json");
  const published = await github(`/releases/${draft.id}`, { method: "PATCH", body: { draft: false, make_latest: "false" } });
  const release = matchManagedRelease(published);
  if (!release || release.id !== draft.id || release.key !== key) throw new Error("GitHub did not confirm an immutable Playground release.");
  return { ...source, key, tag: key, filename: ZIP, releaseRepository: repository, releaseId: release.id, assetId: release.assetId };
}

function checkedOrigins(raw) {
  const values = JSON.parse(raw || "[]");
  if (!Array.isArray(values) || values.length > 16 || new Set(values).size !== values.length) throw new Error("Invalid deployment origin list.");
  return values.map(value => {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value) throw new Error("Use exact HTTPS deployment origins.");
    return value;
  });
}

async function readDeployments(origins) {
  const results = await Promise.allSettled(origins.map(async origin => {
    const response = await fetch(origin + RELEASE_PATH, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!response.ok || !response.headers.get("Content-Type")?.startsWith("application/json") ||
        !/(?:^|,\s*)no-store(?:,|$)/i.test(response.headers.get("Cache-Control") ?? "") ||
        Number(response.headers.get("Age")) !== 0) {
      throw new Error("Deployment reference inventory unavailable.");
    }
    return deploymentReferences(origin, await readBoundedJson(response, 32_768));
  }));
  return {
    deployments: results.flatMap(result => result.status === "fulfilled" ? [result.value] : []),
    referencesComplete: results.every(result => result.status === "fulfilled"),
  };
}

export async function verifyReleaseDelivery(plan, fetcher = fetch) {
  const active = plan.managed.find(release => release.key === plan.target);
  if (!active) throw new Error("No active managed release to verify.");
  const { bytes, sha256: checksum } = active.source.archive;
  for (const origin of plan.verifiedTargetOrigins) {
    const base = `${origin}${RELEASE_PATH}/${active.key}`;
    const signal = AbortSignal.timeout(75_000);
    const descriptor = await fetcher(base + "/workspace.json", { redirect: "error", cache: "no-store", signal });
    if (!descriptor.ok) throw new Error("Active workspace descriptor is unavailable.");
    const value = await readBoundedJson(descriptor, 16_384);
    const actual = preparedDescriptor(value);
    if (value.assetId !== active.assetId || value.releaseId !== active.id ||
        value.releaseRepository?.toLowerCase() !== plan.repository.toLowerCase() ||
        JSON.stringify(actual) !== JSON.stringify(active.source)) {
      throw new Error("Active workspace descriptor differs from the approved release.");
    }
    const response = await fetcher(base + "/workspace.zip", { redirect: "error", cache: "no-store", signal });
    if (!response.ok || !response.body) throw new Error("Active workspace delivery is unavailable.");
    const hash = createHash("sha256");
    let received = 0;
    for await (const chunk of response.body) {
      received += chunk.byteLength;
      if (received > bytes) throw new Error("Active workspace delivery exceeds its approved size.");
      hash.update(chunk);
    }
    if (received !== bytes || hash.digest("hex") !== checksum) throw new Error("Active workspace delivery failed integrity verification.");
  }
}

async function listReleases(github) {
  const result = [];
  for (let page = 1; page <= 20; page++) {
    const releases = await github(`/releases?per_page=100&page=${page}`);
    result.push(...releases);
    if (releases.length < 100) return result;
  }
  throw new Error("Cannot verify a complete release inventory.");
}

async function run() {
  const [command, fixture] = process.argv.slice(2);
  if (command === "fixture-plan") {
    const { releases, deployments, options } = JSON.parse(await readFile(fixture, "utf8"));
    console.log(JSON.stringify(planRetention(releases, deployments.map(value => deploymentReferences(value.origin, value)), options), null, 2));
    return;
  }
  const env = process.env;
  const repository = env.GITHUB_REPOSITORY;
  const github = githubApi(repository, env.GH_TOKEN);
  const tooling = { repository: env.TOOLING_REPOSITORY, sha: env.TOOLING_SHA };
  if (command === "verify-run") {
    await verifyPreparationRun(github, repository, env.ARTIFACT_RUN, tooling);
    return;
  }
  if (command === "publish") {
    const result = await publishBundle(github, repository, {
      directory: env.ARTIFACT_DIR, runId: env.ARTIFACT_RUN, expectedSha: env.EXPECTED_SHA, approvedSha: env.APPROVED_SHA,
    }, {
      approved: env.EXECUTE_RELEASE_CHANGE === "true",
      publicDistributionApproved: env.PUBLIC_DISTRIBUTION_APPROVED === "true",
      tooling,
      checkImmutability: () => githubApi(repository, env.GH_IMMUTABILITY_READ_TOKEN)("/immutable-releases"),
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command !== "plan" && command !== "cleanup") throw new Error("Choose plan, cleanup, or publish.");
  const origins = checkedOrigins(env.PLAYGROUND_DEPLOYMENT_ORIGINS);
  const protectedKeys = JSON.parse(env.PLAYGROUND_PROTECTED_RELEASES || "[]");
  if (!Array.isArray(protectedKeys)) throw new Error("Expected a list of explicitly protected release keys.");
  const options = { repository, target: env.ACTIVE_RELEASE ?? "", retain: Number(env.RETAIN ?? 3), protectedKeys };
  const readPlan = async () => {
    const [releases, state] = await Promise.all([listReleases(github), readDeployments(origins)]);
    return planRetention(releases, state.deployments, { ...options, referencesComplete: state.referencesComplete &&
      Boolean(env.PLAYGROUND_PROTECTED_RELEASES) });
  };
  const plan = await readPlan();
  console.log(JSON.stringify(plan, null, 2));
  if (command === "cleanup") {
    if (env.EXECUTE_RELEASE_CHANGE !== "true") throw new Error("Explicit approval is required for cleanup.");
    await applyRetention(plan, env.APPROVED_PLAN, () => verifyReleaseDelivery(plan), readPlan,
      id => github(`/releases/${id}`, { method: "DELETE" }));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
