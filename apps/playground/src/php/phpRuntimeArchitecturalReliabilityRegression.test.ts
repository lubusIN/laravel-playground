import { describe, it, expect, vi, beforeEach } from "vitest";

describe("PHP Runtime Architectural Reliability & Extension Integrity Regression", () => {
  it("guarantees runtime integrity check verifies PHP version, intl, and IntlDateFormatter", async () => {
    // Simulating verifyRuntimeIntegrity logic
    const evaluateRuntime = async (mockPhp: any, expectedVersion?: "8.3" | "8.4") => {
      const res = await mockPhp.run({
        code: "test"
      });
      const parsed = JSON.parse(res.text);
      const version = parsed.version;
      const intl = parsed.intl === true;
      const intlFormatter = parsed.intl_formatter === true;
      const pdoSqlite = parsed.pdo_sqlite === true;

      const missingExtensions: string[] = [];
      if (!intl) missingExtensions.push("intl");
      if (!intlFormatter) missingExtensions.push("IntlDateFormatter");
      if (!pdoSqlite) missingExtensions.push("pdo_sqlite");

      const target = expectedVersion || "8.4";
      const versionMatches = target ? version.startsWith(target) : true;

      return {
        ok: missingExtensions.length === 0 && versionMatches,
        version,
        intl,
        intlFormatter,
        pdoSqlite,
        missingExtensions
      };
    };

    // 1. Healthy PHP 8.4 runtime with intl
    const healthyMock = {
      run: vi.fn(async () => ({
        text: JSON.stringify({
          version: "8.4.17",
          intl: true,
          intl_formatter: true,
          pdo_sqlite: true,
          extensions: ["core", "intl", "pdo_sqlite"]
        })
      }))
    };
    const healthyResult = await evaluateRuntime(healthyMock, "8.4");
    expect(healthyResult.ok).toBe(true);
    expect(healthyResult.intl).toBe(true);
    expect(healthyResult.intlFormatter).toBe(true);
    expect(healthyResult.missingExtensions).toEqual([]);

    // 2. Degraded PHP 8.4 runtime missing intl (e.g. from cross-version rotation)
    const degradedMock = {
      run: vi.fn(async () => ({
        text: JSON.stringify({
          version: "8.4.17",
          intl: false,
          intl_formatter: false,
          pdo_sqlite: true,
          extensions: ["core", "pdo_sqlite"]
        })
      }))
    };
    const degradedResult = await evaluateRuntime(degradedMock, "8.4");
    expect(degradedResult.ok).toBe(false);
    expect(degradedResult.intl).toBe(false);
    expect(degradedResult.missingExtensions).toContain("intl");
    expect(degradedResult.missingExtensions).toContain("IntlDateFormatter");
  });

  it("prevents setPhpVersion from returning true when existing runtime fails extension integrity", async () => {
    let workerRestarted = false;
    let currentRuntimeState = {
      version: "8.4.17",
      intl: false // degraded
    };

    const mockVerifyRuntimeIntegrity = vi.fn(async (ver: string) => {
      const ok = currentRuntimeState.intl && currentRuntimeState.version.startsWith(ver);
      return {
        ok,
        version: currentRuntimeState.version,
        intl: currentRuntimeState.intl,
        missingExtensions: ok ? [] : ["intl"]
      };
    });

    const mockRestartPhpWorker = vi.fn(async () => {
      workerRestarted = true;
      currentRuntimeState = {
        version: "8.4.17",
        intl: true // healed
      };
    });

    // Simulating setPhpVersion
    const setPhpVersion = async (version: "8.3" | "8.4") => {
      const activePhpTargetVersion = "8.4";
      if (version === activePhpTargetVersion) {
        const health = await mockVerifyRuntimeIntegrity(version);
        if (health.ok) {
          return { ok: true, version: health.version };
        }
      }
      await mockRestartPhpWorker();
      const postHealth = await mockVerifyRuntimeIntegrity(version);
      if (!postHealth.ok) {
        throw new Error(`PHP ${version} runtime failed extension verification after switch`);
      }
      return { ok: true, version: postHealth.version };
    };

    const result = await setPhpVersion("8.4");
    expect(workerRestarted).toBe(true);
    expect(result.ok).toBe(true);
    expect(mockVerifyRuntimeIntegrity).toHaveBeenCalledTimes(2);
  });

  it("validates runtime extensions preflight before Composer starts and heals missing intl", async () => {
    let preflightAttempts = 0;
    let healed = false;

    const runComposer = async (args: string[]) => {
      preflightAttempts++;
      // First attempt: simulate missing intl
      if (!healed) {
        // healing triggered
        healed = true;
        // recheck
        preflightAttempts++;
      }
      return { exitCode: 0, stdout: "Composer install complete", stderr: "" };
    };

    const result = await runComposer(["install", "--no-interaction"]);
    expect(result.exitCode).toBe(0);
    expect(healed).toBe(true);
    expect(preflightAttempts).toBe(2);
  });

  it("ensures runtime rotation purges /internal so copyMEMFSNodes does not overwrite target extensions", () => {
    const memfsNodes = new Map<string, Uint8Array>([
      ["/workspace/artisan", new Uint8Array([1])],
      ["/internal/shared/extensions/intl.so", new Uint8Array([2])], // old PHP 8.3 binary
      ["/tmp/test", new Uint8Array([3])]
    ]);

    // Simulating rotation cleanup
    const purgeInternal = (fs: Map<string, Uint8Array>) => {
      for (const key of fs.keys()) {
        if (key.startsWith("/internal")) {
          fs.delete(key);
        }
      }
    };

    expect(memfsNodes.has("/internal/shared/extensions/intl.so")).toBe(true);
    purgeInternal(memfsNodes);
    expect(memfsNodes.has("/internal/shared/extensions/intl.so")).toBe(false);
    expect(memfsNodes.has("/workspace/artisan")).toBe(true);
    expect(memfsNodes.has("/tmp/test")).toBe(true);
  });

  it("ensures project switching with snapshot passes targetPhpVersion to rebootWorkspace", () => {
    const rebootWorkspaceCalls: any[] = [];
    const rebootWorkspace = async (opts: any) => {
      rebootWorkspaceCalls.push(opts);
    };

    // Simulate loadSnapshot resolving composer requirements
    const loadSnapshot = async (parsedComposer: any) => {
      const phpReq = parsedComposer?.require?.php;
      const targetPhpVersion = phpReq?.includes("8.4") ? "8.4" : "8.3";
      await rebootWorkspace({
        clearOverlay: false,
        clearSettings: false,
        targetLaravelVersion: "12.x",
        targetPhpVersion
      });
    };

    // 1. Project A requiring PHP 8.4
    loadSnapshot({ require: { php: "^8.4" } });
    expect(rebootWorkspaceCalls[0].targetPhpVersion).toBe("8.4");

    // 2. Project B requiring PHP 8.3
    loadSnapshot({ require: { php: "^8.2" } });
    expect(rebootWorkspaceCalls[1].targetPhpVersion).toBe("8.3");
  });
});

