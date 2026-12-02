import { normalizeAllowedOriginPattern } from "../networking/networkPolicy";
import type { NetworkingMode } from "./playgroundConfig";

export type PlaygroundDeploymentMode = "standard" | "dedicated";
export type PlaygroundReleaseTrackingMode = "pinned" | "latest";

export interface DedicatedRepositoryTarget {
  owner: string;
  repo: string;
  fullName: string;
}

export interface DeploymentNetworkingConfig {
  mode: NetworkingMode;
  approved: boolean;
  allowedOrigins: string[];
  allowWriteMethods: boolean;
}

export interface DeploymentConfig {
  mode: PlaygroundDeploymentMode;
  repository?: DedicatedRepositoryTarget;
  ref?: string;
  releaseTracking?: PlaygroundReleaseTrackingMode;
  trustedPreviewOrigin?: string;
  networking?: DeploymentNetworkingConfig;
}

export interface TrustedPreviewRevision {
  owner: string;
  repo: string;
  commitSha: string;
  releaseTag?: string;
  verifiedReleaseKey?: string;
}

export function isVerifiedReleaseKeyForCommit(key: unknown, commitSha: string): boolean {
  if (typeof key !== "string" || !/^[a-f0-9]{40}$/i.test(commitSha)) {
    return false;
  }
  const legacyMatch = /^playground-([a-f0-9]{40})-[1-9][0-9]{0,15}$/.exec(key);
  if (legacyMatch !== null) {
    return legacyMatch[1] === commitSha.toLowerCase();
  }
  return /^[a-z0-9][a-z0-9._+-]{0,120}$/i.test(key) && !key.includes("..");
}

export function matchesTrustedPreviewRevision(
  config: DeploymentConfig,
  revision: Partial<TrustedPreviewRevision> | null | undefined,
): boolean {
  if (config.mode !== "dedicated" || !config.repository ||
      typeof revision?.owner !== "string" || revision.owner.toLowerCase() !== config.repository.owner.toLowerCase() ||
      typeof revision?.repo !== "string" || revision.repo.toLowerCase() !== config.repository.repo.toLowerCase() ||
      typeof revision?.commitSha !== "string" || !/^[a-f0-9]{40}$/i.test(revision.commitSha)) {
    return false;
  }
  if (config.releaseTracking === "latest") {
    return isVerifiedReleaseKeyForCommit(revision.verifiedReleaseKey, revision.commitSha);
  }
  if (/^[a-f0-9]{40}$/i.test(config.ref ?? "")) {
    return revision.commitSha.toLowerCase() === config.ref!.toLowerCase();
  }
  return typeof config.ref === "string" &&
    config.ref.length > 0 &&
    revision.verifiedReleaseKey === config.ref &&
    isVerifiedReleaseKeyForCommit(revision.verifiedReleaseKey, revision.commitSha);
}

export interface DeploymentFeatures {
  // Project management & repository access
  createProject: boolean;
  importProject: boolean;
  switchProject: boolean;
  duplicateProject: boolean;
  renameProject: boolean;
  deleteProject: boolean;
  localFolderSync: boolean;
  badgeGenerator: boolean;
  arbitraryRepositories: boolean;
  snapshots: boolean;
  // Development & debugging tools
  packages: boolean;
  apiTester: boolean;
  terminal: boolean;
  database: boolean;
  logs: boolean;
  artisanCommands: boolean;
  changesAndDiff: boolean;
  codeEditor: boolean;
  splitView: boolean;
  exportProject: boolean;
  configSettings: boolean;
}

export const STANDARD_DEPLOYMENT_FEATURES: DeploymentFeatures = {
  createProject: true,
  importProject: true,
  switchProject: true,
  duplicateProject: true,
  renameProject: true,
  deleteProject: true,
  localFolderSync: true,
  badgeGenerator: true,
  arbitraryRepositories: true,
  snapshots: true,
  packages: true,
  apiTester: true,
  terminal: true,
  database: true,
  logs: true,
  artisanCommands: true,
  changesAndDiff: true,
  codeEditor: true,
  splitView: true,
  exportProject: true,
  configSettings: true,
};

/**
 * Centralized feature availability resolver for the active deployment mode.
 * Dedicated mode restricts project management and arbitrary repository launches
 * while keeping all developer tools available.
 */
