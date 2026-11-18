/**
 * Shared version compatibility definitions for Laravel Playground.
 * Used consistently across Create New Project, Config modal, and runtime services.
 */

export interface SupportedLaravelVersion {
  id: "12.x" | "13.x";
  label: string;
  minPhpVersion: string;
  supportedPhpVersions: string[];
  composerConstraint: string;
  badge: string;
}

export interface SupportedPhpRuntime {
  id: "8.3" | "8.4";
  label: string;
  version: string;
}

export const SUPPORTED_LARAVEL_VERSIONS: SupportedLaravelVersion[] = [
  {
    id: "12.x",
    label: "Laravel 12.x",
    minPhpVersion: "8.2",
    supportedPhpVersions: ["8.3", "8.4"],
    composerConstraint: "^12.0",
    badge: "Supported"
  },
  {
    id: "13.x",
    label: "Laravel 13.x",
    minPhpVersion: "8.3",
    supportedPhpVersions: ["8.3", "8.4"],
    composerConstraint: "^13.0",
    badge: "Supported"
  }
];

export const SUPPORTED_PHP_RUNTIMES: SupportedPhpRuntime[] = [
  { id: "8.3", label: "PHP 8.3", version: "8.3.30" },
  { id: "8.4", label: "PHP 8.4", version: "8.4.17" }
];

export function isPhpCompatible(phpVersion: string, laravelVersion: string): boolean {
  if (laravelVersion === "13.x") {
    // Laravel 13 requires PHP 8.3 or newer
    return phpVersion === "8.3" || phpVersion === "8.4";
  }
  return phpVersion === "8.2" || phpVersion === "8.3" || phpVersion === "8.4";
}

export function getCompatiblePhpVersions(laravelVersion: string): SupportedPhpRuntime[] {
  return SUPPORTED_PHP_RUNTIMES.filter((php) => isPhpCompatible(php.id, laravelVersion));
}

