import { unpackProjectArchive } from "./projectArchive";
import type { PlaygroundApi } from "../php/client";
import { normalizeAllowedOriginPattern } from "../../../../functions/_net_security.js";

export const SUPPORTED_NETWORKING_MODES = ["disabled", "public", "restricted"] as const;
export type NetworkingMode = (typeof SUPPORTED_NETWORKING_MODES)[number];

export interface NetworkingConfig {
  mode: NetworkingMode;
  allowedOrigins?: string[];
  allowWriteMethods?: boolean;
}

export const SUPPORTED_CONFIG_VERSION = 1;
export const SUPPORTED_PHP_VERSIONS = ["8.3", "8.4"] as const;
export type SupportedPhpVersion = (typeof SUPPORTED_PHP_VERSIONS)[number];

export const SUPPORTED_PREVIEW_VIEWS = ["preview", "editor", "split"] as const;
export type SupportedPreviewView = (typeof SUPPORTED_PREVIEW_VIEWS)[number];

export const SUPPORTED_SETUP_STEP_TYPES = [
  "composer-install",
  "composer-script",
  "artisan",
  "npm-install",
  "npm-build",
  "storage-link",
] as const;
export type SetupStepType = (typeof SUPPORTED_SETUP_STEP_TYPES)[number];

export interface SetupStepComposerInstall {
  type: "composer-install";
  name?: string;
  continueOnError?: boolean;
}

export interface SetupStepComposerScript {
  type: "composer-script";
  script: string;
  args?: string[];
  name?: string;
  continueOnError?: boolean;
}

export interface SetupStepArtisan {
  type: "artisan";
  command: string;
  args?: string[];
  name?: string;
  continueOnError?: boolean;
}

export interface SetupStepNpmInstall {
  type: "npm-install";
  name?: string;
  continueOnError?: boolean;
}

export interface SetupStepNpmBuild {
  type: "npm-build";
  script?: string;
  name?: string;
  continueOnError?: boolean;
}

export interface SetupStepStorageLink {
  type: "storage-link";
  name?: string;
  continueOnError?: boolean;
}

export type ConfiguredSetupStep =
  | SetupStepComposerInstall
  | SetupStepComposerScript
  | SetupStepArtisan
  | SetupStepNpmInstall
  | SetupStepNpmBuild
  | SetupStepStorageLink;

export interface SessionLoginConfig {
  enabled?: boolean;
  strategy: "session";
  guard?: string;
  user: {
    email: string;
  };
}

export interface RouteLoginConfig {
  enabled?: boolean;
  strategy: "route";
  path: string;
}

export type LoginConfig = SessionLoginConfig | RouteLoginConfig;

export interface PreviewConfig {
  path?: string;
  view?: SupportedPreviewView;
}

export interface BrandingConfig {
  title?: string;
  logo?: string;
  logoDark?: string;
  favicon?: string;
  primaryColor?: string;
  website?: string;
}

export interface RuntimeConfig {
  php?: SupportedPhpVersion;
  extensions?: string[];
}

export interface PrebuiltConfig {
  sanitizeSql?: string;
}

export interface PlaygroundConfigV1 {
  version: 1;
  name?: string;
  description?: string;
  branding?: BrandingConfig;
  runtime?: RuntimeConfig;
  environment?: Record<string, string>;
  setup?: {
    steps: ConfiguredSetupStep[];
  };
  login?: LoginConfig;
  preview?: PreviewConfig;
  networking?: NetworkingConfig;
  prebuilt?: PrebuiltConfig;
}

export class PlaygroundConfigValidationError extends Error {
  public readonly fieldErrors: string[];

  constructor(message: string, fieldErrors: string[] = []) {
    super(message);
    this.name = "PlaygroundConfigValidationError";
    this.fieldErrors = fieldErrors;
  }
}

export interface ValidationResult {
  valid: boolean;
  config?: PlaygroundConfigV1;
  errors: string[];
}

export const ALLOWED_BRANDING_ASSET_EXTENSIONS = [
  ".svg",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".ico",
] as const;

export const CONFIG_SEARCH_ORDER = [
  { file: "_playground/config.json", configDir: "_playground" },
  { file: "playground.json", configDir: "" },
] as const;

export const LEGACY_CONFIG_FILE = ".laravel-playground.json";

export interface ValidatePlaygroundConfigOptions {
  /** Directory of the config file relative to repo root (e.g. "_playground" or ""). */
  configDir?: string;
}