export function getDeploymentFeatures(
  config: DeploymentConfig = getDeploymentConfig()
): DeploymentFeatures {
  if (config.mode !== "dedicated") {
    return STANDARD_DEPLOYMENT_FEATURES;
  }

  return {
    createProject: false,
    importProject: false,
    switchProject: false,
    duplicateProject: false,
    renameProject: false,
    deleteProject: false,
    localFolderSync: false,
    badgeGenerator: false,
    arbitraryRepositories: false,
    snapshots: false,
    packages: true,
    apiTester: true,
    terminal: true,
    database: true,
    logs: true,
    artisanCommands: true,
    changesAndDiff: true,
    codeEditor: true,
    splitView: true,
    exportProject: true,
    configSettings: true,
  };
}

export interface DeploymentConfigValidationResult {
  valid: boolean;
  config: DeploymentConfig;
  errors: string[];
}

export function allowsTrustedLocalPreview(
  deployment: DeploymentConfigValidationResult,
  hostname: string,
  isDevWorker: boolean,
): boolean {
  if (!deployment.valid || !["127.0.0.1", "localhost", "[::1]"].includes(hostname)) return false;
  return isDevWorker || (
    deployment.config.mode === "dedicated" && /^[a-f0-9]{40}$/i.test(deployment.config.ref ?? "")
  );
}

export interface EffectiveLauncherParams {
  owner: string;
  repo: string;
  ref?: string;
  path?: string;
  view?: "preview" | "editor" | "split";
}

const GITHUB_NAME_REGEX = /^[a-zA-Z0-9_.-]+$/;
const GITHUB_REF_REGEX = /^[a-zA-Z0-9_./-]+$/;

function readEnvString(
  env: Record<string, unknown> | undefined,
  key: string
): string {
  if (!env) return "";
  const raw = env[key];
  return typeof raw === "string" ? raw.trim() : "";
}

/**
 * Validates and parses a `owner/repository` string for dedicated deployment mode.
 */
export function parseRepositorySlug(
  rawRepo: string
): { valid: true; target: DedicatedRepositoryTarget } | { valid: false; error: string } {
  const trimmed = rawRepo.trim().replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  if (!trimmed) {
    return {
      valid: false,
      error: "VITE_PLAYGROUND_REPOSITORY is required when VITE_PLAYGROUND_MODE is set to 'dedicated'.",
    };
  }

  const parts = trimmed.split("/");
  if (parts.length !== 2) {
    return {
      valid: false,
      error: `Invalid VITE_PLAYGROUND_REPOSITORY "${rawRepo}". Expected "owner/repository" format.`,
    };
  }

  const owner = parts[0].trim();
  const repo = parts[1].trim();
  if (!owner || !repo || !GITHUB_NAME_REGEX.test(owner) || !GITHUB_NAME_REGEX.test(repo)) {
    return {
      valid: false,
      error: `Invalid VITE_PLAYGROUND_REPOSITORY "${rawRepo}". Owner and repository may only contain letters, numbers, '.', '_' and '-'.`,
    };
  }

  return {
    valid: true,
    target: {
      owner,
      repo,
      fullName: `${owner}/${repo}`,
    },
  };
}

/**
 * Validates a Git ref (branch, tag, or commit SHA).
 */
export function validateGitRef(
  rawRef: string
): { valid: true; ref?: string } | { valid: false; error: string } {
  const trimmed = rawRef.trim();
  if (!trimmed) {
    return { valid: true, ref: undefined };
  }

  if (
    !GITHUB_REF_REGEX.test(trimmed) ||
    trimmed.includes("..") ||
    trimmed.startsWith("/") ||
    trimmed.endsWith("/")
  ) {
    return {
      valid: false,
      error: `Invalid VITE_PLAYGROUND_REF "${rawRef}". Must be a valid branch name, tag, or commit SHA.`,
    };
  }

  return { valid: true, ref: trimmed };
}

/**
 * Validates Playground deployment environment variables.
 * Defaults to `standard` mode when no deployment configuration is provided.
 */
