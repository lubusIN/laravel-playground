import { unpackProjectArchive } from "./projectArchive";
import type { PlaygroundApi } from "../php/client";
import type { DeploymentConfig } from "./deploymentConfig";
import { fetchRawGitHubAssetBytes, fetchRemotePlaygroundConfig } from "./linkGeneratorService";
import {
  computePlaygroundConfigHash,
  discoverPlaygroundConfigFromWorkspace,
  discoverPlaygroundConfigFromZip,
  getContrastRatio,
  MIN_PRIMARY_WHITE_CONTRAST,
  normalizeHexColor,
  validateBrandingAssetPath,
  validateWebsiteUrl,
  type PlaygroundConfigV1,
} from "./playgroundConfig";

export const DEFAULT_BRAND_PRIMARY = "#ef3028";
export const DEFAULT_BRAND_PRIMARY_HOVER = "#dc2626";
export const DEFAULT_BRAND_PRIMARY_FOREGROUND = "#ffffff";
export const DEFAULT_DOCUMENT_TITLE = "Playground for Laravel";
export const DEFAULT_FAVICON_HREF = "/favicon.svg";

export const MAX_SVG_ASSET_BYTES = 262_144; // 256 KiB
export const MAX_BINARY_ASSET_BYTES = 524_288; // 512 KiB
const MAX_FAST_BOOT_CACHE_CHARS = 150_000;
const DEDICATED_FAST_BOOT_STORAGE_KEY = "lp:branding:dedicated:v1";
const BRANDING_IDB_NAME = "lp-branding-cache-v1";
const BRANDING_IDB_STORE = "branding";

export interface ResolvedBrandingAssetUrls {
  logo?: string;
  logoDark?: string;
  favicon?: string;
}

export interface ResolvedBranding {
  source: "default" | "project" | "dedicated";
  appName: string;
  documentTitle: string;
  description?: string;
  primaryColor: string;
  primaryHover: string;
  primaryForeground: string;
  primaryTint: string;
  primaryRing: string;
  website?: string;
  assets: ResolvedBrandingAssetUrls;
  faviconHref: string;
  isCustomShellBranded: boolean;
  showPoweredBy: boolean;
  warnings: string[];
  sourceFile?: string | null;
  projectId?: string;
  repoFullName?: string;
  ref?: string;
  commitSha?: string;
  configHash?: string;
  repoNetworking?: import("./playgroundConfig").NetworkingConfig;
}

export const DEFAULT_PLAYGROUND_BRANDING: ResolvedBranding = {
  source: "default",
  appName: "Playground for Laravel",
  documentTitle: DEFAULT_DOCUMENT_TITLE,
  primaryColor: DEFAULT_BRAND_PRIMARY,
  primaryHover: DEFAULT_BRAND_PRIMARY_HOVER,
  primaryForeground: DEFAULT_BRAND_PRIMARY_FOREGROUND,
  primaryTint: "rgba(239, 48, 40, 0.1)",
  primaryRing: "rgba(239, 48, 40, 0.25)",
  assets: {},
  faviconHref: DEFAULT_FAVICON_HREF,
  isCustomShellBranded: false,
  showPoweredBy: false,
  warnings: [],
};

function uint8ToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function utf8ToBase64(text: string): string {
  return uint8ToBase64(new TextEncoder().encode(text));
}

