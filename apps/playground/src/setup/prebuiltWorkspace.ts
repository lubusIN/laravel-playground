import { MAX_PROJECT_ARCHIVE_BYTES } from "./projectArchive";
import { getDeploymentConfigValidation, matchesTrustedPreviewRevision, type TrustedPreviewRevision } from "./deploymentConfig";

const RELEASE_PATH = "/__prebuilt_release__";
const RELEASE_KEY = /^playground-([a-f0-9]{40})-[1-9][0-9]{0,15}$/;
const RELEASE_TAG = /^[a-z0-9][a-z0-9._+-]{0,120}$/i;

function isValidReleaseKey(value: unknown): value is string {
  return typeof value === "string" && RELEASE_TAG.test(value) && !value.includes("..");
}

export function canActivatePreparedWorkspace(revision: TrustedPreviewRevision, location: URL): boolean {
  const deployment = getDeploymentConfigValidation();
  if (!deployment.valid) return false;
  const repoMatches = !!deployment.config.repository &&
    revision.owner.toLowerCase() === deployment.config.repository.owner.toLowerCase() &&
    revision.repo.toLowerCase() === deployment.config.repository.repo.toLowerCase();
  const pinnedReleaseTag = deployment.config.mode === "dedicated" &&
    import.meta.env.VITE_PLAYGROUND_PREBUILT_ACTIVATION === "true" &&
    isValidReleaseKey(deployment.config.ref) &&
    !/^[a-f0-9]{40}$/i.test(deployment.config.ref) &&
    repoMatches &&
    (!revision.releaseTag || revision.releaseTag === deployment.config.ref) &&
    (revision.commitSha === "" || /^[a-f0-9]{40}$/i.test(revision.commitSha));
  const trackingLatest = deployment.config.mode === "dedicated" &&
    deployment.config.releaseTracking === "latest" &&
    repoMatches &&
    (revision.commitSha === "" || /^[a-f0-9]{40}$/i.test(revision.commitSha));
  if (!trackingLatest && !pinnedReleaseTag && !/^[a-f0-9]{40}$/i.test(revision.commitSha)) return false;
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
  const dedicated = trackingLatest || pinnedReleaseTag || matchesTrustedPreviewRevision(deployment.config, revision);
  if (loopback && import.meta.env.DEV && import.meta.env.VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW === "true") {
    return (import.meta.env.VITE_PLAYGROUND_PREBUILT_ACTIVATION === "true" ||
      import.meta.env.VITE_PLAYGROUND_PREBUILT_EXPERIMENT === "true") &&
      (deployment.config.mode === "standard" || dedicated);
  }
  return import.meta.env.VITE_PLAYGROUND_PREBUILT_ACTIVATION === "true" && dedicated &&
    (deployment.config.trustedPreviewOrigin === location.origin ||
      (loopback && import.meta.env.VITE_PLAYGROUND_TRUSTED_LOCAL_PREVIEW === "true"));
}

async function fetchReleaseInventory(origin: string, signal: AbortSignal) {
  const options = { signal, cache: "no-store", redirect: "error" } as const;
  const inventory = await fetch(new URL(RELEASE_PATH, origin), options);
  if (inventory.status === 404) return null;
  if (!inventory.ok) {
    const detail = (await inventory.text().catch(() => "")).trim().slice(0, 200);
    throw new Error(detail
      ? `Approved release discovery failed (HTTP ${inventory.status}): ${detail}`
      : `Approved release discovery failed (HTTP ${inventory.status}).`);
  }
  if (!inventory.headers.get("content-type")?.includes("application/json")) {
    throw new Error("Approved release data is unavailable.");
  }
  const registry = await inventory.json();
  if (registry.version !== 1 || !Array.isArray(registry.releases)) return null;
  return registry;
}

async function fetchAndVerifyReleaseByKey(
  registry: any,
  key: string,
  revision: TrustedPreviewRevision,
  origin: string,
  signal: AbortSignal,
) {
  const options = { signal, cache: "no-store", redirect: "error" } as const;
  const expectedCommit = /^[a-f0-9]{40}$/i.test(revision.commitSha) ? revision.commitSha.toLowerCase() : null;
  const legacyKeyCommit = RELEASE_KEY.exec(key)?.[1];
  if (legacyKeyCommit && expectedCommit && legacyKeyCommit !== expectedCommit) return null;
  const approved = registry.releases.find((entry: any) => entry?.key === key);
  const hasRestAssetId = Number.isSafeInteger(approved?.assetId) && Number.isSafeInteger(approved?.releaseId);
  const hasManifestAssetId = typeof approved?.tag === "string" && /^[a-f0-9]{64}$/.test(approved?.attestationSha256 ?? "");
  if (!approved || typeof approved.releaseRepository !== "string" || (!hasRestAssetId && !hasManifestAssetId)) {
    throw new Error("The active release is missing its asset identity.");
  }
  const url = new URL(`${RELEASE_PATH}/${encodeURIComponent(key)}/workspace.json`, origin);
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`Approved release descriptor returned HTTP ${response.status}.`);
  const value = await response.json();
  const release = parsePreparedRelease(value);
  const restMatch = hasRestAssetId && value.releaseId === approved.releaseId && value.assetId === approved.assetId;
  const manifestMatch = hasManifestAssetId && value.tag === approved.tag && value.attestationSha256 === approved.attestationSha256;
  if (release.repository.toLowerCase() !== `${revision.owner}/${revision.repo}`.toLowerCase() ||
      (expectedCommit && release.commit !== expectedCommit) || value.key !== key ||
      value.releaseRepository !== approved.releaseRepository || (!restMatch && !manifestMatch)) {
    throw new Error("The prepared release does not match the approved application and asset.");
  }
  return { release, url, key };
}

