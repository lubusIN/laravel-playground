import { MAX_PROJECT_ARCHIVE_BYTES, unpackProjectArchive } from "./projectArchive";
import type { PlaygroundApi } from "../php/client";
import {
  generateGitHubProjectId,
  findMatchingSavedGitHubProject,
  generateProjectSnapshotName,
  type ProjectId,
  type ProjectRecord,
} from "../ui/projects/projectService";
import { discoverPlaygroundConfigFromZip } from "./playgroundConfig";
import {
  assertRepositoryAllowedInDeployment,
  getDeploymentConfig,
  resolveDeploymentLauncherParams,
  type DeploymentConfig,
} from "./deploymentConfig";
import type { ProjectAnalysis } from "./types";

export interface GitHubLauncherParams {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
  view?: "preview" | "editor" | "split";
}

export interface GitHubRepoResolution {
  owner: string;
  repo: string;
  ref: string;
  commitSha: string;
  defaultBranch: string;
  description?: string;
  verifiedReleaseKey?: string;
}

export interface LaravelPlaygroundConfig {
  php?: "8.3" | "8.4";
  entryRoute?: string;
  defaultPath?: string;
  env?: Record<string, string>;
  database?: {
    type?: "sqlite";
    migrate?: boolean;
    seed?: boolean;
    seeder?: string;
  };
  assets?: {
    install?: boolean;
    build?: boolean;
  };
}

/**
 * Validates and parses GitHub repository launcher query parameters.
 * Format: ?repo=owner/repository[&ref=branch-or-tag-or-commit][&path=/preview-path]
 */
export function parseGitHubLauncherUrl(searchOrUrl: string): GitHubLauncherParams | null {
  try {
    let search = searchOrUrl.trim();
    if (search.includes("?")) {
      search = search.slice(search.indexOf("?"));
    }
    const params = new URLSearchParams(search);
    const repoParam = params.get("repo");
    if (!repoParam) return null;

    // Clean and split owner/repo
    const trimmedRepo = repoParam.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
    const parts = trimmedRepo.split("/");
    if (parts.length !== 2) return null;

    const owner = parts[0].trim();
    const repo = parts[1].trim();

    // Validate owner & repo names: standard GitHub naming rules
    const nameRegex = /^[a-zA-Z0-9_.-]+$/;
    if (!nameRegex.test(owner) || !nameRegex.test(repo)) {
      return null;
    }

    const refParam = params.get("ref");
    let ref: string | undefined = undefined;
    if (refParam) {
      const trimmedRef = refParam.trim();
      // Sanitize ref: alphanumeric, underscore, dot, slash, hyphen, no directory traversal
      if (/^[a-zA-Z0-9_./-]+$/.test(trimmedRef) && !trimmedRef.includes("..")) {
        ref = trimmedRef;
      }
    }

    const pathParam = params.get("path");
    let path: string | undefined = undefined;
    if (pathParam) {
      const trimmedPath = pathParam.trim();
      // Ensure path starts with / and contains no dangerous schemes
      if (!/^(javascript|data|vbscript):/i.test(trimmedPath)) {
        path = trimmedPath.startsWith("/") ? trimmedPath : `/${trimmedPath}`;
      }
    }

    const viewParam = params.get("view")?.trim().toLowerCase();
    let view: "preview" | "editor" | "split" | undefined = undefined;
    if (viewParam === "preview" || viewParam === "editor" || viewParam === "split") {
      view = viewParam;
    }

    return { owner, repo, ref, path, view };
  } catch {
    return null;
  }
}

/**
 * Resolves effective GitHub launcher parameters while enforcing deployment restrictions.
 * In dedicated mode, URL parameters cannot override the configured repository or ref.
 */
export function resolveEffectiveLauncherParams(
  searchOrUrl: string,
  deploymentConfig: DeploymentConfig = getDeploymentConfig()
): GitHubLauncherParams | null {
  return resolveDeploymentLauncherParams(searchOrUrl, parseGitHubLauncherUrl, deploymentConfig);
}