function formatReadableRepoName(repoFullName?: string): string {
  if (!repoFullName) return "Playground for Laravel";
  const repoPart = repoFullName.includes("/") ? repoFullName.split("/").pop() || repoFullName : repoFullName;
  const words = repoPart
    .replace(/[-_.]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  return words.join(" ") || "Project";
}

function computeDarkerShade(hex: string, factor = 0.86): string {
  const clean = normalizeHexColor(hex);
  if (!clean) return DEFAULT_BRAND_PRIMARY_HOVER;
  const r = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(1, 3), 16) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(3, 5), 16) * factor)));
  const b = Math.max(0, Math.min(255, Math.round(parseInt(clean.slice(5, 7), 16) * factor)));
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = normalizeHexColor(hex) || DEFAULT_BRAND_PRIMARY;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveAccentPalette(
  rawColor?: unknown
): {
  primaryColor: string;
  primaryHover: string;
  primaryForeground: string;
  primaryTint: string;
  primaryRing: string;
  warning?: string;
} {
  if (rawColor === undefined || rawColor === null || rawColor === "") {
    return {
      primaryColor: DEFAULT_BRAND_PRIMARY,
      primaryHover: DEFAULT_BRAND_PRIMARY_HOVER,
      primaryForeground: DEFAULT_BRAND_PRIMARY_FOREGROUND,
      primaryTint: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.1),
      primaryRing: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.25),
    };
  }

  const normalized = normalizeHexColor(rawColor);
  if (!normalized) {
    return {
      primaryColor: DEFAULT_BRAND_PRIMARY,
      primaryHover: DEFAULT_BRAND_PRIMARY_HOVER,
      primaryForeground: DEFAULT_BRAND_PRIMARY_FOREGROUND,
      primaryTint: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.1),
      primaryRing: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.25),
      warning: `Ignored invalid primary color "${String(rawColor)}"; using default accent color.`,
    };
  }

  const whiteContrast = getContrastRatio(normalized, "#ffffff");
  if (whiteContrast < MIN_PRIMARY_WHITE_CONTRAST) {
    return {
      primaryColor: DEFAULT_BRAND_PRIMARY,
      primaryHover: DEFAULT_BRAND_PRIMARY_HOVER,
      primaryForeground: DEFAULT_BRAND_PRIMARY_FOREGROUND,
      primaryTint: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.1),
      primaryRing: hexToRgba(DEFAULT_BRAND_PRIMARY, 0.25),
      warning: `Ignored low-contrast primary color "${normalized}" (${whiteContrast.toFixed(2)}:1 < ${MIN_PRIMARY_WHITE_CONTRAST}:1); using default accent color.`,
    };
  }

  const darkContrast = getContrastRatio(normalized, "#09090b");
  const primaryForeground =
    whiteContrast >= 4.5 || whiteContrast >= darkContrast ? "#ffffff" : "#09090b";

  return {
    primaryColor: normalized,
    primaryHover: computeDarkerShade(normalized),
    primaryForeground,
    primaryTint: hexToRgba(normalized, 0.1),
    primaryRing: hexToRgba(normalized, 0.25),
  };
}

/**
 * Strictly validates and sanitizes SVG bytes before turning them into an isolated data: URI.
 * Rejects scripts, XML entities/DTDs, foreignObject, embedded frames/objects, inline event
 * handlers, javascript:/vbscript:/data: URIs, @import rules, and external HTTP/HTTPS references.
 */
