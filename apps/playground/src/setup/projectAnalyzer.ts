import { unpackProjectArchive } from "./projectArchive";
import type { PlaygroundApi } from "../php/client";
import {
  inspectProjectPhpCompatibility,
  resolveTargetPhpVersion,
  type ProjectPhpCompatibilityResult
} from "../php/phpVersionCompatibility";
import {
  discoverPlaygroundConfigFromZip,
  discoverPlaygroundConfigFromWorkspace,
  computePlaygroundConfigHash,
  type PlaygroundConfigV1,
} from "./playgroundConfig";
import type { ProjectAnalysis, ProjectFingerprint, SetupStepDefinition } from "./types";

/**
 * Fast, deterministic 32-bit FNV-1a hash function for strings and byte arrays.
 */
export function computeContentHash(content: string | Uint8Array | null | undefined): string {
  if (!content) return "";
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0") + `:${bytes.length}`;
}

/**
 * Determine if archive contents are nested inside a single top-level folder (e.g. "my-app/").
 */
export function isProbablyTopDirArchive(paths: string[]): string | null {
  const isIgnored = (p: string) => {
    const clean = p.replace(/\\/g, "/").replace(/^\/+/, "").trim();
    if (!clean || clean.endsWith("/")) return true;
    if (clean.startsWith("__MACOSX/") || clean === "__MACOSX") return true;
    if (clean.endsWith(".DS_Store") || clean === ".DS_Store") return true;
    if (clean.startsWith("PaxHeader/") || clean === "PaxHeader") return true;
    const basename = clean.split("/").pop() ?? "";
    if (basename.startsWith("._")) return true;
    return false;
  };

  const normalized = paths
    .map((p) => String(p).replace(/\\/g, "/").replace(/^\/+/, "").trim())
    .filter((p) => !isIgnored(p));
  if (!normalized.length) return null;

  const firstSegs = new Set(normalized.map((p) => p.split("/")[0] ?? ""));
  if (firstSegs.size === 1) {
    const seg = Array.from(firstSegs)[0]!;
    if (seg && !normalized.some((p) => !p.includes("/"))) {
      const hasNested = normalized.some((p) => p.startsWith(seg + "/") && p.length > seg.length + 1);
      if (hasNested) return seg;
    }
  }

  // Fallback: If composer.json or artisan is located at a single-depth prefix (e.g. "my-project/composer.json")
  // and the vast majority of files start with that prefix, detect it even if extraneous root metadata exists
  const composerFile = normalized.find((p) => p.endsWith("/composer.json") || p === "composer.json");
  if (composerFile && composerFile.includes("/")) {
    const parts = composerFile.split("/");
    if (parts.length === 2) {
      const candidate = parts[0];
      const matchingCount = normalized.filter((p) => p.startsWith(candidate + "/")).length;
      if (matchingCount >= normalized.length * 0.8) {
        return candidate;
      }
    }
  }

  const artisanFile = normalized.find((p) => p.endsWith("/artisan") || p === "artisan");
  if (artisanFile && artisanFile.includes("/")) {
    const parts = artisanFile.split("/");
    if (parts.length === 2) {
      const candidate = parts[0];
      const matchingCount = normalized.filter((p) => p.startsWith(candidate + "/")).length;
      if (matchingCount >= normalized.length * 0.8) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Check if text contains a valid, non-empty APP_KEY definition.
 */
export function hasValidAppKey(envContent: string): boolean {
  const match = envContent.match(/^APP_KEY=(.+)$/m);
  if (!match) return false;
  const val = match[1].trim().replace(/^["']|["']$/g, "");
  return val.length > 5;
}

/**
 * Known remote database drivers that cannot run in browser SQLite runtime.
 */
const REMOTE_DATABASE_DRIVERS = new Set([
  "mysql",
  "mariadb",
  "pgsql",
  "postgres",
  "sqlsrv",
  "sqlserver",
  "redis",
  "mongodb",
]);

export interface EnvDatabaseConfig {
  connection: string;
  database: string;
  isRemote: boolean;
}

/**
 * Parse database configuration from .env or .env.example content.
 */
export function parseEnvDatabaseConfig(envContent: string | null): EnvDatabaseConfig {
  if (!envContent) {
    return {
      connection: "sqlite",
      database: "database/database.sqlite",
      isRemote: false,
    };
  }

  const connMatch = envContent.match(/^DB_CONNECTION=(.*)$/m);
  let connection = connMatch ? connMatch[1].trim().replace(/^["']|["']$/g, "").toLowerCase() : "";

  const dbMatch = envContent.match(/^DB_DATABASE=(.*)$/m);
  let database = dbMatch ? dbMatch[1].trim().replace(/^["']|["']$/g, "") : "";

  // If connection is unspecified, infer from DB_DATABASE or default to sqlite
  if (!connection) {
    if (database.endsWith(".sqlite") || database.includes("database.sqlite")) {
      connection = "sqlite";
    } else {
      connection = "sqlite";
    }
  }

  if (!database) {
    database = connection === "sqlite" ? "database/database.sqlite" : "laravel";
  }

  const isRemote = REMOTE_DATABASE_DRIVERS.has(connection);

  return {
    connection,
    database,
    isRemote,
  };
}

/**
 * Resolve relative SQLite database path inside workspace.
 */
export function resolveSqliteRelativePath(rawDbPath: string | null | undefined): string {
  if (!rawDbPath || rawDbPath.trim() === "") {
    return "database/database.sqlite";
  }
  const trimmed = rawDbPath.trim().replace(/^["']|["']$/g, "");
  if (trimmed.startsWith("/workspace/")) {
    return trimmed.slice("/workspace/".length);
  }
  if (trimmed.startsWith("/")) {
    const dbIndex = trimmed.indexOf("database/");
    if (dbIndex !== -1) {
      return trimmed.slice(dbIndex);
    }
    const parts = trimmed.split("/").filter(Boolean);
    return parts[parts.length - 1] ?? "database/database.sqlite";
  }
  return trimmed;
}

export interface MigrationStatusInfo {
  canConnect: boolean;
  tableFound: boolean;
  totalCount: number;
  ranCount: number;
  pendingCount: number;
  pendingNames: string[];
  isUpToDate: boolean;
}

/**
 * Parse the output of `php artisan migrate:status`.
 */
export function parseMigrationStatus(output: string): MigrationStatusInfo {
  const text = output || "";
  const lower = text.toLowerCase();

  // Connection failure checks
  if (
    lower.includes("sqlstate") ||
    lower.includes("connection refused") ||
    lower.includes("could not find driver") ||
    lower.includes("access denied") ||
    lower.includes("unknown database")
  ) {
    return {
      canConnect: false,
      tableFound: false,
      totalCount: 0,
      ranCount: 0,
      pendingCount: 0,
      pendingNames: [],
      isUpToDate: false,
    };
  }

  // Missing migrations table
  if (lower.includes("migration table not found") || lower.includes("no such table: migrations")) {
    return {
      canConnect: true,
      tableFound: false,
      totalCount: 0,
      ranCount: 0,
      pendingCount: -1,
      pendingNames: [],
      isUpToDate: false,
    };
  }

  // No migrations in project
  if (lower.includes("no migrations found") || lower.includes("no migrations to display")) {
    return {
      canConnect: true,
      tableFound: true,
      totalCount: 0,
      ranCount: 0,
      pendingCount: 0,
      pendingNames: [],
      isUpToDate: true,
    };
  }

  const lines = text.split("\n");
  let ranCount = 0;
  const pendingNames: string[] = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("+--") || trimmed.includes("Ran?")) {
      continue;
    }

    // Table style: | Yes | 2024_01_01_... | 1 |
    if (trimmed.startsWith("|")) {
      const parts = trimmed.split("|").map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const status = parts[0].toLowerCase();
        const name = parts[1];
        if (status === "yes" || status === "ran") {
          ranCount++;
        } else if (status === "no" || status === "pending") {
          pendingNames.push(name);
        }
      }
      continue;
    }

    // Dot style: 2024_01_01_... [Ran] or [Pending]
    if (trimmed.includes("[Ran]") || trimmed.endsWith("Ran")) {
      ranCount++;
    } else if (
      trimmed.includes("[Pending]") ||
      trimmed.endsWith("Pending") ||
      trimmed.includes("[No]") ||
      trimmed.endsWith("No")
    ) {
      const name = trimmed.split(/\s+|\.{2,}/)[0];
      if (name) {
        pendingNames.push(name);
      }
    }
  }

  const pendingCount = pendingNames.length;
  const totalCount = ranCount + pendingCount;
  const isUpToDate = totalCount > 0 && pendingCount === 0;

  return {
    canConnect: true,
    tableFound: true,
    totalCount,
    ranCount,
    pendingCount,
    pendingNames,
    isUpToDate,
  };
}

/**
 * Check if composer.json contains a dependency matching a pattern (e.g. "filament/").
 */
export function composerHasPackage(composerJson: any, pattern: string | RegExp): boolean {
  if (!composerJson || typeof composerJson !== "object") return false;
  const reqs = {
    ...(composerJson.require || {}),
    ...(composerJson["require-dev"] || {}),
  };
  const isRegex = pattern instanceof RegExp;
  for (const pkg of Object.keys(reqs)) {
    if (isRegex ? pattern.test(pkg) : pkg.includes(pattern)) {
      return true;
    }
  }
  return false;
}

/**
 * Build a human-friendly summary sentence for the project.
 */
export function formatSentenceList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items[items.length - 1]}`;
}

/**
 * Format human-readable past-tense or present labels for setup steps.
 */
export function getStepDisplayLabel(
  step: { id: string; label: string; effectiveMemoryLimit?: string },
  status?: string
): string {
  if (
    status === "running" &&
    step.id === "database_seed" &&
    step.effectiveMemoryLimit &&
    step.effectiveMemoryLimit !== "256M"
  ) {
    return `Running database seeders with ${step.effectiveMemoryLimit} PHP limit...`;
  }
  if (status === "completed") {
    switch (step.id) {
      case "import_files":
        return "Project files imported";
      case "composer_install":
        return "Composer dependencies installed";
      case "prepare_env":
        return "Environment prepared";
      case "database_setup":
        return "SQLite database ready";
      case "database_migrate":
        return "Database migrations completed";
      case "database_seed":
        return "Database seeders completed";
      case "npm_install":
        return "npm dependencies installed";
      case "frontend_build":
        return "Frontend assets built";
      case "filament_assets":
        return "Filament assets published";
      case "prepare_preview":
        return "Laravel preview ready";
    }
  }
  return step.label;
}

/**
 * Build a human-friendly summary sentence for the project.
 */
export function generateProjectSummary(analysis: {
  isFilament: boolean;
  needsComposerInstall: boolean;
  needsNpmInstall: boolean;
  needsBuild: boolean;
  hasValidBuildManifest: boolean;
  hasVendorAutoload: boolean;
  hasMigrations?: boolean;
}): string {
  const parts: string[] = [];
  if (analysis.needsComposerInstall) parts.push("Composer dependencies");
  if (analysis.hasMigrations) parts.push("database migrations");
  if (analysis.needsBuild) parts.push("a frontend build");
  else if (analysis.needsNpmInstall) parts.push("npm dependencies");

  const listText = formatSentenceList(parts);

  if (analysis.isFilament) {
    if (parts.length > 0) {
      return `Your project is ready to import. We detected a Filament application requiring ${listText}.`;
    }
    return "Your project is ready to import. We detected a Filament application.";
  }

  if (parts.length > 0) {
    return `Your project is ready to import. We found ${listText}.`;
  }

  if (analysis.hasVendorAutoload && analysis.hasValidBuildManifest) {
    return "Your project is ready to import. Dependencies and frontend assets are already present.";
  }

  return "Your project is ready to import.";
}

/**
 * Construct the list of detected setup steps based on analysis.
 */
export function buildSetupStepDefinitions(analysis: {
  needsComposerInstall: boolean;
  needsNpmInstall: boolean;
  needsBuild: boolean;
  isFilament: boolean;
  isLaravel: boolean;
  hasMigrations?: boolean;
  hasSeeders?: boolean;
  playgroundConfig?: PlaygroundConfigV1 | null;
}): SetupStepDefinition[] {
  const steps: SetupStepDefinition[] = [
    {
      id: "import_files",
      label: "Import project files",
      description: "Extract project files into /workspace",
      required: true,
    },
  ];

  const configuredSteps = analysis.playgroundConfig?.setup?.steps;
  if (configuredSteps && Array.isArray(configuredSteps) && configuredSteps.length > 0) {
    let envInserted = false;
    for (let i = 0; i < configuredSteps.length; i++) {
      const step = configuredSteps[i];
      if (step.type === "composer-install") {
        steps.push({
          id: "composer_install",
          label: "Install Composer dependencies",
          description: "Run composer install to restore packages",
          required: true,
          configStep: step,
        });
        if (analysis.isLaravel && !envInserted) {
          steps.push({
            id: "prepare_env",
            label: "Configure environment",
            description: "Ensure .env, safe drivers, and application key",
            required: true,
          });
          envInserted = true;
        }
      } else if (step.type === "composer-script") {
        if (analysis.isLaravel && !envInserted) {
          steps.push({
            id: "prepare_env",
            label: "Configure environment",
            description: "Ensure .env, safe drivers, and application key",
            required: true,
          });
          envInserted = true;
        }
        steps.push({
          id: `composer_script_${i}`,
          label: `Run composer ${step.script || ""}`.trim(),
          description: `Execute composer run-script ${step.script || ""}`.trim(),
          required: true,
          configStep: step,
        });
      } else if (step.type === "artisan") {
        if (analysis.isLaravel && !envInserted) {
          steps.push({
            id: "prepare_env",
            label: "Configure environment",
            description: "Ensure .env, safe drivers, and application key",
            required: true,
          });
          envInserted = true;
        }
        steps.push({
          id: `artisan_${i}`,
          label: `Run php artisan ${step.command || ""}`.trim(),
          description: `Execute php artisan ${step.command || ""}`.trim(),
          required: true,
          configStep: step,
        });
      } else if (step.type === "npm-install") {
        steps.push({
          id: "npm_install",
          label: "Install npm dependencies",
          description: "Install Node.js packages with Vivari",
          required: true,
          configStep: step,
        });
      } else if (step.type === "npm-build") {
        steps.push({
          id: "frontend_build",
          label: "Build frontend assets",
          description: "Compile production assets with Vite",
          required: true,
          configStep: step,
        });
      } else if (step.type === "storage-link") {
        steps.push({
          id: `storage_link_${i}`,
          label: "Create storage symlink",
          description: "Execute php artisan storage:link",
          required: false,
          configStep: step,
        });
      }
    }

    if (analysis.isLaravel && !envInserted) {
      steps.push({
        id: "prepare_env",
        label: "Configure environment",
        description: "Ensure .env, safe drivers, and application key",
        required: true,
      });
    }

    steps.push({
      id: "prepare_preview",
      label: "Prepare Laravel preview",
      description: "Verify application bootstrap and route availability",
      required: true,
    });

    return steps;
  }

  if (analysis.needsComposerInstall) {
    steps.push({
      id: "composer_install",
      label: "Install Composer dependencies",
      description: "Run composer install to restore packages",
      required: true,
    });
  }

  if (analysis.isLaravel) {
    steps.push({
      id: "prepare_env",
      label: "Configure environment",
      description: "Ensure .env and application key",
      required: true,
    });

    steps.push({
      id: "database_setup",
      label: "Prepare SQLite database",
      description: "Ensure local SQLite database is ready and accessible",
      required: true,
    });

    if (analysis.hasMigrations) {
      steps.push({
        id: "database_migrate",
        label: "Run database migrations",
        description: "Apply pending database migrations",
        required: true,
      });
    }

    if (analysis.hasSeeders) {
      steps.push({
        id: "database_seed",
        label: "Run database seeders",
        description: "Add initial project data with DatabaseSeeder",
        required: false,
      });
    }
  }

  if (analysis.needsNpmInstall) {
    steps.push({
      id: "npm_install",
      label: "Install npm dependencies",
      description: "Install Node.js packages with Vivari",
      required: true,
    });
  }

  if (analysis.needsBuild) {
    steps.push({
      id: "frontend_build",
      label: "Build frontend assets",
      description: "Compile production assets with Vite",
      required: true,
    });
  }

  if (analysis.isFilament) {
    steps.push({
      id: "filament_assets",
      label: "Publish Filament assets",
      description: "Publish Filament component assets and scripts",
      required: false,
    });
  }

  steps.push({
    id: "prepare_preview",
    label: "Prepare Laravel preview",
    description: "Verify application bootstrap and route availability",
    required: true,
  });

  return steps;
}

/**
 * Analyze an imported ZIP archive without executing any code.
 */
export async function analyzeZipArchive(
  zipBuffer: ArrayBuffer | Uint8Array,
  options?: { runtimePhpVersion?: string }
): Promise<ProjectAnalysis> {
  const bytes = zipBuffer instanceof Uint8Array ? zipBuffer : new Uint8Array(zipBuffer);
  const unzipped = unpackProjectArchive(bytes);
  const rawKeys = Object.keys(unzipped);

  // 0. Discover repository configuration
  const configDiscovery = discoverPlaygroundConfigFromZip(bytes);
  const playgroundConfig = configDiscovery.config;
  const playgroundConfigSource = configDiscovery.sourceFile;
  const playgroundConfigError = configDiscovery.error;

  const prefix = isProbablyTopDirArchive(rawKeys);

  const files = new Map<string, Uint8Array>();
  for (const rawKey of rawKeys) {
    const p = String(rawKey ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!p || p.endsWith("/") || p.startsWith("__MACOSX/") || p.endsWith(".DS_Store")) {
      continue;
    }
    const rel = prefix && p.startsWith(prefix + "/") ? p.slice(prefix.length + 1) : p;
    if (rel) {
      files.set(rel, unzipped[rawKey]);
    }
  }

  const getText = (path: string): string | null => {
    const data = files.get(path);
    if (!data) return null;
    try {
      return new TextDecoder().decode(data);
    } catch {
      return null;
    }
  };

  const getJson = (path: string): any => {
    const text = getText(path);
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return null;
    }
  };

  const hasFile = (path: string): boolean => files.has(path);
  const anyFileStartsWith = (prefixPath: string): boolean => {
    for (const k of files.keys()) {
      if (k.startsWith(prefixPath)) return true;
    }
    return false;
  };

  // 1. Filesystem detections
  const hasArtisan = hasFile("artisan");
  const composerJson = getJson("composer.json");
  const hasComposer = composerJson !== null;
  const hasComposerLock = hasFile("composer.lock");
  const hasVendorAutoload = hasFile("vendor/autoload.php");

  const packageJson = getJson("package.json");
  const hasPackageJson = packageJson !== null;
  const hasPackageLock = hasFile("package-lock.json");
  const hasNodeModules = anyFileStartsWith("node_modules/");

  const hasViteConfig =
    hasFile("vite.config.js") ||
    hasFile("vite.config.ts") ||
    hasFile("vite.config.mjs") ||
    hasFile("vite.config.cjs");

  const manifestJson = getJson("public/build/manifest.json") || getJson("public/build/.vite/manifest.json");
  const hasValidBuildManifest =
    manifestJson !== null &&
    typeof manifestJson === "object" &&
    Object.keys(manifestJson).length > 0;

  const envText = getText(".env") ?? getText(".env.example");
  const hasEnv = hasFile(".env");
  const hasEnvExample = hasFile(".env.example");
  const hasAppKey = envText !== null ? hasValidAppKey(envText) : false;

  // 2. Database & Migration detections
  const dbConfig = parseEnvDatabaseConfig(envText);
  const sqliteRelPath = resolveSqliteRelativePath(dbConfig.database);
  const sqliteBytes = files.get(sqliteRelPath) ?? files.get("database/database.sqlite");
  const hasSqliteDb = sqliteBytes !== undefined;
  const sqliteDbSize = sqliteBytes ? sqliteBytes.byteLength : 0;
  const hasExistingDatabase = hasSqliteDb && sqliteDbSize > 0;

  const migrationFiles: string[] = [];
  for (const k of files.keys()) {
    if (k.startsWith("database/migrations/") && k.endsWith(".php")) {
      migrationFiles.push(k);
    }
  }
  const hasMigrations = migrationFiles.length > 0;
  const migrationCount = migrationFiles.length;

  const seederFiles: string[] = [];
  const seederFilePaths: string[] = [];
  for (const k of files.keys()) {
    if (
      (k.startsWith("database/seeders/") || k.startsWith("database/seeds/")) &&
      k.endsWith(".php")
    ) {
      const name = k.split("/").pop()?.replace(/\.php$/, "") || "";
      if (name) {
        seederFiles.push(name);
        seederFilePaths.push(k);
      }
    }
  }
  const uniqueSeeders = Array.from(new Set(seederFiles));
  uniqueSeeders.sort((a, b) => {
    if (a === "DatabaseSeeder") return -1;
    if (b === "DatabaseSeeder") return 1;
    return a.localeCompare(b);
  });
  const hasSeeders = uniqueSeeders.length > 0;

  // Compute seeders fingerprint hash
  const sortedSeederPaths = [...seederFilePaths].sort();
  let seedersCombined = "";
  for (const p of sortedSeederPaths) {
    seedersCombined += p + ":" + computeContentHash(files.get(p) ?? "") + ";";
  }
  const seedersHash = computeContentHash(seedersCombined);

  // 3. Laravel & Tooling detections
  const isLaravel = hasArtisan || composerHasPackage(composerJson, "laravel/framework");
  const isFilament = composerHasPackage(composerJson, /^filament\//);
  const hasFilamentAssets = anyFileStartsWith("public/js/filament") || anyFileStartsWith("public/css/filament");
  const needsFilamentAssets = isFilament && !hasFilamentAssets;

  // 4. Dependency requirements & PHP version compatibility
  const composerLock = getJson("composer.lock");
  const installedJson = getJson("vendor/composer/installed.json");
  const platformCheckText = getText("vendor/composer/platform_check.php");

  const targetPhpResolution = resolveTargetPhpVersion(composerJson?.require?.["php"]);
  const targetPhpVersion = (
    options?.runtimePhpVersion ||
    playgroundConfig?.runtime?.php ||
    targetPhpResolution.recommendedVersion
  ) as "8.3" | "8.4";
  const runtimeForCheck = options?.runtimePhpVersion || (targetPhpVersion === "8.4" ? "8.4.17" : "8.3.30");

  const phpCompatibility = inspectProjectPhpCompatibility({
    rootComposerJson: composerJson,
    composerLock,
    installedJson,
    platformCheckContent: platformCheckText ?? undefined,
    runtimeVersion: runtimeForCheck
  });

  const needsComposerInstall =
    (hasComposer && !hasVendorAutoload) ||
    (!phpCompatibility.compatible && phpCompatibility.canInstallCompatible);

  const hasNpmDeps =
    packageJson &&
    ((packageJson.dependencies && Object.keys(packageJson.dependencies).length > 0) ||
      (packageJson.devDependencies && Object.keys(packageJson.devDependencies).length > 0));

  const needsNpmInstall = hasPackageJson && Boolean(hasNpmDeps) && !hasNodeModules;

  // 5. Build requirements
  const buildScript =
    packageJson?.scripts?.build ? "build" : packageJson?.scripts ? Object.keys(packageJson.scripts).find((s) => s.includes("build")) || null : null;
  const hasBuildScript = Boolean(buildScript);

  const needsBuild =
    hasPackageJson && (hasBuildScript || hasViteConfig) && !hasValidBuildManifest;

  // 6. Fingerprints
  const sortedMigrations = [...migrationFiles].sort().join(",");
  const playgroundConfigHash = playgroundConfig ? computePlaygroundConfigHash(playgroundConfig) : undefined;
  const fingerprint: ProjectFingerprint = {
    composerJsonHash: computeContentHash(files.get("composer.json")),
    composerLockHash: computeContentHash(files.get("composer.lock")),
    packageJsonHash: computeContentHash(files.get("package.json")),
    packageLockHash: computeContentHash(files.get("package-lock.json")),
    manifestHash: computeContentHash(
      files.get("public/build/manifest.json") || files.get("public/build/.vite/manifest.json")
    ),
    migrationsHash: computeContentHash(sortedMigrations),
    seedersHash,
    playgroundConfigHash,
  };

  const summary = generateProjectSummary({
    isFilament,
    needsComposerInstall,
    needsNpmInstall,
    needsBuild,
    hasValidBuildManifest,
    hasVendorAutoload,
    hasMigrations,
  });

  const detectedSetupSteps = buildSetupStepDefinitions({
    needsComposerInstall,
    needsNpmInstall,
    needsBuild,
    isFilament,
    isLaravel,
    hasMigrations,
    hasSeeders,
    playgroundConfig,
  });

  return {
    isLaravel,
    hasComposer,
    hasComposerLock,
    hasVendorAutoload,
    needsComposerInstall,
    hasPackageJson,
    hasPackageLock,
    hasNodeModules,
    needsNpmInstall,
    hasBuildScript,
    buildScript,
    hasViteConfig,
    hasValidBuildManifest,
    needsBuild,
    hasEnv,
    hasEnvExample,
    hasAppKey,
    dbConnection: dbConfig.connection,
    dbDatabase: dbConfig.database,
    isRemoteDatabase: dbConfig.isRemote,
    hasSqliteDb,
    sqliteDbSize,
    hasExistingDatabase,
    hasMigrations,
    migrationCount,
    hasSeeders,
    availableSeeders: uniqueSeeders,
    isFilament,
    needsFilamentAssets,
    phpCompatibility,
    targetPhpVersion,
    playgroundConfig,
    playgroundConfigSource,
    playgroundConfigError,
    summary,
    detectedSetupSteps,
    fingerprint,
  };
}

/**
 * Analyze an existing /workspace in the active Playground.
 */
export async function analyzeWorkspace(
  api: PlaygroundApi,
  options?: { runtimePhpVersion?: string }
): Promise<ProjectAnalysis> {
  const readTextSafe = async (path: string): Promise<string | null> => {
    try {
      return await api.readText(path);
    } catch {
      return null;
    }
  };

  const readBinarySafe = async (path: string): Promise<Uint8Array | null> => {
    try {
      return await api.readBinary(path);
    } catch {
      return null;
    }
  };

  const fileExistsSafe = async (path: string): Promise<boolean> => {
    try {
      await api.readText(path);
      return true;
    } catch {
      try {
        const bin = await api.readBinary(path);
        return bin !== null;
      } catch {
        return false;
      }
    }
  };

  // 0. Discover repository configuration from /workspace
  const configDiscovery = await discoverPlaygroundConfigFromWorkspace(api);
  const playgroundConfig = configDiscovery.config;
  const playgroundConfigSource = configDiscovery.sourceFile;
  const playgroundConfigError = configDiscovery.error;

  const allFiles = await api.allFiles().catch(() => []);

  const hasArtisan = await fileExistsSafe("/workspace/artisan");
  const composerJsonText = await readTextSafe("/workspace/composer.json");
  const composerJson = composerJsonText ? JSON.parse(composerJsonText) : null;
  const hasComposer = composerJson !== null;
  const composerLockText = await readTextSafe("/workspace/composer.lock");
  const hasComposerLock = composerLockText !== null;
  const hasVendorAutoload = await fileExistsSafe("/workspace/vendor/autoload.php");

  const packageJsonText = await readTextSafe("/workspace/package.json");
  const packageJson = packageJsonText ? JSON.parse(packageJsonText) : null;
  const hasPackageJson = packageJson !== null;
  const packageLockText = await readTextSafe("/workspace/package-lock.json");
  const hasPackageLock = packageLockText !== null;
  const hasNodeModules = allFiles.some((f) => f.startsWith("/workspace/node_modules/"));

  const hasViteConfig =
    (await fileExistsSafe("/workspace/vite.config.js")) ||
    (await fileExistsSafe("/workspace/vite.config.ts")) ||
    (await fileExistsSafe("/workspace/vite.config.mjs")) ||
    (await fileExistsSafe("/workspace/vite.config.cjs"));

  const manifestJsonText =
    (await readTextSafe("/workspace/public/build/manifest.json")) ||
    (await readTextSafe("/workspace/public/build/.vite/manifest.json"));
  let hasValidBuildManifest = false;
  if (manifestJsonText) {
    try {
      const parsed = JSON.parse(manifestJsonText);
      hasValidBuildManifest = parsed && typeof parsed === "object" && Object.keys(parsed).length > 0;
    } catch {
      hasValidBuildManifest = false;
    }
  }

  const envText = (await readTextSafe("/workspace/.env")) ?? (await readTextSafe("/workspace/.env.example"));
  const hasEnv = await fileExistsSafe("/workspace/.env");
  const hasEnvExample = await fileExistsSafe("/workspace/.env.example");
  const hasAppKey = envText !== null ? hasValidAppKey(envText) : false;

  // Database detections
  const dbConfig = parseEnvDatabaseConfig(envText);
  const sqliteRelPath = resolveSqliteRelativePath(dbConfig.database);
  const sqliteBytes =
    (await readBinarySafe("/workspace/" + sqliteRelPath)) ??
    (await readBinarySafe("/workspace/database/database.sqlite"));
  const hasSqliteDb = sqliteBytes !== null;
  const sqliteDbSize = sqliteBytes ? sqliteBytes.byteLength : 0;
  const hasExistingDatabase = hasSqliteDb && sqliteDbSize > 0;

  const migrationFiles = allFiles.filter(
    (f) => f.startsWith("/workspace/database/migrations/") && f.endsWith(".php")
  );
  const hasMigrations = migrationFiles.length > 0;
  const migrationCount = migrationFiles.length;

  const seederFiles: string[] = [];
  const seederFilePaths: string[] = [];
  for (const f of allFiles) {
    if (
      (f.startsWith("/workspace/database/seeders/") || f.startsWith("/workspace/database/seeds/")) &&
      f.endsWith(".php")
    ) {
      const name = f.split("/").pop()?.replace(/\.php$/, "") || "";
      if (name) {
        seederFiles.push(name);
        seederFilePaths.push(f);
      }
    }
  }
  const uniqueSeeders = Array.from(new Set(seederFiles));
  uniqueSeeders.sort((a, b) => {
    if (a === "DatabaseSeeder") return -1;
    if (b === "DatabaseSeeder") return 1;
    return a.localeCompare(b);
  });
  const hasSeeders = uniqueSeeders.length > 0;

  const sortedSeederPaths = [...seederFilePaths].sort();
  let seedersCombined = "";
  for (const p of sortedSeederPaths) {
    const content = (await readTextSafe(p)) || "";
    seedersCombined += p + ":" + computeContentHash(content) + ";";
  }
  const seedersHash = computeContentHash(seedersCombined);

  const isLaravel = hasArtisan || composerHasPackage(composerJson, "laravel/framework");
  const isFilament = composerHasPackage(composerJson, /^filament\//);
  const hasFilamentAssets = allFiles.some(
    (f) => f.startsWith("/workspace/public/js/filament") || f.startsWith("/workspace/public/css/filament")
  );
  const needsFilamentAssets = isFilament && !hasFilamentAssets;

  const installedJsonText = await readTextSafe("/workspace/vendor/composer/installed.json");
  const installedJson = installedJsonText ? JSON.parse(installedJsonText) : null;
  const platformCheckText = await readTextSafe("/workspace/vendor/composer/platform_check.php");

  const targetPhpResolution = resolveTargetPhpVersion(composerJson?.require?.["php"]);
  const targetPhpVersion = (
    options?.runtimePhpVersion ||
    playgroundConfig?.runtime?.php ||
    targetPhpResolution.recommendedVersion
  ) as "8.3" | "8.4";
  let runtimeVersion = options?.runtimePhpVersion;

  if (!runtimeVersion) {
    if (targetPhpVersion === "8.4") {
      runtimeVersion = "8.4.17";
    } else {
      try {
        const platform = await api.getPhpPlatform();
        runtimeVersion = platform.version;
      } catch {
        runtimeVersion = "8.3.30";
      }
    }
  }

  const phpCompatibility = inspectProjectPhpCompatibility({
    rootComposerJson: composerJson,
    composerLock: composerLockText ? JSON.parse(composerLockText) : null,
    installedJson,
    platformCheckContent: platformCheckText ?? undefined,
    runtimeVersion
  });

  const needsComposerInstall =
    (hasComposer && !hasVendorAutoload) ||
    (!phpCompatibility.compatible && phpCompatibility.canInstallCompatible);

  const hasNpmDeps =
    packageJson &&
    ((packageJson.dependencies && Object.keys(packageJson.dependencies).length > 0) ||
      (packageJson.devDependencies && Object.keys(packageJson.devDependencies).length > 0));

  const needsNpmInstall = hasPackageJson && Boolean(hasNpmDeps) && !hasNodeModules;

  const buildScript =
    packageJson?.scripts?.build ? "build" : packageJson?.scripts ? Object.keys(packageJson.scripts).find((s) => s.includes("build")) || null : null;
  const hasBuildScript = Boolean(buildScript);

  const needsBuild = hasPackageJson && (hasBuildScript || hasViteConfig) && !hasValidBuildManifest;

  const sortedMigrations = [...migrationFiles].sort().join(",");
  const playgroundConfigHash = playgroundConfig ? computePlaygroundConfigHash(playgroundConfig) : undefined;
  const fingerprint: ProjectFingerprint = {
    composerJsonHash: computeContentHash(composerJsonText),
    composerLockHash: computeContentHash(composerLockText),
    packageJsonHash: computeContentHash(packageJsonText),
    packageLockHash: computeContentHash(packageLockText),
    manifestHash: computeContentHash(manifestJsonText),
    migrationsHash: computeContentHash(sortedMigrations),
    seedersHash,
    playgroundConfigHash,
  };

  const summary = generateProjectSummary({
    isFilament,
    needsComposerInstall,
    needsNpmInstall,
    needsBuild,
    hasValidBuildManifest,
    hasVendorAutoload,
    hasMigrations,
  });

  const detectedSetupSteps = buildSetupStepDefinitions({
    needsComposerInstall,
    needsNpmInstall,
    needsBuild,
    isFilament,
    isLaravel,
    hasMigrations,
    hasSeeders,
    playgroundConfig,
  });

  return {
    isLaravel,
    hasComposer,
    hasComposerLock,
    hasVendorAutoload,
    needsComposerInstall,
    hasPackageJson,
    hasPackageLock,
    hasNodeModules,
    needsNpmInstall,
    hasBuildScript,
    buildScript,
    hasViteConfig,
    hasValidBuildManifest,
    needsBuild,
    hasEnv,
    hasEnvExample,
    hasAppKey,
    dbConnection: dbConfig.connection,
    dbDatabase: dbConfig.database,
    isRemoteDatabase: dbConfig.isRemote,
    hasSqliteDb,
    sqliteDbSize,
    hasExistingDatabase,
    hasMigrations,
    migrationCount,
    hasSeeders,
    availableSeeders: uniqueSeeders,
    isFilament,
    needsFilamentAssets,
    phpCompatibility,
    targetPhpVersion,
    playgroundConfig,
    playgroundConfigSource,
    playgroundConfigError,
    summary,
    detectedSetupSteps,
    fingerprint,
  };
}
