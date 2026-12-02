import { createHash } from "node:crypto";
import { open, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  ATTESTATION_ASSET_NAME, CATALOG_ASSET_NAME, CATALOG_SCHEMA_VERSION,
  DESCRIPTOR_ASSET_NAME, isId, isReleaseTag, isRepository, MANAGED_RELEASE_PREFIX,
  MANIFEST_BRANCH, MANIFEST_FILE, MANIFEST_VERSION, matchManagedRelease, MAX_ARCHIVE_BYTES,
  MAX_ATTESTATION_BYTES, MAX_CATALOG_BYTES, parseReleaseCatalog, parseReleaseManifest,
  preparedDescriptor, readBoundedJson, RELEASE_KEY, RELEASE_PATH, RUN_ID, SHA256,
  SOURCE_SHA, tagFor, ZIP_ASSET_NAME,
} from "../../functions/_prebuilt_releases.mjs";

const sha256 = value => createHash("sha256").update(value).digest("hex");

export function findReusableRelease(releases, { repository, commit, playgroundCommit }) {
  if (!isRepository(repository) || !SOURCE_SHA.test(commit) || !SOURCE_SHA.test(playgroundCommit)) {
    throw new Error("Repository, application commit, and Playground commit are required.");
  }
  const targetRepo = repository.toLowerCase();
  const targetCommit = commit.toLowerCase();
  const targetTooling = playgroundCommit.toLowerCase();
  const matched = releases
    .map(matchManagedRelease)
    .filter(item => item &&
      item.source.repository.toLowerCase() === targetRepo &&
      item.source.commit === targetCommit &&
      item.playgroundCommit === targetTooling)
    .sort((a, b) => Date.parse(b.published) - Date.parse(a.published) || b.id - a.id);
  const existing = matched[0];
  if (!existing) return null;
  return {
    ...existing.source,
    key: existing.key,
    tag: existing.key,
    filename: ZIP_ASSET_NAME,
    releaseRepository: repository,
    releaseId: existing.id,
    assetId: existing.assetId,
  };
}