export function sanitizeSvgAssetBytes(
  bytes: Uint8Array,
  assetLabel = "svg"
): { valid: boolean; dataUrl?: string; sanitizedText?: string; error?: string } {
  if (!bytes || bytes.byteLength === 0) {
    return { valid: false, error: `SVG asset "${assetLabel}" is empty.` };
  }
  if (bytes.byteLength > MAX_SVG_ASSET_BYTES) {
    return {
      valid: false,
      error: `SVG asset "${assetLabel}" exceeds maximum size (${MAX_SVG_ASSET_BYTES} bytes).`,
    };
  }

  let rawText: string;
  try {
    rawText = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { valid: false, error: `SVG asset "${assetLabel}" is not valid UTF-8.` };
  }

  let text = rawText.replace(/^\uFEFF/, "").trim();
  // Strip XML declaration and XML comments cleanly before checking content
  text = text.replace(/<\?xml[\s\S]*?\?>/gi, "").replace(/<!--[\s\S]*?-->/g, "").trim();

  if (!text || !/^<svg[\s>]/i.test(text) || !/<\/svg>\s*$/i.test(text)) {
    return { valid: false, error: `SVG asset "${assetLabel}" must contain a valid <svg> root element.` };
  }

  const forbiddenPatterns: Array<{ pattern: RegExp; reason: string }> = [
    { pattern: /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST)/i, reason: "DTD/XML entity declarations are forbidden" },
    { pattern: /<\s*script\b/i, reason: "<script> tags are forbidden" },
    { pattern: /<\s*foreignObject\b/i, reason: "<foreignObject> elements are forbidden" },
    { pattern: /<\s*(iframe|object|embed|applet|meta|link|base|audio|video)\b/i, reason: "Active HTML elements are forbidden" },
    { pattern: /<\s*(image|feImage)\b/i, reason: "External/embedded image elements inside SVG are forbidden" },
    { pattern: /\bon[a-z]+\s*=/i, reason: "Inline DOM event handlers are forbidden" },
    { pattern: /(?:javascript|vbscript)\s*:/i, reason: "Executable URI schemes are forbidden" },
    { pattern: /\bdata\s*:/i, reason: "Nested data: URIs inside SVG are forbidden" },
    { pattern: /@import\b/i, reason: "CSS @import rules are forbidden in SVG" },
    { pattern: /url\s*\(\s*['"]?\s*(?:https?:|\/\/|data:)/i, reason: "External CSS url() references are forbidden in SVG" },
    {
      pattern: /\b(?:href|xlink:href|src|action|formaction)\s*=\s*['"]\s*(?!#)/i,
      reason: "External href/src targets are forbidden in SVG (only local #fragment references allowed)",
    },
  ];

  for (const check of forbiddenPatterns) {
    if (check.pattern.test(text)) {
      return {
        valid: false,
        error: `Rejected unsafe SVG asset "${assetLabel}": ${check.reason}.`,
      };
    }
  }

  // Additional browser DOMParser structural verification when available
  if (typeof DOMParser !== "undefined") {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(text, "image/svg+xml");
      const parserError = doc.querySelector("parsererror");
      const root = doc.documentElement;
      if (parserError || !root || root.tagName.toLowerCase() !== "svg") {
        return { valid: false, error: `Malformed XML in SVG asset "${assetLabel}".` };
      }
      const allElements = [root, ...Array.from(root.querySelectorAll("*"))];
      const allowedTags = new Set([
        "svg", "g", "defs", "lineargradient", "radialgradient", "stop",
        "clippath", "mask", "pattern", "path", "rect", "circle", "ellipse",
        "line", "polyline", "polygon", "text", "tspan", "title", "desc",
        "symbol", "use", "style", "filter", "fedropshadow", "fegaussianblur",
        "feoffset", "feblend", "fecolormatrix",
      ]);
      for (const el of allElements) {
        const tag = el.tagName.toLowerCase();
        if (!allowedTags.has(tag)) {
          return {
            valid: false,
            error: `Disallowed SVG element <${el.tagName}> in "${assetLabel}".`,
          };
        }
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim();
          if (name.startsWith("on")) {
            return { valid: false, error: `Forbidden attribute "${attr.name}" in SVG asset "${assetLabel}".` };
          }
          if ((name === "href" || name === "xlink:href" || name === "src") && !val.startsWith("#")) {
            return {
              valid: false,
              error: `External reference "${val}" in attribute "${attr.name}" is forbidden.`,
            };
          }
          if (/javascript:|vbscript:|https?:|\/\//i.test(val) && name !== "xmlns" && !name.startsWith("xmlns:")) {
            return {
              valid: false,
              error: `Unsafe URL value in attribute "${attr.name}" of SVG asset "${assetLabel}".`,
            };
          }
        }
      }
    } catch {
      return { valid: false, error: `Failed to parse SVG asset "${assetLabel}".` };
    }
  }

  return {
    valid: true,
    sanitizedText: text,
    dataUrl: `data:image/svg+xml;base64,${utf8ToBase64(text)}`,
  };
}

function getBinaryImageMime(resolvedPath: string, bytes: Uint8Array): string | null {
  const lower = resolvedPath.toLowerCase();
  if (lower.endsWith(".png")) {
    if (
      bytes.length >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    ) {
      return "image/png";
    }
    return null;
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return "image/jpeg";
    }
    return null;
  }
  if (lower.endsWith(".webp")) {
    if (
      bytes.length >= 12 &&
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50
    ) {
      return "image/webp";
    }
    return null;
  }
  if (lower.endsWith(".ico")) {
    if (
      bytes.length >= 4 &&
      bytes[0] === 0x00 &&
      bytes[1] === 0x00 &&
      (bytes[2] === 0x01 || bytes[2] === 0x02) &&
      bytes[3] === 0x00
    ) {
      return "image/x-icon";
    }
    return null;
  }
  return null;
}

