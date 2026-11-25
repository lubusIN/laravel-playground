import {
  resolveGitHubRepoAndCommit,
  type GitHubRepoResolution,
} from "./githubLauncherService";
import {
  CONFIG_SEARCH_ORDER,
  LEGACY_CONFIG_FILE,
  convertLegacyPlaygroundConfig,
  parseAndValidatePlaygroundConfigText,
  type PlaygroundConfigV1,
} from "./playgroundConfig";

export type BadgeStyle = "brand" | "dark" | "light";

export interface ParsedRepoInput {
  valid: boolean;
  owner?: string;
  repo?: string;
  ref?: string;
  error?: string;
}

export interface RemoteConfigDetection {
  found: boolean;
  sourceFile?: string;
  configDir?: string;
  valid?: boolean;
  config?: PlaygroundConfigV1;
  errors?: string[];
  error?: string;
  isLegacy?: boolean;
}

export interface VerificationResult {
  status: "success" | "not_found" | "rate_limited" | "error";
  resolution?: GitHubRepoResolution;
  configDetection?: RemoteConfigDetection;
  message?: string;
}

export interface GeneratePlaygroundLinkOptions {
  baseUrl?: string;
  owner: string;
  repo: string;
  ref?: string;
  defaultBranch?: string;
  path?: string;
  defaultPath?: string;
  view?: "preview" | "editor" | "split";
  defaultView?: "preview" | "editor" | "split";
}

/**
 * Escapes characters for safe inclusion in HTML attribute values.
 */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Detects whether the current browser URL targets the standalone Link & Badge Generator.
 * Matches:
 * - pathname: /link-generator (with or without trailing slash)
 * - query parameter: ?page=link-generator
 * - hash: #/link-generator or #link-generator
 */
export function isLinkGeneratorRoute(loc?: {
  pathname?: string;
  search?: string;
  hash?: string;
}): boolean {
  const currentLoc = loc || (typeof window !== "undefined" ? window.location : null);
  if (!currentLoc) return false;
  const path = (currentLoc.pathname || "").replace(/\/+$/, "");
  const search = new URLSearchParams(currentLoc.search || "");
  const hash = currentLoc.hash || "";
  return (
    path === "/link-generator" ||
    search.get("page") === "link-generator" ||
    hash === "#/link-generator" ||
    hash === "#link-generator"
  );
}

/**
 * Parses user repository input.
 * Supports:
 * - full GitHub URLs: https://github.com/owner/repo
 * - URLs with tree/branch: https://github.com/owner/repo/tree/branch-name or tree/feature/sub-branch
 * - URLs with commit SHA: https://github.com/owner/repo/commit/sha
 * - URLs with release tags: https://github.com/owner/repo/releases/tag/v1.0.0
 * - shorthand: owner/repo
 * - shorthand with ref: owner/repo@branch
 */