/**
 * Resolves repository metadata and commits from the public GitHub API.
 * Uses direct fetch with automatic fallback to Playground's restricted proxy.
 */
export async function resolveGitHubRepoAndCommit(
  owner: string,
  repo: string,
  requestedRef?: string,
  proxyBase = "/__composer_proxy__",
  deploymentConfig: DeploymentConfig = getDeploymentConfig()
): Promise<GitHubRepoResolution> {
  assertRepositoryAllowedInDeployment(owner, repo, deploymentConfig);
  const repoApiUrl = `https://api.github.com/repos/${owner}/${repo}`;

  async function fetchWithProxyFallback(url: string, headers: Record<string, string> = {}): Promise<Response> {
    try {
      const directRes = await fetch(url, {
        headers: {
          Accept: "application/vnd.github.v3+json",
          ...headers,
        },
      });
      // If direct response succeeded or is 404, return directly
      if (directRes.status === 200 || directRes.status === 404) {
        return directRes;
      }
    } catch {
      // Fall through to proxy on network or CORS failure
    }

    const proxiedUrl = `${proxyBase}?url=${encodeURIComponent(url)}`;
    return await fetch(proxiedUrl, {
      headers: {
        Accept: "application/vnd.github.v3+json",
        ...headers,
      },
    });
  }

  // 1. Fetch Repository Info
  const repoRes = await fetchWithProxyFallback(repoApiUrl);
  if (repoRes.status === 404) {
    throw new Error(
      `Repository "${owner}/${repo}" was not found or is private. Only public GitHub repositories are supported.`
    );
  }
  if (!repoRes.ok) {
    throw new Error(
      `Failed to resolve GitHub repository "${owner}/${repo}" (HTTP ${repoRes.status}): ${repoRes.statusText}`
    );
  }

  const repoData = (await repoRes.json()) as any;
  const defaultBranch = repoData.default_branch || "main";
  const targetRef = (requestedRef && requestedRef.trim()) || defaultBranch;

  // 2. Fetch Commit SHA for selected ref
  const commitApiUrl = `https://api.github.com/repos/${owner}/${repo}/commits/${encodeURIComponent(targetRef)}`;
  let commitSha = "";

  try {
    const commitRes = await fetchWithProxyFallback(commitApiUrl);
    if (commitRes.ok) {
      const commitData = (await commitRes.json()) as any;
      if (typeof commitData.sha === "string" && commitData.sha.length >= 7) {
        commitSha = commitData.sha;
      }
    }
  } catch {
    // If commit SHA endpoint is rate-limited, fall back to targetRef
  }

  if (!commitSha) {
    // If ref looks like a full 40-char commit SHA already, use it directly
    if (/^[0-9a-f]{40}$/i.test(targetRef)) {
      commitSha = targetRef.toLowerCase();
    } else {
      // Fallback: use targetRef as version identifier
      commitSha = targetRef;
    }
  }

  return {
    owner,
    repo,
    ref: targetRef,
    commitSha,
    defaultBranch,
    description: repoData.description || undefined,
  };
}

/**
 * Downloads a public GitHub repository zipball archive.
 * Follows redirects and ensures valid ZIP format.
 */