/**
 * Validates and safely encodes any allowed `_playground/` branding asset (.svg or binary image)
 * into an isolated `data:` URL.
 */
export function sanitizeAndEncodeBrandingAsset(
  resolvedPath: string,
  bytes: Uint8Array
): { valid: boolean; dataUrl?: string; error?: string } {
  const pathCheck = validateBrandingAssetPath(resolvedPath, "");
  if (!pathCheck.valid || !pathCheck.resolvedPath) {
    return { valid: false, error: pathCheck.error || `Unsafe branding asset path "${resolvedPath}".` };
  }

  const lower = pathCheck.resolvedPath.toLowerCase();
  if (lower.endsWith(".svg")) {
    const svgRes = sanitizeSvgAssetBytes(bytes, pathCheck.resolvedPath);
    return { valid: svgRes.valid, dataUrl: svgRes.dataUrl, error: svgRes.error };
  }

  if (!bytes || bytes.byteLength === 0) {
    return { valid: false, error: `Image asset "${pathCheck.resolvedPath}" is empty.` };
  }
  if (bytes.byteLength > MAX_BINARY_ASSET_BYTES) {
    return {
      valid: false,
      error: `Image asset "${pathCheck.resolvedPath}" exceeds maximum size (${MAX_BINARY_ASSET_BYTES} bytes).`,
    };
  }

  const mime = getBinaryImageMime(pathCheck.resolvedPath, bytes);
  if (!mime) {
    return {
      valid: false,
      error: `File signature of "${pathCheck.resolvedPath}" does not match its declared extension.`,
    };
  }

  return {
    valid: true,
    dataUrl: `data:${mime};base64,${uint8ToBase64(bytes)}`,
  };
}

export interface ResolveBrandingOptions {
  deploymentConfig: DeploymentConfig;
  config?: PlaygroundConfigV1 | null;
  sourceFile?: string | null;
  configDir?: string;
  repoFullName?: string;
  ref?: string;
  commitSha?: string;
  projectId?: string;
  fallbackProjectName?: string;
  loadAssetBytes?: (resolvedAssetPath: string) => Promise<Uint8Array | null>;
  initialWarnings?: string[];
}

/**
 * Centralized, typed branding resolver that enforces deployment permissions,
 * resolves relative `_playground/` assets securely, validates colors and URLs,
 * and produces clean fallbacks on any error.
 */
