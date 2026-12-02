export const RELEASE_PATH = "/__prebuilt_release__";
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
export const RELEASE_KEY = /^playground-([a-f0-9]{40})-([1-9][0-9]{0,15})$/;
export const REPOSITORY = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
export const SHA256 = /^[a-f0-9]{64}$/;
export const SOURCE_SHA = /^[a-f0-9]{40}$/;
export const RUN_ID = /^[1-9][0-9]{0,15}$/;
export const MANAGED_RELEASE_PREFIX = "Playground managed workspace release v1\n";
export const MANAGED_BOT = "github-actions[bot]";
export const ZIP_ASSET_NAME = "workspace.zip";
export const DESCRIPTOR_ASSET_NAME = "workspace.json";
export const ATTESTATION_ASSET_NAME = "workspace.zip.sigstore.json";
export const CATALOG_ASSET_NAME = "playground-releases.json";
export const CATALOG_SCHEMA_VERSION = 1;
export const RELEASE_TAG = /^[a-z0-9][a-z0-9._+-]{0,120}$/i;
export const MANIFEST_BRANCH = "playground-releases";
export const MANIFEST_FILE = "latest.json";
export const MANIFEST_VERSION = 1;
export const MAX_ATTESTATION_BYTES = 256 * 1024;
export const MAX_CATALOG_BYTES = 64 * 1024;
export const MAX_MANIFEST_BYTES = 64 * 1024;
export const DEFAULT_TOOLING_REPOSITORY = "lubusIN/laravel-playground";
export const TRUSTED_PREBUILT_WORKFLOWS = ["playground-prebuilt.yml", "prebuilt-workspace.yml"];
export const isId = value => Number.isSafeInteger(value) && value > 0;
export const tagFor = (source, run) => `playground-${source.commit}-${run}`;

export function isRepository(value) {
  return typeof value === "string" && REPOSITORY.test(value) && !/\/\.{1,2}$/.test(value);
}

export function preparedDescriptor(value) {
  if (value?.version !== 1 || !isRepository(value.repository) || !/^[a-f0-9]{40}$/.test(value.commit) ||
      typeof value.commit !== "string" ||
      !["8.3", "8.4"].includes(value.php) || !Array.isArray(value.extensions) || value.extensions.length > 32 ||
      value.extensions.some(name => typeof name !== "string" || !/^[a-z0-9_-]{1,40}$/i.test(name)) ||
      value.prepared?.database !== true || value.prepared?.frontend !== true ||
      !isId(value.archive?.bytes) || value.archive.bytes > MAX_ARCHIVE_BYTES ||
      typeof value.archive.sha256 !== "string" || !SHA256.test(value.archive.sha256)) {
    throw new Error("Invalid workspace descriptor.");
  }
  const { version, repository, commit, php, extensions, prepared, archive } = value;
  return { version, repository, commit, php, extensions, prepared: { database: prepared.database, frontend: prepared.frontend },
    archive: { bytes: archive.bytes, sha256: archive.sha256 } };
}

export function releaseEntry(value) {
  const descriptor = preparedDescriptor(value);
  const { key, releaseRepository, releaseId, assetId, tag, filename } = value;
  if (typeof key !== "string" || RELEASE_KEY.exec(key)?.[1] !== descriptor.commit ||
      !isRepository(releaseRepository) || !isId(releaseId) || !isId(assetId) ||
      typeof tag !== "string" || !/^[a-z0-9][a-z0-9._-]{0,120}$/i.test(tag) ||
      typeof filename !== "string" || !/^[a-z0-9][a-z0-9._-]{0,120}\.zip$/i.test(filename)) {
    throw new Error("Invalid approved release asset.");
  }
  return { ...descriptor, key, releaseRepository, releaseId, assetId, tag, filename };
}

export function readReleaseRegistry(raw) {
  if (typeof raw !== "string" || raw.length > 32_768) throw new Error("Release registry unavailable.");
  const input = JSON.parse(raw);
  if (input?.version !== 1 || !Array.isArray(input.releases) || input.releases.length > 32) {
    throw new Error("Invalid release registry.");
  }
  const releases = new Map();
  for (const candidate of input.releases) {
    const release = releaseEntry(candidate);
    if (releases.has(release.key)) throw new Error("Duplicate release key.");
    releases.set(release.key, release);
  }
  const { active, previous } = input;
  if ((active !== null && !releases.has(active)) ||
      (previous !== null && (!active || previous === active || !releases.has(previous)))) {
    throw new Error("Invalid active or rollback reference.");
  }
  return { active, previous, releases };
}