export function parseRepositoryInput(input: string, refOverride?: string): ParsedRepoInput {
  const raw = (input || "").trim();
  if (!raw) {
    return { valid: false, error: "Repository is required." };
  }

  let clean = raw;

  // Handle URL scheme
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    try {
      const url = new URL(clean);
      if (!url.hostname.includes("github.com")) {
        return { valid: false, error: "Only public GitHub repositories are supported." };
      }
      clean = url.pathname.replace(/^\/+/, "");
    } catch {
      return { valid: false, error: "Invalid URL provided." };
    }
  } else if (clean.startsWith("github.com/")) {
    clean = clean.slice("github.com/".length);
  }

  // Remove trailing slashes and .git suffix
  clean = clean.replace(/\/+$/, "").replace(/\.git$/i, "").replace(/\/+$/, "");

  let extractedOwner = "";
  let extractedRepo = "";
  let extractedRef: string | undefined = undefined;

  // Check for @ref suffix in shorthand
  if (clean.includes("@") && !clean.includes("/tree/") && !clean.includes("/commit/")) {
    const atParts = clean.split("@");
    clean = atParts[0];
    extractedRef = atParts.slice(1).join("@").trim();
  }

  const parts = clean.split("/").map((p) => p.trim()).filter(Boolean);

  if (parts.length < 2) {
    return {
      valid: false,
      error: "Please provide a valid repository in owner/repository format or GitHub URL.",
    };
  }

  extractedOwner = parts[0];
  extractedRepo = parts[1].replace(/\.git$/i, "");

  // Inspect path segments after owner/repo
  if (parts.length >= 4 && parts[2] === "tree") {
    // /owner/repo/tree/branch/with/slashes
    extractedRef = parts.slice(3).join("/");
  } else if (parts.length >= 4 && parts[2] === "commit") {
    extractedRef = parts[3];
  } else if (parts.length >= 5 && parts[2] === "releases" && parts[3] === "tag") {
    extractedRef = parts.slice(4).join("/");
  }

  // Explicit ref override takes precedence
  if (refOverride && refOverride.trim()) {
    extractedRef = refOverride.trim();
  }

  // Validate owner and repo names
  const nameRegex = /^[a-zA-Z0-9_.-]+$/;
  if (!nameRegex.test(extractedOwner) || !nameRegex.test(extractedRepo)) {
    return {
      valid: false,
      error: "Repository owner and name may only contain alphanumeric characters, hyphens, periods, and underscores.",
    };
  }

  // Sanitize ref if present
  if (extractedRef) {
    if (extractedRef.includes("..") || !/^[a-zA-Z0-9_./-]+$/.test(extractedRef)) {
      return {
        valid: false,
        error: "Invalid branch, tag, or commit reference.",
      };
    }
  }

  return {
    valid: true,
    owner: extractedOwner,
    repo: extractedRepo,
    ref: extractedRef || undefined,
  };
}

/**
 * Fetches raw file text from GitHub with automatic proxy fallback.
 */