export async function resolveBranding(
  options: ResolveBrandingOptions
): Promise<ResolvedBranding> {
  const warnings: string[] = [...(options.initialWarnings || [])];
  const { deploymentConfig, config } = options;

  const normalizedTargetRepo = options.repoFullName?.trim().toLowerCase();
  const normalizedDedicatedRepo = deploymentConfig.repository?.fullName?.trim().toLowerCase();

  const isDedicatedShell =
    deploymentConfig.mode === "dedicated" &&
    Boolean(normalizedDedicatedRepo) &&
    Boolean(normalizedTargetRepo) &&
    normalizedDedicatedRepo === normalizedTargetRepo;

  const configHash = config ? computePlaygroundConfigHash(config) : undefined;
  const fallbackName =
    options.fallbackProjectName?.trim() ||
    (options.repoFullName ? formatReadableRepoName(options.repoFullName) : "Playground for Laravel");

  const rawBranding = config?.branding;
  const effectiveName =
    (typeof rawBranding?.title === "string" && rawBranding.title.trim()) ||
    (typeof config?.name === "string" && config.name.trim()) ||
    fallbackName;

  const description =
    typeof config?.description === "string" && config.description.trim()
      ? config.description.trim()
      : undefined;

  let website: string | undefined = undefined;
  if (rawBranding?.website) {
    const webCheck = validateWebsiteUrl(rawBranding.website);
    if (webCheck.valid && webCheck.normalizedUrl) {
      website = webCheck.normalizedUrl;
    } else if (webCheck.error) {
      warnings.push(webCheck.error);
    }
  }

  // Only dedicated deployments for the configured repository may customize primary accent color or favicon
  const palette = isDedicatedShell
    ? resolveAccentPalette(rawBranding?.primaryColor)
    : resolveAccentPalette(undefined);
  if (palette.warning) {
    warnings.push(palette.warning);
  }

  const assets: ResolvedBrandingAssetUrls = {};
  const configDir = options.configDir ?? (options.sourceFile === "_playground/config.json" ? "_playground" : "");

  if (rawBranding && options.loadAssetBytes) {
    const assetRequests: Array<{ key: keyof ResolvedBrandingAssetUrls; rawPath?: string }> = [
      { key: "logo", rawPath: rawBranding.logo },
      { key: "logoDark", rawPath: rawBranding.logoDark },
      // Favicon is only loaded/used when dedicated shell branding is active
      ...(isDedicatedShell ? [{ key: "favicon" as const, rawPath: rawBranding.favicon }] : []),
    ];

    await Promise.all(
      assetRequests.map(async ({ key, rawPath }) => {
        if (!rawPath) return;
        const effectiveConfigDir = rawPath.trim().startsWith("_playground/") ? "" : configDir;
        const pathCheck = validateBrandingAssetPath(rawPath, effectiveConfigDir);
        if (!pathCheck.valid || !pathCheck.resolvedPath) {
          warnings.push(pathCheck.error || `Rejected unsafe ${key} asset path "${rawPath}".`);
          return;
        }
        try {
          const bytes = await options.loadAssetBytes!(pathCheck.resolvedPath);
          if (!bytes) {
            warnings.push(`Missing branding asset "${pathCheck.resolvedPath}".`);
            return;
          }
          const sanitized = sanitizeAndEncodeBrandingAsset(pathCheck.resolvedPath, bytes);
          if (!sanitized.valid || !sanitized.dataUrl) {
            warnings.push(sanitized.error || `Invalid branding asset "${pathCheck.resolvedPath}".`);
            return;
          }
          assets[key] = sanitized.dataUrl;
        } catch (err: any) {
          warnings.push(`Failed to load branding asset "${pathCheck.resolvedPath}": ${err?.message || err}`);
        }
      })
    );
  }

  if (!isDedicatedShell && !config && !options.repoFullName && !options.fallbackProjectName) {
    return {
      ...DEFAULT_PLAYGROUND_BRANDING,
      warnings,
      projectId: options.projectId,
    };
  }

  return {
    source: isDedicatedShell ? "dedicated" : config || options.repoFullName ? "project" : "default",
    appName: effectiveName,
    documentTitle: isDedicatedShell ? effectiveName : DEFAULT_DOCUMENT_TITLE,
    description,
    primaryColor: palette.primaryColor,
    primaryHover: palette.primaryHover,
    primaryForeground: palette.primaryForeground,
    primaryTint: palette.primaryTint,
    primaryRing: palette.primaryRing,
    website,
    assets,
    faviconHref: isDedicatedShell && assets.favicon ? assets.favicon : DEFAULT_FAVICON_HREF,
    isCustomShellBranded: isDedicatedShell,
    showPoweredBy: isDedicatedShell,
    warnings,
    sourceFile: options.sourceFile ?? null,
    projectId: options.projectId,
    repoFullName: options.repoFullName,
    ref: options.ref,
    commitSha: options.commitSha,
    configHash,
    ...(config?.networking ? { repoNetworking: config.networking } : {}),
  };
}

// =============================================================================
// IndexedDB + Fast-Boot Dedicated Cache
// =============================================================================

interface StoredBrandingCacheEntry {
  cacheKey: string;
  repoFullName?: string;
  projectId?: string;
  commitSha?: string;
  configHash?: string;
  branding: ResolvedBranding;
  updatedAt: number;
}

function openBrandingDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(BRANDING_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(BRANDING_IDB_STORE)) {
          db.createObjectStore(BRANDING_IDB_STORE, { keyPath: "cacheKey" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbGetBrandingEntry(cacheKey: string): Promise<StoredBrandingCacheEntry | null> {
  const db = await openBrandingDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BRANDING_IDB_STORE, "readonly");
      const req = tx.objectStore(BRANDING_IDB_STORE).get(cacheKey);
      req.onsuccess = () => {
        db.close();
        resolve((req.result as StoredBrandingCacheEntry) || null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(null);
    }
  });
}

async function idbPutBrandingEntry(entry: StoredBrandingCacheEntry): Promise<void> {
  const db = await openBrandingDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BRANDING_IDB_STORE, "readwrite");
      tx.objectStore(BRANDING_IDB_STORE).put(entry);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}

