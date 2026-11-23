/**
 * PHP Version Compatibility Engine for Laravel Playground
 * Evaluates PHP runtime versions, Composer constraints, locked dependencies,
 * and installed package metadata against the active PHP-WASM runtime.
 */

export interface IncompatiblePackageInfo {
  name: string;
  version?: string;
  requiredPhp: string;
  reason: string;
}

export interface ProjectPhpCompatibilityResult {
  compatible: boolean;
  runtimeVersion: string;
  targetRuntimeVersion?: "8.3" | "8.4";
  rootPhpRequirement: string | null;
  rootRequiresNewerPhp: boolean;
  rootSatisfied: boolean;
  platformOverride: string | null;
  incompatiblePackages: IncompatiblePackageInfo[];
  missingExtensions: string[];
  canInstallCompatible: boolean;
  canSwitchRuntime?: boolean;
  recommendedRuntime?: "8.3" | "8.4";
  summary: string;
}

export const SUPPORTED_PHP_RUNTIMES = ["8.3", "8.4"] as const;
export type SupportedPhpRuntimeVersion = (typeof SUPPORTED_PHP_RUNTIMES)[number];

/**
 * Evaluates whether a PHP version constraint is supported by the Playground runtimes,
 * and determines the recommended target runtime version ("8.3" or "8.4").
 */
export function resolveTargetPhpVersion(constraint: string | null | undefined): {
  recommendedVersion: "8.3" | "8.4";
  supported: boolean;
  unsupportedReason?: string;
} {
  if (!constraint || !constraint.trim() || constraint === "*") {
    return { recommendedVersion: "8.3", supported: true };
  }

  const clean = constraint.trim();
  const satisfies83 = satisfiesPhpVersion("8.3.30", clean);
  const satisfies84 = satisfiesPhpVersion("8.4.17", clean);

  if (satisfies83 && !satisfies84) {
    return { recommendedVersion: "8.3", supported: true };
  }
  if (!satisfies83 && satisfies84) {
    return { recommendedVersion: "8.4", supported: true };
  }
  if (satisfies83 && satisfies84) {
    return { recommendedVersion: "8.3", supported: true };
  }

  return {
    recommendedVersion: "8.4",
    supported: false,
    unsupportedReason: `This project requires PHP ${clean}, but Playground for Laravel only supports PHP 8.3 and PHP 8.4.`
  };
}

export interface ParsedPhpVersionDetails {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
  prereleaseType: "dev" | "alpha" | "beta" | "rc" | "patch" | "other" | null;
  prereleaseNum: number;
}

/**
 * Parses a version string into detailed components including prereleases.
 */
export function parsePhpVersionDetails(versionStr: string): ParsedPhpVersionDetails {
  if (!versionStr || typeof versionStr !== "string") {
    return { major: 0, minor: 0, patch: 0, prerelease: null, prereleaseType: null, prereleaseNum: 0 };
  }
  const clean = versionStr
    .trim()
    .replace(/^php-?/i, "")
    .replace(/^v/i, "")
    .split("+")[0]!; // strip build metadata

  const match = clean.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-.]?([a-zA-Z]+)(?:[-.]?(\d+))?)?$/);
  if (!match) {
    const fallbackParts = clean.split(/[-.]/).map((p) => parseInt(p, 10));
    return {
      major: Number.isFinite(fallbackParts[0]) ? fallbackParts[0]! : 0,
      minor: Number.isFinite(fallbackParts[1]) ? fallbackParts[1]! : 0,
      patch: Number.isFinite(fallbackParts[2]) ? fallbackParts[2]! : 0,
      prerelease: null,
      prereleaseType: null,
      prereleaseNum: 0
    };
  }

  const major = parseInt(match[1] || "0", 10);
  const minor = parseInt(match[2] || "0", 10);
  const patch = parseInt(match[3] || "0", 10);
  const preTag = match[4]?.toLowerCase() || null;
  const preNum = match[5] ? parseInt(match[5], 10) : 0;

  let prereleaseType: "dev" | "alpha" | "beta" | "rc" | "patch" | "other" | null = null;
  if (preTag) {
    if (preTag.startsWith("dev")) prereleaseType = "dev";
    else if (preTag.startsWith("alpha") || preTag === "a") prereleaseType = "alpha";
    else if (preTag.startsWith("beta") || preTag === "b") prereleaseType = "beta";
    else if (preTag.startsWith("rc")) prereleaseType = "rc";
    else if (preTag.startsWith("patch") || preTag === "p") prereleaseType = "patch";
    else prereleaseType = "other";
  }

  return {
    major: Number.isFinite(major) ? major : 0,
    minor: Number.isFinite(minor) ? minor : 0,
    patch: Number.isFinite(patch) ? patch : 0,
    prerelease: preTag ? `${preTag}${preNum ? preNum : ""}` : null,
    prereleaseType,
    prereleaseNum: Number.isFinite(preNum) ? preNum : 0
  };
}

