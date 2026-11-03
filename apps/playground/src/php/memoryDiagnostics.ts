/**
 * PHP Memory Diagnostics and Classification for Laravel Playground.
 *
 * Distinguishes between:
 * 1. Insufficient configured memory limit (configuration checks by packages/apps)
 * 2. Actual PHP memory exhaustion (Zend Memory Manager out of memory)
 * 3. WebAssembly or browser linear memory capacity failure
 * 4. Unrelated application/database errors
 */

import { normalizeMemoryLimit, memoryLimitToBytes } from "./phpCliParser";

export type MemoryFailureType =
  | "configuration_too_low" // Application/package configuration check failed (e.g. Recommended: 512M)
  | "php_exhausted"         // Zend engine memory limit reached (Allowed memory size of ... exhausted)
  | "wasm_oom"              // WebAssembly heap / browser allocation failed (WebAssembly.Memory.grow)
  | "none";                 // Not a memory-related error

export interface MemoryDiagnostic {
  type: MemoryFailureType;
  currentLimit?: string;
  recommendedLimit?: string;
  bytesAttempted?: number;
  userMessage: string;
  rawError: string;
}

/**
 * Maximum safe memory limit that the browser WebAssembly environment can reliably support.
 * Escaping beyond 1GB in 32-bit WASM often triggers browser tab crashes or memory allocation failures.
 */
export const MAX_SUPPORTED_PHP_MEMORY_LIMIT = "1024M";
export const DEFAULT_PHP_MEMORY_LIMIT = "256M";

/**
 * Supported escalation ladder for automatic bounded retries.
 */
export const MEMORY_ESCALATION_LADDER = ["256M", "512M", "1024M"] as const;

/**
 * Check whether a requested memory limit is supported by the PHP-WASM environment.
 */
export function isMemoryIncreaseSupported(limit: string | null | undefined): boolean {
  if (!limit) return false;
  const normalized = normalizeMemoryLimit(limit);
  if (!normalized || normalized === "-1") return false;

  const bytes = memoryLimitToBytes(normalized);
  const maxBytes = memoryLimitToBytes(MAX_SUPPORTED_PHP_MEMORY_LIMIT);

  return bytes > 0 && bytes <= maxBytes;
}

/**
 * Determine the next bounded memory limit based on current limit and/or recommendation.
 */
export function getNextMemoryLimit(
  currentLimit: string | undefined,
  detectedRecommendation?: string
): string | null {
  if (detectedRecommendation) {
    const norm = normalizeMemoryLimit(detectedRecommendation);
    if (norm && isMemoryIncreaseSupported(norm)) {
      return norm;
    }
  }

  const currentBytes = memoryLimitToBytes(currentLimit || DEFAULT_PHP_MEMORY_LIMIT);

  for (const step of MEMORY_ESCALATION_LADDER) {
    const stepBytes = memoryLimitToBytes(step);
    if (stepBytes > currentBytes) {
      return step;
    }
  }

  return null;
}

/**
 * Classify a failure string or Error object into a structured MemoryDiagnostic.
 */
