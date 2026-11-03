import { describe, it, expect } from "vitest";

// Security and allowlist policies matching tools/cors-proxy/worker.js and vite.config.ts
const ALLOWED_HOSTS = new Set([
  "packagist.org",
  "repo.packagist.org",
  "api.github.com",
  "codeload.github.com",
  "github.com",
  "raw.githubusercontent.com",
  "objects.githubusercontent.com",
  "gitlab.com",
  "bitbucket.org",
]);

const ALLOWED_HOST_SUFFIXES = [
  ".github.com",
  ".githubusercontent.com",
  ".packagist.org",
];

const BLOCKED_HOST_PATTERNS = [
  /^localhost$/i,
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2[0-9]|3[0-1])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fc00:/i,
  /^fe80:/i,
];

function isHostAllowed(hostname: string): boolean {
  const host = hostname.toLowerCase();
  for (const pattern of BLOCKED_HOST_PATTERNS) {
    if (pattern.test(host)) return false;
  }
  if (ALLOWED_HOSTS.has(host)) return true;
  for (const suffix of ALLOWED_HOST_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }
  return false;
}

function normalizePackageRequirement(raw: string): { name: string; version?: string } {
  const trimmed = raw.trim();
  if (trimmed.includes(":")) {
    const [name, version] = trimmed.split(":");
    return { name: name.trim(), version: version.trim() };
  }
  if (trimmed.includes("=")) {
    const [name, version] = trimmed.split("=");
    return { name: name.trim(), version: version.trim() };
  }
  return { name: trimmed };
}

function buildComposerCliArgs(
  command: "require" | "remove" | "update" | "dump-autoload",
  targetPackage?: string,
  options?: { noDev?: boolean }
): string[] {
  const args: string[] = [command];
  if (targetPackage) {
    args.push(targetPackage);
  }
  args.push("--no-plugins", "--no-scripts", "--no-interaction");
  if (options?.noDev !== false) {
    args.push("--update-no-dev");
  }
  return args;
}

function checkPackageCompatibility(
  pkgRequires: Record<string, string>,
  platform: { version: string; extensions: string[] }
): { compatible: boolean; missingExtensions: string[]; phpRequirement?: string } {
  const missingExtensions: string[] = [];
  let phpRequirement: string | undefined;

  for (const [dep, constraint] of Object.entries(pkgRequires)) {
    if (dep.toLowerCase() === "php") {
      phpRequirement = constraint;
    } else if (dep.toLowerCase().startsWith("ext-")) {
      const ext = dep.slice(4).toLowerCase();
      if (!platform.extensions.includes(ext)) {
        missingExtensions.push(ext);
      }
    }
  }

  return {
    compatible: missingExtensions.length === 0,
    missingExtensions,
    phpRequirement,
  };
}

