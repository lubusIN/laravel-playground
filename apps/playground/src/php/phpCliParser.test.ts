import { describe, expect, it } from "vitest";
import {
  DEFAULT_PHP_MEMORY_LIMIT,
  formatBytes,
  generateIniSetPhp,
  isPhpMemoryLimitError,
  isWasmCapacityError,
  memoryLimitToBytes,
  normalizeMemoryLimit,
  parsePhpCliArgs
} from "./phpCliParser";

describe("phpCliParser", () => {
  describe("normalizeMemoryLimit", () => {
    it("handles standard shorthand limits", () => {
      expect(normalizeMemoryLimit("256M")).toBe("256M");
      expect(normalizeMemoryLimit("512m")).toBe("512M");
      expect(normalizeMemoryLimit("1G")).toBe("1G");
      expect(normalizeMemoryLimit("2gb")).toBe("2G");
      expect(normalizeMemoryLimit("1024K")).toBe("1024K");
      expect(normalizeMemoryLimit("-1")).toBe("-1");
    });

    it("handles raw numeric byte counts", () => {
      expect(normalizeMemoryLimit("536870912")).toBe("536870912");
    });

    it("rejects invalid strings", () => {
      expect(normalizeMemoryLimit("")).toBeNull();
      expect(normalizeMemoryLimit("banana")).toBeNull();
      expect(normalizeMemoryLimit("0M")).toBeNull();
      expect(normalizeMemoryLimit("12345678901234")).toBeNull();
    });
  });

  describe("memoryLimitToBytes and formatBytes", () => {
    it("converts limits to bytes correctly", () => {
      expect(memoryLimitToBytes("256M")).toBe(256 * 1024 * 1024);
      expect(memoryLimitToBytes("512M")).toBe(512 * 1024 * 1024);
      expect(memoryLimitToBytes("1G")).toBe(1024 * 1024 * 1024);
      expect(memoryLimitToBytes("-1")).toBe(-1);
    });

    it("formats bytes accurately", () => {
      expect(formatBytes(512 * 1024 * 1024)).toBe("512 MB");
      expect(formatBytes(-1)).toBe("unlimited");
    });
  });

  describe("parsePhpCliArgs", () => {
    it("parses php -d memory_limit=512M artisan world:install", () => {
      const parsed = parsePhpCliArgs(["-d", "memory_limit=512M", "artisan", "world:install"]);
      expect(parsed.commandType).toBe("artisan");
      expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
      expect(parsed.artisanArgs).toEqual(["world:install"]);
    });

    it("parses compact -d option: php -dmemory_limit=512M artisan db:seed --class=WorldSeeder", () => {
      const parsed = parsePhpCliArgs([
        "-dmemory_limit=512M",
        "artisan",
        "db:seed",
        "--class=WorldSeeder"
      ]);
      expect(parsed.commandType).toBe("artisan");
      expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
      expect(parsed.artisanArgs).toEqual(["db:seed", "--class=WorldSeeder"]);
    });

    it("parses multiple -d options and -r code snippet", () => {
      const parsed = parsePhpCliArgs([
        "-d",
        "memory_limit=512M",
        "-dmax_execution_time=60",
        "-r",
        "echo ini_get('memory_limit');"
      ]);
      expect(parsed.commandType).toBe("run");
      expect(parsed.iniSettings).toEqual({
        memory_limit: "512M",
        max_execution_time: "60"
      });
      expect(parsed.code).toBe("echo ini_get('memory_limit');");
    });

    it("parses php -v, php -m, php -i, php --ini", () => {
      expect(parsePhpCliArgs(["-v"]).commandType).toBe("version");
      expect(parsePhpCliArgs(["--version"]).commandType).toBe("version");
      expect(parsePhpCliArgs(["-m"]).commandType).toBe("modules");
      expect(parsePhpCliArgs(["-i"]).commandType).toBe("info");
      expect(parsePhpCliArgs(["--ini"]).commandType).toBe("ini");
    });

    it("parses php --memory-limit command", () => {
      const inspect = parsePhpCliArgs(["--memory-limit"]);
      expect(inspect.commandType).toBe("memory-limit");
      expect(inspect.memoryLimitArg).toBeUndefined();

      const set = parsePhpCliArgs(["--memory-limit=512M"]);
      expect(set.commandType).toBe("memory-limit");
      expect(set.memoryLimitArg).toBe("512M");

      const setSeparate = parsePhpCliArgs(["--memory-limit", "1G"]);
      expect(setSeparate.commandType).toBe("memory-limit");
      expect(setSeparate.memoryLimitArg).toBe("1G");
    });

    it("parses php script.php with arguments", () => {
      const parsed = parsePhpCliArgs(["-d", "memory_limit=512M", "test.php", "arg1", "arg2"]);
      expect(parsed.commandType).toBe("script");
      expect(parsed.scriptPath).toBe("test.php");
      expect(parsed.scriptArgs).toEqual(["arg1", "arg2"]);
      expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
    });

    it("returns cleanArgs without -d options", () => {
      const parsed = parsePhpCliArgs(["-d", "memory_limit=512M", "install", "--prefer-dist"]);
      expect(parsed.cleanArgs).toEqual(["install", "--prefer-dist"]);
      expect(parsed.cleanArgs?.[0]).toBe("install");
      expect(parsed.iniSettings).toEqual({ memory_limit: "512M" });
    });
  });

  describe("generateIniSetPhp", () => {
    it("generates safe ini_set lines", () => {
      const phpCode = generateIniSetPhp({
        memory_limit: "512M",
        display_errors: "1",
        "malicious';": "value"
      });
      expect(phpCode).toContain("@ini_set('memory_limit', '512M');");
      expect(phpCode).toContain("@ini_set('display_errors', '1');");
      expect(phpCode).not.toContain("';");
    });
  });

  describe("error detection", () => {
    it("identifies PHP memory limit errors", () => {
      expect(
        isPhpMemoryLimitError(
          "PHP Fatal error: Allowed memory size of 268435456 bytes exhausted (tried to allocate 32768 bytes)"
        )
      ).toBe(true);
      expect(
        isPhpMemoryLimitError(
          "Insufficient memory limit detected! Current: 256M, Recommended: 512M\nphp -d memory_limit=512M artisan world:install"
        )
      ).toBe(true);
      expect(isPhpMemoryLimitError("Database connection failed")).toBe(false);
    });

    it("identifies WebAssembly capacity errors", () => {
      expect(isWasmCapacityError("RangeError: WebAssembly.Memory.grow(): maximum memory size exceeded")).toBe(true);
      expect(isWasmCapacityError("abort(OOM)")).toBe(true);
      expect(isWasmCapacityError("Cannot enlarge memory arrays")).toBe(true);
      expect(isWasmCapacityError("Class 'App\\Models\\User' not found")).toBe(false);
    });
  });
});