export async function fetchActivePreparedRelease(revision: TrustedPreviewRevision, origin: string, signal: AbortSignal) {
  const registry = await fetchReleaseInventory(origin, signal);
  if (!registry) return null;
  const key = registry.active;
  if (!isValidReleaseKey(key)) return null;
  if (revision.releaseTag && key !== revision.releaseTag) return null;
  return fetchAndVerifyReleaseByKey(registry, key, revision, origin, signal);
}

/**
 * Resolves and verifies the exact release version for resetting an existing dedicated demo.
 * Never silently upgrades to a newer active release.
 */
export async function fetchPreparedReleaseForReset(
  revision: TrustedPreviewRevision,
  origin: string,
  signal: AbortSignal,
) {
  const registry = await fetchReleaseInventory(origin, signal);
  if (!registry) {
    throw new Error("Approved release inventory is unavailable.");
  }
  const targetKey = revision.verifiedReleaseKey || revision.releaseTag;
  const expectedCommit = /^[a-f0-9]{40}$/i.test(revision.commitSha) ? revision.commitSha.toLowerCase() : null;

  if (targetKey) {
    if (!isValidReleaseKey(targetKey)) {
      throw new Error("The current release identifier is invalid.");
    }
    const hasExactEntry = registry.releases.some((entry: any) => entry?.key === targetKey);
    if (!hasExactEntry) {
      throw new Error(`The original release (${targetKey}) is no longer available to restore.`);
    }
    const verified = await fetchAndVerifyReleaseByKey(registry, targetKey, revision, origin, signal);
    if (!verified) {
      throw new Error(`The original release (${targetKey}) did not match the current workspace version.`);
    }
    return verified;
  }

  if (!expectedCommit) {
    throw new Error("Cannot determine the exact application version to restore.");
  }

  const candidateKey =
    (isValidReleaseKey(registry.active) ? registry.active : null) ||
    (isValidReleaseKey(registry.previous) ? registry.previous : null);
  if (!candidateKey) {
    throw new Error("No matching release is available to restore.");
  }
  const verified = await fetchAndVerifyReleaseByKey(registry, candidateKey, revision, origin, signal);
  if (!verified || verified.release.commit !== expectedCommit) {
    throw new Error("The available release does not match the current demo version.");
  }
  return verified;
}

export interface PreparedWorkspace {
  version: 1;
  repository: string;
  commit: string;
  php: "8.3" | "8.4";
  extensions: string[];
  prepared: { database: true; frontend: true };
}

export interface PreparedRelease extends PreparedWorkspace {
  archive: { url: string; bytes: number; sha256: string };
}

export function parsePreparedRelease(value: any): PreparedRelease {
  if (!value || value.version !== 1 || typeof value.repository !== "string" ||
      !/^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i.test(value.repository) ||
      typeof value.commit !== "string" || !/^[a-f0-9]{40}$/.test(value.commit) ||
      !["8.3", "8.4"].includes(value.php) || !Array.isArray(value.extensions) ||
      value.extensions.length > 32 || !value.extensions.every((name: unknown) =>
        typeof name === "string" && /^[a-z0-9_-]{1,40}$/i.test(name)) ||
      value.prepared?.database !== true || value.prepared?.frontend !== true ||
      typeof value.archive?.url !== "string" || !Number.isInteger(value.archive.bytes) ||
      value.archive.bytes < 1 || value.archive.bytes > MAX_PROJECT_ARCHIVE_BYTES ||
      typeof value.archive.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.archive.sha256)) {
    throw new Error("Invalid experimental workspace descriptor.");
  }
  return value;
}

