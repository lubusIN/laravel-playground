import {
  SlidingWindowRateLimiter,
  isBlockedIpAddress,
  isOriginAllowedByList,
  isWriteHttpMethod,
  normalizeAllowedOriginPattern,
  validateOutboundUrl,
} from "../../../../functions/_net_security.js";
import type { DeploymentConfig } from "../setup/deploymentConfig";
import type { NetworkingConfig, NetworkingMode } from "../setup/playgroundConfig";

export type { NetworkingConfig, NetworkingMode };
export {
  SlidingWindowRateLimiter,
  isBlockedIpAddress,
  isOriginAllowedByList,
  isWriteHttpMethod,
  normalizeAllowedOriginPattern,
  validateOutboundUrl,
};

export type PermissionDecision = "granted" | "denied";

export interface StoredProjectNetworkPermission {
  projectId: string;
  mode: NetworkingMode;
  allowedOrigins: string[];
  decision: PermissionDecision;
  writeApproved: boolean;
  remember: boolean;
  updatedAt: number;
}

export interface EffectiveNetworkPolicy {
  /** Requested or active logical mode (`disabled`, `public`, `restricted`). */
  mode: NetworkingMode;
  /** Enforced runtime mode (stays `disabled` unless approved). */
  effectiveMode: NetworkingMode;
  approved: boolean;
  writeApproved: boolean;
  allowedOrigins: string[];
  /** Indicates why networking is in its current state. */
  source:
    | "default-disabled"
    | "repo-awaiting-approval"
    | "dedicated-deployment"
    | "dedicated-revoked"
    | "project-session"
    | "project-remembered"
    | "project-denied";
  /** True when the repo requested networking and Standard Playground has not recorded a user decision yet. */
  needsPermissionPrompt: boolean;
  requestedMode: NetworkingMode;
  requestedOrigins: string[];
}

export interface NetworkLogEntry {
  id: string;
  ts: string;
  source: "sw" | "php" | "proxy";
  url: string;
  method: string;
  destination?: string;
  status?: number;
  blocked: boolean;
  reason?: string;
  message: string;
}

export interface SwScopeNetworkPolicy {
  mode: NetworkingMode;
  approved: boolean;
  writeApproved: boolean;
  allowedOrigins: string[];
  proxyEnabled: boolean;
}

const STORAGE_KEY_PREFIX = "laravel-playground:network-permission:v1:";
const DEDICATED_REVOKE_KEY = "laravel-playground:dedicated-network-revoked:v1";

// Ephemeral per-tab session permissions (when "Remember" is unchecked, cleared on reload / project delete)
const sessionProjectPermissions = new Map<string, StoredProjectNetworkPermission>();
let dedicatedSessionRevoked = false;

function safeLocalStorage(): Storage | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

function normalizeOriginsList(origins: readonly string[] | undefined): string[] {
  if (!Array.isArray(origins)) return [];
  const unique = new Set<string>();
  for (const raw of origins) {
    const check = normalizeAllowedOriginPattern(raw);
    if (check.valid && check.normalized) {
      unique.add(check.normalized);
    }
  }
  return Array.from(unique);
}

/**
 * Intersects two origin allowlists if both are provided in restricted mode so narrower deployment
 * or repository restrictions are never widened.
 */
export function intersectAllowedOrigins(
  deploymentOrigins: readonly string[],
  repoOrigins: readonly string[]
): string[] {
  const normDep = normalizeOriginsList(deploymentOrigins);
  const normRepo = normalizeOriginsList(repoOrigins);
  if (normDep.length === 0) return normRepo;
  if (normRepo.length === 0) return normDep;
  return normRepo.filter((o) => normDep.includes(o) || isOriginAllowedByList(o, normDep));
}

