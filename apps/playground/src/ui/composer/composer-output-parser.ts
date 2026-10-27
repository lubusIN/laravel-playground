export type ComposerOperationType = "install" | "update" | "remove";

export type ComposerOperationStage =
  | "preparing"
  | "resolving"
  | "downloading"
  | "installing"
  | "generating"
  | "completed"
  | "failed";

export interface LockOperationsSummary {
  installs: number;
  updates: number;
  removals: number;
}

export interface ComposerErrorDiagnosis {
  type: "missing_extension" | "dependency_conflict" | "network_error" | "general_error";
  title: string;
  description: string;
  missingExtension?: string;
  details?: string;
}

export interface ComposerOperationState {
  id: string;
  type: ComposerOperationType;
  packageName: string;
  constraint?: string;
  dev?: boolean;
  status: "running" | "completed" | "failed";
  stage: ComposerOperationStage;
  stageMessage: string;
  startedAt: number;
  finishedAt?: number;
  exitCode?: number;
  logs: string[];
  lockOperations?: LockOperationsSummary | null;
  currentAction?: string | null;
  diagnosis?: ComposerErrorDiagnosis | null;
}

/**
 * Strips ANSI terminal escape sequences safely.
 */
export function cleanAnsi(input: string): string {
  if (!input) return "";
  // Strip standard ANSI escape sequences: CSI codes, OSC codes, and colors
  return input
    .replace(/\x1B\[[0-9;]*[a-zA-Z]/g, "")
    .replace(/\x1B\([B0]/g, "")
    .replace(/\r/g, "");
}

/**
 * Parses elapsed time into MM:SS format.
 */
export function formatElapsedTime(startedAt: number, now: number = Date.now()): string {
  const elapsedMs = Math.max(0, now - startedAt);
  const totalSeconds = Math.floor(elapsedMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  if (minutes === 0) {
    return `${seconds}s`;
  }
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

const STAGE_ORDER: Record<ComposerOperationStage, number> = {
  preparing: 0,
  resolving: 1,
  downloading: 2,
  installing: 3,
  generating: 4,
  completed: 5,
  failed: 5,
};

/**
 * Detects the current logical stage of the Composer execution based on raw stream chunks.
 */
export function parseComposerStage(
  fullLog: string,
  currentStage: ComposerOperationStage = "preparing"
): ComposerOperationStage {
  const clean = cleanAnsi(fullLog);
  let detected: ComposerOperationStage = currentStage;

  if (
    clean.includes("Generating optimized autoload files") ||
    clean.includes("Generating autoload files") ||
    clean.includes("Discovered Package:") ||
    clean.includes("Package discovery")
  ) {
    detected = "generating";
  } else if (
    /-\s+Installing\s+/i.test(clean) ||
    /-\s+Extracting\s+/i.test(clean) ||
    /-\s+Removing\s+/i.test(clean) ||
    /-\s+Upgrading\s+/i.test(clean) ||
    /Installing dependencies from lock file/i.test(clean)
  ) {
    detected = "installing";
  } else if (/-\s+Downloading\s+/i.test(clean) || /Downloading http/i.test(clean)) {
    detected = "downloading";
  } else if (
    clean.includes("Updating dependencies") ||
    clean.includes("Loading composer repositories") ||
    clean.includes("Resolving dependencies") ||
    clean.includes("Writing lock file") ||
    clean.includes("Lock file operations:")
  ) {
    detected = "resolving";
  } else if (
    clean.includes("composer require") ||
    clean.includes("composer update") ||
    clean.includes("composer remove") ||
    clean.includes("./composer.json has been updated")
  ) {
    detected = "preparing";
  }

  // Prevent regressing to an earlier stage
  if (STAGE_ORDER[detected] < STAGE_ORDER[currentStage]) {
    return currentStage;
  }

  return detected;
}

/**
 * Extracts lock file / package operations counts (e.g. "6 installs, 0 updates, 0 removals").
 */
export function parseLockOperations(text: string): LockOperationsSummary | null {
  const clean = cleanAnsi(text);
  const match = clean.match(/(?:Lock file|Package) operations:\s*(\d+)\s+installs?,\s*(\d+)\s+updates?,\s*(\d+)\s+removals?/i);
  if (!match) return null;
  return {
    installs: parseInt(match[1], 10),
    updates: parseInt(match[2], 10),
    removals: parseInt(match[3], 10),
  };
}

/**
 * Extracts the current package being downloaded, extracted, installed, or removed.
 */
export function parseCurrentAction(text: string): string | null {
  const clean = cleanAnsi(text);
  const lines = clean.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (/^-\s+(Downloading|Installing|Extracting|Removing|Upgrading)\s+([a-z0-9_.-]+\/[a-z0-9_.-]+)/i.test(line)) {
      const match = line.match(/^-\s+(Downloading|Installing|Extracting|Removing|Upgrading)\s+([a-z0-9_.-]+\/[a-z0-9_.-]+)/i);
      if (match) {
        return `${match[1]} ${match[2]}`;
      }
    }
    if (/^Discovered Package:\s+([a-z0-9_.-]+\/[a-z0-9_.-]+)/i.test(line)) {
      const match = line.match(/^Discovered Package:\s+([a-z0-9_.-]+\/[a-z0-9_.-]+)/i);
      if (match) {
        return `Discovered ${match[1]}`;
      }
    }
  }
  return null;
}

/**
 * Produces structured diagnosis for Composer failures.
 */
export function diagnoseComposerError(
  stderr: string,
  stdout: string,
  exitCode: number = 1
): ComposerErrorDiagnosis {
  const combined = cleanAnsi(`${stderr}\n${stdout}`);

  // 1. Missing PHP extension
  const extMatch = combined.match(/requires ext-([a-z0-9_]+)[^\n]*\s*(?:it is missing|missing from your system)/i) ||
    combined.match(/ext-([a-z0-9_]+)\s*\*\s*->\s*it is missing from your system/i) ||
    combined.match(/The requested PHP extension ext-([a-z0-9_]+) is missing/i);
  if (extMatch) {
    const extName = extMatch[1].toLowerCase();
    return {
      type: "missing_extension",
      title: `Missing PHP Extension: ext-${extName}`,
      description: `This package requires the "${extName}" PHP extension, which is not currently available in this PHP-WASM build.`,
      missingExtension: extName,
      details: extMatch[0].trim(),
    };
  }

  // 2. Dependency conflict / version resolution
  if (
    combined.includes("Your requirements could not be resolved to an installable set of packages") ||
    /Problem \d+\s+-/i.test(combined) ||
    combined.includes("conflicts with") ||
    combined.includes("Root composer.json requires")
  ) {
    return {
      type: "dependency_conflict",
      title: "Dependency Conflict",
      description: "The requested version conflicts with dependencies already installed in this project.",
      details: "Check composer.json for constraint incompatibilities.",
    };
  }

  // 3. Network or repository fetch error
  if (
    combined.includes("Failed to download") ||
    combined.includes("failed to download") ||
    combined.includes("could not be downloaded") ||
    combined.includes("Could not resolve host") ||
    combined.includes("NetworkError") ||
    combined.includes("Connection refused") ||
    combined.includes("Connection timed out") ||
    combined.includes("failed to open stream") ||
    combined.includes("curl error") ||
    combined.includes("composer.zip not available")
  ) {
    return {
      type: "network_error",
      title: "Network Connection Error",
      description: "Unable to download package metadata or archives. Check your internet connection and try again.",
      details: cleanAnsi(stderr || stdout).trim().slice(0, 300) || undefined,
    };
  }

  // 4. General Composer failure
  return {
    type: "general_error",
    title: `Composer execution failed (exit code ${exitCode})`,
    description: "Composer encountered an error during execution. See terminal logs below for details.",
    details: cleanAnsi(stderr || stdout).trim().slice(0, 300) || undefined,
  };
}

/**
 * Categorizes a terminal line for syntax highlighting.
 */
export type TerminalLineType =
  | "command"
  | "warning"
  | "error"
  | "success"
  | "operation"
  | "neutral";

export function categorizeTerminalLine(rawLine: string): TerminalLineType {
  const line = cleanAnsi(rawLine).trim();
  if (!line) return "neutral";
  if (line.startsWith("$ ")) return "command";
  if (line.startsWith("Warning:") || line.includes("looking for funding")) return "warning";
  if (line.startsWith("Error:") || line.includes("In ") && line.includes("line ") || line.includes("Installation failed")) return "error";
  if (line.startsWith("✓") || line.includes("successfully") || line.includes("Writing lock file") || line.includes("Generating optimized autoload files")) return "success";
  if (line.startsWith("- Downloading") || line.startsWith("- Installing") || line.startsWith("- Extracting") || line.startsWith("- Removing")) return "operation";
  return "neutral";
}