async function fetchRawGitHubFile(
  owner: string,
  repo: string,
  refOrCommit: string,
  filePath: string,
  proxyBase = "/__composer_proxy__"
): Promise<{ ok: boolean; status: number; text?: string }> {
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(
    refOrCommit
  )}/${filePath}`;

  try {
    const directRes = await fetch(rawUrl, {
      headers: { Accept: "text/plain, application/json" },
    });
    if (directRes.status === 200) {
      const text = await directRes.text();
      return { ok: true, status: 200, text };
    }
    if (directRes.status === 404) {
      return { ok: false, status: 404 };
    }
  } catch {
    // Direct raw fetch failed, fall through to proxy
  }

  try {
    const proxiedUrl = `${proxyBase}?url=${encodeURIComponent(rawUrl)}`;
    const proxiedRes = await fetch(proxiedUrl, {
      headers: { Accept: "text/plain, application/json" },
    });
    if (proxiedRes.status === 200) {
      const text = await proxiedRes.text();
      return { ok: true, status: 200, text };
    }
    return { ok: false, status: proxiedRes.status };
  } catch {
    return { ok: false, status: 500 };
  }
}

/**
 * Fetches raw binary bytes or text from GitHub with automatic proxy fallback.
 */
export async function fetchRawGitHubAssetBytes(
  owner: string,
  repo: string,
  refOrCommit: string,
  filePath: string,
  proxyBase = "/__composer_proxy__"
): Promise<{ ok: boolean; status: number; bytes?: Uint8Array }> {
  const cleanPath = filePath.replace(/^\/+/, "");
  const rawUrl = `https://raw.githubusercontent.com/${encodeURIComponent(owner)}/${encodeURIComponent(
    repo
  )}/${encodeURIComponent(refOrCommit)}/${cleanPath}`;

  try {
    const directRes = await fetch(rawUrl);
    if (directRes.status === 200) {
      const buf = await directRes.arrayBuffer();
      return { ok: true, status: 200, bytes: new Uint8Array(buf) };
    }
    if (directRes.status === 404) {
      return { ok: false, status: 404 };
    }
  } catch {
    // Direct raw fetch failed, fall through to proxy
  }

  try {
    const proxiedUrl = `${proxyBase}?url=${encodeURIComponent(rawUrl)}`;
    const proxiedRes = await fetch(proxiedUrl);
    if (proxiedRes.status === 200) {
      const buf = await proxiedRes.arrayBuffer();
      return { ok: true, status: 200, bytes: new Uint8Array(buf) };
    }
    return { ok: false, status: proxiedRes.status };
  } catch {
    return { ok: false, status: 500 };
  }
}

/**
 * Discovers and validates Playground configuration at the specified commit SHA
 * without executing any repository code.
 * Precedence (no merging, no silent fallback on invalid preferred file):
 * 1. `_playground/config.json`
 * 2. `playground.json`
 * 3. Legacy `.laravel-playground.json`
 */
export async function fetchRemotePlaygroundConfig(
  owner: string,
  repo: string,
  commitSha: string,
  proxyBase = "/__composer_proxy__"
): Promise<RemoteConfigDetection> {
  try {
    for (const candidate of CONFIG_SEARCH_ORDER) {
      const res = await fetchRawGitHubFile(owner, repo, commitSha, candidate.file, proxyBase);
      if (res.ok) {
        if (!res.text || !res.text.trim()) {
          return {
            found: true,
            sourceFile: candidate.file,
            configDir: candidate.configDir,
            valid: false,
            errors: [`Empty JSON in "${candidate.file}".`],
            error: `Empty JSON in "${candidate.file}".`,
          };
        }
        const parsed = parseAndValidatePlaygroundConfigText(res.text, candidate.file, candidate.configDir);
        return {
          found: true,
          sourceFile: candidate.file,
          configDir: candidate.configDir,
          valid: Boolean(parsed.config),
          config: parsed.config || undefined,
          errors: parsed.error ? [parsed.error] : undefined,
          error: parsed.error,
        };
      }
      if (res.status !== 404) {
        return {
          found: false,
          error: `Could not retrieve configuration "${candidate.file}" (HTTP ${res.status}).`,
        };
      }
    }

    // Legacy fallback
    const legacyRes = await fetchRawGitHubFile(owner, repo, commitSha, LEGACY_CONFIG_FILE, proxyBase);
    if (legacyRes.ok && legacyRes.text) {
      try {
        const parsedLegacy = JSON.parse(legacyRes.text);
        return {
          found: true,
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          valid: true,
          config: convertLegacyPlaygroundConfig(parsedLegacy),
          isLegacy: true,
        };
      } catch (jsonErr: any) {
        return {
          found: true,
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          valid: false,
          errors: [`Malformed JSON: ${jsonErr?.message || jsonErr}`],
          error: `Malformed JSON in "${LEGACY_CONFIG_FILE}".`,
          isLegacy: true,
        };
      }
    }

    if (!legacyRes.ok && legacyRes.status !== 404) {
      return {
        found: false,
        error: `Could not retrieve configuration (HTTP ${legacyRes.status}).`,
      };
    }

    return { found: false };
  } catch (err: any) {
    return {
      found: false,
      error: err?.message || "Failed to inspect remote configuration.",
    };
  }
}

/**
 * Validates repository existence and resolves default branch and commit SHA.
 * Handles rate limits, not found, and network errors gracefully.
 */
export async function verifyGitHubRepository(
  owner: string,
  repo: string,
  requestedRef?: string,
  proxyBase = "/__composer_proxy__"
): Promise<VerificationResult> {
  try {
    const resolution = await resolveGitHubRepoAndCommit(owner, repo, requestedRef, proxyBase);

    // After resolving repository, inspect for playground.json at the exact commit
    let configDetection: RemoteConfigDetection = { found: false };
    if (resolution.commitSha) {
      configDetection = await fetchRemotePlaygroundConfig(
        owner,
        repo,
        resolution.commitSha,
        proxyBase
      );
    }

    return {
      status: "success",
      resolution,
      configDetection,
    };
  } catch (err: any) {
    const msg = String(err?.message || err);

    if (msg.includes("not found") || msg.includes("404")) {
      return {
        status: "not_found",
        message: `Repository "${owner}/${repo}" was not found or is private. Only public GitHub repositories are supported.`,
      };
    }

    if (
      msg.includes("403") ||
      msg.toLowerCase().includes("rate limit") ||
      msg.toLowerCase().includes("rate_limit")
    ) {
      return {
        status: "rate_limited",
        message:
          "GitHub API rate limit exceeded. You can still generate and use shareable links manually without remote verification.",
      };
    }

    return {
      status: "error",
      message: msg || "Failed to verify repository with GitHub.",
    };
  }
}

/**
 * Generates a clean, minimal Playground launch URL based on options and parameter minimization rules.
 */
export function generatePlaygroundLink(options: GeneratePlaygroundLinkOptions): string {
  const baseUrl = (options.baseUrl || "").trim().replace(/\/+$/, "");
  const params = new URLSearchParams();

  // Repository parameter is always required
  const repoSlug = `${options.owner}/${options.repo}`;
  params.set("repo", repoSlug);

  // 1. Ref minimization: omit if matches defaultBranch or empty
  if (options.ref && options.ref.trim()) {
    const cleanRef = options.ref.trim();
    const isDefaultBranch =
      options.defaultBranch &&
      cleanRef.toLowerCase() === options.defaultBranch.trim().toLowerCase();

    if (!isDefaultBranch) {
      params.set("ref", cleanRef);
    }
  }

  // 2. Path minimization: omit if matches defaultPath or root "/"
  if (options.path && options.path.trim()) {
    let cleanPath = options.path.trim();
    // Sanitize path: reject dangerous protocols
    if (/^(javascript|data|vbscript):/i.test(cleanPath)) {
      cleanPath = "/";
    } else if (!cleanPath.startsWith("/")) {
      cleanPath = `/${cleanPath}`;
    }

    const effectiveDefaultPath = (options.defaultPath && options.defaultPath.trim()) || "/";
    const isDefaultPath = cleanPath === effectiveDefaultPath;

    if (!isDefaultPath && cleanPath !== "/") {
      params.set("path", cleanPath);
    }
  }

  // 3. View minimization: omit if matches defaultView or "preview"
  if (options.view) {
    const effectiveDefaultView = options.defaultView || "preview";
    const isDefaultView = options.view === effectiveDefaultView;

    if (!isDefaultView && options.view !== "preview") {
      params.set("view", options.view);
    }
  }

  return `${baseUrl}/?${params.toString()}`;
}

/**
 * Returns the relative public asset path for the specified badge style.
 */
export function getBadgeAssetPath(style: BadgeStyle): string {
  switch (style) {
    case "dark":
      return "/badges/try-in-playground-dark.svg";
    case "light":
      return "/badges/try-in-playground-light.svg";
    case "brand":
    default:
      return "/badges/try-in-playground.svg";
  }
}

/**
 * Returns the full badge image URL.
 */
export function getBadgeUrl(style: BadgeStyle, baseUrl = ""): string {
  const cleanBase = (baseUrl || "").trim().replace(/\/+$/, "");
  return `${cleanBase}${getBadgeAssetPath(style)}`;
}

/**
 * Generates a Markdown badge snippet for GitHub READMEs.
 */
export function generateBadgeMarkdown(
  linkUrl: string,
  badgeUrl: string,
  altText = "Try in Playground"
): string {
  return `[![${altText}](${badgeUrl})](${linkUrl})`;
}

/**
 * Generates an HTML badge snippet for documentation and websites.
 */
export function generateBadgeHtml(
  linkUrl: string,
  badgeUrl: string,
  altText = "Try in Playground"
): string {
  const safeLink = escapeHtml(linkUrl);
  const safeBadge = escapeHtml(badgeUrl);
  const safeAlt = escapeHtml(altText);

  return `<a href="${safeLink}" target="_blank" rel="noopener noreferrer">\n  <img src="${safeBadge}" alt="${safeAlt}" />\n</a>`;
}
