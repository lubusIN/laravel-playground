/**
 * PHP CLI argument parser and memory configuration utilities for Laravel Playground.
 */

export type ParsedPhpCli = {
  iniSettings: Record<string, string>;
  commandType:
  | "version"
  | "modules"
  | "info"
  | "ini"
  | "run"
  | "artisan"
  | "script"
  | "memory-limit"
  | "empty"
  | "unknown";
  code?: string;
  scriptPath?: string;
  artisanArgs?: string[];
  scriptArgs?: string[];
  cleanArgs?: string[];
  memoryLimitArg?: string;
  unrecognizedOptions?: string[];
};

/**
 * Standard default PHP memory limit in Laravel Playground.
 * Conservative to prevent browser tab crashes on lower-end devices.
 */
export const DEFAULT_PHP_MEMORY_LIMIT = "256M";

/**
 * Normalize and validate a PHP memory_limit string.
 * Supports: "256M", "512M", "1G", "2G", "1024M", "-1", or raw byte integers.
 * Returns normalized string (e.g. "512M", "1G", "-1") or null if invalid.
 */
export function normalizeMemoryLimit(input: string | null | undefined): string | null {
  if (!input) return null;
  const trimmed = input.trim();
  if (trimmed === "-1") return "-1";

  const shorthandMatch = trimmed.match(/^([1-9]\d{0,4})\s*([kmg])b?$/i);
  if (shorthandMatch) {
    const value = shorthandMatch[1];
    const unit = shorthandMatch[2].toUpperCase();
    return `${value}${unit}`;
  }

  const numericMatch = trimmed.match(/^([1-9]\d{0,11})$/);
  if (numericMatch) {
    return numericMatch[1];
  }

  return null;
}

/**
 * Convert a PHP memory limit string to approximate bytes.
 * Returns -1 if unlimited or negative.
 */
export function memoryLimitToBytes(limit: string | null | undefined): number {
  if (!limit) return 256 * 1024 * 1024;
  const normalized = normalizeMemoryLimit(limit);
  if (!normalized || normalized === "-1") return -1;

  const lastChar = normalized.slice(-1).toUpperCase();
  const num = parseInt(normalized, 10);
  if (isNaN(num)) return 256 * 1024 * 1024;

  switch (lastChar) {
    case "K":
      return num * 1024;
    case "M":
      return num * 1024 * 1024;
    case "G":
      return num * 1024 * 1024 * 1024;
    default:
      return num;
  }
}

/**
 * Format bytes into human-readable string (e.g. "512 MB", "1.2 GB").
 */