export async function downloadPreparedWorkspace(
  release: PreparedRelease, descriptorUrl: URL, signal: AbortSignal,
  progress: (bytes: number) => void,
): Promise<ArrayBuffer> {
  const source = new URL(release.archive.url, descriptorUrl);
  const approvedRoute = descriptorUrl.pathname.startsWith("/__prebuilt_release__/");
  if (approvedRoute && source.href !== new URL("./workspace.zip", descriptorUrl).href) {
    throw new Error("Archive URL does not match the approved bundle.");
  }
  const githubPath = `/${release.repository.toLowerCase()}/releases/download/`;
  if (source.username || source.password || source.hash || (source.origin !== descriptorUrl.origin &&
    !(source.origin === "https://github.com" && source.pathname.toLowerCase().startsWith(githubPath)))) {
    throw new Error("Archive URL is outside the permitted release location.");
  }
  const response = await fetch(source, {
    signal,
    credentials: approvedRoute ? "same-origin" : "omit",
    redirect: approvedRoute ? "error" : "follow",
  });
  if (!response.ok || !response.body) throw new Error(`Workspace download failed (HTTP ${response.status}).`);
  const finalUrl = new URL(response.url);
  if (finalUrl.origin !== source.origin && !(source.origin === "https://github.com" &&
      finalUrl.origin === "https://release-assets.githubusercontent.com")) {
    await response.body.cancel();
    throw new Error("Unexpected workspace download redirect.");
  }

  const header = response.headers.get("content-length");
  if (header && Number(header) !== release.archive.bytes) {
    await response.body.cancel();
    throw new Error("Workspace archive length does not match the descriptor.");
  }
  const bytes = new Uint8Array(release.archive.bytes);
  const reader = response.body.getReader();
  let received = 0;
  let finished = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        finished = true;
        break;
      }
      if (received + value.byteLength > bytes.byteLength) throw new Error("Workspace archive exceeds its declared size.");
      bytes.set(value, received);
      received += value.byteLength;
      progress(received);
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (received !== bytes.byteLength) throw new Error("Workspace archive is incomplete.");
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== release.archive.sha256) throw new Error("Workspace archive SHA-256 verification failed.");
  return bytes.buffer;
}

export function validatePreparedArchive(files: Record<string, Uint8Array>, expected: PreparedWorkspace): void {
  const text = new TextDecoder();
  const metadata = JSON.parse(text.decode(files["_playground/prebuilt.json"]));
  if (metadata.version !== expected.version || metadata.repository !== expected.repository ||
      metadata.commit !== expected.commit || metadata.php !== expected.php ||
      JSON.stringify(metadata.extensions) !== JSON.stringify(expected.extensions) ||
      metadata.prepared?.database !== true || metadata.prepared?.frontend !== true) {
    throw new Error("Workspace metadata does not match the reviewed release descriptor.");
  }
  for (const path of Object.keys(files)) {
    if (path.includes("\\") || path.split("/").includes(".") ||
        /^(\.env(?:$|[.](?!example$))|node_modules\/|\.composer\/|public\/hot$)/.test(path) ||
        /^(bootstrap\/cache|storage\/(?:logs|framework\/(?:sessions|views|cache|testing)))\/(?!\.gitignore$|$)/.test(path) ||
        /(^|\/)auth\.json$/i.test(path)) {
      throw new Error("Workspace archive contains runtime state or an unsupported path.");
    }
  }
  for (const path of ["artisan", "composer.json", "composer.lock", "vendor/autoload.php", "vendor/composer/installed.json",
    "package.json", "package-lock.json", "public/index.php", "database/database.sqlite"]) {
    if (!files[path]?.byteLength) throw new Error(`Missing prepared workspace file ${path}.`);
  }
  if (text.decode(files["database/database.sqlite"].subarray(0, 16)) !== "SQLite format 3\0") {
    throw new Error("The prepared database is not SQLite.");
  }

  const manifestBytes = files["public/build/manifest.json"] ?? files["public/build/.vite/manifest.json"];
  if (!manifestBytes) throw new Error("Missing prepared Vite manifest.");
  const manifest = JSON.parse(text.decode(manifestBytes));
  if (!manifest || typeof manifest !== "object" || !Object.values(manifest).length) throw new Error("Empty Vite manifest.");
  for (const entry of Object.values(manifest) as any[]) {
    if (!entry?.file || typeof entry.file !== "string") throw new Error("Invalid Vite manifest entry.");
    for (const asset of [entry.file, ...(entry.css ?? []), ...(entry.assets ?? [])]) {
      if (typeof asset !== "string" || !files[`public/build/${asset}`]?.byteLength) {
        throw new Error("The prepared Vite manifest references a missing asset.");
      }
    }
    for (const dependency of [...(entry.imports ?? []), ...(entry.dynamicImports ?? [])]) {
      if (typeof dependency !== "string" || !Object.hasOwn(manifest, dependency)) {
        throw new Error("The prepared Vite manifest references a missing entry.");
      }
    }
  }
}
