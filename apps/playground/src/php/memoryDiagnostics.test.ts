import { describe, it, expect } from "vitest";
import {
  classifyMemoryError,
  getNextMemoryLimit,
  isMemoryIncreaseSupported,
  MAX_SUPPORTED_PHP_MEMORY_LIMIT,
} from "./memoryDiagnostics";

describe("memoryDiagnostics", () => {
  it("classifies insufficient configured memory limit checks", () => {
    const error1 = `Insufficient memory limit detected!
Current: 256M, Recommended: 512M

To fix this, run either command with increased memory:

php -d memory_limit=512M artisan world:install
php -d memory_limit=512M artisan db:seed --class=WorldSeeder`;

    const diag1 = classifyMemoryError(error1);
    expect(diag1.type).toBe("configuration_too_low");
    expect(diag1.currentLimit).toBe("256M");
    expect(diag1.recommendedLimit).toBe("512M");
    expect(diag1.userMessage).toBe("PHP memory limit too low");

    const error2 = "The application requires at least 512M of memory, 256M given.";
    const diag2 = classifyMemoryError(error2);
    expect(diag2.type).toBe("configuration_too_low");
    expect(diag2.recommendedLimit).toBe("512M");

    const error3 = "Memory limit must be at least 1G in php.ini for heavy import";
    const diag3 = classifyMemoryError(error3);
    expect(diag3.type).toBe("configuration_too_low");
    expect(diag3.recommendedLimit).toBe("1G");
  });

  it("classifies actual PHP Zend engine memory exhaustion", () => {
    const error1 =
      "Fatal error: Allowed memory size of 268435456 bytes exhausted (tried to allocate 32768 bytes) in /workspace/app/Services/HeavyService.php";
    const diag1 = classifyMemoryError(error1);
    expect(diag1.type).toBe("php_exhausted");
    expect(diag1.currentLimit).toBe("256M");
    expect(diag1.recommendedLimit).toBe("512M");
    expect(diag1.userMessage).toBe("PHP ran out of memory");
    expect(diag1.bytesAttempted).toBe(268435456);

    const error2 = "PHP Fatal error: Out of memory (allocated 536870912 bytes) (tried to allocate 20480 bytes)";
    const diag2 = classifyMemoryError(error2);
    expect(diag2.type).toBe("php_exhausted");
    expect(diag2.currentLimit).toBe("512M");
    expect(diag2.recommendedLimit).toBe("1024M");
    expect(diag2.userMessage).toBe("PHP ran out of memory");
  });

  it("classifies WebAssembly and browser heap capacity errors", () => {
    const wasm1 = "RangeError: WebAssembly.Memory.grow(): maximum memory size exceeded";
    const diag1 = classifyMemoryError(wasm1);
    expect(diag1.type).toBe("wasm_oom");
    expect(diag1.userMessage).toBe("Browser runtime memory unavailable");
    expect(diag1.recommendedLimit).toBeUndefined();

    const wasm2 = "abort(OOM): Cannot enlarge memory arrays. Compile with larger memory.";
    const diag2 = classifyMemoryError(wasm2);
    expect(diag2.type).toBe("wasm_oom");
    expect(diag2.userMessage).toBe("Browser runtime memory unavailable");

    const wasm3 = new Error("RuntimeError: memory access out of bounds");
    const diag3 = classifyMemoryError(wasm3);
    expect(diag3.type).toBe("wasm_oom");
  });

  it("returns 'none' for unrelated application or database errors", () => {
    const dbError = "SQLSTATE[HY000]: General error: 1 no such table: users";
    const diag1 = classifyMemoryError(dbError);
    expect(diag1.type).toBe("none");
    expect(diag1.userMessage).toBe("");

    const phpError = "Class 'Database\\Seeders\\UnknownSeeder' not found in /workspace/vendor/laravel/framework/src/Illuminate/Container/Container.php";
    const diag2 = classifyMemoryError(phpError);
    expect(diag2.type).toBe("none");

    const syntaxError = "Parse error: syntax error, unexpected token '}' in /workspace/routes/web.php on line 12";
    const diag3 = classifyMemoryError(syntaxError);
    expect(diag3.type).toBe("none");
  });

  it("checks supported memory limits up to MAX_SUPPORTED_PHP_MEMORY_LIMIT", () => {
    expect(isMemoryIncreaseSupported("256M")).toBe(true);
    expect(isMemoryIncreaseSupported("512M")).toBe(true);
    expect(isMemoryIncreaseSupported("1024M")).toBe(true);
    expect(isMemoryIncreaseSupported("1G")).toBe(true);
    expect(isMemoryIncreaseSupported("2048M")).toBe(false);
    expect(isMemoryIncreaseSupported("2G")).toBe(false);
    expect(isMemoryIncreaseSupported("-1")).toBe(false);
    expect(isMemoryIncreaseSupported("invalid")).toBe(false);
    expect(MAX_SUPPORTED_PHP_MEMORY_LIMIT).toBe("1024M");
  });

  it("determines next bounded memory limit on ladder", () => {
    expect(getNextMemoryLimit("256M")).toBe("512M");
    expect(getNextMemoryLimit("512M")).toBe("1024M");
    expect(getNextMemoryLimit("1024M")).toBeNull();
    expect(getNextMemoryLimit("256M", "512M")).toBe("512M");
    expect(getNextMemoryLimit("256M", "1G")).toBe("1G");
    // Invalid/unsupported recommendation falls back to ladder
    expect(getNextMemoryLimit("256M", "-1")).toBe("512M");
    expect(getNextMemoryLimit("256M", "4G")).toBe("512M");
  });
});

