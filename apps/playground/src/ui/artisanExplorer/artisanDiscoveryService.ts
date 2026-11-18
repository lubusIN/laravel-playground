import type { PlaygroundApi, ArtisanResult } from "../../php/client";
import type {
  ArtisanCommandDefinition,
  CommandArgument,
  CommandOption,
  ArtisanNamespaceGroup,
  DestructiveInfo
} from "./types";

const NAMESPACE_TITLES: Record<string, string> = {
  make: "GENERATORS",
  migrate: "MIGRATIONS",
  db: "DATABASE",
  route: "ROUTES",
  cache: "CACHE",
  config: "CONFIG",
  queue: "QUEUE",
  schedule: "SCHEDULE",
  view: "VIEWS",
  auth: "AUTHENTICATION",
  filament: "FILAMENT",
  general: "GENERAL"
};

export const GLOBAL_OPTIONS = new Set([
  "--help",
  "--silent",
  "--quiet",
  "--verbose",
  "--version",
  "--ansi",
  "--no-ansi",
  "--no-interaction",
  "--env"
]);

export function isGlobalOption(opt: CommandOption): boolean {
  return GLOBAL_OPTIONS.has(opt.name.toLowerCase());
}

interface CacheEntry {
  timestamp: number;
  commands: ArtisanCommandDefinition[];
}

const commandCache = new Map<string, CacheEntry>();
const inflightPromises = new Map<string, Promise<ArtisanCommandDefinition[]>>();
const CACHE_TTL_MS = 60_000; // 1 minute

export function invalidateCommandCache(projectId?: string): void {
  if (projectId) {
    commandCache.delete(projectId);
    inflightPromises.delete(projectId);
  } else {
    commandCache.clear();
    inflightPromises.clear();
  }
}

export function getCommandNamespace(name: string): string {
  const colonIndex = name.indexOf(":");
  if (colonIndex > 0) {
    return name.slice(0, colonIndex);
  }
  const lower = name.toLowerCase();
  if (lower === "migrate") return "migrate";
  if (lower === "route") return "route";
  if (lower === "cache") return "cache";
  if (lower === "config") return "config";
  if (lower === "queue") return "queue";
  if (lower === "schedule") return "schedule";
  if (lower === "db" || lower === "seed") return "db";
  return "general";
}

/**
 * Robustly extracts and parses JSON payload from Artisan stdout,
 * handling any preceding or trailing output.
 */
export function extractJsonPayload(text: string): any {
  const trimmed = text.trim();
  if (!trimmed) {
    throw new Error("Empty output from Artisan command");
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      const candidate = trimmed.slice(firstBrace, lastBrace + 1);
      return JSON.parse(candidate);
    }
    throw new Error("Unable to parse structured JSON from Artisan output");
  }
}

/**
 * Parses the JSON string from `php artisan list --format=json` into structured definitions.
 */
export function parseArtisanListJson(jsonText: string): ArtisanCommandDefinition[] {
  const payload = extractJsonPayload(jsonText);
  const commands: ArtisanCommandDefinition[] = [];

  if (payload && typeof payload === "object" && "commands" in payload) {
    const rawCommands = Array.isArray(payload.commands)
      ? payload.commands
      : typeof payload.commands === "object" && payload.commands !== null
      ? Object.values(payload.commands)
      : [];

    for (const raw of rawCommands) {
      if (!raw || typeof raw !== "object" || !raw.name || typeof raw.name !== "string") continue;

      // Filter out internal shell completion commands
      if (raw.hidden || raw.name.startsWith("_")) continue;

      const name = raw.name;
      const namespace = getCommandNamespace(name);

      const args: CommandArgument[] = [];
      const rawArgs = raw.definition?.arguments;
      const argList = Array.isArray(rawArgs)
        ? rawArgs
        : typeof rawArgs === "object" && rawArgs !== null
        ? Object.values(rawArgs)
        : [];

      for (const a of argList) {
        if (!a || typeof a !== "object" || !a.name) continue;
        args.push({
          name: String(a.name),
          description: a.description ? String(a.description) : "",
          isRequired: Boolean(a.is_required),
          isArray: Boolean(a.is_array || a.is_multiple),
          default: a.default
        });
      }

      const opts: CommandOption[] = [];
      const rawOpts = raw.definition?.options;
      const optList = Array.isArray(rawOpts)
        ? rawOpts
        : typeof rawOpts === "object" && rawOpts !== null
        ? Object.values(rawOpts)
        : [];

      for (const o of optList) {
        if (!o || typeof o !== "object" || !o.name) continue;
        const optName = String(o.name).startsWith("--") ? String(o.name) : `--${o.name}`;
        opts.push({
          name: optName,
          shortcut: o.shortcut ? String(o.shortcut) : undefined,
          description: o.description ? String(o.description) : "",
          acceptValue: Boolean(o.accept_value),
          isValueRequired: Boolean(o.is_value_required),
          isMultiple: Boolean(o.is_multiple),
          default: o.default
        });
      }

      commands.push({
        name,
        namespace,
        description: raw.description ? String(raw.description) : "",
        help: raw.help ? String(raw.help) : undefined,
        usage: Array.isArray(raw.usage) ? raw.usage : undefined,
        arguments: args,
        options: opts,
        hidden: Boolean(raw.hidden)
      });
    }
  }

  return commands;
}