async function idbDeleteBrandingEntry(cacheKey: string): Promise<void> {
  const db = await openBrandingDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(BRANDING_IDB_STORE, "readwrite");
      tx.objectStore(BRANDING_IDB_STORE).delete(cacheKey);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}

export function getRepoBrandingCacheKey(repoFullName: string): string {
  return `repo:${repoFullName.trim().toLowerCase()}`;
}

export function getProjectBrandingCacheKey(projectId: string): string {
  return `project:${projectId.trim()}`;
}

/**
 * Synchronous read of the dedicated deployment fast-boot branding cache so returning visitors
 * avoid flashing Playground branding before async IDB/GitHub resolution finishes.
 */
export function getDedicatedFastBootBranding(
  deploymentConfig: DeploymentConfig
): ResolvedBranding | null {
  if (deploymentConfig.mode !== "dedicated" || !deploymentConfig.repository) return null;
  if (typeof window === "undefined" || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(DEDICATED_FAST_BOOT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      repoFullName?: string;
      ref?: string;
      branding?: ResolvedBranding;
    };
    if (
      !parsed?.branding ||
      parsed.repoFullName?.toLowerCase() !== deploymentConfig.repository.fullName.toLowerCase() ||
      (deploymentConfig.ref || "") !== (parsed.ref || "")
    ) {
      return null;
    }
    return {
      ...parsed.branding,
      isCustomShellBranded: true,
      showPoweredBy: true,
    };
  } catch {
    return null;
  }
}

export function saveDedicatedFastBootBranding(
  deploymentConfig: DeploymentConfig,
  branding: ResolvedBranding
): void {
  if (deploymentConfig.mode !== "dedicated" || !deploymentConfig.repository) return;
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    const payload = JSON.stringify({
      repoFullName: deploymentConfig.repository.fullName,
      ref: deploymentConfig.ref || "",
      branding,
    });
    if (payload.length <= MAX_FAST_BOOT_CACHE_CHARS) {
      window.localStorage.setItem(DEDICATED_FAST_BOOT_STORAGE_KEY, payload);
    } else {
      // Save without oversized data URLs if over fast-boot threshold so title/color still paint instantly
      const compactBranding: ResolvedBranding = {
        ...branding,
        assets: {},
        faviconHref: DEFAULT_FAVICON_HREF,
      };
      window.localStorage.setItem(
        DEDICATED_FAST_BOOT_STORAGE_KEY,
        JSON.stringify({
          repoFullName: deploymentConfig.repository.fullName,
          ref: deploymentConfig.ref || "",
          branding: compactBranding,
        })
      );
    }
  } catch {
    // Ignore storage quota issues
  }
}

export async function getCachedRepoBranding(params: {
  repoFullName: string;
  commitSha?: string;
  configHash?: string;
}): Promise<ResolvedBranding | null> {
  const entry = await idbGetBrandingEntry(getRepoBrandingCacheKey(params.repoFullName));
  if (!entry) return null;
  if (params.commitSha && entry.commitSha !== params.commitSha) {
    return null;
  }
  if (params.configHash && entry.configHash && entry.configHash !== params.configHash) {
    return null;
  }
  return entry.branding;
}

export async function cacheRepoBranding(branding: ResolvedBranding): Promise<void> {
  if (!branding.repoFullName) return;
  await idbPutBrandingEntry({
    cacheKey: getRepoBrandingCacheKey(branding.repoFullName),
    repoFullName: branding.repoFullName,
    commitSha: branding.commitSha,
    configHash: branding.configHash,
    branding,
    updatedAt: Date.now(),
  });
}

export async function getCachedProjectBranding(projectId: string): Promise<ResolvedBranding | null> {
  if (!projectId) return null;
  const entry = await idbGetBrandingEntry(getProjectBrandingCacheKey(projectId));
  return entry?.branding ?? null;
}

