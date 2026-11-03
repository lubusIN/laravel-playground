import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PHP_MEMORY_LIMIT,
  generateIniSetPhp,
  isPhpMemoryLimitError,
  isWasmCapacityError,
  memoryLimitToBytes,
  normalizeMemoryLimit,
  parsePhpCliArgs
} from "./phpCliParser";

describe("PHP Memory Management in Laravel Playground", () => {
  it("defaults to a conservative 256M memory limit", () => {
    expect(DEFAULT_PHP_MEMORY_LIMIT).toBe("256M");
    expect(memoryLimitToBytes(DEFAULT_PHP_MEMORY_LIMIT)).toBe(256 * 1024 * 1024);
  });

  it("parses per-command memory override for Artisan: php -d memory_limit=512M artisan world:install", () => {
    const parsed = parsePhpCliArgs(["-d", "memory_limit=512M", "artisan", "world:install"]);
    expect(parsed.commandType).toBe("artisan");
    expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
    expect(parsed.artisanArgs).toEqual(["world:install"]);

    const iniPhp = generateIniSetPhp(parsed.iniSettings);
    expect(iniPhp).toBe("@ini_set('memory_limit', '512M');");
  });

  it("parses compact per-command override: php -dmemory_limit=512M artisan db:seed --class=WorldSeeder", () => {
    const parsed = parsePhpCliArgs(["-dmemory_limit=512M", "artisan", "db:seed", "--class=WorldSeeder"]);
    expect(parsed.commandType).toBe("artisan");
    expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
    expect(parsed.artisanArgs).toEqual(["db:seed", "--class=WorldSeeder"]);
  });

  it("parses per-command override for php -r code execution", () => {
    const parsed = parsePhpCliArgs([
      "-d",
      "memory_limit=512M",
      "-r",
      "echo ini_get('memory_limit');"
    ]);
    expect(parsed.commandType).toBe("run");
    expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
    expect(parsed.code).toBe("echo ini_get('memory_limit');");
  });

  it("parses multiple -d directives simultaneously", () => {
    const parsed = parsePhpCliArgs([
      "-d",
      "memory_limit=1G",
      "-d",
      "max_execution_time=120",
      "-d",
      "display_errors=1",
      "artisan",
      "migrate"
    ]);
    expect(parsed.commandType).toBe("artisan");
    expect(parsed.iniSettings).toEqual({
      memory_limit: "1G",
      max_execution_time: "120",
      display_errors: "1"
    });
    expect(parsed.artisanArgs).toEqual(["migrate"]);

    const iniPhp = generateIniSetPhp(parsed.iniSettings);
    expect(iniPhp).toContain("@ini_set('memory_limit', '1G');");
    expect(iniPhp).toContain("@ini_set('max_execution_time', '120');");
    expect(iniPhp).toContain("@ini_set('display_errors', '1');");
  });

  it("normalizes and validates various memory limit formats", () => {
    expect(normalizeMemoryLimit("512M")).toBe("512M");
    expect(normalizeMemoryLimit("512m")).toBe("512M");
    expect(normalizeMemoryLimit("1G")).toBe("1G");
    expect(normalizeMemoryLimit("1g")).toBe("1G");
    expect(normalizeMemoryLimit("2048M")).toBe("2048M");
    expect(normalizeMemoryLimit("1024K")).toBe("1024K");
    expect(normalizeMemoryLimit("-1")).toBe("-1");
    expect(normalizeMemoryLimit("536870912")).toBe("536870912");

    // Invalid inputs
    expect(normalizeMemoryLimit("invalid")).toBeNull();
    expect(normalizeMemoryLimit("0M")).toBeNull();
    expect(normalizeMemoryLimit("")).toBeNull();
  });

  it("detects PHP memory limit exhaustion errors and packages' memory checks", () => {
    const fatalOom = "Fatal error: Allowed memory size of 268435456 bytes exhausted (tried to allocate 32768 bytes) in /workspace/app/Services/HeavyService.php";
    expect(isPhpMemoryLimitError(fatalOom)).toBe(true);

    const worldPackageError = "Insufficient memory limit detected! Current: 256M, Recommended: 512M\nphp -d memory_limit=512M artisan world:install";
    expect(isPhpMemoryLimitError(worldPackageError)).toBe(true);

    const normalError = "SQLSTATE[HY000]: General error: 1 no such table: users";
    expect(isPhpMemoryLimitError(normalError)).toBe(false);
  });

  it("distinguishes WebAssembly linear memory allocation limits from PHP memory_limit", () => {
    const wasmGrowError = "RangeError: WebAssembly.Memory.grow(): maximum memory size exceeded";
    expect(isWasmCapacityError(wasmGrowError)).toBe(true);
    expect(isPhpMemoryLimitError(wasmGrowError)).toBe(false);

    const abortOom = "abort(OOM): Cannot enlarge memory arrays. Either (1) compile with -sINITIAL_MEMORY=X with larger X, or (2) set ALLOW_MEMORY_GROWTH";
    expect(isWasmCapacityError(abortOom)).toBe(true);

    const outOfBounds = "RuntimeError: memory access out of bounds";
    expect(isWasmCapacityError(outOfBounds)).toBe(true);
  });

  it("handles memory-limit inspection and configuration commands", () => {
    const inspect = parsePhpCliArgs(["--memory-limit"]);
    expect(inspect.commandType).toBe("memory-limit");
    expect(inspect.memoryLimitArg).toBeUndefined();

    const configure = parsePhpCliArgs(["--memory-limit=512M"]);
    expect(configure.commandType).toBe("memory-limit");
    expect(configure.memoryLimitArg).toBe("512M");

    const configureSpaced = parsePhpCliArgs(["--memory-limit", "1G"]);
    expect(configureSpaced.commandType).toBe("memory-limit");
    expect(configureSpaced.memoryLimitArg).toBe("1G");
  });
});