export function releaseAssetPath(release) {
  return `/repos/${release.releaseRepository}/releases/assets/${release.assetId}`;
}

export function releaseBrowserUrl(release) {
  return `https://github.com/${release.releaseRepository}/releases/download/${release.tag}/${release.filename}`;
}

export function matchesAsset(asset, release) {
  return asset?.id === release.assetId && asset.state === "uploaded" && asset.name === release.filename &&
    asset.size === release.archive.bytes && asset.digest === `sha256:${release.archive.sha256}` &&
    asset.browser_download_url === releaseBrowserUrl(release);
}

export async function readBoundedJson(response, maximumBytes) {
  if (!response.body) throw new Error("JSON response is missing.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let result = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(result + decoder.decode());
      bytes += value.byteLength;
      if (bytes > maximumBytes) throw new Error("JSON response exceeded its size limit.");
      result += decoder.decode(value, { stream: true });
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export function matchManagedRelease(release) {
  if (!isId(release?.id) || release.draft || release.prerelease !== true || release.immutable !== true ||
      release.author?.login !== MANAGED_BOT || !RELEASE_KEY.test(release.tag_name) ||
      !release.body?.startsWith(MANAGED_RELEASE_PREFIX)) return null;
  try {
    const marker = JSON.parse(release.body.slice(MANAGED_RELEASE_PREFIX.length));
    const source = preparedDescriptor(marker);
    const zip = release.assets?.find(asset => asset.name === ZIP_ASSET_NAME && asset.state === "uploaded");
    const descriptor = release.assets?.find(asset => asset.name === DESCRIPTOR_ASSET_NAME && asset.state === "uploaded");
    const attestation = release.assets?.find(asset => asset.name === ATTESTATION_ASSET_NAME && asset.state === "uploaded");
    const expectedAssetCount = attestation ? 3 : 2;
    if (tagFor(source, marker.preparationRun) !== release.tag_name || !RUN_ID.test(marker.preparationRun) ||
        !SOURCE_SHA.test(marker.playgroundCommit) || !zip || !descriptor || release.assets.length !== expectedAssetCount ||
        !isId(zip.id) || zip.size !== source.archive.bytes || zip.digest !== `sha256:${source.archive.sha256}` ||
        !isId(descriptor.size) || descriptor.size > 16_384 || !SHA256.test(descriptor.digest?.slice(7)) ||
        !descriptor.digest.startsWith("sha256:") || !Number.isFinite(Date.parse(release.published_at)) ||
        (attestation && (!isId(attestation.size) || attestation.size > MAX_ATTESTATION_BYTES ||
          !attestation.digest?.startsWith("sha256:") || !SHA256.test(attestation.digest?.slice(7))))) return null;
    return {
      key: release.tag_name, id: release.id, assetId: zip.id, source,
      preparationRun: marker.preparationRun, playgroundCommit: marker.playgroundCommit,
      bytes: zip.size + descriptor.size + (attestation?.size || 0), published: release.published_at,
      attestation: attestation ? { asset: ATTESTATION_ASSET_NAME, sha256: attestation.digest.slice(7), bytes: attestation.size } : null,
    };
  } catch {
    return null;
  }
}

export function isTrustedRunProvenance(repoMeta, run, { repository, commit, preparationRun, playgroundCommit, toolingRepository }) {
  if (!repoMeta || !run || !isRepository(repository) || !isRepository(toolingRepository) ||
      !SOURCE_SHA.test(commit) || !RUN_ID.test(preparationRun) || !SOURCE_SHA.test(playgroundCommit)) {
    return false;
  }
  const caller = repository.toLowerCase();
  const tooling = toolingRepository.toLowerCase();
  return repoMeta.full_name?.toLowerCase() === caller &&
    run.repository?.full_name?.toLowerCase() === caller &&
    run.head_repository?.full_name?.toLowerCase() === caller &&
    run.id === Number(preparationRun) &&
    run.event === "workflow_dispatch" &&
    run.head_branch === repoMeta.default_branch &&
    run.head_sha?.toLowerCase() === commit.toLowerCase() &&
    run.conclusion === "success" &&
    Array.isArray(run.referenced_workflows) &&
    run.referenced_workflows.some(workflow =>
      workflow?.sha === playgroundCommit &&
      TRUSTED_PREBUILT_WORKFLOWS.some(
        file => workflow?.path?.toLowerCase() === `${tooling}/.github/workflows/${file}@${playgroundCommit}`,
      ),
    );
}

export function isReleaseTag(value) {
  return typeof value === "string" && RELEASE_TAG.test(value) && !value.includes("..");
}

export function catalogLatestBrowserUrl(repository) {
  if (!isRepository(repository)) throw new Error("Invalid catalog repository.");
  return `https://github.com/${repository}/releases/latest/download/${CATALOG_ASSET_NAME}`;
}

export function releaseAssetBrowserUrl(repository, tag, filename) {
  if (!isRepository(repository) || !isReleaseTag(tag)) {
    throw new Error("Invalid release asset coordinates.");
  }
  const allowed = [ZIP_ASSET_NAME, DESCRIPTOR_ASSET_NAME, ATTESTATION_ASSET_NAME, CATALOG_ASSET_NAME];
  if (!allowed.includes(filename)) throw new Error("Unsupported release asset filename.");
  return `https://github.com/${repository}/releases/download/${encodeURIComponent(tag)}/${filename}`;
}

export function parseReleaseCatalog(rawOrObject) {
  let input = rawOrObject;
  if (typeof rawOrObject === "string") {
    if (rawOrObject.length > MAX_CATALOG_BYTES) throw new Error("Release catalog too large.");
    input = JSON.parse(rawOrObject);
  }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      input.schemaVersion !== CATALOG_SCHEMA_VERSION ||
      !Array.isArray(input.versions) || input.versions.length === 0 || input.versions.length > 100) {
    throw new Error("Invalid release catalog.");
  }
  const seen = new Set();
  const versions = [];
  for (const tag of input.versions) {
    if (!isReleaseTag(tag) || seen.has(tag)) throw new Error("Invalid release catalog version.");
    seen.add(tag);
    versions.push(tag);
  }
  if (!isReleaseTag(input.default) || !seen.has(input.default)) {
    throw new Error("Invalid release catalog default version.");
  }
  return {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    default: input.default,
    versions,
  };
}

export function manifestRawUrl(repository) {
  if (!isRepository(repository)) throw new Error("Invalid manifest repository.");
  return `https://raw.githubusercontent.com/${repository}/${MANIFEST_BRANCH}/${MANIFEST_FILE}`;
}

export function parseReleaseManifestEntry(value, expectedRepository) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid release manifest entry.");
  }
  const source = preparedDescriptor(value.descriptor);
  if (source.repository.toLowerCase() !== expectedRepository.toLowerCase()) {
    throw new Error("Manifest entry repository mismatch.");
  }
  const match = RELEASE_KEY.exec(value.key);
  if (!match || value.tag !== value.key || match[1] !== source.commit ||
      value.commit !== source.commit || value.preparationRun !== match[2] ||
      !SOURCE_SHA.test(value.playgroundCommit || "") ||
      !Number.isFinite(Date.parse(value.publishedAt || ""))) {
    throw new Error("Invalid release manifest entry identity.");
  }
  const attestation = value.attestation;
  if (!attestation || attestation.asset !== ATTESTATION_ASSET_NAME ||
      !SHA256.test(attestation.sha256 || "") ||
      !isId(attestation.bytes) || attestation.bytes > MAX_ATTESTATION_BYTES) {
    throw new Error("Invalid release manifest attestation metadata.");
  }
  return {
    key: value.key,
    tag: value.tag,
    commit: value.commit,
    preparationRun: value.preparationRun,
    playgroundCommit: value.playgroundCommit,
    publishedAt: value.publishedAt,
    descriptor: source,
    attestation: {
      asset: ATTESTATION_ASSET_NAME,
      sha256: attestation.sha256,
      bytes: attestation.bytes,
    },
  };
}

export function parseReleaseManifest(rawOrObject) {
  let input = rawOrObject;
  if (typeof rawOrObject === "string") {
    if (rawOrObject.length > MAX_MANIFEST_BYTES) throw new Error("Release manifest too large.");
    input = JSON.parse(rawOrObject);
  }
  if (!input || typeof input !== "object" || Array.isArray(input) ||
      input.version !== MANIFEST_VERSION || !isRepository(input.repository)) {
    throw new Error("Invalid release manifest.");
  }
  const active = parseReleaseManifestEntry(input.active, input.repository);
  const previous = input.previous === null || input.previous === undefined
    ? null
    : parseReleaseManifestEntry(input.previous, input.repository);
  const wf = input.workflow;
  if (!wf || !isRepository(wf.repository) ||
      !TRUSTED_PREBUILT_WORKFLOWS.includes(wf.file) ||
      !SOURCE_SHA.test(wf.commit || "")) {
    throw new Error("Invalid release manifest workflow identity.");
  }
  return {
    version: MANIFEST_VERSION,
    repository: input.repository,
    active,
    previous,
    workflow: {
      repository: wf.repository,
      file: wf.file,
      commit: wf.commit,
    },
  };
}