export async function cacheProjectBranding(projectId: string, branding: ResolvedBranding): Promise<void> {
  if (!projectId) return;
  await idbPutBrandingEntry({
    cacheKey: getProjectBrandingCacheKey(projectId),
    projectId,
    repoFullName: branding.repoFullName,
    commitSha: branding.commitSha,
    configHash: branding.configHash,
    branding: { ...branding, projectId },
    updatedAt: Date.now(),
  });
}

export async function deleteCachedProjectBranding(projectId: string): Promise<void> {
  if (!projectId) return;
  await idbDeleteBrandingEntry(getProjectBrandingCacheKey(projectId));
}

// =============================================================================
// High-Level Fetch & Archive Extractors
// =============================================================================

/**
 * Fetches Playground configuration and branding assets from a specific GitHub commit SHA,
 * checking commit-pinned & config-hash cache first and falling back safely on failure.
 */
export async function resolveRemoteGitHubBranding(params: {
  owner: string;
  repo: string;
  commitSha: string;
  ref?: string;
  deploymentConfig: DeploymentConfig;
  proxyBase?: string;
  projectId?: string;
}): Promise<ResolvedBranding> {
  const repoFullName = `${params.owner}/${params.repo}`;
  const proxyBase = params.proxyBase || "/__composer_proxy__";

  const configDetection = await fetchRemotePlaygroundConfig(
    params.owner,
    params.repo,
    params.commitSha,
    proxyBase
  );

  const config = configDetection.config || null;
  const configHash = config ? computePlaygroundConfigHash(config) : undefined;
  const warnings: string[] = [];
  if (configDetection.found && configDetection.valid === false && configDetection.error) {
    warnings.push(configDetection.error);
  }

  // Check commit + configHash cache first to eliminate redundant network fetches
  const cached = await getCachedRepoBranding({
    repoFullName,
    commitSha: params.commitSha,
    configHash,
  });
  if (cached && cached.isCustomShellBranded === (params.deploymentConfig.mode === "dedicated")) {
    const withProject: ResolvedBranding = {
      ...cached,
      projectId: params.projectId ?? cached.projectId,
      ref: params.ref ?? cached.ref,
      ...(config?.networking ? { repoNetworking: config.networking } : {}),
    };
    if (withProject.isCustomShellBranded) {
      saveDedicatedFastBootBranding(params.deploymentConfig, withProject);
    }
    return withProject;
  }

  const resolved = await resolveBranding({
    deploymentConfig: params.deploymentConfig,
    config,
    sourceFile: configDetection.sourceFile ?? null,
    configDir: configDetection.configDir,
    repoFullName,
    ref: params.ref,
    commitSha: params.commitSha,
    projectId: params.projectId,
    initialWarnings: warnings,
    loadAssetBytes: async (resolvedAssetPath) => {
      const res = await fetchRawGitHubAssetBytes(
        params.owner,
        params.repo,
        params.commitSha,
        resolvedAssetPath,
        proxyBase
      );
      return res.ok && res.bytes ? res.bytes : null;
    },
  });

  await cacheRepoBranding(resolved);
  if (params.projectId) {
    await cacheProjectBranding(params.projectId, resolved);
  }
  if (resolved.isCustomShellBranded) {
    saveDedicatedFastBootBranding(params.deploymentConfig, resolved);
  }
  return resolved;
}

/**
 * Resolves and validates branding directly from an imported ZIP buffer (ZIP upload or offline archive).
 */