/**
 * Validates and resolves a branding asset path relative to configDir,
 * ensuring it strictly stays inside the repository's `_playground/` directory
 * without directory traversal or external URL schemes.
 */
export function validateBrandingAssetPath(
  rawPath: string,
  configDir = ""
): { valid: boolean; resolvedPath?: string; error?: string } {
  if (typeof rawPath !== "string") {
    return { valid: false, error: "Asset path must be a non-empty string." };
  }

  const trimmed = rawPath.trim();
  if (!trimmed) {
    return { valid: false, error: "Asset path cannot be empty." };
  }
  if (trimmed.length > 260) {
    return { valid: false, error: "Asset path cannot exceed 260 characters." };
  }
  if (trimmed.includes("\0") || trimmed.includes("\\")) {
    return { valid: false, error: `Asset path "${trimmed}" contains invalid characters.` };
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.startsWith("//")) {
    return {
      valid: false,
      error: `External URLs or schemes are not allowed in branding assets ("${trimmed}").`,
    };
  }
  if (trimmed.startsWith("/")) {
    return {
      valid: false,
      error: `Absolute asset paths are not allowed ("${trimmed}"). Use a path relative to "_playground/".`,
    };
  }
  if (trimmed.includes("?") || trimmed.includes("#")) {
    return { valid: false, error: `Query strings and fragments are not allowed in asset path "${trimmed}".` };
  }

  const baseSegments = configDir
    .replace(/\\/g, "/")
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);
  const relSegments = trimmed.split("/");

  for (let i = 0; i < relSegments.length; i++) {
    const seg = relSegments[i];
    if (!seg || seg === "." || seg === "..") {
      if (seg === "..") {
        return { valid: false, error: `Directory traversal is not allowed in asset path "${trimmed}".` };
      }
      // Allow single leading "./" (index === 0), reject empty or inner dot segments
      if (seg === "" || i !== 0) {
        return { valid: false, error: `Invalid path segment in branding asset "${trimmed}".` };
      }
    }
  }

  const cleanRelSegments = relSegments.filter((seg) => seg !== ".");
  if (cleanRelSegments.length === 0) {
    return { valid: false, error: "Asset path must point to a file inside _playground/." };
  }

  const resolvedPath = [...baseSegments, ...cleanRelSegments].join("/");
  if (!resolvedPath.startsWith("_playground/")) {
    return {
      valid: false,
      error: `Branding asset path "${trimmed}" must resolve inside the "_playground/" directory (resolved "${resolvedPath}").`,
    };
  }

  const lower = resolvedPath.toLowerCase();
  const hasAllowedExt = ALLOWED_BRANDING_ASSET_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasAllowedExt) {
    return {
      valid: false,
      error: `Unsupported asset file type for "${trimmed}". Allowed extensions: ${ALLOWED_BRANDING_ASSET_EXTENSIONS.join(", ")}.`,
    };
  }

  return { valid: true, resolvedPath };
}

/**
 * Normalizes a 3-digit or 6-digit hex color string to lowercase `#rrggbb`.
 * Returns null if the color is invalid.
 */
export function normalizeHexColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const match = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed);
  if (!match) return null;
  const digits = match[1];
  if (digits.length === 3) {
    return (
      "#" +
      digits
        .split("")
        .map((ch) => ch + ch)
        .join("")
        .toLowerCase()
    );
  }
  return `#${digits.toLowerCase()}`;
}

function linearizeChannel(channel255: number): number {
  const srgb = channel255 / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/**
 * Computes relative luminance per WCAG 2.1 for a normalized `#rrggbb` color.
 */
export function getRelativeLuminance(hex: string): number {
  const clean = normalizeHexColor(hex);
  if (!clean) return 0;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  return (
    0.2126 * linearizeChannel(r) +
    0.7152 * linearizeChannel(g) +
    0.0722 * linearizeChannel(b)
  );
}

/**
 * Computes WCAG 2.1 contrast ratio between two hex colors (1 to 21).
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);
  return (lighter + 0.05) / (darker + 0.05);
}

/**
 * Minimum contrast against white light surfaces (#FFFFFF) so accent links, spinners,
 * focus outlines, and borders remain accessible and legible.
 */
export const MIN_PRIMARY_WHITE_CONTRAST = 3.0;

/**
 * Validates and normalizes a branding website URL, permitting strictly http/https.
 */
export function validateWebsiteUrl(
  rawUrl: unknown
): { valid: boolean; normalizedUrl?: string; error?: string } {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { valid: false, error: 'Field "branding.website" must be a non-empty string.' };
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    return { valid: false, error: 'Field "branding.website" cannot exceed 500 characters.' };
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return {
        valid: false,
        error: `Website URL "${trimmed}" must use http or https protocol.`,
      };
    }
    if (url.username || url.password) {
      return {
        valid: false,
        error: 'Field "branding.website" cannot contain embedded credentials.',
      };
    }
    if (!url.hostname) {
      return { valid: false, error: `Invalid website URL "${trimmed}".` };
    }
    return { valid: true, normalizedUrl: url.toString() };
  } catch {
    return { valid: false, error: `Invalid website URL "${trimmed}".` };
  }
}

