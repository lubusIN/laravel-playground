import { unzipSync } from "fflate";
import type { PlaygroundApi } from "../php/client";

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

export interface RuntimeConfig {
  php?: SupportedPhpVersion;
  extensions?: string[];
}

export interface PlaygroundConfigV1 {
  version: 1;
  name?: string;
  description?: string;
  runtime?: RuntimeConfig;
  environment?: Record<string, string>;
  setup?: {
    steps: ConfiguredSetupStep[];
  };
  login?: LoginConfig;
  preview?: PreviewConfig;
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

/**
 * Validates untrusted parsed JSON input against the Playground Configuration V1 schema.
 * Rejects unsupported versions, unknown operations, dangerous scripts, and malformed inputs.
 */
export function validatePlaygroundConfig(raw: unknown): ValidationResult {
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
    runtime: validatedRuntime,
    environment: validatedEnv,
    setup: validatedSteps ? { steps: validatedSteps } : undefined,
    login: validatedLogin,
    preview: validatedPreview,
  };

  return {
    valid: true,
    config: result,
    errors: [],
  };
}

/**
 * Discovers and validates `playground.json` from an extracted repository ZIP buffer.
 * Also supports graceful backwards-compatible conversion of legacy `.laravel-playground.json`.
 */
export function discoverPlaygroundConfigFromZip(
  zipBuffer: ArrayBuffer | Uint8Array
): {
  config: PlaygroundConfigV1 | null;
  sourceFile: string | null;
  error?: string;
  isLegacy?: boolean;
} {
  try {
    const bytes = zipBuffer instanceof Uint8Array ? zipBuffer : new Uint8Array(zipBuffer);
    const unzipped = unzipSync(bytes);
    const keys = Object.keys(unzipped);

    // 1. Look for standard playground.json at root or top-level project directory
    const configKey = keys.find((k) => {
      const norm = k.replace(/\\/g, "/");
      return norm === "playground.json" || norm.endsWith("/playground.json");
    });

    if (configKey) {
      const rawText = new TextDecoder("utf-8").decode(unzipped[configKey]);
      let parsedJson: any;
      try {
        parsedJson = JSON.parse(rawText);
      } catch (jsonErr: any) {
        return {
          config: null,
          sourceFile: "playground.json",
          error: `Malformed JSON in "playground.json": ${jsonErr?.message || jsonErr}`,
        };
      }

      const validation = validatePlaygroundConfig(parsedJson);
      if (!validation.valid || !validation.config) {
        return {
          config: null,
          sourceFile: "playground.json",
          error: `Invalid "playground.json":\n- ${validation.errors.join("\n- ")}`,
        };
      }

      return {
        config: validation.config,
        sourceFile: "playground.json",
      };
    }

    // 2. Fallback: check legacy .laravel-playground.json
    const legacyKey = keys.find((k) => {
      const norm = k.replace(/\\/g, "/");
      return norm === ".laravel-playground.json" || norm.endsWith("/.laravel-playground.json");
    });

    if (legacyKey) {
      const rawText = new TextDecoder("utf-8").decode(unzipped[legacyKey]);
      try {
        const legacyParsed = JSON.parse(rawText);
        const converted = convertLegacyPlaygroundConfig(legacyParsed);
        return {
          config: converted,
          sourceFile: ".laravel-playground.json",
          isLegacy: true,
        };
      } catch (legacyErr: any) {
        return {
          config: null,
          sourceFile: ".laravel-playground.json",
          error: `Malformed legacy configuration in ".laravel-playground.json": ${legacyErr?.message || legacyErr}`,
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
      error: `Failed to inspect repository archive for playground.json: ${err?.message || err}`,
    };
  }
}

/**
 * Discovers and validates `playground.json` from the active /workspace filesystem.
 */
export async function discoverPlaygroundConfigFromWorkspace(
  api: PlaygroundApi
): Promise<{
  config: PlaygroundConfigV1 | null;
  sourceFile: string | null;
  error?: string;
  isLegacy?: boolean;
}> {
  try {
    const rawText = await api.readText("/workspace/playground.json").catch(() => null);
    if (rawText !== null && rawText.trim()) {
      let parsed: any;
      try {
        parsed = JSON.parse(rawText);
      } catch (err: any) {
        return {
          config: null,
          sourceFile: "playground.json",
          error: `Malformed JSON in "/workspace/playground.json": ${err?.message || err}`,
        };
      }

      const validation = validatePlaygroundConfig(parsed);
      if (!validation.valid || !validation.config) {
        return {
          config: null,
          sourceFile: "playground.json",
          error: `Invalid "/workspace/playground.json":\n- ${validation.errors.join("\n- ")}`,
        };
      }

      return {
        config: validation.config,
        sourceFile: "playground.json",
      };
    }

    // Legacy fallback in workspace
    const legacyText = await api.readText("/workspace/.laravel-playground.json").catch(() => null);
    if (legacyText !== null && legacyText.trim()) {
      try {
        const legacyParsed = JSON.parse(legacyText);
        return {
          config: convertLegacyPlaygroundConfig(legacyParsed),
          sourceFile: ".laravel-playground.json",
          isLegacy: true,
        };
      } catch (err: any) {
        return {
          config: null,
          sourceFile: ".laravel-playground.json",
          error: `Malformed JSON in "/workspace/.laravel-playground.json": ${err?.message || err}`,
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