/**
 * Parses a version string into [major, minor, patch] numbers.
 * Strips leading 'v', 'php-', and any prerelease / build suffix (-dev, -rc, +build).
 */
export function parsePhpVersion(versionStr: string): [number, number, number] {
  const details = parsePhpVersionDetails(versionStr);
  return [details.major, details.minor, details.patch];
}

/**
 * Compares two PHP version strings.
 * Returns -1 if v1 < v2, 0 if v1 == v2, 1 if v1 > v2.
 */
export function comparePhpVersions(v1: string, v2: string): number {
  const p1 = parsePhpVersionDetails(v1);
  const p2 = parsePhpVersionDetails(v2);

  if (p1.major !== p2.major) return p1.major > p2.major ? 1 : -1;
  if (p1.minor !== p2.minor) return p1.minor > p2.minor ? 1 : -1;
  if (p1.patch !== p2.patch) return p1.patch > p2.patch ? 1 : -1;

  // Same major, minor, patch: compare prerelease
  // A version with NO prerelease is stable and GREATER than a version with a prerelease (e.g. 8.4.0 > 8.4.0RC1)
  if (!p1.prerelease && p2.prerelease) return 1;
  if (p1.prerelease && !p2.prerelease) return -1;
  if (!p1.prerelease && !p2.prerelease) return 0;

  // Both have prereleases: compare stability weights: dev (0) < alpha (1) < beta (2) < rc (3) < patch (4) < other (5)
  const weights: Record<string, number> = {
    dev: 0,
    alpha: 1,
    beta: 2,
    rc: 3,
    patch: 4,
    other: 5
  };
  const w1 = weights[p1.prereleaseType || "other"] ?? 5;
  const w2 = weights[p2.prereleaseType || "other"] ?? 5;
  if (w1 !== w2) return w1 > w2 ? 1 : -1;

  if (p1.prereleaseNum !== p2.prereleaseNum) {
    return p1.prereleaseNum > p2.prereleaseNum ? 1 : -1;
  }

  return (p1.prerelease || "").localeCompare(p2.prerelease || "");
}

/**
 * Normalizes hyphen ranges (e.g. "8.1 - 8.6") into standard comparison operators.
 * Follows Composer SemVer specification:
 * - "8.1 - 8.6" => ">=8.1.0 <8.7.0"
 * - "8.2 - 8.6" => ">=8.2.0 <8.7.0"
 * - "8.1.0 - 8.6.0" => ">=8.1.0 <=8.6.0"
 * - "1 - 2" => ">=1.0.0 <3.0.0"
 * - "8.1.0 - 8.6" => ">=8.1.0 <8.7.0"
 * - "8.1 - 8.6.0" => ">=8.1.0 <=8.6.0"
 */
export function normalizeHyphenRanges(expression: string): string {
  const hyphenRegex = /(^|[\s,|(])([0-9a-zA-Z._+*-]+)\s+-\s+([0-9a-zA-Z._+*-]+)(?=$|[\s,)|])/g;

  return expression.replace(hyphenRegex, (_match, prefix, leftRaw, rightRaw) => {
    const leftClean = leftRaw.trim().replace(/^v/i, "").replace(/^php-?/i, "");
    const rightClean = rightRaw.trim().replace(/^v/i, "").replace(/^php-?/i, "");

    const leftParts = leftClean.split(".").map((p: string) => parseInt(p, 10));
    const rightParts = rightClean.split(".").map((p: string) => parseInt(p, 10));

    const leftMaj = Number.isFinite(leftParts[0]) ? leftParts[0] : 0;
    const leftMin = Number.isFinite(leftParts[1]) ? leftParts[1] : 0;
    const leftPat = Number.isFinite(leftParts[2]) ? leftParts[2] : 0;
    const lowerBound = `>=${leftMaj}.${leftMin}.${leftPat}`;

    let upperBound: string;
    const rightSegs = rightClean.split(".");

    const hasWildcard =
      rightClean.endsWith(".*") ||
      rightClean.endsWith(".x") ||
      rightClean.endsWith(".X") ||
      rightClean === "*" ||
      rightClean.toLowerCase() === "x";

    if (rightSegs.length === 1 || (hasWildcard && rightSegs.length === 2)) {
      const nextMaj = (Number.isFinite(rightParts[0]) ? rightParts[0] : 0) + 1;
      upperBound = `<${nextMaj}.0.0`;
    } else if (rightSegs.length === 2 || (hasWildcard && rightSegs.length >= 3)) {
      const rightMaj = Number.isFinite(rightParts[0]) ? rightParts[0] : 0;
      const nextMin = (Number.isFinite(rightParts[1]) ? rightParts[1] : 0) + 1;
      upperBound = `<${rightMaj}.${nextMin}.0`;
    } else {
      upperBound = `<=${rightClean}`;
    }

    return `${prefix}${lowerBound} ${upperBound}`;
  });
}

