import { describe, it, expect } from "vitest";
import {
  parsePhpVersion,
  parsePhpVersionDetails,
  comparePhpVersions,
  normalizeHyphenRanges,
  satisfiesPhpVersion,
  doesConstraintRequireHigherPhp,
  resolveTargetPhpVersion,
  inspectProjectPhpCompatibility,
  SUPPORTED_PHP_RUNTIMES
} from "./phpVersionCompatibility";

describe("phpVersionCompatibility", () => {
  describe("Version parsing and comparison", () => {
    it("parses version components accurately", () => {
      expect(parsePhpVersion("8.3.30")).toEqual([8, 3, 30]);
      expect(parsePhpVersion("8.4.1")).toEqual([8, 4, 1]);
      expect(parsePhpVersion("8.4")).toEqual([8, 4, 0]);
      expect(parsePhpVersion("8")).toEqual([8, 0, 0]);
      expect(parsePhpVersion("v8.3.30-dev")).toEqual([8, 3, 30]);
      expect(parsePhpVersion("php-8.3.30+build123")).toEqual([8, 3, 30]);
    });

    it("compares versions correctly", () => {
      expect(comparePhpVersions("8.3.30", "8.3.30")).toBe(0);
      expect(comparePhpVersions("8.3.30", "8.4.0")).toBe(-1);
      expect(comparePhpVersions("8.4.1", "8.3.30")).toBe(1);
      expect(comparePhpVersions("8.3.30", "8.3.29")).toBe(1);
      expect(comparePhpVersions("8.2.0", "8.3.0")).toBe(-1);
    });
  });

  describe("satisfiesPhpVersion", () => {
    const runtime = "8.3.30";

    it("satisfies caret constraints", () => {
      expect(satisfiesPhpVersion(runtime, "^8.2")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.3")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.3.0")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.3.30")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.3.31")).toBe(false);
      expect(satisfiesPhpVersion(runtime, "^8.4")).toBe(false);
      expect(satisfiesPhpVersion(runtime, "^8.4.0")).toBe(false);
    });

    it("satisfies tilde constraints", () => {
      expect(satisfiesPhpVersion(runtime, "~8.3.0")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "~8.3")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "~8.4.0")).toBe(false);
      expect(satisfiesPhpVersion(runtime, "~8.2.0")).toBe(false); // ~8.2.0 is < 8.3.0
    });

    it("satisfies relational constraints", () => {
      expect(satisfiesPhpVersion(runtime, ">=8.2")).toBe(true);
      expect(satisfiesPhpVersion(runtime, ">=8.3")).toBe(true);
      expect(satisfiesPhpVersion(runtime, ">=8.4")).toBe(false);
      expect(satisfiesPhpVersion(runtime, ">8.3.0")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "<8.4")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "<8.3")).toBe(false);
    });

    it("satisfies wildcards and ranges", () => {
      expect(satisfiesPhpVersion(runtime, "8.3.*")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "8.4.*")).toBe(false);
      expect(satisfiesPhpVersion(runtime, "8.*")).toBe(true);
      expect(satisfiesPhpVersion(runtime, ">=8.2 <8.5")).toBe(true);
      expect(satisfiesPhpVersion(runtime, ">=8.4 <8.5")).toBe(false);
    });

    it("satisfies logical OR constraints", () => {
      expect(satisfiesPhpVersion(runtime, "^8.3 || ^8.4")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.2 | ^8.3")).toBe(true);
      expect(satisfiesPhpVersion(runtime, "^8.4 || ^8.5")).toBe(false);
    });

    it("detects when constraint requires higher PHP", () => {
      expect(doesConstraintRequireHigherPhp(runtime, "^8.4")).toBe(true);
      expect(doesConstraintRequireHigherPhp(runtime, ">=8.4")).toBe(true);
      expect(doesConstraintRequireHigherPhp(runtime, "8.4.*")).toBe(true);
      expect(doesConstraintRequireHigherPhp(runtime, "^8.2")).toBe(false);
      expect(doesConstraintRequireHigherPhp(runtime, "<8.2")).toBe(false);
    });
  });

  describe("inspectProjectPhpCompatibility", () => {
    const runtime = "8.3.30";

    it("approves compatible project without warnings", () => {
      const rootComposer = {
        require: {
          php: "^8.2",
          "laravel/framework": "^11.0"
        }
      };
      const lock = {
        packages: [
          { name: "laravel/framework", version: "v11.30.0", require: { php: "^8.2" } },
          { name: "symfony/http-foundation", version: "v7.2.0", require: { php: ">=8.2" } }
        ]
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        composerLock: lock,
        runtimeVersion: runtime
      });

      expect(result.compatible).toBe(true);
      expect(result.incompatiblePackages).toEqual([]);
      expect(result.rootRequiresNewerPhp).toBe(false);
      expect(result.canInstallCompatible).toBe(false);
    });

    it("detects Symfony 8.1 requiring PHP 8.4 while root composer allows PHP 8.3", () => {
      const rootComposer = {
        require: {
          php: "^8.2",
          "laravel/framework": "^12.0"
        }
      };
      // Lock file contains Symfony 8.1 requiring PHP 8.4+
      const lock = {
        packages: [
          { name: "laravel/framework", version: "v12.0.0", require: { php: "^8.2" } },
          { name: "symfony/http-foundation", version: "v8.1.0", require: { php: ">=8.4" } }
        ]
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        composerLock: lock,
        runtimeVersion: runtime
      });

      expect(result.compatible).toBe(false);
      expect(result.rootSatisfied).toBe(true);
      expect(result.rootRequiresNewerPhp).toBe(false);
      expect(result.canInstallCompatible).toBe(true);
      expect(result.incompatiblePackages.length).toBe(1);
      expect(result.incompatiblePackages[0]?.name).toBe("symfony/http-foundation");
      expect(result.incompatiblePackages[0]?.requiredPhp).toBe(">=8.4");
      expect(result.summary).toContain("symfony/http-foundation");
      expect(result.summary).toContain(">=8.4");
    });

    it("detects when root composer.json requires PHP 8.4+", () => {
      const rootComposer = {
        require: {
          php: "^8.4",
          "laravel/framework": "^12.0"
        }
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        runtimeVersion: runtime
      });

      expect(result.compatible).toBe(false);
      expect(result.rootSatisfied).toBe(false);
      expect(result.rootRequiresNewerPhp).toBe(true);
      expect(result.canInstallCompatible).toBe(false);
      expect(result.summary).toContain("This project requires PHP ^8.4");
      expect(result.summary).toContain("cannot execute this project");
    });

    it("detects platform override in composer.json config", () => {
      const rootComposer = {
        require: {
          php: "^8.2"
        },
        config: {
          platform: {
            php: "8.4"
          }
        }
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        runtimeVersion: runtime
      });

      expect(result.platformOverride).toBe("8.4");
    });

    it("detects incompatible platform_check.php", () => {
      const platformCheck = `<?php
if (!(PHP_VERSION_ID >= 80400)) {
    $issues[] = 'Your Composer dependencies require a PHP version ">= 8.4.0". You are running ' . PHP_VERSION . '.';
}
`;
      const result = inspectProjectPhpCompatibility({
        platformCheckContent: platformCheck,
        runtimeVersion: runtime
      });

      expect(result.compatible).toBe(false);
      expect(result.incompatiblePackages.some((p) => p.name === "composer/platform_check")).toBe(true);
    });

    it("detects missing PHP extensions", () => {
      const rootComposer = {
        require: {
          php: "^8.3",
          "ext-redis": "*"
        }
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        runtimeVersion: runtime,
        availableExtensions: ["pdo", "sqlite3", "mbstring"]
      });

      expect(result.compatible).toBe(false);
      expect(result.missingExtensions).toContain("redis");
    });
  });

  describe("resolveTargetPhpVersion", () => {
    it("recognizes supported runtimes list", () => {
      expect(SUPPORTED_PHP_RUNTIMES).toEqual(["8.3", "8.4"]);
    });

    it("resolves PHP 8.4 requirements correctly", () => {
      const reqCaret = resolveTargetPhpVersion("^8.4");
      expect(reqCaret.supported).toBe(true);
      expect(reqCaret.recommendedVersion).toBe("8.4");

      const reqWildcard = resolveTargetPhpVersion("8.4.*");
      expect(reqWildcard.supported).toBe(true);
      expect(reqWildcard.recommendedVersion).toBe("8.4");

      const reqGte = resolveTargetPhpVersion(">=8.4");
      expect(reqGte.supported).toBe(true);
      expect(reqGte.recommendedVersion).toBe("8.4");
    });

    it("resolves PHP 8.3 requirements and backwards-compatible constraints", () => {
      const req83 = resolveTargetPhpVersion("^8.3");
      expect(req83.supported).toBe(true);
      expect(req83.recommendedVersion).toBe("8.3");

      const req82 = resolveTargetPhpVersion("^8.2");
      expect(req82.supported).toBe(true);
      expect(req82.recommendedVersion).toBe("8.3");
    });

    it("detects unsupported PHP versions and provides clear explanations", () => {
      const req85 = resolveTargetPhpVersion("^8.5");
      expect(req85.supported).toBe(false);
      expect(req85.unsupportedReason).toContain("PHP ^8.5");
      expect(req85.unsupportedReason).toContain("only supports PHP 8.3 and PHP 8.4");

      const req74 = resolveTargetPhpVersion("^7.4");
      expect(req74.supported).toBe(false);
      expect(req74.unsupportedReason).toContain("only supports PHP 8.3 and PHP 8.4");
    });
  });

  describe("PHP 8.4 Runtime Compatibility & spatie/laravel-activitylog ^5.0", () => {
    const runtime84 = "8.4.17";

    it("approves project requiring PHP ^8.4 and spatie/laravel-activitylog ^5.0 on PHP 8.4", () => {
      const rootComposer = {
        require: {
          php: "^8.4",
          "laravel/framework": "^11.0 || ^12.0",
          "spatie/laravel-activitylog": "^5.0"
        }
      };
      const lock = {
        packages: [
          { name: "spatie/laravel-activitylog", version: "5.0.0", require: { php: "^8.4" } },
          { name: "symfony/http-foundation", version: "v8.1.0", require: { php: ">=8.4" } }
        ]
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        composerLock: lock,
        runtimeVersion: runtime84
      });

      expect(result.compatible).toBe(true);
      expect(result.rootSatisfied).toBe(true);
      expect(result.incompatiblePackages).toHaveLength(0);
      expect(result.summary).toContain("compatible with PHP 8.4.17");
    });

    it("flags runtime switch recommendation when running PHP 8.3 with PHP 8.4 requirements", () => {
      const rootComposer = {
        require: {
          php: "^8.4",
          "spatie/laravel-activitylog": "^5.0"
        }
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        runtimeVersion: "8.3.30"
      });

      expect(result.compatible).toBe(false);
      expect(result.canSwitchRuntime).toBe(true);
      expect(result.recommendedRuntime).toBe("8.4");
      expect(result.summary).toContain("Switch to PHP 8.4 runtime to run this project");
    });

    it("rejects projects requiring PHP 8.5+ with unsupported message even on PHP 8.4", () => {
      const rootComposer = {
        require: {
          php: "^8.5"
        }
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        runtimeVersion: runtime84
      });

      expect(result.compatible).toBe(false);
      expect(result.canSwitchRuntime).toBe(false);
      expect(result.rootRequiresNewerPhp).toBe(true);
      expect(result.summary).toContain("Supported runtimes are PHP 8.3 and PHP 8.4");
    });
  });

  describe("normalizeHyphenRanges", () => {
    it("normalizes two-part upper bound hyphen ranges according to Composer SemVer specification", () => {
      // 8.1 - 8.6 means >=8.1.0 <8.7.0 (8.6 implies 8.6.*)
      expect(normalizeHyphenRanges("8.1 - 8.6")).toBe(">=8.1.0 <8.7.0");
      expect(normalizeHyphenRanges("8.2 - 8.6")).toBe(">=8.2.0 <8.7.0");
      expect(normalizeHyphenRanges("8.1.0 - 8.6")).toBe(">=8.1.0 <8.7.0");
    });

    it("normalizes three-part upper bound hyphen ranges to inclusive <= bounds", () => {
      // 8.1.0 - 8.6.0 means >=8.1.0 <=8.6.0
      expect(normalizeHyphenRanges("8.1.0 - 8.6.0")).toBe(">=8.1.0 <=8.6.0");
      expect(normalizeHyphenRanges("8.1 - 8.6.0")).toBe(">=8.1.0 <=8.6.0");
    });

    it("normalizes single-part upper bound hyphen ranges", () => {
      // 1 - 2 means >=1.0.0 <3.0.0
      expect(normalizeHyphenRanges("1 - 2")).toBe(">=1.0.0 <3.0.0");
      expect(normalizeHyphenRanges("7 - 8")).toBe(">=7.0.0 <9.0.0");
    });

    it("handles wildcards in upper bounds", () => {
      expect(normalizeHyphenRanges("8.1 - 8.6.*")).toBe(">=8.1.0 <8.7.0");
      expect(normalizeHyphenRanges("8.1 - 8.6.x")).toBe(">=8.1.0 <8.7.0");
    });

    it("leaves non-hyphen constraints unchanged", () => {
      expect(normalizeHyphenRanges("^8.2 || >=8.3")).toBe("^8.2 || >=8.3");
      expect(normalizeHyphenRanges("~8.3.0")).toBe("~8.3.0");
    });
  });

  describe("Composer SemVer Hyphen Ranges & Nette Package Compatibility", () => {
    const runtime84 = "8.4.17";

    it("satisfies Nette package constraints on PHP 8.4.17", () => {
      // nette/php-generator v4.2.4: 8.1 - 8.6
      expect(satisfiesPhpVersion(runtime84, "8.1 - 8.6")).toBe(true);

      // nette/schema v1.4.0: 8.1 - 8.6
      expect(satisfiesPhpVersion(runtime84, "8.1 - 8.6")).toBe(true);

      // nette/utils v4.1.6: 8.2 - 8.6
      expect(satisfiesPhpVersion(runtime84, "8.2 - 8.6")).toBe(true);

      // 3-part range
      expect(satisfiesPhpVersion(runtime84, "8.1.0 - 8.6.0")).toBe(true);
    });

    it("evaluates boundary conditions for two-part upper bounds accurately", () => {
      // 8.1 - 8.6 evaluates to >=8.1.0 <8.7.0
      expect(satisfiesPhpVersion("8.6.99", "8.1 - 8.6")).toBe(true);
      expect(satisfiesPhpVersion("8.7.0", "8.1 - 8.6")).toBe(false);
      expect(satisfiesPhpVersion("8.1.0", "8.1 - 8.6")).toBe(true);
      expect(satisfiesPhpVersion("8.0.99", "8.1 - 8.6")).toBe(false);

      // 1 - 2 evaluates to >=1.0.0 <3.0.0
      expect(satisfiesPhpVersion("1.0.0", "1 - 2")).toBe(true);
      expect(satisfiesPhpVersion("2.9.9", "1 - 2")).toBe(true);
      expect(satisfiesPhpVersion("3.0.0", "1 - 2")).toBe(false);
    });

    it("evaluates boundary conditions for three-part upper bounds accurately", () => {
      // 8.1.0 - 8.6.0 evaluates to >=8.1.0 <=8.6.0
      expect(satisfiesPhpVersion("8.6.0", "8.1.0 - 8.6.0")).toBe(true);
      expect(satisfiesPhpVersion("8.6.1", "8.1.0 - 8.6.0")).toBe(false);
    });

    it("correctly rejects genuinely incompatible hyphen ranges on PHP 8.4.17", () => {
      // 8.1 - 8.3 requires <8.4.0, which rejects PHP 8.4.17
      expect(satisfiesPhpVersion(runtime84, "8.1 - 8.3")).toBe(false);
      expect(doesConstraintRequireHigherPhp(runtime84, "8.1 - 8.3")).toBe(false);

      // 8.1.0 - 8.4.0 requires <=8.4.0, which rejects PHP 8.4.17
      expect(satisfiesPhpVersion(runtime84, "8.1.0 - 8.4.0")).toBe(false);

      // Higher constraints
      expect(satisfiesPhpVersion(runtime84, "^8.5")).toBe(false);
      expect(doesConstraintRequireHigherPhp(runtime84, "^8.5")).toBe(true);
    });

    it("inspectProjectPhpCompatibility approves project with Nette packages on PHP 8.4.17", () => {
      const rootComposer = {
        require: {
          php: "^8.2",
          "laravel/framework": "^11.0"
        }
      };
      const lock = {
        packages: [
          { name: "laravel/framework", version: "v11.30.0", require: { php: "^8.2" } },
          { name: "nette/php-generator", version: "v4.2.4", require: { php: "8.1 - 8.6" } },
          { name: "nette/schema", version: "v1.4.0", require: { php: "8.1 - 8.6" } },
          { name: "nette/utils", version: "v4.1.6", require: { php: "8.2 - 8.6" } }
        ]
      };

      const result = inspectProjectPhpCompatibility({
        rootComposerJson: rootComposer,
        composerLock: lock,
        runtimeVersion: runtime84
      });

      expect(result.compatible).toBe(true);
      expect(result.incompatiblePackages).toEqual([]);
      expect(result.rootSatisfied).toBe(true);
      expect(result.summary).toContain("compatible with PHP 8.4.17");
    });
  });

  describe("Prerelease PHP Version Parsing & Comparison", () => {
    it("parses prerelease tags and numbers", () => {
      const rc = parsePhpVersionDetails("8.4.0-RC1");
      expect(rc.major).toBe(8);
      expect(rc.minor).toBe(4);
      expect(rc.patch).toBe(0);
      expect(rc.prereleaseType).toBe("rc");
      expect(rc.prereleaseNum).toBe(1);

      const alpha = parsePhpVersionDetails("8.4.0-alpha2");
      expect(alpha.prereleaseType).toBe("alpha");
      expect(alpha.prereleaseNum).toBe(2);

      const dev = parsePhpVersionDetails("8.4.0-dev");
      expect(dev.prereleaseType).toBe("dev");

      const stable = parsePhpVersionDetails("8.4.0");
      expect(stable.prerelease).toBeNull();
      expect(stable.prereleaseType).toBeNull();
    });

    it("orders prereleases and stable versions according to SemVer", () => {
      // Stable release is greater than prerelease with identical major.minor.patch
      expect(comparePhpVersions("8.4.0-RC1", "8.4.0")).toBe(-1);
      expect(comparePhpVersions("8.4.0", "8.4.0-RC1")).toBe(1);

      // Stability weights: dev < alpha < beta < rc < patch
      expect(comparePhpVersions("8.4.0-dev", "8.4.0-alpha1")).toBe(-1);
      expect(comparePhpVersions("8.4.0-alpha1", "8.4.0-beta1")).toBe(-1);
      expect(comparePhpVersions("8.4.0-beta1", "8.4.0-RC1")).toBe(-1);
      expect(comparePhpVersions("8.4.0-RC1", "8.4.0-RC2")).toBe(-1);
      expect(comparePhpVersions("8.4.0-RC2", "8.4.0-RC1")).toBe(1);
    });

    it("evaluates constraints involving prerelease versions", () => {
      expect(satisfiesPhpVersion("8.4.0-RC1", ">=8.4.0-RC1")).toBe(true);
      expect(satisfiesPhpVersion("8.4.0", ">=8.4.0-RC1")).toBe(true);
      expect(satisfiesPhpVersion("8.4.0-beta1", ">=8.4.0-RC1")).toBe(false);
    });
  });
});