export function validateDeploymentConfig(
  env?: Record<string, unknown>
): DeploymentConfigValidationResult {
  const sourceEnv: Record<string, unknown> =
    env ??
    (typeof import.meta !== "undefined" && (import.meta as any).env
      ? ((import.meta as any).env as Record<string, unknown>)
      : {});

  const rawMode = readEnvString(sourceEnv, "VITE_PLAYGROUND_MODE");
  const normalizedMode = rawMode.toLowerCase();
  const rawRepo = readEnvString(sourceEnv, "VITE_PLAYGROUND_REPOSITORY");
  const rawRef = readEnvString(sourceEnv, "VITE_PLAYGROUND_REF");

  const errors: string[] = [];
  let mode: PlaygroundDeploymentMode = "standard";

  if (normalizedMode === "" || normalizedMode === "standard") {
    mode = "standard";
  } else if (normalizedMode === "dedicated") {
    mode = "dedicated";
  } else {
    errors.push(
      `Invalid VITE_PLAYGROUND_MODE "${rawMode}". Expected "standard" or "dedicated".`
    );
    return {
      valid: false,
      config: { mode: "standard" },
      errors,
    };
  }

  if (mode === "standard") {
    return {
      valid: true,
      config: { mode: "standard" },
      errors: [],
    };
  }

  const parsedRepo = parseRepositorySlug(rawRepo);
  if (!parsedRepo.valid) {
    errors.push(parsedRepo.error);
  }

  const parsedRef = validateGitRef(rawRef);
  if (!parsedRef.valid) {
    errors.push(parsedRef.error);
  }

  const rawReleaseTracking = readEnvString(sourceEnv, "VITE_PLAYGROUND_RELEASE_TRACKING").toLowerCase();
  let releaseTracking: PlaygroundReleaseTrackingMode = "pinned";
  if (rawReleaseTracking === "" || rawReleaseTracking === "pinned") {
    releaseTracking = "pinned";
  } else if (rawReleaseTracking === "latest") {
    releaseTracking = "latest";
  } else {
    errors.push(
      `Invalid VITE_PLAYGROUND_RELEASE_TRACKING "${rawReleaseTracking}". Expected "pinned" or "latest".`
    );
  }

  const prebuiltActivation = readEnvString(sourceEnv, "VITE_PLAYGROUND_PREBUILT_ACTIVATION").toLowerCase() === "true";
  const trustedPreviewOrigin = readEnvString(sourceEnv, "VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN");
  if (trustedPreviewOrigin) {
    const origin = URL.canParse(trustedPreviewOrigin) ? new URL(trustedPreviewOrigin) : null;
    if (!origin || origin.protocol !== "https:" || origin.origin !== trustedPreviewOrigin || origin.hostname.includes("*")) {
      errors.push("VITE_PLAYGROUND_TRUSTED_PREVIEW_ORIGIN must be one exact HTTPS origin without a trailing slash.");
    }
    const isReleaseTagRef = prebuiltActivation && /^[a-z0-9][a-z0-9._+-]{0,120}$/i.test(rawRef) && !rawRef.includes("..");
    if (releaseTracking !== "latest" && !/^[a-f0-9]{40}$/i.test(rawRef) && !isReleaseTagRef) {
      errors.push("A trusted preview requires VITE_PLAYGROUND_REF to be a full 40-character commit SHA.");
    }
  }

  // Optional deployment-level networking approval for dedicated deployments.
  // Support both canonical VITE_PLAYGROUND_NETWORK_* and legacy/alias VITE_PLAYGROUND_NETWORKING_*.
  const rawNetMode = (
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORK_MODE") ||
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORKING_MODE")
  ).toLowerCase();
  const rawNetApproved = (
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORK_APPROVED") ||
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORKING_APPROVED")
  ).toLowerCase();
  const rawNetAllowedOrigins =
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS") ||
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORKING_ALLOWED_ORIGINS");
  const rawNetAllowWrites = (
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORK_ALLOW_WRITES") ||
    readEnvString(sourceEnv, "VITE_PLAYGROUND_NETWORKING_ALLOW_WRITES")
  ).toLowerCase();

  let netMode: NetworkingMode = "disabled";
  if (rawNetMode === "") {
    netMode = rawNetApproved === "true" ? "public" : "disabled";
  } else if (rawNetMode === "disabled" || rawNetMode === "public" || rawNetMode === "restricted") {
    netMode = rawNetMode;
  } else {
    errors.push(
      `Invalid VITE_PLAYGROUND_NETWORK_MODE "${rawNetMode}". Expected "disabled", "public", or "restricted".`
    );
  }

  const parsedNetOrigins: string[] = [];
  if (rawNetAllowedOrigins) {
    for (const part of rawNetAllowedOrigins.split(",")) {
      const check = normalizeAllowedOriginPattern(part);
      if (!check.valid || !check.normalized) {
        errors.push(`Invalid VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS entry "${part}": ${check.error}`);
      } else {
        parsedNetOrigins.push(check.normalized);
      }
    }
  }
  if (netMode === "restricted" && parsedNetOrigins.length === 0) {
    errors.push(
      'VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS is required when VITE_PLAYGROUND_NETWORK_MODE is set to "restricted".'
    );
  }

  const hasExplicitNetworkingEnv = Boolean(
    rawNetMode || rawNetApproved || rawNetAllowedOrigins || rawNetAllowWrites
  );
  const netApproved = netMode !== "disabled" && rawNetApproved !== "false";
  const deploymentNetworking: DeploymentNetworkingConfig | undefined = hasExplicitNetworkingEnv
    ? {
        mode: netMode,
        approved: netApproved,
        allowedOrigins: parsedNetOrigins,
        allowWriteMethods: rawNetAllowWrites === "true",
      }
    : undefined;

  if (errors.length > 0 || !parsedRepo.valid || !parsedRef.valid) {
    return {
      valid: false,
      config: {
        mode: "dedicated",
        repository: parsedRepo.valid ? parsedRepo.target : undefined,
        ref: parsedRef.valid ? parsedRef.ref : undefined,
        ...(deploymentNetworking ? { networking: deploymentNetworking } : {}),
      },
      errors,
    };
  }

  return {
    valid: true,
    config: {
      mode: "dedicated",
      repository: parsedRepo.target,
      ref: parsedRef.ref,
      ...(releaseTracking === "latest" ? { releaseTracking } : {}),
      ...(trustedPreviewOrigin ? { trustedPreviewOrigin } : {}),
      ...(deploymentNetworking ? { networking: deploymentNetworking } : {}),
    },
    errors: [],
  };
}