/**
 * Evaluates a single atom constraint against a parsed version [maj, min, pat].
 */
function evaluateSingleConstraint(
  runtimeParts: [number, number, number],
  runtimeStr: string,
  atom: string
): boolean {
  const raw = atom.trim();
  if (!raw || raw === "*" || raw.toLowerCase() === "x") {
    return true;
  }

  // Wildcard patterns, e.g. "8.4.*" or "8.*"
  if (raw.endsWith(".*") || raw.endsWith(".x") || raw.endsWith(".X")) {
    const prefix = raw.slice(0, raw.length - 2).trim();
    const parts = prefix.split(".").map((p) => parseInt(p, 10));
    if (parts.length === 1 && Number.isFinite(parts[0])) {
      return runtimeParts[0] === parts[0];
    }
    if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
      return runtimeParts[0] === parts[0] && runtimeParts[1] === parts[1];
    }
    return true;
  }

  // Caret (^) constraint
  if (raw.startsWith("^")) {
    const targetStr = raw.slice(1).trim();
    const targetParts = targetStr.split(".").map((p) => parseInt(p, 10));
    const targetMajor = targetParts[0] ?? 0;
    const targetMinor = targetParts[1] ?? 0;
    const targetPatch = targetParts[2] ?? 0;

    // Minimum: targetVersion
    if (comparePhpVersions(runtimeStr, `${targetMajor}.${targetMinor}.${targetPatch}`) < 0) {
      return false;
    }

    // Maximum:
    if (targetMajor > 0) {
      // ^8.3 means < 9.0.0
      return runtimeParts[0] === targetMajor;
    }
    if (targetMinor > 0) {
      // ^0.3 means < 0.4.0
      return runtimeParts[0] === 0 && runtimeParts[1] === targetMinor;
    }
    // ^0.0.3 means < 0.0.4
    return runtimeParts[0] === 0 && runtimeParts[1] === 0 && runtimeParts[2] === targetPatch;
  }

  // Tilde (~) constraint
  if (raw.startsWith("~")) {
    const targetStr = raw.slice(1).trim();
    const targetParts = targetStr.split(".").map((p) => parseInt(p, 10));
    const targetMajor = targetParts[0] ?? 0;
    const targetMinor = targetParts[1] ?? 0;
    const targetPatch = targetParts[2] ?? 0;

    if (comparePhpVersions(runtimeStr, `${targetMajor}.${targetMinor}.${targetPatch}`) < 0) {
      return false;
    }

    if (targetParts.length >= 3) {
      // ~8.3.0 means >= 8.3.0, < 8.4.0
      return runtimeParts[0] === targetMajor && runtimeParts[1] === targetMinor;
    }
    // ~8.3 means >= 8.3.0, < 9.0.0
    return runtimeParts[0] === targetMajor;
  }

  // Relational operators
  if (raw.startsWith(">=")) {
    const target = raw.slice(2).trim();
    return comparePhpVersions(runtimeStr, target) >= 0;
  }
  if (raw.startsWith(">")) {
    const target = raw.slice(1).trim();
    return comparePhpVersions(runtimeStr, target) > 0;
  }
  if (raw.startsWith("<=")) {
    const target = raw.slice(2).trim();
    return comparePhpVersions(runtimeStr, target) <= 0;
  }
  if (raw.startsWith("<")) {
    const target = raw.slice(1).trim();
    return comparePhpVersions(runtimeStr, target) < 0;
  }
  if (raw.startsWith("!=") || raw.startsWith("<>")) {
    const target = raw.replace(/^(!=|<>)/, "").trim();
    return comparePhpVersions(runtimeStr, target) !== 0;
  }
  if (raw.startsWith("==") || raw.startsWith("=")) {
    const target = raw.replace(/^={1,2}/, "").trim();
    return comparePhpVersions(runtimeStr, target) === 0;
  }

  // Bare version e.g. "8.4" or "8.4.0"
  const bareParts = raw.split(".").map((p) => parseInt(p, 10));
  if (bareParts.length === 2 && Number.isFinite(bareParts[0]) && Number.isFinite(bareParts[1])) {
    return runtimeParts[0] === bareParts[0] && runtimeParts[1] === bareParts[1];
  }
  return comparePhpVersions(runtimeStr, raw) === 0;
}

