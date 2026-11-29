export const RELEASE_PATH = "/__prebuilt_release__";
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
export const RELEASE_KEY = /^playground-([a-f0-9]{40})-([1-9][0-9]{0,15})$/;
export const REPOSITORY = /^[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]{1,100}$/i;
export const SHA256 = /^[a-f0-9]{64}$/;
export const isId = value => Number.isSafeInteger(value) && value > 0;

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