export function classifyMemoryError(errorOrOutput: string | Error | unknown): MemoryDiagnostic {
  const str = String((errorOrOutput as any)?.message || errorOrOutput || "");

  // 1. WebAssembly / browser capacity failure
  const isWasm =
    /WebAssembly\.Memory\.grow/i.test(str) ||
    /maximum memory size exceeded/i.test(str) ||
    /Cannot enlarge memory arrays/i.test(str) ||
    /abort\(OOM\)/i.test(str) ||
    /memory access out of bounds/i.test(str) ||
    /RangeError: Out of memory/i.test(str);

  if (isWasm) {
    return {
      type: "wasm_oom",
      userMessage: "Browser runtime memory unavailable",
      rawError: str,
    };
  }

  // 2. Insufficient configured memory limit (package pre-flight / requirement checks)
  // e.g.:
  // "Insufficient memory limit detected! Current: 256M, Recommended: 512M"
  // "php -d memory_limit=512M artisan world:install"
  // "The application requires at least 512M of memory, 256M given"
  // "Memory limit must be at least 512M"
  const isConfigCheck =
    /Insufficient memory limit detected/i.test(str) ||
    /php -d memory_limit=(\d+[KMGkmg]?)/i.test(str) ||
    /requires at least (\d+[KMGkmg]?)/i.test(str) ||
    /Memory limit must be at least (\d+[KMGkmg]?)/i.test(str) ||
    /Minimum required: (\d+[KMGkmg]?)/i.test(str) ||
    /increase memory_limit to at least (\d+[KMGkmg]?)/i.test(str);

  if (isConfigCheck) {
    let currentLimit: string | undefined;
    let recommendedLimit: string | undefined;

    // Try extracting current limit (e.g. "Current: 256M")
    const curMatch = str.match(/Current:\s*(\d+[KMGkmg]?)/i) || str.match(/Current limit:\s*(\d+[KMGkmg]?)/i);
    if (curMatch) {
      currentLimit = normalizeMemoryLimit(curMatch[1]) ?? undefined;
    }

    // Try extracting recommended limit
    const recMatch =
      str.match(/Recommended:\s*(\d+[KMGkmg]?)/i) ||
      str.match(/php -d memory_limit=(\d+[KMGkmg]?)/i) ||
      str.match(/requires at least (\d+[KMGkmg]?)/i) ||
      str.match(/must be at least (\d+[KMGkmg]?)/i) ||
      str.match(/Minimum required:\s*(\d+[KMGkmg]?)/i) ||
      str.match(/at least (\d+[KMGkmg]?) in php\.ini/i);

    if (recMatch) {
      recommendedLimit = normalizeMemoryLimit(recMatch[1]) ?? undefined;
    }

    if (!recommendedLimit) {
      recommendedLimit = "512M";
    }

    return {
      type: "configuration_too_low",
      currentLimit,
      recommendedLimit,
      userMessage: "PHP memory limit too low",
      rawError: str,
    };
  }

  // 3. Actual PHP memory exhaustion (Zend Memory Manager)
  // e.g.:
  // "Fatal error: Allowed memory size of 268435456 bytes exhausted (tried to allocate 32768 bytes)"
  // "PHP Fatal error: Out of memory (allocated 268435456 bytes)"
  const isExhausted =
    /Allowed memory size of (\d+) bytes exhausted/i.test(str) ||
    /Out of memory \(allocated (\d+) bytes\)/i.test(str) ||
    /Fatal error:.*memory.*exhausted/i.test(str);

  if (isExhausted) {
    let bytesAttempted: number | undefined;
    let currentLimit: string | undefined;

    const allowedMatch = str.match(/Allowed memory size of (\d+) bytes exhausted/i);
    if (allowedMatch) {
      const bytes = parseInt(allowedMatch[1], 10);
      if (!isNaN(bytes) && bytes > 0) {
        bytesAttempted = bytes;
        const mb = Math.round(bytes / (1024 * 1024));
        currentLimit = `${mb}M`;
      }
    }

    const allocMatch = str.match(/allocated (\d+) bytes/i);
    if (allocMatch && !bytesAttempted) {
      const bytes = parseInt(allocMatch[1], 10);
      if (!isNaN(bytes) && bytes > 0) {
        bytesAttempted = bytes;
        const mb = Math.round(bytes / (1024 * 1024));
        currentLimit = `${mb}M`;
      }
    }

    const recommendedLimit = getNextMemoryLimit(currentLimit) ?? "512M";

    return {
      type: "php_exhausted",
      currentLimit,
      recommendedLimit,
      bytesAttempted,
      userMessage: "PHP ran out of memory",
      rawError: str,
    };
  }

  return {
    type: "none",
    userMessage: "",
    rawError: str,
  };
}