/**
 * Checks whether a runtime PHP version satisfies a Composer constraint.
 * E.g. satisfiesPhpVersion("8.3.30", "^8.3") -> true
 * satisfiesPhpVersion("8.3.30", "^8.4") -> false
 * satisfiesPhpVersion("8.3.30", "^8.2 || ^8.3") -> true
 * satisfiesPhpVersion("8.3.30", ">=8.2 <8.5") -> true
 */
export function satisfiesPhpVersion(runtimeVersion: string, constraint: string | null | undefined): boolean {
  if (!constraint || typeof constraint !== "string") {
    return true;
  }
  const cleanConstraint = constraint.trim();
  if (!cleanConstraint || cleanConstraint === "*") {
    return true;
  }

  // 1. Normalize hyphen ranges across the constraint according to Composer semantics
  const normalizedConstraint = normalizeHyphenRanges(cleanConstraint);

  const runtimeParts = parsePhpVersion(runtimeVersion);
  const runtimeStr = runtimeVersion.trim().replace(/^php-?/i, "").replace(/^v/i, "");

  // 2. Split by OR operators: "||" or "|"
  const orBranches = normalizedConstraint.split(/\|\||\|/).map((b) => b.trim()).filter(Boolean);
  if (orBranches.length === 0) return true;

  return orBranches.some((branch) => {
    // Within an OR branch, expressions can be separated by comma "," or space " " (AND)
    // Avoid splitting `>= 8.4` into `>` and `8.4` by normalizing operators first
    const normalizedBranch = branch
      .replace(/([><!=~^]+)\s+/g, "$1")
      .replace(/,/g, " ");

    const andAtoms = normalizedBranch.split(/\s+/).map((a) => a.trim()).filter(Boolean);
    if (andAtoms.length === 0) return true;

    return andAtoms.every((atom) => evaluateSingleConstraint(runtimeParts, runtimeStr, atom));
  });
}

/**
 * Determines whether a constraint strictly demands a higher PHP version than the runtime.
 */
export function doesConstraintRequireHigherPhp(runtimeVersion: string, constraint: string): boolean {
  if (satisfiesPhpVersion(runtimeVersion, constraint)) {
    return false;
  }
  const normalized = normalizeHyphenRanges(constraint);
  const orBranches = normalized.split(/\|\||\|/).map((b) => b.trim()).filter(Boolean);

  return orBranches.some((branch) => {
    const gteMatch = branch.match(/>=?\s*(\d+(?:\.\d+)*)/);
    if (gteMatch && gteMatch[1]) {
      return comparePhpVersions(gteMatch[1], runtimeVersion) > 0;
    }
    const caretMatch = branch.match(/\^\s*(\d+(?:\.\d+)*)/);
    if (caretMatch && caretMatch[1]) {
      return comparePhpVersions(caretMatch[1], runtimeVersion) > 0;
    }
    const tildeMatch = branch.match(/~\s*(\d+(?:\.\d+)*)/);
    if (tildeMatch && tildeMatch[1]) {
      return comparePhpVersions(tildeMatch[1], runtimeVersion) > 0;
    }
    const wildcardMatch = branch.match(/(\d+\.\d+)\.\*/);
    if (wildcardMatch && wildcardMatch[1]) {
      return comparePhpVersions(wildcardMatch[1], runtimeVersion) > 0;
    }
    const bareMatch = branch.match(/^\s*(\d+(?:\.\d+)*)\s*$/);
    if (bareMatch && bareMatch[1]) {
      return comparePhpVersions(bareMatch[1], runtimeVersion) > 0;
    }
    return false;
  });
}