export function getProjectNetworkPermission(projectId: string | null | undefined): StoredProjectNetworkPermission | null {
  if (!projectId) return null;
  const sessionEntry = sessionProjectPermissions.get(projectId);
  if (sessionEntry) return sessionEntry;

  const ls = safeLocalStorage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(`${STORAGE_KEY_PREFIX}${projectId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredProjectNetworkPermission>;
    if (!parsed || (parsed.decision !== "granted" && parsed.decision !== "denied")) return null;
    const mode: NetworkingMode =
      parsed.mode === "public" || parsed.mode === "restricted" || parsed.mode === "disabled"
        ? parsed.mode
        : "disabled";
    return {
      projectId,
      mode,
      allowedOrigins: normalizeOriginsList(parsed.allowedOrigins),
      decision: parsed.decision,
      writeApproved: Boolean(parsed.writeApproved),
      remember: true,
      updatedAt: typeof parsed.updatedAt === "number" ? parsed.updatedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function setProjectNetworkPermission(
  permission: Omit<StoredProjectNetworkPermission, "updatedAt"> & { updatedAt?: number }
): void {
  if (!permission.projectId) return;
  const clean: StoredProjectNetworkPermission = {
    ...permission,
    allowedOrigins: normalizeOriginsList(permission.allowedOrigins),
    updatedAt: Date.now(),
  };

  if (clean.remember) {
    sessionProjectPermissions.delete(clean.projectId);
    const ls = safeLocalStorage();
    if (ls) {
      try {
        ls.setItem(`${STORAGE_KEY_PREFIX}${clean.projectId}`, JSON.stringify(clean));
      } catch {
        // fallback to session memory if storage quota exceeded
        sessionProjectPermissions.set(clean.projectId, { ...clean, remember: false });
      }
    } else {
      sessionProjectPermissions.set(clean.projectId, { ...clean, remember: false });
    }
  } else {
    const ls = safeLocalStorage();
    try {
      ls?.removeItem(`${STORAGE_KEY_PREFIX}${clean.projectId}`);
    } catch {}
    sessionProjectPermissions.set(clean.projectId, clean);
  }
}

export function revokeProjectNetworkPermission(projectId: string | null | undefined): void {
  if (!projectId) return;
  sessionProjectPermissions.delete(projectId);
  const ls = safeLocalStorage();
  try {
    ls?.removeItem(`${STORAGE_KEY_PREFIX}${projectId}`);
  } catch {}
}

export function isDedicatedNetworkRevoked(): boolean {
  if (dedicatedSessionRevoked) return true;
  const ls = safeLocalStorage();
  try {
    return ls?.getItem(DEDICATED_REVOKE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDedicatedNetworkRevoked(revoked: boolean, persist = true): void {
  dedicatedSessionRevoked = revoked;
  const ls = safeLocalStorage();
  if (!ls) return;
  try {
    if (!revoked) {
      ls.removeItem(DEDICATED_REVOKE_KEY);
    } else if (persist) {
      ls.setItem(DEDICATED_REVOKE_KEY, "1");
    }
  } catch {}
}

/**
 * Resolves the effective runtime outbound networking policy for a project, enforcing:
 * - Default to `disabled` when unconfigured.
 * - Repository configuration alone NEVER grants networking permissions.
 * - Dedicated deployments respect trusted deployment-level approval (unless visitor revokes).
 * - External write operations (`POST`, `PUT`, `PATCH`, `DELETE`) require separate approval.
 */
export function resolveEffectiveNetworkPolicy(options: {
  deploymentConfig: DeploymentConfig;
  repoConfig?: NetworkingConfig | null;
  projectId?: string | null;
  targetRepoFullName?: string | null;
}): EffectiveNetworkPolicy {
  const { deploymentConfig, repoConfig, projectId } = options;

  const requestedMode: NetworkingMode = repoConfig?.mode ?? "disabled";
  const requestedOrigins = normalizeOriginsList(repoConfig?.allowedOrigins);

  // 1. Dedicated deployment mode
  if (deploymentConfig.mode === "dedicated") {
    const depNet = deploymentConfig.networking;
    const isTargetMatch =
      !options.targetRepoFullName ||
      !deploymentConfig.repository ||
      options.targetRepoFullName.trim().toLowerCase() ===
        deploymentConfig.repository.fullName.trim().toLowerCase();

    if (!isTargetMatch || !depNet || !depNet.approved || depNet.mode === "disabled") {
      return {
        mode: "disabled",
        effectiveMode: "disabled",
        approved: false,
        writeApproved: false,
        allowedOrigins: [],
        source: "default-disabled",
        needsPermissionPrompt: false,
        requestedMode,
        requestedOrigins,
      };
    }

    if (isDedicatedNetworkRevoked()) {
      return {
        mode: "disabled",
        effectiveMode: "disabled",
        approved: false,
        writeApproved: false,
        allowedOrigins: [],
        source: "dedicated-revoked",
        needsPermissionPrompt: false,
        requestedMode,
        requestedOrigins,
      };
    }

    // Repository config may only narrow (e.g. disabled or restricted), never widen beyond deployment cap
    if (repoConfig?.mode === "disabled") {
      return {
        mode: "disabled",
        effectiveMode: "disabled",
        approved: false,
        writeApproved: false,
        allowedOrigins: [],
        source: "default-disabled",
        needsPermissionPrompt: false,
        requestedMode,
        requestedOrigins,
      };
    }

    const depOrigins = normalizeOriginsList(depNet.allowedOrigins);
    const effectiveMode: NetworkingMode =
      depNet.mode === "restricted" || repoConfig?.mode === "restricted" ? "restricted" : "public";
    const allowedOrigins =
      effectiveMode === "restricted" ? intersectAllowedOrigins(depOrigins, requestedOrigins) : [];

    // Visitor may optionally have granted session write override, or deployment may approve writes
    const projectOverride = getProjectNetworkPermission(projectId);
    const writeApproved = Boolean(depNet.allowWriteMethods || projectOverride?.writeApproved);

    return {
      mode: effectiveMode,
      effectiveMode,
      approved: true,
      writeApproved,
      allowedOrigins,
      source: "dedicated-deployment",
      needsPermissionPrompt: false,
      requestedMode,
      requestedOrigins,
    };
  }

  // 2. Standard Playground mode: inspect user/project permission record first
  const stored = getProjectNetworkPermission(projectId);
  if (stored) {
    if (stored.decision === "denied" || stored.mode === "disabled") {
      return {
        mode: "disabled",
        effectiveMode: "disabled",
        approved: false,
        writeApproved: false,
        allowedOrigins: [],
        source: "project-denied",
        needsPermissionPrompt: false,
        requestedMode,
        requestedOrigins,
      };
    }

    const effectiveAllowedOrigins =
      stored.mode === "restricted"
        ? stored.allowedOrigins.length > 0
          ? stored.allowedOrigins
          : requestedOrigins
        : [];

    if (stored.mode === "restricted" && effectiveAllowedOrigins.length === 0) {
      return {
        mode: "disabled",
        effectiveMode: "disabled",
        approved: false,
        writeApproved: false,
        allowedOrigins: [],
        source: "default-disabled",
        needsPermissionPrompt: false,
        requestedMode,
        requestedOrigins,
      };
    }

    return {
      mode: stored.mode,
      effectiveMode: stored.mode,
      approved: true,
      writeApproved: Boolean(stored.writeApproved),
      allowedOrigins: effectiveAllowedOrigins,
      source: stored.remember ? "project-remembered" : "project-session",
      needsPermissionPrompt: false,
      requestedMode,
      requestedOrigins,
    };
  }

  // No stored user decision yet: repo config alone NEVER enables outbound networking
  if (requestedMode === "public" || requestedMode === "restricted") {
    return {
      mode: requestedMode,
      effectiveMode: "disabled",
      approved: false,
      writeApproved: false,
      allowedOrigins: requestedOrigins,
      source: "repo-awaiting-approval",
      needsPermissionPrompt: true,
      requestedMode,
      requestedOrigins,
    };
  }

  return {
    mode: "disabled",
    effectiveMode: "disabled",
    approved: false,
    writeApproved: false,
    allowedOrigins: [],
    source: "default-disabled",
    needsPermissionPrompt: false,
    requestedMode: "disabled",
    requestedOrigins: [],
  };
}

export interface PolicyEvaluationResult {
  allowed: boolean;
  reason?:
    | "policy_disabled"
    | "permission_required"
    | "origin_not_allowed"
    | "write_approval_required"
    | "blocked_private_destination"
    | "invalid_url"
    | "invalid_protocol"
    | "credentials_in_url"
    | "disallowed_port";
  error?: string;
}

/**
 * Evaluates a specific outbound HTTP(S) request against an EffectiveNetworkPolicy / SW policy.
 */
export function evaluateOutboundRequestPolicy(
  rawUrl: string | URL,
  method: string,
  policy: Pick<EffectiveNetworkPolicy, "effectiveMode" | "approved" | "writeApproved" | "allowedOrigins"> & {
    needsPermissionPrompt?: boolean;
  }
): PolicyEvaluationResult {
  const urlCheck = validateOutboundUrl(rawUrl);
  if (!urlCheck.valid || !urlCheck.url) {
    return {
      allowed: false,
      reason: (urlCheck.reason as PolicyEvaluationResult["reason"]) || "blocked_private_destination",
      error: urlCheck.error || "Blocked outbound destination.",
    };
  }

  if (!policy.approved || policy.effectiveMode === "disabled") {
    return {
      allowed: false,
      reason: policy.needsPermissionPrompt ? "permission_required" : "policy_disabled",
      error: policy.needsPermissionPrompt
        ? "Outbound networking requires project permission before external requests can run."
        : "Outbound networking is disabled for this Playground project.",
    };
  }

  if (policy.effectiveMode === "restricted") {
    if (!isOriginAllowedByList(urlCheck.url, policy.allowedOrigins)) {
      return {
        allowed: false,
        reason: "origin_not_allowed",
        error: `Outbound request to '${urlCheck.url.origin}' is blocked by restricted networking policy.`,
      };
    }
  }

  if (isWriteHttpMethod(method) && !policy.writeApproved) {
    return {
      allowed: false,
      reason: "write_approval_required",
      error: `External write request (${String(method).toUpperCase()}) requires separate approval.`,
    };
  }

  return { allowed: true };
}

export function toSwNetworkPolicy(policy: EffectiveNetworkPolicy): SwScopeNetworkPolicy {
  return {
    mode: policy.effectiveMode,
    approved: policy.approved,
    writeApproved: policy.writeApproved,
    allowedOrigins: policy.allowedOrigins,
    proxyEnabled: policy.approved && policy.effectiveMode !== "disabled",
  };
}