export function deploymentReferences(origin, value) {
  if (value?.version !== 1 || !Array.isArray(value.releases) || value.releases.length > 32) {
    throw new Error("Invalid deployed workspace registry.");
  }
  const items = new Map();
  for (const { key, releaseRepository, releaseId, assetId, tag, attestationSha256 } of value.releases) {
    const hasIds = isId(releaseId) && isId(assetId);
    const hasAttestation = typeof tag === "string" && SHA256.test(attestationSha256 || "");
    if (!RELEASE_KEY.test(key) || !isRepository(releaseRepository) || (!hasIds && !hasAttestation) || items.has(key)) {
      throw new Error("Invalid deployed release reference.");
    }
    items.set(key, { key, releaseRepository: releaseRepository.toLowerCase(), releaseId, assetId, tag, attestationSha256 });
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

export async function verifyPreparationRun(github, repository, runId, tooling, options = {}) {
  const { sameRun = false, workflowFile = "prebuilt-workspace.yml", allowReleaseEvents = false } = options;
  if (!RUN_ID.test(runId)) throw new Error("Supply a numeric preparation run ID.");
  if (!isRepository(tooling?.repository) || !SOURCE_SHA.test(tooling.sha)) {
    throw new Error("An exact Playground tooling revision is required.");
  }
  const [repo, run] = await Promise.all([github(""), github(`/actions/runs/${runId}`)]);
  const caller = repository.toLowerCase();
  const reusable = `${tooling.repository.toLowerCase()}/.github/workflows/${workflowFile.toLowerCase()}@${tooling.sha}`;
  const validStatus = sameRun
    ? (run.status === "in_progress" && run.conclusion !== "failure" && run.conclusion !== "cancelled")
    : run.conclusion === "success";
  const validEvent = allowReleaseEvents
    ? ["workflow_dispatch", "release", "push"].includes(run.event)
    : run.event === "workflow_dispatch";
  const validBranch = run.event === "workflow_dispatch" ? run.head_branch === repo.default_branch : true;
  if (repo.full_name?.toLowerCase() !== caller || run.repository?.full_name?.toLowerCase() !== caller ||
      run.id !== Number(runId) ||
      !validStatus || !validEvent || !validBranch ||
      run.head_repository?.full_name?.toLowerCase() !== caller ||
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
  approved, publicDistributionApproved, tooling, verifyOptions, requireCleanAudit = false,
  requireAttestation = false,
  checkImmutability = () => github("/immutable-releases"),
}) {
  const { expectedSha, approvedSha, directory, runId } = artifact;
  if (SHA256.test(expectedSha) === false || approvedSha !== expectedSha || approved !== true) {
    throw new Error("Publishing requires approval for the exact reviewed archive SHA-256.");
  }
  if (requireCleanAudit) {
    let auditStatus;
    try {
      auditStatus = JSON.parse(await readArtifact(directory, "audit-status.json", 4_096));
    } catch {
      throw new Error("Automatic publication blocked: audit-status.json is missing or unreadable.");
    }
    if (auditStatus?.composer !== 0 || auditStatus?.npm !== 0) {
      throw new Error(
        `Automatic publication blocked: dependency security audits failed (composer=${auditStatus?.composer}, npm=${auditStatus?.npm}).`,
      );
    }
  }
  const { commit, visibility } = await verifyPreparationRun(github, repository, runId, tooling, {
    ...verifyOptions,
    allowReleaseEvents: true,
  });
  if (visibility !== "private" && publicDistributionApproved !== true) {
    throw new Error("Non-private release distribution requires dependency and licensing approval.");
  }
  const repositoryState = await checkImmutability();
  if (!repositoryState?.skippedPreflight && repositoryState?.enabled !== true) {
    throw new Error("Enable immutable releases before publishing bundles.");
  }
  const metadata = await readArtifact(directory, DESCRIPTOR_ASSET_NAME, 16_384);
  const source = preparedDescriptor(JSON.parse(metadata));
  if (source.repository.toLowerCase() !== repository.toLowerCase() || source.commit !== commit) {
    throw new Error("Preparation artifact must identify the application repository and exact source revision from the run.");
  }
  const zip = await readArtifact(directory, ZIP_ASSET_NAME, MAX_ARCHIVE_BYTES);
  if (source.archive.sha256 !== expectedSha || zip.length !== source.archive.bytes || sha256(zip) !== expectedSha) {
    throw new Error("Preparation artifact differs from the reviewed bytes.");
  }
  let attestation = null;
  let attestationBytes = null;
  try {
    attestationBytes = await readArtifact(directory, ATTESTATION_ASSET_NAME, MAX_ATTESTATION_BYTES);
    JSON.parse(attestationBytes.toString("utf8"));
    attestation = { asset: ATTESTATION_ASSET_NAME, sha256: sha256(attestationBytes), bytes: attestationBytes.length };
  } catch {
    if (requireAttestation) {
      throw new Error("Publishing requires a valid workspace.zip.sigstore.json provenance attestation.");
    }
    attestationBytes = null;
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
      body: MANAGED_RELEASE_PREFIX + JSON.stringify({ ...source, preparationRun: runId, playgroundCommit: tooling.sha }) },
  });
  if (!isId(draft.id) || draft.draft !== true || draft.tag_name !== key) throw new Error("GitHub did not create the expected draft.");
  const upload = async (filename, data, contentType) => {
    const asset = await github(`/releases/${draft.id}/assets?name=${filename}`, { method: "POST", body: data, contentType });
    if (!isId(asset.id) || asset.state !== "uploaded" || asset.name !== filename || asset.size !== data.length ||
        asset.digest !== `sha256:${sha256(data)}`) throw new Error("GitHub did not confirm the uploaded artifact bytes.");
  };
  await upload(ZIP_ASSET_NAME, zip, "application/zip");
  await upload(DESCRIPTOR_ASSET_NAME, metadata, "application/json");
  if (attestationBytes) {
    await upload(ATTESTATION_ASSET_NAME, attestationBytes, "application/json");
  }
  const published = await github(`/releases/${draft.id}`, { method: "PATCH", body: { draft: false, make_latest: "false" } });
  const release = matchManagedRelease(published);
  if (!release || release.id !== draft.id || release.key !== key) {
    if (published && !published.immutable) {
      await github(`/releases/${draft.id}`, { method: "DELETE" }).catch(() => {});
    }
    throw new Error("GitHub did not confirm an immutable Playground release.");
  }
  return {
    ...source,
    key,
    tag: key,
    filename: ZIP_ASSET_NAME,
    releaseRepository: repository,
    releaseId: release.id,
    assetId: release.assetId,
    preparationRun: runId,
    playgroundCommit: tooling.sha,
    publishedAt: release.published,
    attestation,
  };
}