export function formatBytes(bytes: number): string {
  if (bytes < 0) return "unlimited";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Parse standard PHP CLI command arguments.
 * Handles `-d key=val`, `-dkey=val`, `-r <code>`, `artisan <subcommand>`, `script.php`, etc.
 */
export function parsePhpCliArgs(args: string[]): ParsedPhpCli {
  const iniSettings: Record<string, string> = {};
  const cleanArgs: string[] = [];
  let cIdx = 0;
  while (cIdx < args.length) {
    const a = args[cIdx];
    if (a === "-d") {
      cIdx += 2;
      continue;
    }
    if (a.startsWith("-d") && a.length > 2) {
      cIdx += 1;
      continue;
    }
    cleanArgs.push(a);
    cIdx++;
  }

  let i = 0;

  while (i < args.length) {
    const arg = args[i];

    if (arg === "--") {
      i++;
      break;
    }

    // Configurable memory limit management commands:
    // `php --memory-limit` or `php --memory-limit=512M`
    if (arg === "--memory-limit" || arg === "memory-limit") {
      i++;
      const nextArg = i < args.length ? args[i] : undefined;
      return {
        iniSettings,
        cleanArgs,
        commandType: "memory-limit",
        memoryLimitArg: nextArg
      };
    }
    if (arg.startsWith("--memory-limit=")) {
      return {
        iniSettings,
        cleanArgs,
        commandType: "memory-limit",
        memoryLimitArg: arg.slice("--memory-limit=".length)
      };
    }

    // Check for -d or -dKEY=VAL
    if (arg === "-d") {
      i++;
      if (i < args.length) {
        const setting = args[i];
        const eqIdx = setting.indexOf("=");
        if (eqIdx !== -1) {
          const key = setting.slice(0, eqIdx).trim();
          const val = setting.slice(eqIdx + 1).trim();
          if (key) iniSettings[key] = val;
        } else {
          iniSettings[setting.trim()] = "1";
        }
      }
      i++;
      continue;
    }

    if (arg.startsWith("-d") && arg.length > 2) {
      const setting = arg.slice(2);
      const eqIdx = setting.indexOf("=");
      if (eqIdx !== -1) {
        const key = setting.slice(0, eqIdx).trim();
        const val = setting.slice(eqIdx + 1).trim();
        if (key) iniSettings[key] = val;
      } else {
        iniSettings[setting.trim()] = "1";
      }
      i++;
      continue;
    }

    // Standard CLI flags
    if (arg === "-v" || arg === "--version") {
      return { iniSettings, cleanArgs, commandType: "version" };
    }
    if (arg === "-m" || arg === "--modules") {
      return { iniSettings, cleanArgs, commandType: "modules" };
    }
    if (arg === "-i" || arg === "--info") {
      return { iniSettings, cleanArgs, commandType: "info" };
    }
    if (arg === "--ini") {
      return { iniSettings, cleanArgs, commandType: "ini" };
    }

    // PHP code snippet (-r <code>)
    if (arg === "-r" || arg === "--run") {
      i++;
      const code = args.slice(i).join(" ");
      return { iniSettings, cleanArgs, commandType: "run", code };
    }

    // Target command/script reached
    break;
  }

  if (i >= args.length) {
    if (Object.keys(iniSettings).length > 0) {
      return { iniSettings, cleanArgs, commandType: "empty" };
    }
    return { iniSettings, cleanArgs, commandType: "version" };
  }

  const target = args[i];

  // php artisan ...
  if (target === "artisan") {
    return {
      iniSettings,
      cleanArgs,
      commandType: "artisan",
      artisanArgs: args.slice(i + 1)
    };
  }

  // php script.php ...
  if (!target.startsWith("-")) {
    return {
      iniSettings,
      cleanArgs,
      commandType: "script",
      scriptPath: target,
      scriptArgs: args.slice(i + 1)
    };
  }

  return {
    iniSettings,
    cleanArgs,
    commandType: "unknown",
    unrecognizedOptions: args.slice(i)
  };
}

/**
 * Generate safe PHP code to set INI directives before executing script/artisan.
 */
export function generateIniSetPhp(iniSettings: Record<string, string>): string {
  const lines: string[] = [];
  for (const [key, val] of Object.entries(iniSettings)) {
    const safeKey = key.replace(/[^a-zA-Z0-9_.-]/g, "");
    const safeVal = val.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    if (safeKey) {
      lines.push(`@ini_set('${safeKey}', '${safeVal}');`);
    }
  }
  return lines.join("\n");
}

/**
 * Detect whether output contains a PHP memory limit error.
 */
export function isPhpMemoryLimitError(output: string): boolean {
  if (!output) return false;
  return (
    /Allowed memory size of \d+ bytes exhausted/i.test(output) ||
    /Insufficient memory limit detected/i.test(output) ||
    /Out of memory \(allocated \d+ bytes\)/i.test(output) ||
    /Fatal error:.*memory.*exhausted/i.test(output)
  );
}

/**
 * Detect whether error represents a WebAssembly/browser capacity error.
 */
export function isWasmCapacityError(errorOrOutput: string | Error | unknown): boolean {
  const str = String((errorOrOutput as any)?.message || errorOrOutput || "");
  return (
    /WebAssembly\.Memory\.grow/i.test(str) ||
    /maximum memory size exceeded/i.test(str) ||
    /Cannot enlarge memory arrays/i.test(str) ||
    /abort\(OOM\)/i.test(str) ||
    /memory access out of bounds/i.test(str) ||
    /RangeError: Out of memory/i.test(str)
  );
}