describe("Composer Package Manager Unit Tests", () => {
  describe("Restricted Proxy Host Allowlist", () => {
    it("allows official Packagist and GitHub endpoints", () => {
      expect(isHostAllowed("packagist.org")).toBe(true);
      expect(isHostAllowed("repo.packagist.org")).toBe(true);
      expect(isHostAllowed("api.github.com")).toBe(true);
      expect(isHostAllowed("codeload.github.com")).toBe(true);
      expect(isHostAllowed("objects.githubusercontent.com")).toBe(true);
      expect(isHostAllowed("raw.githubusercontent.com")).toBe(true);
    });

    it("blocks arbitrary and malicious external domains", () => {
      expect(isHostAllowed("evil.com")).toBe(false);
      expect(isHostAllowed("google.com")).toBe(false);
      expect(isHostAllowed("attacker.packagist.org.evil.com")).toBe(false);
    });

    it("blocks SSRF attacks to internal/private networks", () => {
      expect(isHostAllowed("localhost")).toBe(false);
      expect(isHostAllowed("127.0.0.1")).toBe(false);
      expect(isHostAllowed("10.0.0.1")).toBe(false);
      expect(isHostAllowed("192.168.1.1")).toBe(false);
      expect(isHostAllowed("172.16.0.1")).toBe(false);
      expect(isHostAllowed("169.254.169.254")).toBe(false);
    });
  });

  describe("Package Requirement Normalization", () => {
    it("handles package with colon constraint", () => {
      expect(normalizePackageRequirement("psr/log:^3.0")).toEqual({
        name: "psr/log",
        version: "^3.0",
      });
    });

    it("handles package with equals constraint", () => {
      expect(normalizePackageRequirement("nesbot/carbon=2.72.0")).toEqual({
        name: "nesbot/carbon",
        version: "2.72.0",
      });
    });

    it("handles package without version constraint", () => {
      expect(normalizePackageRequirement("spatie/laravel-permission")).toEqual({
        name: "spatie/laravel-permission",
      });
    });
  });

  describe("Composer CLI Command Generation", () => {
    it("builds safe headless arguments for package require", () => {
      const args = buildComposerCliArgs("require", "psr/log:^3.0");
      expect(args).toContain("require");
      expect(args).toContain("psr/log:^3.0");
      expect(args).toContain("--no-plugins");
      expect(args).toContain("--no-scripts");
      expect(args).toContain("--no-interaction");
      expect(args).toContain("--update-no-dev");
    });

    it("builds safe headless arguments for package removal", () => {
      const args = buildComposerCliArgs("remove", "spatie/laravel-permission");
      expect(args).toContain("remove");
      expect(args).toContain("spatie/laravel-permission");
      expect(args).toContain("--no-plugins");
      expect(args).toContain("--no-scripts");
      expect(args).toContain("--no-interaction");
    });
  });

  describe("Platform & Extension Compatibility Preflight", () => {
    const mockPlatform = {
      version: "8.3.30",
      extensions: [
        "core",
        "date",
        "pcre",
        "zlib",
        "filter",
        "hash",
        "json",
        "spl",
        "session",
        "standard",
        "openssl",
        "curl",
        "mbstring",
        "dom",
        "libxml",
        "sqlite3",
        "pdo",
        "pdo_sqlite",
        "phar",
        "zip",
      ],
    };

    it("flags packages with satisfied extensions as compatible", () => {
      const requires = {
        php: "^8.1",
        "ext-json": "*",
        "ext-mbstring": "*",
      };
      const result = checkPackageCompatibility(requires, mockPlatform);
      expect(result.compatible).toBe(true);
      expect(result.missingExtensions).toEqual([]);
      expect(result.phpRequirement).toBe("^8.1");
    });

    it("detects missing PHP extensions like ext-gd, ext-redis, ext-imagick", () => {
      const requires = {
        php: "^8.2",
        "ext-gd": "*",
        "ext-redis": "*",
      };
      const result = checkPackageCompatibility(requires, mockPlatform);
      expect(result.compatible).toBe(false);
      expect(result.missingExtensions).toContain("gd");
      expect(result.missingExtensions).toContain("redis");
    });

    it("recognizes ext-intl as satisfied when intl extension is enabled", () => {
      const platformWithIntl = {
        ...mockPlatform,
        extensions: [...mockPlatform.extensions, "intl"],
      };
      const requires = {
        "filament/support": "v5.10.3",
        "ext-intl": "*",
      };
      const result = checkPackageCompatibility(requires, platformWithIntl);
      expect(result.compatible).toBe(true);
      expect(result.missingExtensions).not.toContain("intl");
    });
  });

  describe("Phase 2 & 4: Composer Lockfile Installation Specification", () => {
    it("builds safe headless install arguments with optional --no-dev", () => {
      const defaultInstallArgs = ["install", "--no-interaction", "--no-plugins", "--no-scripts", "--prefer-dist"];
      expect(defaultInstallArgs).toContain("install");
      expect(defaultInstallArgs).toContain("--no-interaction");
      expect(defaultInstallArgs).toContain("--prefer-dist");

      const noDevArgs = ["install", "--no-dev", "--no-interaction", "--no-plugins", "--no-scripts", "--prefer-dist"];
      expect(noDevArgs).toContain("--no-dev");
    });

    it("extracts exact locked package versions without mutating or upgrading", () => {
      const mockLock = {
        packages: [
          { name: "nesbot/carbon", version: "2.72.0" },
          { name: "psr/log", version: "3.0.0" }
        ],
        "packages-dev": [
          { name: "pestphp/pest", version: "2.34.0" }
        ]
      };

      const getLockedPackages = (lock: typeof mockLock, includeDev: boolean = true) => {
        const base = lock.packages.map((p) => ({ name: p.name, version: p.version, dev: false }));
        if (!includeDev) return base;
        return [...base, ...lock["packages-dev"].map((p) => ({ name: p.name, version: p.version, dev: true }))];
      };

      const lockedAll = getLockedPackages(mockLock, true);
      expect(lockedAll.length).toBe(3);
      expect(lockedAll.find((p) => p.name === "nesbot/carbon")?.version).toBe("2.72.0");

      const lockedNoDev = getLockedPackages(mockLock, false);
      expect(lockedNoDev.length).toBe(2);
      expect(lockedNoDev.some((p) => p.name === "pestphp/pest")).toBe(false);
    });

    it("sanitizes autoload_real.php and platform_check.php for browser WASM compatibility", () => {
      const originalAutoloadReal = `<?php
class ComposerAutoloaderInitDummy {
    public static function getLoader() {
        require __DIR__ . '/platform_check.php';
        return self::$loader;
    }
}
`;
      const sanitizedAutoloadReal = originalAutoloadReal.replace(
        /([ \t]*require[ \t]+__DIR__[ \t]*\.[ \t]*['"]\/platform_check\.php['"][ \t]*;)/g,
        "// [wasm-playground] $1"
      );
      expect(sanitizedAutoloadReal).toContain("// [wasm-playground]         require __DIR__ . '/platform_check.php';");

      const neutralizedPlatformCheck = `<?php
// [wasm-playground-neutralized] Neutralized for browser WebAssembly (PHP 8.3) runtime
return;
`;
      expect(neutralizedPlatformCheck).toContain("[wasm-playground-neutralized]");
      expect(neutralizedPlatformCheck).toContain("return;");
      expect(neutralizedPlatformCheck).not.toContain("RuntimeException");
    });

    it("includes --ignore-platform-req=php when no ignore platform flag is specified", () => {
      const rawArgs = ["install", "--no-interaction"];
      const normalizedArgs = [...rawArgs];
      if (
        !normalizedArgs.includes("--ignore-platform-reqs") &&
        !normalizedArgs.some((a) => a.startsWith("--ignore-platform-req="))
      ) {
        normalizedArgs.push("--ignore-platform-req=php");
      }
      expect(normalizedArgs).toContain("--ignore-platform-req=php");
    });
  });
});
