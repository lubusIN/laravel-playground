/**
 * Centralized file tracking exclusion policy for Laravel Playground.
 *
 * Excludes machine-generated files and dependency caches from source change tracking
 * (.composer/cache, node_modules, vendor, storage/framework, storage/logs, bootstrap/cache,
 * public/build, database/database.sqlite*, temporary files, and OS metadata),
 * while ensuring user-authored project files (app/, routes/, resources/, config/, database/,
 * tests/, .env, composer.json/lock, package.json/lock, etc.) remain tracked.
 */

/**
 * Normalizes a path to a project-relative format:
 * - Replaces backslashes with slashes
 * - Strips leading /workspace/ or workspace/ or ./
 * - Resolves safe '.' and '..' segments
 * - Prevents escaping project root
 */
export function normalizeTrackedPath(inputPath: string): string {
  if (!inputPath) return "";
  let p = inputPath.replace(/\\/g, "/").trim();
  if (p.startsWith("/workspace/")) p = p.slice("/workspace/".length);
  else if (p === "/workspace") return "";
  else if (p.startsWith("workspace/")) p = p.slice("workspace/".length);
  else if (p === "workspace") return "";

  if (p.startsWith("./")) p = p.slice(2);
  p = p.replace(/^\/+/, "");

  const parts = p.split("/").filter(Boolean);
  const resolved: string[] = [];
  for (const seg of parts) {
    if (seg === ".") continue;
    if (seg === "..") {
      resolved.pop();
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join("/");
}

/**
 * Determines whether a file or directory path should be excluded from
 * ordinary source-file change tracking.
 *
 * Uses segment-based matching so directory substrings never cause false positives
 * (e.g. app/Services/ComposerCacheService.php is NOT excluded).
 */
export function isExcludedFromTracking(
  inputPath: string,
  options?: { includeVendor?: boolean }
): boolean {
  const norm = normalizeTrackedPath(inputPath);
  if (!norm) return false; // root workspace container itself is NOT excluded

  const segments = norm.split("/");
  const first = segments[0] ?? "";
  const last = segments[segments.length - 1] ?? "";

  // 1. Composer internal caches & CLI metadata (.composer/cache and any .composer/ files)
  if (first === ".composer") return true;

  // 2. npm dependencies
  if (segments.includes("node_modules")) return true;

  // 3. Composer vendor packages (unless explicitly requested)
  if (!options?.includeVendor && first === "vendor") return true;

  // 4. Git repository internals
  if (segments.includes(".git")) return true;

  // 5. Laravel storage runtime caches, sessions, logs, and compiled views
  if (first === "storage") {
    const second = segments[1];
    if (second === "logs" || second === "framework" || second === "debugbar") {
      return true;
    }
  }

  // 6. Laravel bootstrap cache (config.php, routes.php, services.php, packages.php, etc.)
  if (first === "bootstrap" && segments[1] === "cache") return true;

  // 7. Vite build outputs & hot reloading marker
  if (first === "public" && (segments[1] === "build" || segments[1] === "hot")) return true;

  // 8. Internal tools (Adminer, etc.)
  if (first === "public" && segments[1] === "__tools__") return true;

  // 9. SQLite database runtime files
  if (first === "database" && segments[1]?.startsWith("database.sqlite")) return true;

  // 10. Playground internal runtime markers (.playground_bootstrapped, etc.), preserving .playground/ repo dir
  if (first.startsWith(".playground_")) return true;

  // 11. Generic runtime cache directories and package manager caches
  if (first === ".cache" || segments.includes(".cache")) return true;
  if (first === ".npm") return true;

  // 12. OS metadata files
  if (last === ".DS_Store" || last === "Thumbs.db" || first === "__MACOSX") return true;

  // 13. Temporary runtime files
  if (last.endsWith(".tmp") || last.endsWith(".swp") || last.startsWith("npm-debug.log")) return true;

  return false;
}