export async function resolveBrandingFromZip(params: {
  zipBuffer: ArrayBuffer | Uint8Array;
  deploymentConfig: DeploymentConfig;
  projectId?: string;
  repoFullName?: string;
  ref?: string;
  commitSha?: string;
  fallbackProjectName?: string;
}): Promise<ResolvedBranding> {
  const bytes = params.zipBuffer instanceof Uint8Array ? params.zipBuffer : new Uint8Array(params.zipBuffer);
  const discovery = discoverPlaygroundConfigFromZip(bytes);
  const warnings: string[] = [];
  if (discovery.error) {
    warnings.push(discovery.error);
  }

  let unzipped: Record<string, Uint8Array> | null = null;
  const getUnzipped = () => {
    if (!unzipped) {
      unzipped = unpackProjectArchive(bytes);
    }
    return unzipped;
  };

  const resolved = await resolveBranding({
    deploymentConfig: params.deploymentConfig,
    config: discovery.config,
    sourceFile: discovery.sourceFile,
    configDir: discovery.configDir,
    repoFullName: params.repoFullName,
    ref: params.ref,
    commitSha: params.commitSha,
    projectId: params.projectId,
    fallbackProjectName: params.fallbackProjectName,
    initialWarnings: warnings,
    loadAssetBytes: async (resolvedAssetPath) => {
      const files = getUnzipped();
      const targetNorm = resolvedAssetPath.replace(/^\/+/, "");
      // Check exact root or inside single top-level archive folder
      if (files[targetNorm]) return files[targetNorm];
      for (const [rawKey, data] of Object.entries(files)) {
        const norm = rawKey.replace(/\\/g, "/").replace(/^\/+/, "");
        if (norm === targetNorm) return data;
        const slashIdx = norm.indexOf("/");
        if (slashIdx !== -1 && norm.slice(slashIdx + 1) === targetNorm) {
          return data;
        }
      }
      return null;
    },
  });

  if (params.projectId) {
    await cacheProjectBranding(params.projectId, resolved);
  }
  if (resolved.repoFullName && resolved.commitSha) {
    await cacheRepoBranding(resolved);
  }
  if (resolved.isCustomShellBranded) {
    saveDedicatedFastBootBranding(params.deploymentConfig, resolved);
  }
  return resolved;
}

/**
 * Resolves and validates branding from the active /workspace filesystem.
 */
export async function resolveBrandingFromWorkspace(params: {
  api: PlaygroundApi;
  deploymentConfig: DeploymentConfig;
  projectId?: string;
  repoFullName?: string;
  ref?: string;
  commitSha?: string;
  fallbackProjectName?: string;
}): Promise<ResolvedBranding> {
  const discovery = await discoverPlaygroundConfigFromWorkspace(params.api);
  const warnings: string[] = [];
  if (discovery.error) {
    warnings.push(discovery.error);
  }

  const resolved = await resolveBranding({
    deploymentConfig: params.deploymentConfig,
    config: discovery.config,
    sourceFile: discovery.sourceFile,
    configDir: discovery.configDir,
    repoFullName: params.repoFullName,
    ref: params.ref,
    commitSha: params.commitSha,
    projectId: params.projectId,
    fallbackProjectName: params.fallbackProjectName,
    initialWarnings: warnings,
    loadAssetBytes: async (resolvedAssetPath) => {
      try {
        return await params.api.readBinary(`/workspace/${resolvedAssetPath}`);
      } catch {
        return null;
      }
    },
  });

  if (params.projectId) {
    await cacheProjectBranding(params.projectId, resolved);
  }
  if (resolved.repoFullName && resolved.commitSha) {
    await cacheRepoBranding(resolved);
  }
  if (resolved.isCustomShellBranded) {
    saveDedicatedFastBootBranding(params.deploymentConfig, resolved);
  }
  return resolved;
}

/**
 * Reads optional build-time branding metadata embedded in `index.html` before JS execution.
 * Kept strictly separate from runtime configuration validation.
 */
export function readBuildTimeBrandingMetadata(
  deploymentConfig: DeploymentConfig
): ResolvedBranding | null {
  if (deploymentConfig.mode !== "dedicated" || !deploymentConfig.repository) return null;
  if (typeof document === "undefined") return null;
  try {
    const el = document.getElementById("playground-build-branding");
    if (!el || !el.textContent) return null;
    const parsed = JSON.parse(el.textContent) as {
      repoFullName?: string;
      branding?: ResolvedBranding;
    };
    if (
      !parsed?.branding ||
      parsed.repoFullName?.toLowerCase() !== deploymentConfig.repository.fullName.toLowerCase()
    ) {
      return null;
    }
    return {
      ...parsed.branding,
      isCustomShellBranded: true,
      showPoweredBy: true,
    };
  } catch {
    return null;
  }
}
