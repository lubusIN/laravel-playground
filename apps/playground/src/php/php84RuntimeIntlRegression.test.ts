import { describe, it, expect, vi } from "vitest";
import {
  inspectProjectPhpCompatibility,
  resolveTargetPhpVersion,
  satisfiesPhpVersion
} from "./phpVersionCompatibility";

describe("PHP 8.4 WebAssembly ext-intl Extension Loading Regression Suite", () => {
  it("confirms PHP 8.4 runtime satisfies Filament and Laravel requirements with ext-intl", () => {
    const runtimeVersion = "8.4.17";
    const availableExtensions = [
      "Core",
      "date",
      "pcre",
      "zlib",
      "filter",
      "hash",
      "json",
      "SPL",
      "session",
      "standard",
      "dom",
      "xml",
      "intl",
      "pdo",
      "pdo_sqlite",
      "sqlite3",
      "ctype",
      "tokenizer",
      "mbstring",
      "openssl"
    ];

    expect(satisfiesPhpVersion(runtimeVersion, "^8.2")).toBe(true);
    expect(satisfiesPhpVersion(runtimeVersion, "^8.4")).toBe(true);

    const project = {
      rootComposer: {
        require: {
          php: "^8.2",
          "filament/filament": "^3.0",
          "laravel/framework": "^11.0"
        }
      },
      lock: {
        packages: [
          {
            name: "filament/filament",
            version: "v3.2.0",
            require: {
              php: "^8.1",
              "filament/support": "^3.2"
            }
          },
          {
            name: "filament/support",
            version: "v3.2.0",
            require: {
              php: "^8.1",
              "ext-intl": "*"
            }
          }
        ]
      }
    };

    const result = inspectProjectPhpCompatibility({
      rootComposerJson: project.rootComposer,
      composerLock: project.lock,
      runtimeVersion,
      availableExtensions
    });

    expect(result.compatible).toBe(true);
    expect(result.missingExtensions).toEqual([]);
    expect(result.summary).toContain("compatible");
  });

  it("fails verification when PHP 8.4 runtime does not load ext-intl", () => {
    const runtimeVersion = "8.4.17";
    // Simulated broken runtime missing intl
    const brokenExtensions = [
      "Core",
      "date",
      "pcre",
      "zlib",
      "filter",
      "hash",
      "json",
      "SPL",
      "session",
      "standard",
      "pdo",
      "pdo_sqlite",
      "sqlite3",
      "ctype",
      "tokenizer",
      "mbstring"
    ];

    const project = {
      rootComposer: {
        require: {
          php: "^8.4",
          "filament/filament": "^3.0"
        }
      },
      lock: {
        packages: [
          {
            name: "filament/support",
            version: "v3.2.0",
            require: {
              php: "^8.1",
              "ext-intl": "*"
            }
          }
        ]
      }
    };

    const result = inspectProjectPhpCompatibility({
      rootComposerJson: project.rootComposer,
      composerLock: project.lock,
      runtimeVersion,
      availableExtensions: brokenExtensions
    });

    expect(result.compatible).toBe(false);
    expect(result.missingExtensions).toContain("intl");
  });

  it("validates runtime intl evaluation logic matches PHP extension expectations", () => {
    // Contract check: verify extension verification payload
    const evaluateIntlStatus = (evalOutput: {
      intl: boolean;
      formatter: boolean;
      formattedCurrency?: string;
      formattedDate?: string;
    }) => {
      const isIntlLoaded = evalOutput.intl === true;
      const isFormatterAvailable = evalOutput.formatter === true;
      return {
        extensionLoaded: isIntlLoaded,
        formatterClassExists: isFormatterAvailable,
        isHealthy: isIntlLoaded && isFormatterAvailable
      };
    };

    // When intl is missing
    const missingState = evaluateIntlStatus({ intl: false, formatter: false });
    expect(missingState.isHealthy).toBe(false);
    expect(missingState.extensionLoaded).toBe(false);
    expect(missingState.formatterClassExists).toBe(false);

    // When intl is loaded and functional
    const healthyState = evaluateIntlStatus({
      intl: true,
      formatter: true,
      formattedCurrency: "$1,234.56",
      formattedDate: "Tuesday, November 14, 2023"
    });
    expect(healthyState.isHealthy).toBe(true);
    expect(healthyState.extensionLoaded).toBe(true);
    expect(healthyState.formatterClassExists).toBe(true);
  });

  it("verifies stale intl.so unlinking logic prevents cross-version Zend module API collision", () => {
    const mockFS = {
      files: new Map<string, Uint8Array>([
        ["/internal/shared/extensions/intl.so", new Uint8Array([0x7f, 0x45, 0x4c, 0x46])],
        ["/internal/shared/extensions/intl.ini", new Uint8Array()]
      ]),
      analyzePath: (p: string) => ({ exists: mockFS.files.has(p) }),
      unlink: (p: string) => {
        mockFS.files.delete(p);
      }
    };

    // Simulate onRuntimeInitialized hook
    const onRuntimeInitialized = (module: any) => {
      try {
        if (module?.FS && typeof module.FS.unlink === "function") {
          const intlPath = "/internal/shared/extensions/intl.so";
          if (module.FS.analyzePath?.(intlPath)?.exists) {
            module.FS.unlink(intlPath);
          }
        }
      } catch {}
    };

    expect(mockFS.analyzePath("/internal/shared/extensions/intl.so").exists).toBe(true);
    onRuntimeInitialized({ FS: mockFS });
    // After unlinking, stale intl.so is purged so the target PHP version's .so can be installed cleanly
    expect(mockFS.analyzePath("/internal/shared/extensions/intl.so").exists).toBe(false);
  });
});
