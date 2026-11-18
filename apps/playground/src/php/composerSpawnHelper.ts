import { splitShellCommand } from "@php-wasm/util";

export const CHILD_PROCESS_TIMEOUT_MS = 120_000;

/**
 * Normalizes raw process spawn arguments from Emscripten / proc_open.
 * Handles shell wrappers (/bin/sh -c), PHP binary paths (/internal/shared/bin/php),
 * direct artisan invocations, and cleans up escaped quotes inside -d INI flags.
 */
export function normalizeSpawnCliTokens(rawTokens: string[]): string[] {
  if (!Array.isArray(rawTokens) || rawTokens.length === 0) {
    return [];
  }

  let tokens = [...rawTokens];

  // Unwrap /bin/sh -c '<command>'
  if (tokens[0] === "/bin/sh" && tokens[1] === "-c" && typeof tokens[2] === "string") {
    tokens = splitShellCommand(tokens[2]);
  }

  // Shift leading `exec` if present
  if (tokens[0] === "exec") {
    tokens.shift();
  }

  if (tokens.length === 0) {
    return [];
  }

  // Normalize PHP binary paths such as /internal/shared/bin/php, /usr/bin/php, etc.
  if (
    tokens[0] === "/internal/shared/bin/php" ||
    tokens[0] === "/usr/bin/php" ||
    tokens[0].endsWith("/bin/php")
  ) {
    tokens[0] = "php";
  }

  // If invoked directly as `artisan` or `./artisan`
  if (
    tokens[0] === "artisan" ||
    tokens[0] === "./artisan" ||
    tokens[0].endsWith("/artisan")
  ) {
    tokens.unshift("php");
  } else if (tokens[0].endsWith(".php") || tokens[0].endsWith(".phar")) {
    tokens.unshift("php");
  }

  // Clean enclosing single or double quotes in -d setting values
  // e.g., -d allow_url_fopen='1' -> -d allow_url_fopen=1
  // e.g., -d disable_functions='' -> -d disable_functions=
  // e.g., -d memory_limit='1536M' -> -d memory_limit=1536M
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "-d" && i + 1 < tokens.length) {
      tokens[i + 1] = cleanIniFlagValue(tokens[i + 1]);
    } else if (t.startsWith("-d") && t.includes("=")) {
      tokens[i] = cleanIniFlagValue(t);
    }
  }

  return tokens;
}

function cleanIniFlagValue(str: string): string {
  const eqIdx = str.indexOf("=");
  if (eqIdx === -1) return str;
  const key = str.slice(0, eqIdx + 1);
  let val = str.slice(eqIdx + 1).trim();
  if ((val.startsWith("'") && val.endsWith("'")) || (val.startsWith('"') && val.endsWith('"'))) {
    val = val.slice(1, -1);
  }
  return key + val;
}

export type TerminalCapabilityResult = {
  isMatch: boolean;
  output?: string;
  exitCode?: number;
};

/**
 * Recognizes terminal capability and shell introspection commands executed by
 * Symfony Console, WP-CLI, or Composer (such as `stty size`, `tput cols`, `pwd`).
 */
export function checkTerminalCapabilityCommand(
  tokens: string[],
  cwd: string = "/workspace"
): TerminalCapabilityResult {
  if (!tokens || tokens.length === 0) {
    return { isMatch: false };
  }

  if (tokens[0] === "/usr/bin/env" && tokens[1] === "stty" && tokens[2] === "size") {
    return { isMatch: true, output: "18 140\n", exitCode: 0 };
  }

  if ((tokens[0] === "tput" || tokens[0].endsWith("/tput")) && tokens[1] === "cols") {
    return { isMatch: true, output: "140\n", exitCode: 0 };
  }

  if (tokens[0] === "pwd") {
    return { isMatch: true, output: (cwd || "/workspace") + "\n", exitCode: 0 };
  }

  return { isMatch: false };
}

/**
 * Checks whether the command represents a PHP execution (e.g. `php`, `artisan`).
 */
export function isPhpCommand(tokens: string[]): boolean {
  if (!tokens || tokens.length === 0) return false;
  const bin = tokens[0].split("/").pop() ?? "";
  return bin === "php";
}

/**
 * Normalizes Composer arguments for headless execution in the browser.
 * Fixes the invalid `--update-no-dev` option for `composer update` by converting it to `--no-dev`.
 * Preserves lifecycle scripts unless explicitly disabled with `--no-scripts`.
 */
export function normalizeComposerArguments(
  command: string,
  rawArgs: string[]
): string[] {
  const isModifyingCommand = [
    "require",
    "remove",
    "update",
    "install",
    "dump-autoload"
  ].includes(command);

  const normalized = [...rawArgs];

  if (command === "update") {
    // Composer update accepts `--no-dev`, but fails with `--update-no-dev`
    const badIdx = normalized.indexOf("--update-no-dev");
    if (badIdx !== -1) {
      normalized[badIdx] = "--no-dev";
    }
  }

  if (isModifyingCommand) {
    if (!normalized.includes("--no-interaction")) {
      normalized.push("--no-interaction");
    }
    if (!normalized.includes("--no-plugins")) {
      normalized.push("--no-plugins");
    }
    if (
      command === "install" &&
      !normalized.includes("--prefer-dist") &&
      !normalized.includes("--prefer-source")
    ) {
      normalized.push("--prefer-dist");
    }
  }

  return normalized;
}