export async function downloadGitHubArchive(
  owner: string,
  repo: string,
  refOrSha: string,
  proxyBase = "/__composer_proxy__",
  onProgress?: (receivedBytes: number) => void,
  deploymentConfig: DeploymentConfig = getDeploymentConfig()
): Promise<ArrayBuffer> {
  assertRepositoryAllowedInDeployment(owner, repo, deploymentConfig);
  const targetUrl = `https://api.github.com/repos/${owner}/${repo}/zipball/${encodeURIComponent(refOrSha)}`;
  const proxiedUrl = `${proxyBase}?url=${encodeURIComponent(targetUrl)}`;

  let res: Response | null = null;
  try {
    // 1. Attempt direct fetch first (works when mocked or in permissive CORS environments)
    try {
      const directRes = await fetch(targetUrl, {
        headers: {
          Accept: "application/vnd.github.v3+json, application/zip",
        },
      });
      if (directRes.status === 200) {
        res = directRes;
      }
    } catch {
      // Fall through to proxy on network or CORS failure
    }

    if (!res) {
      // 2. Use proxy to avoid codeload.github.com CORS restrictions in browsers
      res = await fetch(proxiedUrl, {
        headers: {
          Accept: "application/vnd.github.v3+json, application/zip",
        },
      });
    }
  } catch (err: any) {
    throw new Error(`Failed to download repository archive for "${owner}/${repo}": ${err?.message || err}`);
  }

  if (!res.ok) {
    throw new Error(
      `GitHub repository archive download failed (HTTP ${res.status}): ${res.statusText || "Unable to retrieve zip archive"}`
    );
  }

  const contentLength = Number(res.headers.get("content-length"));
  if (contentLength > MAX_PROJECT_ARCHIVE_BYTES) {
    await res.body?.cancel();
    throw new Error("Project ZIP exceeds the 64 MiB download limit.");
  }

  if (res.body && typeof res.body.getReader === "function") {
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        if (received > MAX_PROJECT_ARCHIVE_BYTES) {
          await reader.cancel();
          throw new Error("Project ZIP exceeds the 64 MiB download limit.");
        }
        chunks.push(value);
        onProgress?.(received);
      }
    }
    const combined = new Uint8Array(received);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    validateZipBuffer(combined, owner, repo);
    return combined.buffer.slice(combined.byteOffset, combined.byteOffset + combined.byteLength);
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength > MAX_PROJECT_ARCHIVE_BYTES) {
    throw new Error("Project ZIP exceeds the 64 MiB download limit.");
  }
  validateZipBuffer(new Uint8Array(arrayBuffer), owner, repo);
  return arrayBuffer;
}

function validateZipBuffer(bytes: Uint8Array, owner: string, repo: string): void {
  // Check ZIP magic bytes (PK\x03\x04 or PK\x05\x06 for empty zip)
  if (
    bytes.length < 4 ||
    bytes[0] !== 0x50 ||
    bytes[1] !== 0x4b ||
    (bytes[2] !== 0x03 && bytes[2] !== 0x05)
  ) {
    throw new Error(
      `The downloaded archive for "${owner}/${repo}" is not a valid ZIP file.`
    );
  }
}

/**
 * Safely parses optional `.laravel-playground.json` from the repository zip buffer.
 * Rejects arbitrary custom script execution to guarantee browser sandbox safety.
 */
export function parseLaravelPlaygroundConfig(zipBuffer: ArrayBuffer | Uint8Array): LaravelPlaygroundConfig | null {
  try {
    const bytes = zipBuffer instanceof Uint8Array ? zipBuffer : new Uint8Array(zipBuffer);
    const unzipped = unpackProjectArchive(bytes);
    const keys = Object.keys(unzipped);

    const configKey = keys.find((k) => {
      const norm = k.replace(/\\/g, "/");
      return norm === ".laravel-playground.json" || norm.endsWith("/.laravel-playground.json");
    });

    if (!configKey) return null;

    const rawText = new TextDecoder("utf-8").decode(unzipped[configKey]);
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }

    const config: LaravelPlaygroundConfig = {};

    // 1. PHP Version: only 8.3 and 8.4 are supported
    if (parsed.php === "8.3" || parsed.php === "8.4") {
      config.php = parsed.php;
    }

    // 2. Entry Route / Default Preview Path: validate relative or slash-prefixed
    const route = parsed.entryRoute || parsed.defaultPath;
    if (typeof route === "string" && route.trim()) {
      const clean = route.trim();
      if (!/^(javascript|data|vbscript):/i.test(clean)) {
        config.entryRoute = clean.startsWith("/") ? clean : `/${clean}`;
      }
    }

    // 3. Environment variables: must be string key/value pairs
    if (parsed.env && typeof parsed.env === "object" && !Array.isArray(parsed.env)) {
      const safeEnv: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed.env)) {
        if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k) && typeof v === "string") {
          safeEnv[k] = v;
        }
      }
      if (Object.keys(safeEnv).length > 0) {
        config.env = safeEnv;
      }
    }

    // 4. Database configuration: only SQLite is supported
    if (parsed.database && typeof parsed.database === "object" && !Array.isArray(parsed.database)) {
      config.database = {
        type: "sqlite",
        migrate: parsed.database.migrate !== false,
        seed: Boolean(parsed.database.seed),
        seeder: typeof parsed.database.seeder === "string" && /^[a-zA-Z0-9_\\]+$/.test(parsed.database.seeder)
          ? parsed.database.seeder
          : undefined,
      };
    }

    // 5. Assets configuration
    if (parsed.assets && typeof parsed.assets === "object" && !Array.isArray(parsed.assets)) {
      config.assets = {
        install: parsed.assets.install !== false,
        build: parsed.assets.build !== false,
      };
    }

    // Explicitly reject dangerous script properties
    if (
      "scripts" in parsed ||
      "postInstall" in parsed ||
      "commands" in parsed ||
      "exec" in parsed
    ) {
      console.warn(
        "[GitHubLauncher] Custom script execution in .laravel-playground.json is forbidden for security."
      );
    }

    return config;
  } catch (err) {
    console.warn("[GitHubLauncher] Failed to parse .laravel-playground.json:", err);
    return null;
  }
}