/**
 * Parses the JSON string from `php artisan help <command> --format=json`.
 */
export function parseArtisanHelpJson(jsonText: string): ArtisanCommandDefinition | null {
  const payload = extractJsonPayload(jsonText);
  if (!payload || typeof payload !== "object" || !payload.name) return null;

  const name = String(payload.name);
  const namespace = getCommandNamespace(name);

  const args: CommandArgument[] = [];
  const rawArgs = payload.definition?.arguments;
  const argList = Array.isArray(rawArgs)
    ? rawArgs
    : typeof rawArgs === "object" && rawArgs !== null
    ? Object.values(rawArgs)
    : [];

  for (const a of argList) {
    if (!a || typeof a !== "object" || !a.name) continue;
    args.push({
      name: String(a.name),
      description: a.description ? String(a.description) : "",
      isRequired: Boolean(a.is_required),
      isArray: Boolean(a.is_array || a.is_multiple),
      default: a.default
    });
  }

  const opts: CommandOption[] = [];
  const rawOpts = payload.definition?.options;
  const optList = Array.isArray(rawOpts)
    ? rawOpts
    : typeof rawOpts === "object" && rawOpts !== null
    ? Object.values(rawOpts)
    : [];

  for (const o of optList) {
    if (!o || typeof o !== "object" || !o.name) continue;
    const optName = String(o.name).startsWith("--") ? String(o.name) : `--${o.name}`;
    opts.push({
      name: optName,
      shortcut: o.shortcut ? String(o.shortcut) : undefined,
      description: o.description ? String(o.description) : "",
      acceptValue: Boolean(o.accept_value),
      isValueRequired: Boolean(o.is_value_required),
      isMultiple: Boolean(o.is_multiple),
      default: o.default
    });
  }

  return {
    name,
    namespace,
    description: payload.description ? String(payload.description) : "",
    help: payload.help ? String(payload.help) : undefined,
    usage: Array.isArray(payload.usage) ? payload.usage : undefined,
    arguments: args,
    options: opts,
    hidden: Boolean(payload.hidden)
  };
}

/**
 * Discovers Artisan commands dynamically from the active Laravel project runtime.
 */
export async function discoverArtisanCommands(
  api: PlaygroundApi,
  projectId = "default",
  forceRefresh = false
): Promise<ArtisanCommandDefinition[]> {
  const cacheKey = projectId;

  if (!forceRefresh) {
    const cached = commandCache.get(cacheKey);
    if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
      return cached.commands;
    }

    const inflight = inflightPromises.get(cacheKey);
    if (inflight) {
      return inflight;
    }
  }

  const task = (async () => {
    try {
      const res: ArtisanResult = await api.runArtisan(["list", "--format=json"]);
      if (res.exitCode !== 0) {
        const errMsg = res.stderr.trim() || res.stdout.trim() || `Process exited with code ${res.exitCode}`;
        throw new Error(errMsg);
      }

      const commands = parseArtisanListJson(res.stdout);
      commandCache.set(cacheKey, { timestamp: Date.now(), commands });
      return commands;
    } finally {
      inflightPromises.delete(cacheKey);
    }
  })();

  inflightPromises.set(cacheKey, task);
  return task;
}

/**
 * Fetches full detailed argument/option definition for a specific command via `php artisan help <command> --format=json`.
 */
export async function fetchCommandDefinition(
  api: PlaygroundApi,
  commandName: string
): Promise<ArtisanCommandDefinition | null> {
  try {
    const res = await api.runArtisan(["help", commandName, "--format=json"]);
    if (res.exitCode !== 0) return null;
    return parseArtisanHelpJson(res.stdout);
  } catch {
    return null;
  }
}

/**
 * Groups a flat array of commands by namespace.
 */
