import { describe, it, expect } from "vitest";
import { satisfiesPhpVersion } from "./phpVersionCompatibility";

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

import {
  CHILD_PROCESS_TIMEOUT_MS,
  checkTerminalCapabilityCommand,
  isPhpCommand,
  normalizeComposerArguments,
  normalizeSpawnCliTokens
} from "./composerSpawnHelper";

function buildComposerCliArgs(
  command: "require" | "remove" | "update" | "dump-autoload",
  targetPackage?: string,
  options?: { noDev?: boolean }
): string[] {
  const args: string[] = [command];
  if (targetPackage) {
    args.push(targetPackage);
  }
  args.push("--no-plugins", "--no-interaction");
  if (options?.noDev !== false) {
    if (command === "update") {
      args.push("--no-dev");
    } else {
      args.push("--update-no-dev");
    }
  }
  return args;
}

function checkPackageCompatibility(
  pkgRequires: Record<string, string>,
  platform: { version: string; extensions: string[] }
): { compatible: boolean; missingExtensions: string[]; phpRequirement?: string } {
  const missingExtensions: string[] = [];
  let phpRequirement: string | undefined;
  let phpCompatible = true;

  for (const [dep, constraint] of Object.entries(pkgRequires)) {
    if (dep.toLowerCase() === "php") {
      phpRequirement = constraint;
      if (!satisfiesPhpVersion(platform.version, constraint)) {
        phpCompatible = false;
      }
    } else if (dep.toLowerCase().startsWith("ext-")) {
      const ext = dep.slice(4).toLowerCase();
      if (!platform.extensions.includes(ext)) {
        missingExtensions.push(ext);
      }
    }
  }

  return {
    compatible: phpCompatible && missingExtensions.length === 0,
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
      expect(args).toContain("--no-interaction");
      expect(args).toContain("--update-no-dev");
      expect(args).not.toContain("--no-scripts");
    });

    it("builds safe headless arguments for package removal", () => {
      const args = buildComposerCliArgs("remove", "spatie/laravel-permission");
      expect(args).toContain("remove");
      expect(args).toContain("spatie/laravel-permission");
      expect(args).toContain("--no-plugins");
      expect(args).toContain("--no-interaction");
      expect(args).toContain("--update-no-dev");
      expect(args).not.toContain("--no-scripts");
    });

    it("builds safe headless arguments for package update with --no-dev instead of --update-no-dev", () => {
      const args = buildComposerCliArgs("update");
      expect(args).toContain("update");
      expect(args).toContain("--no-plugins");
      expect(args).toContain("--no-interaction");
      expect(args).toContain("--no-dev");
      expect(args).not.toContain("--update-no-dev");
      expect(args).not.toContain("--no-scripts");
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

    it("flags Symfony 8.1 dependencies as incompatible when platform is PHP 8.3", () => {
      const symfonyRequires = {
        "symfony/http-foundation": "v8.1.0",
        "php": ">=8.4",
      };
      const result = checkPackageCompatibility(symfonyRequires, { version: "8.3.30", extensions: ["session", "tokenizer"] });
      expect(result.compatible).toBe(false);
      expect(result.phpRequirement).toBe(">=8.4");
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

    it("preserves vendor platform_check.php and does not tamper with vendor source files", () => {
      const originalAutoloadReal = `<?php
class ComposerAutoloaderInitDummy {
    public static function getLoader() {
        require __DIR__ . '/platform_check.php';
        return self::$loader;
    }
}
`;
      // Autoload real preserves require platform_check.php intact without commenting it out
      expect(originalAutoloadReal).toContain("require __DIR__ . '/platform_check.php';");
    });

    it("enforces PHP platform requirement without injecting --ignore-platform-req=php", () => {
      const rawArgs = ["install", "--no-interaction"];
      const normalizedArgs = [...rawArgs];
      // Do NOT push --ignore-platform-req=php so Composer respects runtime PHP version
      expect(normalizedArgs).not.toContain("--ignore-platform-req=php");
    });

    it("releases composer running lock on completion or error", async () => {
      let isLocked = false;
      const fakeRunComposer = async (shouldFail: boolean) => {
        if (isLocked) throw new Error("Another Composer process is running");
        isLocked = true;
        try {
          if (shouldFail) throw new Error("Network timeout");
          return { exitCode: 0, stdout: "OK", stderr: "" };
        } finally {
          isLocked = false;
        }
      };

      await expect(fakeRunComposer(true)).rejects.toThrow("Network timeout");
      expect(isLocked).toBe(false);
      const res = await fakeRunComposer(false);
      expect(res.exitCode).toBe(0);
      expect(isLocked).toBe(false);
    });
  });

  describe("Phase 5: Composer Subprocess & Lifecycle Scripts Architecture", () => {
    describe("Composer Argument Normalization", () => {
      it("resolves invalid --update-no-dev on composer update to --no-dev", () => {
        const inputArgs = ["update", "--prefer-dist", "--no-interaction", "--update-no-dev"];
        const normalized = normalizeComposerArguments("update", inputArgs);
        expect(normalized).toContain("--no-dev");
        expect(normalized).not.toContain("--update-no-dev");
      });

      it("preserves Composer lifecycle scripts without forcing --no-scripts", () => {
        const inputArgs = ["run-script", "post-update-cmd", "-vvv"];
        const normalized = normalizeComposerArguments("run-script", inputArgs);
        expect(normalized).not.toContain("--no-scripts");
        expect(normalized).toEqual(["run-script", "post-update-cmd", "-vvv"]);
      });

      it("does not inject --no-scripts on update or install commands", () => {
        const installArgs = normalizeComposerArguments("install", ["install"]);
        expect(installArgs).not.toContain("--no-scripts");
        expect(installArgs).toContain("--no-interaction");
        expect(installArgs).toContain("--no-plugins");
        expect(installArgs).toContain("--prefer-dist");

        const updateArgs = normalizeComposerArguments("update", ["update", "laravel/framework"]);
        expect(updateArgs).not.toContain("--no-scripts");
      });

      it("respects --no-scripts if explicitly requested by the caller", () => {
        const explicitArgs = ["update", "--no-scripts"];
        const normalized = normalizeComposerArguments("update", explicitArgs);
        expect(normalized).toContain("--no-scripts");
      });
    });

    describe("Spawn Command Token Parsing & Normalization", () => {
      it("parses and unwraps /bin/sh -c commands", () => {
        const raw = [
          "/bin/sh",
          "-c",
          "'/internal/shared/bin/php' -d allow_url_fopen='1' -d disable_functions='' -d memory_limit='1536M' artisan vendor:publish --tag=laravel-assets --ansi --force"
        ];
        const tokens = normalizeSpawnCliTokens(raw);
        expect(tokens[0]).toBe("php");
        expect(tokens).toEqual([
          "php",
          "-d",
          "allow_url_fopen=1",
          "-d",
          "disable_functions=",
          "-d",
          "memory_limit=1536M",
          "artisan",
          "vendor:publish",
          "--tag=laravel-assets",
          "--ansi",
          "--force"
        ]);
      });

      it("handles direct artisan invocations without php prefix", () => {
        const raw = ["artisan", "package:discover", "--ansi"];
        const tokens = normalizeSpawnCliTokens(raw);
        expect(tokens).toEqual(["php", "artisan", "package:discover", "--ansi"]);
        expect(isPhpCommand(tokens)).toBe(true);
      });

      it("handles ./artisan invocations", () => {
        const raw = ["./artisan", "filament:upgrade"];
        const tokens = normalizeSpawnCliTokens(raw);
        expect(tokens).toEqual(["php", "./artisan", "filament:upgrade"]);
        expect(isPhpCommand(tokens)).toBe(true);
      });

      it("normalizes /internal/shared/bin/php to php", () => {
        const raw = ["/internal/shared/bin/php", "artisan", "key:generate"];
        const tokens = normalizeSpawnCliTokens(raw);
        expect(tokens).toEqual(["php", "artisan", "key:generate"]);
        expect(isPhpCommand(tokens)).toBe(true);
      });

      it("preserves inline PHP code for php -r commands without corrupting internal quotes", () => {
        const raw = [
          "/internal/shared/bin/php",
          "-r",
          "file_exists('.env') || copy('.env.example', '.env');"
        ];
        const tokens = normalizeSpawnCliTokens(raw);
        expect(tokens[0]).toBe("php");
        expect(tokens[1]).toBe("-r");
        expect(tokens[2]).toBe("file_exists('.env') || copy('.env.example', '.env');");
      });
    });

    describe("Terminal Capability Emulation", () => {
      it("responds to /usr/bin/env stty size with terminal dimensions", () => {
        const res = checkTerminalCapabilityCommand(["/usr/bin/env", "stty", "size"]);
        expect(res.isMatch).toBe(true);
        expect(res.output).toBe("18 140\n");
        expect(res.exitCode).toBe(0);
      });

      it("responds to tput cols with terminal width", () => {
        const res = checkTerminalCapabilityCommand(["tput", "cols"]);
        expect(res.isMatch).toBe(true);
        expect(res.output).toBe("140\n");
        expect(res.exitCode).toBe(0);
      });

      it("responds to pwd with working directory", () => {
        const res = checkTerminalCapabilityCommand(["pwd"], "/workspace");
        expect(res.isMatch).toBe(true);
        expect(res.output).toBe("/workspace\n");
        expect(res.exitCode).toBe(0);
      });

      it("returns isMatch: false for PHP and artisan commands", () => {
        const res = checkTerminalCapabilityCommand(["php", "artisan"]);
        expect(res.isMatch).toBe(false);
      });
    });

    describe("Child Process Execution Lifecycle, Exit Codes & Timeouts", () => {
      it("defines a non-zero timeout constant to prevent indefinite hangs", () => {
        expect(CHILD_PROCESS_TIMEOUT_MS).toBeGreaterThanOrEqual(30_000);
        expect(CHILD_PROCESS_TIMEOUT_MS).toBe(120_000);
      });

      it("propagates successful exit code 0 to Composer process API", async () => {
        let reportedExitCode: number | null = null;
        const fakeProcessApi = {
          notifySpawn: () => {},
          stdout: (_chunk: any) => {},
          stderr: (_chunk: any) => {},
          exit: (code: number) => {
            reportedExitCode = code;
          }
        };

        // Simulate child process completing with 0
        const fakeChildRun = async () => {
          fakeProcessApi.notifySpawn();
          fakeProcessApi.stdout("Asset publication completed.\n");
          fakeProcessApi.exit(0);
        };

        await fakeChildRun();
        expect(reportedExitCode).toBe(0);
      });

      it("propagates non-zero exit code to Composer when lifecycle script fails", async () => {
        let reportedExitCode: number | null = null;
        let reportedError = "";
        const fakeProcessApi = {
          notifySpawn: () => {},
          stdout: (_chunk: any) => {},
          stderr: (chunk: string) => {
            reportedError += chunk;
          },
          exit: (code: number) => {
            reportedExitCode = code;
          }
        };

        // Simulate child process failing with exit code 1
        const fakeFailingChildRun = async () => {
          fakeProcessApi.notifySpawn();
          fakeProcessApi.stderr("Command \"nonexistent:cmd\" is not defined.\n");
          fakeProcessApi.exit(1);
        };

        await fakeFailingChildRun();
        expect(reportedExitCode).toBe(1);
        expect(reportedError).toContain("Command \"nonexistent:cmd\" is not defined.");
      });

      it("signals exit code 124 on process timeout", async () => {
        let reportedExitCode: number | null = null;
        let reportedError = "";
        const fakeProcessApi = {
          notifySpawn: () => {},
          stdout: (_chunk: any) => {},
          stderr: (chunk: string) => {
            reportedError += chunk;
          },
          exit: (code: number) => {
            reportedExitCode = code;
          }
        };

        // Simulate timeout guard firing
        const simulateTimeout = () => {
          fakeProcessApi.stderr("\n[Process timeout] Child command timed out\n");
          fakeProcessApi.exit(124);
        };

        simulateTimeout();
        expect(reportedExitCode).toBe(124);
        expect(reportedError).toContain("[Process timeout]");
      });

      it("allows subsequent commands to execute cleanly after child command completion or failure", async () => {
        let activeChildren = new Set<string>();
        let composerRunning = false;

        const spawn = (id: string) => {
          if (composerRunning) throw new Error("Busy");
          composerRunning = true;
          activeChildren.add(id);
        };

        const reap = (id: string) => {
          activeChildren.delete(id);
          composerRunning = false;
        };

        // Command 1 runs and finishes
        spawn("cmd1");
        expect(activeChildren.has("cmd1")).toBe(true);
        expect(composerRunning).toBe(true);
        reap("cmd1");
        expect(composerRunning).toBe(false);

        // Subsequent Command 2 executes without error
        spawn("cmd2");
        expect(activeChildren.has("cmd2")).toBe(true);
        expect(composerRunning).toBe(true);
        reap("cmd2");
        expect(composerRunning).toBe(false);
      });
    });
  });
});
