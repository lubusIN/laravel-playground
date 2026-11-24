import { describe, it, expect, vi } from "vitest";
import {
  executeRuntimePreflightCheck,
  compileSafeEnvironment,
} from "./runtimePreflightService";

describe("Runtime Preflight & Safe Environment Service", () => {
  const mockApi: any = {
    getPhpPlatform: vi.fn().mockResolvedValue({
      version: "8.4.17",
      extensions: ["curl", "date", "dom", "intl", "json", "mbstring", "openssl", "pcre", "pdo", "pdo_sqlite", "session", "sqlite3", "xml", "zlib"],
    }),
    setPhpVersion: vi.fn().mockResolvedValue({ ok: true }),
  };

  it("passes preflight check when PHP version, extensions, and SQLite are available", async () => {
    const res = await executeRuntimePreflightCheck({
      api: mockApi,
      targetPhpVersion: "8.4",
      requiredExtensions: ["intl", "pdo_sqlite"],
      composerJson: { require: { php: "^8.2" } },
    });

    expect(res.ready).toBe(true);
    expect(res.activePhpVersion).toBe("8.4.17");
    expect(res.sqliteReady).toBe(true);
    expect(res.missingExtensions).toHaveLength(0);
    expect(res.error).toBeUndefined();
  });

  it("fails preflight check when a required extension is missing", async () => {
    const res = await executeRuntimePreflightCheck({
      api: mockApi,
      targetPhpVersion: "8.4",
      requiredExtensions: ["intl", "redis", "imagick"],
    });

    expect(res.ready).toBe(false);
    expect(res.missingExtensions).toEqual(["redis", "imagick"]);
    expect(res.error).toContain("PHP extension(s) [redis, imagick]");
  });

  it("fails preflight check if SQLite extensions are not loaded", async () => {
    const noSqliteApi: any = {
      getPhpPlatform: vi.fn().mockResolvedValue({
        version: "8.4.17",
        extensions: ["curl", "intl", "json", "mbstring"], // No pdo_sqlite or sqlite3
      }),
      setPhpVersion: vi.fn().mockResolvedValue({ ok: true }),
    };

    const res = await executeRuntimePreflightCheck({
      api: noSqliteApi,
      targetPhpVersion: "8.4",
    });

    expect(res.ready).toBe(false);
    expect(res.sqliteReady).toBe(false);
    expect(res.error).toContain("SQLite extension (pdo_sqlite) is not available");
  });

  it("detects configuration conflict between declared PHP version and composer.json", async () => {
    const res = await executeRuntimePreflightCheck({
      api: mockApi,
      targetPhpVersion: "8.3",
      config: {
        version: 1,
        runtime: { php: "8.3" },
      },
      composerJson: {
        require: { php: "^8.4" }, // Strictly requires 8.4
      },
    });

    expect(res.ready).toBe(false);
    expect(res.error).toContain('playground.json declares PHP 8.3, but composer.json strictly requires "^8.4"');
  });

  it("compiles safe environment: preserves valid APP_KEY and sets browser-safe drivers", () => {
    const existingEnv = [
      "APP_NAME=Laravel",
      "APP_KEY=base64:AbCdEf1234567890==",
      "DB_CONNECTION=mysql",
      "DB_HOST=127.0.0.1",
      "SESSION_DRIVER=database",
    ].join("\n");

    const customEnv = {
      CUSTOM_SETTING: "hello-world",
      APP_DEBUG: "false",
    };

    const res = compileSafeEnvironment(existingEnv, customEnv);

    expect(res.appKeyPreserved).toBe(true);
    expect(res.envContent).toContain("APP_KEY=base64:AbCdEf1234567890==");
    // Overrides remote DB with SQLite
    expect(res.envContent).toContain("DB_CONNECTION=sqlite");
    expect(res.envContent).toContain("DB_DATABASE=/workspace/database/database.sqlite");
    // Overrides database session with file session
    expect(res.envContent).toContain("SESSION_DRIVER=file");
    expect(res.envContent).toContain("CACHE_STORE=file");
    expect(res.envContent).toContain("QUEUE_CONNECTION=sync");
    expect(res.envContent).toContain("MAIL_MAILER=log");
    // Injects custom setting
    expect(res.envContent).toContain("CUSTOM_SETTING=hello-world");
    expect(res.appliedVars).toContain("CUSTOM_SETTING");
  });

  it("generates placeholder when APP_KEY is absent and sanitizes newlines", () => {
    const emptyEnv = "APP_NAME=Demo\n";
    const customEnv = {
      VALID_VAR: "normal",
      INJECTION_ATTEMPT: "val\nMALICIOUS=true\0",
    };

    const res = compileSafeEnvironment(emptyEnv, customEnv);

    expect(res.appKeyPreserved).toBe(false);
    expect(res.envContent).toContain("APP_KEY=");
    expect(res.envContent).toContain("INJECTION_ATTEMPT=valMALICIOUS=true");
    expect(res.envContent).not.toContain("MALICIOUS=true\0");
  });
});