export function groupCommandsByNamespace(commands: ArtisanCommandDefinition[]): ArtisanNamespaceGroup[] {
  const map = new Map<string, ArtisanCommandDefinition[]>();

  for (const cmd of commands) {
    const ns = cmd.namespace || "general";
    const existing = map.get(ns) || [];
    existing.push(cmd);
    map.set(ns, existing);
  }

  // Sort namespaces with common categories first
  const priorityOrder = ["make", "migrate", "db", "route", "cache", "config", "queue", "filament", "general"];
  const allNamespaces = Array.from(map.keys()).sort((a, b) => {
    const idxA = priorityOrder.indexOf(a);
    const idxB = priorityOrder.indexOf(b);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.localeCompare(b);
  });

  return allNamespaces.map((ns) => {
    const cmds = map.get(ns) || [];
    cmds.sort((a, b) => a.name.localeCompare(b.name));
    const title = NAMESPACE_TITLES[ns] || ns.toUpperCase();
    return {
      namespace: ns,
      title,
      commands: cmds
    };
  });
}

/**
 * Filters commands by search query matching either name or description.
 */
export function filterCommands(
  commands: ArtisanCommandDefinition[],
  query: string
): ArtisanCommandDefinition[] {
  const clean = query.trim().toLowerCase();
  if (!clean) return commands;

  return commands.filter((cmd) => {
    const nameMatch = cmd.name.toLowerCase().includes(clean);
    const descMatch = cmd.description.toLowerCase().includes(clean);
    return nameMatch || descMatch;
  });
}

/**
 * Formats a shell argument value safely (quoting spaces and special characters).
 */
export function formatShellArg(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";

  // If already enclosed in matching quotes, return as-is
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed;
  }

  // If contains spaces, quotes, or shell metacharacters, wrap in double quotes with escaping
  if (/[\s"'\\$&|;<>()*?~]/.test(trimmed)) {
    return `"${trimmed.replace(/"/g, '\\"')}"`;
  }

  return trimmed;
}

/**
 * Builds the final executable Artisan command line string based on user inputs.
 */
export function buildArtisanCommandLine(
  command: ArtisanCommandDefinition,
  argumentValues: Record<string, string>,
  optionValues: Record<string, string | boolean>
): string {
  const parts: string[] = ["php", "artisan", command.name];

  // 1. Positional Arguments in order
  for (const arg of command.arguments) {
    const val = argumentValues[arg.name];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      const formatted = formatShellArg(String(val));
      if (formatted) {
        parts.push(formatted);
      }
    }
  }

  // 2. Options
  for (const opt of command.options) {
    const val = optionValues[opt.name];
    if (val === undefined || val === null) continue;

    if (opt.acceptValue) {
      if (typeof val === "string" && val.trim() !== "") {
        const formatted = formatShellArg(val);
        // If option was formatted with quotes, e.g. --table="user accounts"
        if (formatted.startsWith('"') || formatted.startsWith("'")) {
          parts.push(`${opt.name}=${formatted}`);
        } else {
          parts.push(`${opt.name}=${formatted}`);
        }
      }
    } else {
      // Boolean flag
      if (val === true) {
        parts.push(opt.name);
      }
    }
  }

  return parts.join(" ");
}

/**
 * Checks whether an Artisan command is destructive.
 */
export function isDestructiveCommand(cmd: ArtisanCommandDefinition): DestructiveInfo {
  const name = cmd.name.toLowerCase();
  const desc = (cmd.description || "").toLowerCase();

  const destructiveMap: Record<string, string> = {
    "migrate:fresh": "Drops all database tables and re-runs all migrations. All existing database data will be lost.",
    "migrate:reset": "Rolls back all database migrations. Data in migrated tables will be deleted.",
    "migrate:refresh": "Resets and re-runs all migrations. All existing database data will be wiped.",
    "db:wipe": "Drops all tables, views, and types from the database.",
    "key:generate": "Regenerates application encryption key (APP_KEY). Existing encrypted data and active sessions will become invalid.",
    "storage:unlink": "Removes public storage symbolic links.",
    "schema:dump": "Dumps current database schema to disk."
  };

  if (destructiveMap[name]) {
    return { isDestructive: true, reason: destructiveMap[name] };
  }

  if (
    name.includes(":wipe") ||
    name.includes(":drop") ||
    desc.includes("drop all") ||
    desc.includes("wipe all") ||
    desc.includes("permanently delete")
  ) {
    return {
      isDestructive: true,
      reason: "This command may modify or permanently delete project data."
    };
  }

  return { isDestructive: false };
}