/**
 * Inspects a project's PHP version compatibility using root composer.json,
 * composer.lock, and/or installed.json.
 */
export function inspectProjectPhpCompatibility(params: {
  rootComposerJson?: any;
  composerLock?: any;
  installedJson?: any;
  platformCheckContent?: string;
  runtimeVersion: string;
  availableExtensions?: string[];
}): ProjectPhpCompatibilityResult {
  const {
    rootComposerJson,
    composerLock,
    installedJson,
    platformCheckContent,
    runtimeVersion,
    availableExtensions = []
  } = params;

  const availableExtSet = new Set(availableExtensions.map((e) => e.toLowerCase()));
  const incompatiblePackages: IncompatiblePackageInfo[] = [];
  const missingExtensions: string[] = [];

  let rootPhpRequirement: string | null = null;
  let rootRequiresNewerPhp = false;
  let rootSatisfied = true;
  let platformOverride: string | null = null;

  // 1. Inspect root composer.json
  if (rootComposerJson && typeof rootComposerJson === "object") {
    const reqPhp = rootComposerJson.require?.["php"];
    if (typeof reqPhp === "string" && reqPhp.trim()) {
      rootPhpRequirement = reqPhp.trim();
      rootSatisfied = satisfiesPhpVersion(runtimeVersion, rootPhpRequirement);
      if (!rootSatisfied) {
        rootRequiresNewerPhp = doesConstraintRequireHigherPhp(runtimeVersion, rootPhpRequirement);
      }
    }

    const platformPhp = rootComposerJson.config?.platform?.["php"];
    if (typeof platformPhp === "string" && platformPhp.trim()) {
      platformOverride = platformPhp.trim();
    }

    // Check root required extensions
    if (rootComposerJson.require && typeof rootComposerJson.require === "object") {
      for (const [dep, _constraint] of Object.entries(rootComposerJson.require)) {
        if (dep.startsWith("ext-")) {
          const ext = dep.slice(4).toLowerCase();
          if (availableExtSet.size > 0 && !availableExtSet.has(ext)) {
            missingExtensions.push(ext);
          }
        }
      }
    }
  }

  // 2. Inspect composer.lock packages
  const recordIncompatiblePackage = (pkg: any) => {
    if (!pkg || typeof pkg !== "object" || !pkg.name) return;
    const pkgName = String(pkg.name);
    const pkgVersion = typeof pkg.version === "string" ? pkg.version : undefined;
    const req = pkg.require;

    if (req && typeof req === "object" && typeof req["php"] === "string") {
      const phpReq = req["php"].trim();
      if (!satisfiesPhpVersion(runtimeVersion, phpReq)) {
        if (!incompatiblePackages.some((p) => p.name === pkgName)) {
          incompatiblePackages.push({
            name: pkgName,
            version: pkgVersion,
            requiredPhp: phpReq,
            reason: `Requires PHP ${phpReq}, but active runtime is PHP ${runtimeVersion}`
          });
        }
      }
    }

    if (req && typeof req === "object") {
      for (const [dep] of Object.entries(req)) {
        if (dep.startsWith("ext-")) {
          const ext = dep.slice(4).toLowerCase();
          if (availableExtSet.size > 0 && !availableExtSet.has(ext)) {
            if (!missingExtensions.includes(ext)) {
              missingExtensions.push(ext);
            }
          }
        }
      }
    }
  };

  if (composerLock && typeof composerLock === "object") {
    if (Array.isArray(composerLock.packages)) {
      for (const p of composerLock.packages) recordIncompatiblePackage(p);
    }
    if (Array.isArray(composerLock["packages-dev"])) {
      for (const p of composerLock["packages-dev"]) recordIncompatiblePackage(p);
    }
  }

  // 3. Inspect installed.json if present
  if (installedJson && typeof installedJson === "object") {
    const pkgs = Array.isArray(installedJson.packages)
      ? installedJson.packages
      : Array.isArray(installedJson)
      ? installedJson
      : [];
    for (const p of pkgs) recordIncompatiblePackage(p);
  }

  // 4. Inspect platform_check.php if present
  if (platformCheckContent && typeof platformCheckContent === "string") {
    const runtimeId = (() => {
      const [maj, min, pat] = parsePhpVersion(runtimeVersion);
      return maj * 10000 + min * 100 + pat;
    })();

    // Minimum check, e.g. !(PHP_VERSION_ID >= 80400)
    const minMatch = platformCheckContent.match(/PHP_VERSION_ID\s*>=\s*(\d+)/i);
    if (minMatch && minMatch[1]) {
      const minId = parseInt(minMatch[1], 10);
      if (runtimeId < minId) {
        const minMaj = Math.floor(minId / 10000);
        const minMin = Math.floor((minId % 10000) / 100);
        const minPat = minId % 100;
        const requiredStr = `>= ${minMaj}.${minMin}.${minPat}`;
        if (!incompatiblePackages.some((p) => p.name === "composer/platform_check")) {
          incompatiblePackages.push({
            name: "composer/platform_check",
            requiredPhp: requiredStr,
            reason: `Composer platform_check requires PHP ${requiredStr}, but runtime is PHP ${runtimeVersion}`
          });
        }
      }
    }

    // Maximum check, e.g. !(PHP_VERSION_ID < 80700)
    const maxMatch = platformCheckContent.match(/PHP_VERSION_ID\s*<\s*(\d+)/i);
    if (maxMatch && maxMatch[1]) {
      const maxId = parseInt(maxMatch[1], 10);
      if (runtimeId >= maxId) {
        const maxMaj = Math.floor(maxId / 10000);
        const maxMin = Math.floor((maxId % 10000) / 100);
        const maxPat = maxId % 100;
        const requiredStr = `< ${maxMaj}.${maxMin}.${maxPat}`;
        if (!incompatiblePackages.some((p) => p.name === "composer/platform_check")) {
          incompatiblePackages.push({
            name: "composer/platform_check",
            requiredPhp: requiredStr,
            reason: `Composer platform_check requires PHP ${requiredStr}, but runtime is PHP ${runtimeVersion}`
          });
        }
      }
    }
  }

  const isCompatible = rootSatisfied && incompatiblePackages.length === 0 && missingExtensions.length === 0;
  const targetResolution = resolveTargetPhpVersion(rootPhpRequirement);
  const recommendedRuntime = targetResolution.recommendedVersion;
  const canSwitchRuntime = !rootSatisfied && targetResolution.supported && (
    (runtimeVersion.startsWith("8.3") && recommendedRuntime === "8.4") ||
    (runtimeVersion.startsWith("8.4") && recommendedRuntime === "8.3")
  );

  // If root demands a higher PHP version (e.g. ^8.4), we do NOT downgrade project requirements.
  // If root allows PHP 8.3 (e.g. ^8.2), but lock has newer packages, we CAN install compatible versions.
  const canInstallCompatible = !rootRequiresNewerPhp && incompatiblePackages.length > 0;

  let summary = `All dependencies are compatible with PHP ${runtimeVersion}.`;
  if (rootRequiresNewerPhp && rootPhpRequirement) {
    if (!targetResolution.supported) {
      summary = `This project requires PHP ${rootPhpRequirement}, but the playground runtime is PHP ${runtimeVersion}. The current runtime cannot execute this project. Supported runtimes are PHP 8.3 and PHP 8.4.`;
    } else if (canSwitchRuntime) {
      summary = `This project requires PHP ${rootPhpRequirement}, but the playground runtime is PHP ${runtimeVersion}. The current runtime cannot execute this project. Switch to PHP ${recommendedRuntime} runtime to run this project.`;
    } else {
      summary = `This project requires PHP ${rootPhpRequirement}, but the playground runtime is PHP ${runtimeVersion}. The current runtime cannot execute this project.`;
    }
  } else if (incompatiblePackages.length > 0) {
    const first = incompatiblePackages[0]!;
    summary = `Package ${first.name}${first.version ? ` (${first.version})` : ""} requires PHP ${first.requiredPhp}, which is incompatible with runtime PHP ${runtimeVersion}.`;
  } else if (missingExtensions.length > 0) {
    summary = `Missing required PHP extension(s): ${missingExtensions.join(", ")}.`;
  }

  return {
    compatible: isCompatible,
    runtimeVersion,
    targetRuntimeVersion: recommendedRuntime,
    rootPhpRequirement,
    rootRequiresNewerPhp,
    rootSatisfied,
    platformOverride,
    incompatiblePackages,
    missingExtensions,
    canInstallCompatible,
    canSwitchRuntime,
    recommendedRuntime,
    summary
  };
}