/**
 * Validates untrusted parsed JSON input against the Playground Configuration V1 schema.
 * Rejects unsupported versions, unknown operations, dangerous scripts, and malformed inputs.
 */
export function validatePlaygroundConfig(
  raw: unknown,
  options?: ValidatePlaygroundConfigOptions
): ValidationResult {
  const errors: string[] = [];

  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {
      valid: false,
      errors: ["Configuration root must be a JSON object."],
    };
  }

  const obj = raw as Record<string, any>;

  // 1. Version validation (Strictly required, must equal 1)
  if (!("version" in obj)) {
    errors.push('Missing required field: "version". Version 1 is required.');
  } else if (typeof obj.version !== "number" || obj.version !== 1) {
    errors.push(
      `Unsupported configuration version "${String(obj.version)}". Only version 1 is supported.`
    );
  }

  // 2. Name & Description (Optional strings)
  if ("name" in obj && obj.name !== undefined) {
    if (typeof obj.name !== "string" || !obj.name.trim()) {
      errors.push('Field "name" must be a non-empty string.');
    } else if (obj.name.length > 100) {
      errors.push('Field "name" cannot exceed 100 characters.');
    }
  }

  if ("description" in obj && obj.description !== undefined) {
    if (typeof obj.description !== "string") {
      errors.push('Field "description" must be a string.');
    } else if (obj.description.length > 500) {
      errors.push('Field "description" cannot exceed 500 characters.');
    }
  }

  // 3. Runtime validation
  let validatedRuntime: RuntimeConfig | undefined = undefined;
  if ("runtime" in obj && obj.runtime !== undefined) {
    if (!obj.runtime || typeof obj.runtime !== "object" || Array.isArray(obj.runtime)) {
      errors.push('Field "runtime" must be an object.');
    } else {
      const r = obj.runtime;
      validatedRuntime = {};

      if ("php" in r && r.php !== undefined) {
        if (!SUPPORTED_PHP_VERSIONS.includes(r.php as any)) {
          errors.push(
            `Unsupported PHP version "${String(r.php)}". Supported versions are: ${SUPPORTED_PHP_VERSIONS.join(", ")}.`
          );
        } else {
          validatedRuntime.php = r.php;
        }
      }

      if ("extensions" in r && r.extensions !== undefined) {
        if (!Array.isArray(r.extensions)) {
          errors.push('Field "runtime.extensions" must be an array of strings.');
        } else {
          const validatedExts: string[] = [];
          for (let i = 0; i < r.extensions.length; i++) {
            const ext = r.extensions[i];
            if (typeof ext !== "string" || !ext.trim() || !/^[a-zA-Z0-9_]+$/.test(ext.trim())) {
              errors.push(
                `Invalid extension name at "runtime.extensions[${i}]": "${String(ext)}". Extension names must contain only alphanumeric characters and underscores.`
              );
            } else {
              validatedExts.push(ext.trim().toLowerCase());
            }
          }
          validatedRuntime.extensions = validatedExts;
        }
      }
    }
  }

  // 4. Environment validation
  let validatedEnv: Record<string, string> | undefined = undefined;
  if ("environment" in obj && obj.environment !== undefined) {
    if (!obj.environment || typeof obj.environment !== "object" || Array.isArray(obj.environment)) {
      errors.push('Field "environment" must be an object of key-value pairs.');
    } else {
      validatedEnv = {};
      for (const [key, val] of Object.entries(obj.environment)) {
        if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) {
          errors.push(
            `Invalid environment variable name "${key}". Keys must be valid shell variable identifiers (e.g. "APP_ENV", "DB_CONNECTION").`
          );
          continue;
        }
        if (typeof val !== "string" && typeof val !== "number" && typeof val !== "boolean") {
          errors.push(
            `Invalid value for environment variable "${key}". Values must be a string, number, or boolean.`
          );
          continue;
        }
        const stringVal = String(val);
        if (stringVal.includes("\0") || stringVal.includes("\n") || stringVal.includes("\r")) {
          errors.push(
            `Environment variable "${key}" contains invalid newline or null characters.`
          );
          continue;
        }
        validatedEnv[key] = stringVal;
      }
    }
  }

  // 5. Setup steps validation
  let validatedSteps: ConfiguredSetupStep[] | undefined = undefined;
  if ("setup" in obj && obj.setup !== undefined) {
    if (!obj.setup || typeof obj.setup !== "object" || Array.isArray(obj.setup)) {
      errors.push('Field "setup" must be an object.');
    } else if ("steps" in obj.setup && obj.setup.steps !== undefined) {
      if (!Array.isArray(obj.setup.steps)) {
        errors.push('Field "setup.steps" must be an array.');
      } else {
        validatedSteps = [];
        for (let i = 0; i < obj.setup.steps.length; i++) {
          const step = obj.setup.steps[i];
          if (!step || typeof step !== "object" || Array.isArray(step)) {
            errors.push(`Setup step at "setup.steps[${i}]" must be an object.`);
            continue;
          }

          if (!step.type || typeof step.type !== "string") {
            errors.push(`Missing or invalid "type" at "setup.steps[${i}]".`);
            continue;
          }

          if (!SUPPORTED_SETUP_STEP_TYPES.includes(step.type as any)) {
            errors.push(
              `Unsupported setup step type "${step.type}" at "setup.steps[${i}]". Supported step types are: ${SUPPORTED_SETUP_STEP_TYPES.join(", ")}.`
            );
            continue;
          }

          const baseStep: any = {
            type: step.type,
            name: typeof step.name === "string" ? step.name.trim() : undefined,
            continueOnError: Boolean(step.continueOnError),
          };

          if (step.type === "composer-script") {
            if (typeof step.script !== "string" || !step.script.trim()) {
              errors.push(
                `Step "composer-script" at "setup.steps[${i}]" requires a non-empty "script" string.`
              );
            } else if (!/^[a-zA-Z0-9_:-]+$/.test(step.script.trim())) {
              errors.push(
                `Step "composer-script" at "setup.steps[${i}]" contains invalid script name "${step.script}". Only alphanumeric characters, dashes, and colons are allowed.`
              );
            } else {
              baseStep.script = step.script.trim();
              if (Array.isArray(step.args)) {
                baseStep.args = step.args.map((a: any) => String(a));
              }
            }
          } else if (step.type === "artisan") {
            if (typeof step.command !== "string" || !step.command.trim()) {
              errors.push(
                `Step "artisan" at "setup.steps[${i}]" requires a non-empty "command" string.`
              );
            } else {
              baseStep.command = step.command.trim();
              if (Array.isArray(step.args)) {
                baseStep.args = step.args.map((a: any) => String(a));
              }
            }
          } else if (step.type === "npm-build") {
            if ("script" in step && step.script !== undefined) {
              if (typeof step.script !== "string" || !step.script.trim()) {
                errors.push(`Invalid "script" for npm-build at "setup.steps[${i}]".`);
              } else {
                baseStep.script = step.script.trim();
              }
            }
          }

          validatedSteps.push(baseStep);
        }
      }
    }
  }

  // 6. Login validation
  let validatedLogin: LoginConfig | undefined = undefined;
  if ("login" in obj && obj.login !== undefined) {
    if (!obj.login || typeof obj.login !== "object" || Array.isArray(obj.login)) {
      errors.push('Field "login" must be an object.');
    } else {
      const l = obj.login;
      const isEnabled = l.enabled !== false;

      if (!l.strategy || (l.strategy !== "session" && l.strategy !== "route")) {
        errors.push(
          `Invalid or missing login strategy "${String(l.strategy)}". Supported strategies are "session" and "route".`
        );
      } else if (l.strategy === "session") {
        if (!l.user || typeof l.user !== "object" || Array.isArray(l.user)) {
          errors.push('Login strategy "session" requires a "user" object.');
        } else if (typeof l.user.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(l.user.email.trim())) {
          errors.push(
            `Login strategy "session" requires a valid "user.email" string, got "${String(l.user?.email)}".`
          );
        } else {
          validatedLogin = {
            enabled: isEnabled,
            strategy: "session",
            guard: typeof l.guard === "string" && l.guard.trim() ? l.guard.trim() : "web",
            user: {
              email: l.user.email.trim(),
            },
          };
        }
      } else if (l.strategy === "route") {
        if (typeof l.path !== "string" || !l.path.trim()) {
          errors.push('Login strategy "route" requires a non-empty "path" string.');
        } else {
          const cleanPath = l.path.trim();
          if (/^(javascript|data|vbscript|https?):/i.test(cleanPath)) {
            errors.push(
              `Login route path "${cleanPath}" contains an external or dangerous URL scheme. Only local relative routes starting with "/" are allowed.`
            );
          } else {
            validatedLogin = {
              enabled: isEnabled,
              strategy: "route",
              path: cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`,
            };
          }
        }
      }
    }
  }

  // 7. Preview validation
  let validatedPreview: PreviewConfig | undefined = undefined;
  if ("preview" in obj && obj.preview !== undefined) {
    if (!obj.preview || typeof obj.preview !== "object" || Array.isArray(obj.preview)) {
      errors.push('Field "preview" must be an object.');
    } else {
      const p = obj.preview;
      validatedPreview = {};

      if ("path" in p && p.path !== undefined) {
        if (typeof p.path !== "string" || !p.path.trim()) {
          errors.push('Field "preview.path" must be a non-empty string.');
        } else {
          const cleanPath = p.path.trim();
          if (/^(javascript|data|vbscript|https?):/i.test(cleanPath)) {
            errors.push(
              `Preview path "${cleanPath}" contains an external or dangerous URL scheme. Only local relative routes starting with "/" are allowed.`
            );
          } else {
            validatedPreview.path = cleanPath.startsWith("/") ? cleanPath : `/${cleanPath}`;
          }
        }
      }

      if ("view" in p && p.view !== undefined) {
        if (!SUPPORTED_PREVIEW_VIEWS.includes(p.view as any)) {
          errors.push(
            `Unsupported preview view "${String(p.view)}". Supported views are: ${SUPPORTED_PREVIEW_VIEWS.join(", ")}.`
          );
        } else {
          validatedPreview.view = p.view;
        }
      }
    }
  }

  // 8. Branding validation
  let validatedBranding: BrandingConfig | undefined = undefined;
  if ("branding" in obj && obj.branding !== undefined) {
    if (!obj.branding || typeof obj.branding !== "object" || Array.isArray(obj.branding)) {
      errors.push('Field "branding" must be an object.');
    } else {
      const b = obj.branding as Record<string, unknown>;
      const configDir = options?.configDir ?? "";
      validatedBranding = {};

      if ("title" in b && b.title !== undefined) {
        if (typeof b.title !== "string" || !b.title.trim()) {
          errors.push('Field "branding.title" must be a non-empty string.');
        } else if (b.title.trim().length > 100) {
          errors.push('Field "branding.title" cannot exceed 100 characters.');
        } else {
          validatedBranding.title = b.title.trim();
        }
      }

      for (const assetField of ["logo", "logoDark", "favicon"] as const) {
        if (assetField in b && b[assetField] !== undefined) {
          const check = validateBrandingAssetPath(b[assetField] as string, configDir);
          if (!check.valid || !check.resolvedPath) {
            errors.push(
              `Invalid "branding.${assetField}": ${check.error || "Invalid asset path."}`
            );
          } else {
            validatedBranding[assetField] = check.resolvedPath;
          }
        }
      }

      if ("primaryColor" in b && b.primaryColor !== undefined) {
        const normalized = normalizeHexColor(b.primaryColor);
        if (!normalized) {
          errors.push(
            `Invalid "branding.primaryColor" ("${String(b.primaryColor)}"). Must be a valid hex color such as "#157573".`
          );
        } else if (getContrastRatio(normalized, "#ffffff") < MIN_PRIMARY_WHITE_CONTRAST) {
          errors.push(
            `Primary color "${normalized}" has insufficient contrast against light surfaces (minimum ${MIN_PRIMARY_WHITE_CONTRAST}:1 required).`
          );
        } else {
          validatedBranding.primaryColor = normalized;
        }
      }

      if ("website" in b && b.website !== undefined) {
        const websiteCheck = validateWebsiteUrl(b.website);
        if (!websiteCheck.valid || !websiteCheck.normalizedUrl) {
          errors.push(websiteCheck.error || 'Invalid "branding.website" URL.');
        } else {
          validatedBranding.website = websiteCheck.normalizedUrl;
        }
      }
    }
  }

  // 9. Network / Networking validation (supports canonical "network" and alias "networking")
  let validatedNetworking: NetworkingConfig | undefined = undefined;
  const hasNetworkKey = "network" in obj && obj.network !== undefined;
  const hasNetworkingKey = "networking" in obj && obj.networking !== undefined;
  if (hasNetworkKey && hasNetworkingKey) {
    errors.push('Configuration cannot define both "network" and "networking"; use "network".');
  } else if (hasNetworkKey || hasNetworkingKey) {
    const rawNetObj = hasNetworkKey ? obj.network : obj.networking;
    const netFieldName = hasNetworkKey ? "network" : "networking";
    if (!rawNetObj || typeof rawNetObj !== "object" || Array.isArray(rawNetObj)) {
      errors.push(`Field "${netFieldName}" must be an object.`);
    } else {
      const n = rawNetObj as Record<string, unknown>;
      const rawMode = n.mode === undefined ? "disabled" : n.mode;
      if (typeof rawMode !== "string" || !SUPPORTED_NETWORKING_MODES.includes(rawMode as NetworkingMode)) {
        errors.push(
          `Unsupported networking mode "${String(n.mode)}". Supported modes are: ${SUPPORTED_NETWORKING_MODES.join(", ")}.`
        );
      } else {
        const mode = rawMode as NetworkingMode;
        const normalizedOrigins: string[] = [];

        if ("allowedOrigins" in n && n.allowedOrigins !== undefined) {
          if (!Array.isArray(n.allowedOrigins)) {
            errors.push(`Field "${netFieldName}.allowedOrigins" must be an array of origin strings.`);
          } else {
            for (const entry of n.allowedOrigins) {
              const check = normalizeAllowedOriginPattern(String(entry ?? ""));
              if (!check.valid || !check.normalized) {
                errors.push(`Invalid "${netFieldName}.allowedOrigins" entry "${String(entry)}": ${check.error}`);
              } else if (!normalizedOrigins.includes(check.normalized)) {
                normalizedOrigins.push(check.normalized);
              }
            }
          }
        }

        if (mode === "restricted" && normalizedOrigins.length === 0) {
          errors.push(`Networking mode "restricted" requires at least one valid origin in "${netFieldName}.allowedOrigins".`);
        }

        if ("allowWriteMethods" in n && n.allowWriteMethods !== undefined && typeof n.allowWriteMethods !== "boolean") {
          errors.push(`Field "${netFieldName}.allowWriteMethods" must be a boolean.`);
        }

        validatedNetworking = {
          mode,
          ...(normalizedOrigins.length > 0 ? { allowedOrigins: normalizedOrigins } : {}),
          ...(typeof n.allowWriteMethods === "boolean" ? { allowWriteMethods: n.allowWriteMethods } : {}),
        };
      }
    }
  }

  let validatedPrebuilt: PrebuiltConfig | undefined;
  if ("prebuilt" in obj && obj.prebuilt !== undefined) {
    if (typeof obj.prebuilt !== "object" || obj.prebuilt === null || Array.isArray(obj.prebuilt)) {
      errors.push('Field "prebuilt" must be an object.');
    } else {
      const p = obj.prebuilt as Record<string, unknown>;
      if ("sanitizeSql" in p && p.sanitizeSql !== undefined) {
        if (typeof p.sanitizeSql !== "string" ||
            !/^(?:[\w.-]+\/)*[\w.-]+\.sql$/.test(p.sanitizeSql) ||
            p.sanitizeSql.split("/").some((segment) => segment === "." || segment === "..")) {
          errors.push('Field "prebuilt.sanitizeSql" must be a safe relative .sql path inside _playground/.');
        } else {
          validatedPrebuilt = { sanitizeSql: p.sanitizeSql };
        }
      } else {
        validatedPrebuilt = {};
      }
    }
  }

  if (errors.length > 0) {
    return {
      valid: false,
      errors,
    };
  }

  const result: PlaygroundConfigV1 = {
    version: 1,
    name: obj.name ? String(obj.name).trim() : undefined,
    description: obj.description ? String(obj.description).trim() : undefined,
    branding: validatedBranding,
    runtime: validatedRuntime,
    environment: validatedEnv,
    setup: validatedSteps ? { steps: validatedSteps } : undefined,
    login: validatedLogin,
    preview: validatedPreview,
    networking: validatedNetworking,
    prebuilt: validatedPrebuilt,
  };

  return {
    valid: true,
    config: result,
    errors: [],
  };
}

export interface PlaygroundConfigDiscoveryResult {
  config: PlaygroundConfigV1 | null;
  sourceFile: string | null;
  configDir?: string;
  error?: string;
  isLegacy?: boolean;
}

/**
 * Shared parser + validator for a discovered configuration file text.
 */
export function parseAndValidatePlaygroundConfigText(
  rawText: string,
  sourceFile: string,
  configDir = ""
): PlaygroundConfigDiscoveryResult {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (jsonErr: any) {
    return {
      config: null,
      sourceFile,
      configDir,
      error: `Malformed JSON in "${sourceFile}": ${jsonErr?.message || jsonErr}`,
    };
  }

  const validation = validatePlaygroundConfig(parsedJson, { configDir });
  if (!validation.valid || !validation.config) {
    return {
      config: null,
      sourceFile,
      configDir,
      error: `Invalid "${sourceFile}":\n- ${validation.errors.join("\n- ")}`,
    };
  }

  return {
    config: validation.config,
    sourceFile,
    configDir,
  };
}

function getZipTopDirPrefix(keys: string[]): string | null {
  const firstSegments = new Set<string>();
  for (const key of keys) {
    const norm = key.replace(/\\/g, "/").replace(/^\/+/, "");
    if (!norm || norm.startsWith("__MACOSX/")) continue;
    const slashIdx = norm.indexOf("/");
    if (slashIdx === -1) return null;
    firstSegments.add(norm.slice(0, slashIdx));
    if (firstSegments.size > 1) return null;
  }
  if (firstSegments.size === 1) {
    return Array.from(firstSegments)[0];
  }
  return null;
}

function findZipConfigKey(keys: string[], relativePath: string, topPrefix: string | null): string | undefined {
  const exact = keys.find((k) => k.replace(/\\/g, "/").replace(/^\/+/, "") === relativePath);
  if (exact) return exact;
  if (topPrefix) {
    const prefixed = `${topPrefix}/${relativePath}`;
    return keys.find((k) => k.replace(/\\/g, "/").replace(/^\/+/, "") === prefixed);
  }
  return keys.find((k) => {
    const norm = k.replace(/\\/g, "/").replace(/^\/+/, "");
    const parts = norm.split("/");
    const relParts = relativePath.split("/");
    return parts.length === relParts.length + 1 && norm.endsWith(`/${relativePath}`);
  });
}

/**
 * Discovers and validates Playground configuration from a repository ZIP buffer.
 * Precedence (strict, no merging, no silent fallback on invalid preferred config):
 * 1. `_playground/config.json`
 * 2. `playground.json`
 * 3. Legacy `.laravel-playground.json`
 */
export function discoverPlaygroundConfigFromZip(
  zipBuffer: ArrayBuffer | Uint8Array
): PlaygroundConfigDiscoveryResult {
  try {
    const bytes = zipBuffer instanceof Uint8Array ? zipBuffer : new Uint8Array(zipBuffer);
    const unzipped = unpackProjectArchive(bytes);
    const keys = Object.keys(unzipped);
    const topPrefix = getZipTopDirPrefix(keys);

    // 1. Check ordered configuration files (_playground/config.json -> playground.json)
    for (const candidate of CONFIG_SEARCH_ORDER) {
      const matchedKey = findZipConfigKey(keys, candidate.file, topPrefix);
      if (matchedKey) {
        const rawText = new TextDecoder("utf-8").decode(unzipped[matchedKey]);
        return parseAndValidatePlaygroundConfigText(rawText, candidate.file, candidate.configDir);
      }
    }

    // 2. Fallback: legacy .laravel-playground.json
    const legacyKey = findZipConfigKey(keys, LEGACY_CONFIG_FILE, topPrefix);
    if (legacyKey) {
      const rawText = new TextDecoder("utf-8").decode(unzipped[legacyKey]);
      try {
        const legacyParsed = JSON.parse(rawText);
        const converted = convertLegacyPlaygroundConfig(legacyParsed);
        return {
          config: converted,
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          isLegacy: true,
        };
      } catch (legacyErr: any) {
        return {
          config: null,
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          error: `Malformed legacy configuration in "${LEGACY_CONFIG_FILE}": ${legacyErr?.message || legacyErr}`,
        };
      }
    }

    return {
      config: null,
      sourceFile: null,
    };
  } catch (err: any) {
    return {
      config: null,
      sourceFile: null,
      error: `Failed to inspect repository archive for Playground configuration: ${err?.message || err}`,
    };
  }
}

/**
 * Discovers and validates Playground configuration from the active /workspace filesystem.
 * Precedence: `_playground/config.json` -> `playground.json` -> `.laravel-playground.json`.
 */
export async function discoverPlaygroundConfigFromWorkspace(
  api: PlaygroundApi
): Promise<PlaygroundConfigDiscoveryResult> {
  try {
    for (const candidate of CONFIG_SEARCH_ORDER) {
      const absPath = `/workspace/${candidate.file}`;
      const rawText = await api.readText(absPath).catch(() => null);
      if (rawText !== null) {
        if (!rawText.trim()) {
          return {
            config: null,
            sourceFile: candidate.file,
            configDir: candidate.configDir,
            error: `Empty JSON in "${candidate.file}".`,
          };
        }
        return parseAndValidatePlaygroundConfigText(rawText, candidate.file, candidate.configDir);
      }
    }

    // Legacy fallback in workspace
    const legacyText = await api.readText(`/workspace/${LEGACY_CONFIG_FILE}`).catch(() => null);
    if (legacyText !== null && legacyText.trim()) {
      try {
        const legacyParsed = JSON.parse(legacyText);
        return {
          config: convertLegacyPlaygroundConfig(legacyParsed),
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          isLegacy: true,
        };
      } catch (err: any) {
        return {
          config: null,
          sourceFile: LEGACY_CONFIG_FILE,
          configDir: "",
          error: `Malformed JSON in "/workspace/${LEGACY_CONFIG_FILE}": ${err?.message || err}`,
        };
      }
    }

    return {
      config: null,
      sourceFile: null,
    };
  } catch (err: any) {
    return {
      config: null,
      sourceFile: null,
      error: `Failed to read configuration from workspace: ${err?.message || err}`,
    };
  }
}

/**
 * Converts legacy `.laravel-playground.json` structure into a valid V1 `PlaygroundConfigV1`.
 */
export function convertLegacyPlaygroundConfig(legacy: Record<string, any>): PlaygroundConfigV1 {
  const steps: ConfiguredSetupStep[] = [];

  // Default legacy sequence: composer-install, artisan migrate/seed, npm-install/build
  steps.push({ type: "composer-install" });

  if (legacy.database?.migrate !== false) {
    steps.push({ type: "artisan", command: "migrate" });
  }

  if (legacy.database?.seed) {
    const args: string[] = [];
    if (legacy.database.seeder) {
      args.push(`--class=${legacy.database.seeder}`);
    }
    steps.push({ type: "artisan", command: "db:seed", args });
  }

  if (legacy.assets && typeof legacy.assets === "object") {
    if (legacy.assets.install !== false) {
      steps.push({ type: "npm-install" });
    }
    if (legacy.assets.build !== false) {
      steps.push({ type: "npm-build" });
    }
  }

  const env: Record<string, string> = {};
  if (legacy.env && typeof legacy.env === "object") {
    for (const [k, v] of Object.entries(legacy.env)) {
      if (typeof v === "string" && /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(k)) {
        env[k] = v;
      }
    }
  }

  const route = legacy.entryRoute || legacy.defaultPath;
  const previewPath = typeof route === "string" && route.trim() ? (route.startsWith("/") ? route : `/${route}`) : undefined;

  return {
    version: 1,
    name: "Legacy Laravel Playground Project",
    runtime: {
      php: legacy.php === "8.3" || legacy.php === "8.4" ? legacy.php : "8.4",
      extensions: ["intl", "pdo_sqlite"],
    },
    environment: Object.keys(env).length > 0 ? env : undefined,
    setup: { steps },
    preview: previewPath ? { path: previewPath, view: "preview" } : undefined,
  };
}

/**
 * Deterministically computes a content hash of a PlaygroundConfigV1 object.
 * Keys are canonicalized to guarantee identical hashes for structurally equal configurations.
 */
export function computePlaygroundConfigHash(config: PlaygroundConfigV1): string {
  function canonicalize(val: any): any {
    if (val === null || typeof val !== "object") return val;
    if (Array.isArray(val)) return val.map(canonicalize);
    const sortedKeys = Object.keys(val).sort();
    const result: Record<string, any> = {};
    for (const k of sortedKeys) {
      if (val[k] !== undefined) {
        result[k] = canonicalize(val[k]);
      }
    }
    return result;
  }

  const canonicalJson = JSON.stringify(canonicalize(config));

  // Compute 32-bit FNV-1a hash with secondary mixing for fast, deterministic browser fingerprint
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < canonicalJson.length; i++) {
    const code = canonicalJson.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code;
    h2 = Math.imul(h2, 0x5bd1e995);
  }

  const part1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `cfg-${part1}${part2}`;
}