export function buildReleaseManifest({ repository, entry, currentManifest, workflow }) {
  if (!entry?.attestation) throw new Error("Release manifest requires an attested release.");
  const nextActive = {
    key: entry.key,
    tag: entry.tag,
    commit: entry.commit,
    preparationRun: String(entry.preparationRun),
    playgroundCommit: entry.playgroundCommit,
    publishedAt: entry.publishedAt,
    descriptor: preparedDescriptor(entry),
    attestation: entry.attestation,
  };
  let nextPrevious = currentManifest?.previous ?? null;
  if (currentManifest?.active && currentManifest.active.key !== nextActive.key) {
    nextPrevious = currentManifest.active;
  } else if (nextPrevious?.key === nextActive.key) {
    nextPrevious = null;
  }
  return parseReleaseManifest({
    version: MANIFEST_VERSION,
    repository,
    active: nextActive,
    previous: nextPrevious,
    workflow,
  });
}

export async function updateReleaseManifest(github, repository, entry, workflow, maxRetries = 3) {
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    const existingRef = await github(`/git/ref/heads/${MANIFEST_BRANCH}`, { allowMissing: true });
    let currentManifest = null;
    let currentText = null;
    if (existingRef?.object?.sha) {
      const file = await github(`/contents/${MANIFEST_FILE}?ref=${MANIFEST_BRANCH}`, { allowMissing: true });
      if (file?.content) {
        currentText = Buffer.from(file.content, "base64").toString("utf8");
        try {
          currentManifest = parseReleaseManifest(currentText);
        } catch {
          currentManifest = null;
        }
      }
    }
    const nextManifest = buildReleaseManifest({ repository, entry, currentManifest, workflow });
    const nextText = JSON.stringify(nextManifest, null, 2) + "\n";
    if (currentText === nextText) {
      return { updated: false, manifest: nextManifest };
    }
    const blob = await github("/git/blobs", {
      method: "POST",
      body: { content: nextText, encoding: "utf-8" },
    });
    const tree = await github("/git/trees", {
      method: "POST",
      body: {
        tree: [{ path: MANIFEST_FILE, mode: "100644", type: "blob", sha: blob.sha }],
      },
    });
    const commit = await github("/git/commits", {
      method: "POST",
      body: {
        message: `chore(playground): publish ${entry.key}`,
        tree: tree.sha,
        parents: existingRef?.object?.sha ? [existingRef.object.sha] : [],
      },
    });
    try {
      if (existingRef?.object?.sha) {
        await github(`/git/refs/heads/${MANIFEST_BRANCH}`, {
          method: "PATCH",
          body: { sha: commit.sha, force: false },
        });
      } else {
        await github("/git/refs", {
          method: "POST",
          body: { ref: `refs/heads/${MANIFEST_BRANCH}`, sha: commit.sha },
        });
      }
      return { updated: true, manifest: nextManifest, commitSha: commit.sha };
    } catch (error) {
      const message = String(error?.message || "");
      if ((message.includes("HTTP 422") || message.includes("HTTP 409")) && attempt + 1 < maxRetries) {
        continue;
      }
      throw error;
    }
  }
  throw new Error("Could not update playground-releases manifest due to concurrent updates.");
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
    const idMatches = (value.assetId === active.assetId && value.releaseId === active.id) ||
      (value.tag === active.key && value.attestationSha256 === active.attestation?.sha256);
    if (!idMatches ||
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

export function buildReleaseCatalog({ releaseTag, currentCatalog = null, setDefault = true, removeVersions = [] }) {
  if (!isReleaseTag(releaseTag)) throw new Error("Invalid application release tag.");
  const removed = new Set((removeVersions || []).filter(Boolean));
  const previous = (currentCatalog?.versions || []).filter(tag => tag !== releaseTag && !removed.has(tag));
  const versions = [releaseTag, ...previous];
  const defaultVersion = setDefault || !currentCatalog?.default || !versions.includes(currentCatalog.default)
    ? releaseTag
    : currentCatalog.default;
  return parseReleaseCatalog({
    schemaVersion: CATALOG_SCHEMA_VERSION,
    default: defaultVersion,
    versions,
  });
}

export async function prepareReleaseCatalogFile(github, directory, releaseTag, {
  setDefault = true,
  removeVersions = [],
  fetchAsset = async assetId => {
    const res = await fetch(`https://api.github.com/repos/${github.repository}/releases/assets/${assetId}`, {
      headers: {
        Authorization: `Bearer ${github.token}`,
        Accept: "application/octet-stream",
        "User-Agent": "Laravel-Playground-release",
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Could not fetch previous catalog asset (HTTP ${res.status}).`);
    return readBoundedJson(res, MAX_CATALOG_BYTES);
  },
} = {}) {
  let currentCatalog = null;
  const latest = await github("/releases/latest", { allowMissing: true });
  const existingAsset = latest?.assets?.find(a => a.name === CATALOG_ASSET_NAME && a.state === "uploaded");
  if (existingAsset?.id) {
    try {
      currentCatalog = parseReleaseCatalog(await fetchAsset(existingAsset.id));
    } catch {
      currentCatalog = null;
    }
  }
  const catalog = buildReleaseCatalog({ releaseTag, currentCatalog, setDefault, removeVersions });
  await writeFile(join(directory, CATALOG_ASSET_NAME), JSON.stringify(catalog, null, 2) + "\n", "utf8");
  return catalog;
}

export async function attachToApplicationRelease(github, repository, releaseTag, artifact, {
  approved,
  publicDistributionApproved,
  tooling,
  verifyOptions,
  requireCleanAudit = true,
  publishRelease = false,
  draftReleaseId = null,
}) {
  if (!isReleaseTag(releaseTag)) throw new Error("A valid application release tag is required.");
  const { expectedSha, approvedSha, directory, runId } = artifact;
  if (SHA256.test(expectedSha) === false || approvedSha !== expectedSha || approved !== true) {
    throw new Error("Attaching release assets requires approval for the exact reviewed archive SHA-256.");
  }
  if (requireCleanAudit) {
    let auditStatus;
    try {
      auditStatus = JSON.parse(await readArtifact(directory, "audit-status.json", 4_096));
    } catch {
      throw new Error("Automatic publication blocked: audit-status.json is missing or unreadable.");
    }
    if (auditStatus?.composer !== 0 || auditStatus?.npm !== 0) {
      throw new Error(
        `Automatic publication blocked: dependency security audits failed (composer=${auditStatus?.composer}, npm=${auditStatus?.npm}).`,
      );
    }
  }
  const { commit, visibility } = await verifyPreparationRun(github, repository, runId, tooling, {
    ...verifyOptions,
    allowReleaseEvents: true,
  });
  if (visibility !== "private" && publicDistributionApproved !== true) {
    throw new Error("Non-private release distribution requires dependency and licensing approval.");
  }
  const metadata = await readArtifact(directory, DESCRIPTOR_ASSET_NAME, 16_384);
  const source = preparedDescriptor(JSON.parse(metadata));
  if (source.repository.toLowerCase() !== repository.toLowerCase() || source.commit !== commit) {
    throw new Error("Preparation artifact must identify the application repository and exact source revision from the run.");
  }
  const zip = await readArtifact(directory, ZIP_ASSET_NAME, MAX_ARCHIVE_BYTES);
  if (source.archive.sha256 !== expectedSha || zip.length !== source.archive.bytes || sha256(zip) !== expectedSha) {
    throw new Error("Preparation artifact differs from the reviewed bytes.");
  }
  const catalogBytes = await readArtifact(directory, CATALOG_ASSET_NAME, MAX_CATALOG_BYTES);
  const catalog = parseReleaseCatalog(catalogBytes.toString("utf8"));
  if (!catalog.versions.includes(releaseTag)) {
    throw new Error("Release catalog must include the current application release tag.");
  }
  const attestationBytes = await readArtifact(directory, ATTESTATION_ASSET_NAME, MAX_ATTESTATION_BYTES);
  JSON.parse(attestationBytes.toString("utf8"));

  let targetRelease = null;
  if (draftReleaseId && isId(Number(draftReleaseId))) {
    targetRelease = await github(`/releases/${Number(draftReleaseId)}`);
  } else {
    const releases = await listReleases(github);
    targetRelease = releases.find(r => r.tag_name === releaseTag) || null;
  }
  if (targetRelease && !targetRelease.draft && targetRelease.immutable) {
    throw new Error(`Release ${releaseTag} is already published and immutable; attach Playground assets to a draft release.`);
  }
  if (!targetRelease) {
    targetRelease = await github("/releases", {
      method: "POST",
      body: {
        tag_name: releaseTag,
        name: releaseTag,
        target_commitish: commit,
        draft: true,
        prerelease: false,
      },
    });
  }
  if (!isId(targetRelease?.id)) throw new Error("GitHub did not provide a valid target release.");

  const assetNames = new Set([ZIP_ASSET_NAME, DESCRIPTOR_ASSET_NAME, CATALOG_ASSET_NAME, ATTESTATION_ASSET_NAME]);
  for (const existing of targetRelease.assets || []) {
    if (assetNames.has(existing.name) && isId(existing.id)) {
      await github(`/releases/assets/${existing.id}`, { method: "DELETE" });
    }
  }

  const upload = async (filename, data, contentType) => {
    const asset = await github(`/releases/${targetRelease.id}/assets?name=${encodeURIComponent(filename)}`, {
      method: "POST",
      body: data,
      contentType,
    });
    if (!isId(asset.id) || asset.state !== "uploaded" || asset.name !== filename || asset.size !== data.length ||
        asset.digest !== `sha256:${sha256(data)}`) {
      throw new Error(`GitHub did not confirm the uploaded ${filename} bytes.`);
    }
  };
  await upload(ZIP_ASSET_NAME, zip, "application/zip");
  await upload(DESCRIPTOR_ASSET_NAME, metadata, "application/json");
  await upload(CATALOG_ASSET_NAME, catalogBytes, "application/json");
  await upload(ATTESTATION_ASSET_NAME, attestationBytes, "application/json");

  let finalRelease = targetRelease;
  if (publishRelease && targetRelease.draft) {
    finalRelease = await github(`/releases/${targetRelease.id}`, {
      method: "PATCH",
      body: { draft: false },
    });
  }
  return {
    ...source,
    key: releaseTag,
    tag: releaseTag,
    releaseId: finalRelease.id,
    draft: Boolean(finalRelease.draft),
    immutable: Boolean(finalRelease.immutable),
    catalog,
    attestation: {
      asset: ATTESTATION_ASSET_NAME,
      sha256: sha256(attestationBytes),
      bytes: attestationBytes.length,
    },
  };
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
  const sameRun = env.SAME_RUN === "true";
  const verifyOptions = sameRun ? { sameRun: true, workflowFile: env.WORKFLOW_FILE || "playground-prebuilt.yml" } : undefined;
  if (command === "find-reusable") {
    const existing = findReusableRelease(await listReleases(github), {
      repository, commit: env.APP_COMMIT || "", playgroundCommit: tooling.sha || "",
    });
    console.log(JSON.stringify(existing));
    return;
  }
  if (command === "verify-run") {
    await verifyPreparationRun(github, repository, env.ARTIFACT_RUN, tooling, verifyOptions);
    return;
  }
  if (command === "publish") {
    const checkImmutability = async () => {
      if (env.GH_IMMUTABILITY_READ_TOKEN) {
        return githubApi(repository, env.GH_IMMUTABILITY_READ_TOKEN)("/immutable-releases");
      }
      if (!sameRun) {
        return githubApi(repository, env.GH_IMMUTABILITY_READ_TOKEN)("/immutable-releases");
      }
      try {
        return await github("/immutable-releases");
      } catch (error) {
        if (String(error?.message).includes("HTTP 403")) return { skippedPreflight: true };
        throw error;
      }
    };
    const result = await publishBundle(github, repository, {
      directory: env.ARTIFACT_DIR, runId: env.ARTIFACT_RUN, expectedSha: env.EXPECTED_SHA, approvedSha: env.APPROVED_SHA,
    }, {
      approved: env.EXECUTE_RELEASE_CHANGE === "true",
      publicDistributionApproved: env.PUBLIC_DISTRIBUTION_APPROVED === "true",
      tooling,
      verifyOptions,
      requireCleanAudit: sameRun || env.REQUIRE_CLEAN_AUDIT === "true",
      requireAttestation: env.REQUIRE_ATTESTATION === "true",
      checkImmutability,
    });
    if (env.UPDATE_MANIFEST === "true") {
      const manifestResult = await updateReleaseManifest(github, repository, result, {
        repository: tooling.repository,
        file: env.WORKFLOW_FILE || "playground-prebuilt.yml",
        commit: tooling.sha,
      });
      result.manifestUpdated = manifestResult.updated;
      result.manifestCommit = manifestResult.commitSha || null;
    }
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command === "prepare-catalog") {
    github.repository = repository;
    github.token = env.GH_TOKEN;
    const removeVersions = env.REMOVE_VERSIONS
      ? (env.REMOVE_VERSIONS.trim().startsWith("[")
        ? JSON.parse(env.REMOVE_VERSIONS)
        : env.REMOVE_VERSIONS.split(",").map(s => s.trim()).filter(Boolean))
      : [];
    const catalog = await prepareReleaseCatalogFile(github, env.ARTIFACT_DIR, env.RELEASE_TAG || "", {
      setDefault: env.SET_DEFAULT !== "false",
      removeVersions,
    });
    console.log(JSON.stringify(catalog, null, 2));
    return;
  }
  if (command === "attach-release") {
    const result = await attachToApplicationRelease(github, repository, env.RELEASE_TAG || "", {
      directory: env.ARTIFACT_DIR,
      runId: env.ARTIFACT_RUN,
      expectedSha: env.EXPECTED_SHA,
      approvedSha: env.APPROVED_SHA,
    }, {
      approved: env.EXECUTE_RELEASE_CHANGE === "true",
      publicDistributionApproved: env.PUBLIC_DISTRIBUTION_APPROVED === "true",
      tooling,
      verifyOptions,
      requireCleanAudit: sameRun || env.REQUIRE_CLEAN_AUDIT === "true",
      publishRelease: env.PUBLISH_RELEASE === "true",
      draftReleaseId: env.DRAFT_RELEASE_ID || null,
    });
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  if (command !== "plan" && command !== "cleanup") throw new Error("Choose plan, cleanup, or publish.");
  const origins = checkedOrigins(env.PLAYGROUND_DEPLOYMENT_ORIGINS);
  const protectedKeys = JSON.parse(env.PLAYGROUND_PROTECTED_RELEASES || "[]");
  if (!Array.isArray(protectedKeys)) throw new Error("Expected a list of explicitly protected release keys.");
  const manifestFile = await github(`/contents/${MANIFEST_FILE}?ref=${MANIFEST_BRANCH}`, { allowMissing: true });
  if (manifestFile?.content) {
    try {
      const manifest = parseReleaseManifest(Buffer.from(manifestFile.content, "base64").toString("utf8"));
      if (manifest.active?.key) protectedKeys.push(manifest.active.key);
      if (manifest.previous?.key) protectedKeys.push(manifest.previous.key);
    } catch {
      // Ignore invalid manifest when planning retention.
    }
  }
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