let cachedValidation: DeploymentConfigValidationResult | null = null;

export function getDeploymentConfigValidation(): DeploymentConfigValidationResult {
  if (!cachedValidation) {
    cachedValidation = validateDeploymentConfig();
  }
  return cachedValidation;
}

export function getDeploymentConfig(): DeploymentConfig {
  return getDeploymentConfigValidation().config;
}

export function isDedicatedDeployment(config: DeploymentConfig = getDeploymentConfig()): boolean {
  return config.mode === "dedicated";
}

/**
 * Checks if a target GitHub owner/repo is permitted under the active deployment configuration.
 */
export function isRepositoryAllowedInDeployment(
  owner: string,
  repo: string,
  config: DeploymentConfig = getDeploymentConfig()
): boolean {
  if (config.mode !== "dedicated") {
    return true;
  }
  if (!config.repository) {
    return false;
  }
  return (
    owner.trim().toLowerCase() === config.repository.owner.toLowerCase() &&
    repo.trim().toLowerCase() === config.repository.repo.toLowerCase()
  );
}

/**
 * Throws an explicit error when an operation attempts to access an unrelated repository in dedicated mode.
 */
export function assertRepositoryAllowedInDeployment(
  owner: string,
  repo: string,
  config: DeploymentConfig = getDeploymentConfig()
): void {
  if (config.mode !== "dedicated") return;
  if (!config.repository) {
    throw new Error("Dedicated Playground deployment configuration is missing a target repository.");
  }
  if (!isRepositoryAllowedInDeployment(owner, repo, config)) {
    throw new Error(
      `Repository "${owner}/${repo}" is not permitted in dedicated mode. This deployment is locked to "${config.repository.fullName}".`
    );
  }
}

function sanitizePreviewPathParam(rawPath: string | null): string | undefined {
  if (!rawPath) return undefined;
  const trimmed = rawPath.trim();
  if (!trimmed || /^(javascript|data|vbscript):/i.test(trimmed)) {
    return undefined;
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function sanitizeViewParam(rawView: string | null): "preview" | "editor" | "split" | undefined {
  const normalized = rawView?.trim().toLowerCase();
  if (normalized === "preview" || normalized === "editor" || normalized === "split") {
    return normalized;
  }
  return undefined;
}

/**
 * Resolves launcher parameters according to deployment mode.
 * In dedicated mode, URL `repo` and `ref` parameters are strictly ignored and cannot override the configured repository.
 */
export function resolveDeploymentLauncherParams(
  searchOrUrl: string,
  standardParser: (input: string) => EffectiveLauncherParams | null,
  config: DeploymentConfig = getDeploymentConfig()
): EffectiveLauncherParams | null {
  if (config.mode !== "dedicated") {
    return standardParser(searchOrUrl);
  }

  if (!config.repository) {
    return null;
  }

  let path: string | undefined;
  let view: "preview" | "editor" | "split" | undefined;

  try {
    let search = (searchOrUrl || "").trim();
    if (search.includes("?")) {
      search = search.slice(search.indexOf("?"));
    }
    const params = new URLSearchParams(search);
    path = sanitizePreviewPathParam(params.get("path"));
    view = sanitizeViewParam(params.get("view"));
  } catch {
    // ignore malformed query string; repository still launches safely
  }

  return {
    owner: config.repository.owner,
    repo: config.repository.repo,
    ref: config.ref,
    path,
    view,
  };
}