/**
 * Validates that an imported repository is a compatible Laravel application
 * and checks runtime dependencies.
 */
export function validateLaravelProjectCompatibility(
  analysis: ProjectAnalysis,
  _config?: LaravelPlaygroundConfig | null
): { compatible: boolean; error?: string } {
  if (!analysis.isLaravel) {
    return {
      compatible: false,
      error:
        "The repository is not a recognized Laravel application. Neither an artisan file nor composer.json requiring laravel/framework was found.",
    };
  }

  // Check PHP version requirement if available
  if (analysis.phpCompatibility && !analysis.phpCompatibility.compatible && !analysis.phpCompatibility.canSwitchRuntime) {
    const required = analysis.phpCompatibility.rootPhpRequirement || "unknown";
    return {
      compatible: false,
      error: `Project requires PHP ${required}, which is incompatible with Playground for Laravel's supported PHP 8.3 and 8.4 WebAssembly runtimes.`,
    };
  }

  return { compatible: true };
}

/**
 * Checks whether an existing saved project snapshot exists in IndexedDB and is valid.
 */
export async function validateSavedProjectSnapshot(
  api: PlaygroundApi,
  snapshotName: string
): Promise<boolean> {
  if (!api || !snapshotName) return false;
  try {
    const snapshots = await api.listSnapshots();
    const snap = snapshots.find((s) => s.name === snapshotName);
    return Boolean(snap);
  } catch {
    return false;
  }
}

export interface GitHubUpdateCheckResult {
  hasUpdate: boolean;
  currentCommitSha?: string;
  latestCommitSha?: string;
  configChanged?: boolean;
}

/**
 * Checks whether a newer commit or configuration exists on GitHub compared to the local project snapshot.
 */
export function checkGitHubRepoUpdateAvailable(params: {
  existingRecord?: ProjectRecord | null;
  latestResolution: GitHubRepoResolution;
  latestConfigHash?: string;
  existingConfigHash?: string;
}): GitHubUpdateCheckResult {
  const existingCommit = params.existingRecord?.gitHubRepo?.commitSha;
  if (!existingCommit) {
    return { hasUpdate: false };
  }

  const commitDiffers = Boolean(
    params.latestResolution.commitSha &&
    params.latestResolution.commitSha !== existingCommit &&
    params.latestResolution.commitSha.toLowerCase() !== existingCommit.toLowerCase()
  );

  const configChanged = Boolean(
    params.latestConfigHash &&
    params.existingConfigHash &&
    params.latestConfigHash !== params.existingConfigHash
  );

  return {
    hasUpdate: commitDiffers || configChanged,
    currentCommitSha: existingCommit,
    latestCommitSha: params.latestResolution.commitSha,
    configChanged,
  };
}
