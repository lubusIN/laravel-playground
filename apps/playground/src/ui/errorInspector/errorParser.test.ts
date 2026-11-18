import { describe, it, expect } from "vitest";
import {
  parseLaravelError,
  parseStackTrace,
  normalizeWorkspacePath,
  resolveWorkspaceFullPath,
  maskSecrets
} from "./errorParser";

describe("errorParser - Laravel Error Normalization Engine", () => {
  describe("normalizeWorkspacePath & resolveWorkspaceFullPath", () => {
    it("normalizes /workspace/ paths to relative project paths", () => {
      expect(normalizeWorkspacePath("/workspace/app/Http/Controllers/PaymentController.php")).toBe(
        "app/Http/Controllers/PaymentController.php"
      );
      expect(normalizeWorkspacePath("workspace/routes/web.php")).toBe("routes/web.php");
      expect(normalizeWorkspacePath("/workspace/resources/views/welcome.blade.php")).toBe(
        "resources/views/welcome.blade.php"
      );
    });

    it("rejects internal and eval'd functions", () => {
      expect(normalizeWorkspacePath("[internal function]")).toBeNull();
      expect(normalizeWorkspacePath("{main}")).toBeNull();
      expect(normalizeWorkspacePath("/workspace/app/eval()'d code")).toBeNull();
    });

    it("safely resolves full paths and blocks directory traversal", () => {
      expect(resolveWorkspaceFullPath("app/Http/Controllers/PaymentController.php")).toBe(
        "/workspace/app/Http/Controllers/PaymentController.php"
      );
      expect(resolveWorkspaceFullPath("../../etc/passwd")).toBeNull();
      expect(resolveWorkspaceFullPath("app/../routes/web.php")).toBe("/workspace/routes/web.php");
    });
  });

  describe("maskSecrets", () => {
    it("masks database passwords, app keys, bearer tokens, and session cookies", () => {
      const input = [
        "DB_PASSWORD=secret_db_pass_123",
        "APP_KEY=base64:AbCdEf1234567890AbCdEf1234567890AbCdEf1234567890=",
        "Authorization: Bearer my-secret-jwt-token-12345",
        "Cookie: laravel_session=eyJpdiI6Inh4eCJ9; XSRF-TOKEN=secret-xsrf-token",
        "password => 'mySuperSecretPassword'"
      ].join("\n");

      const masked = maskSecrets(input);

      expect(masked).not.toContain("secret_db_pass_123");
      expect(masked).not.toContain("AbCdEf1234567890AbCdEf1234567890AbCdEf1234567890=");
      expect(masked).not.toContain("my-secret-jwt-token-12345");
      expect(masked).not.toContain("eyJpdiI6Inh4eCJ9");
      expect(masked).not.toContain("mySuperSecretPassword");

      expect(masked).toContain("DB_PASSWORD=[MASKED]");
      expect(masked).toContain("base64:[MASKED]");
      expect(masked).toContain("Bearer [MASKED]");
      expect(masked).toContain("laravel_session=[MASKED]");
    });
  });

  describe("parseStackTrace", () => {
    it("parses PHP stack frames and separates application frames from vendor frames", () => {
      const trace = [
        "#0 /workspace/app/Http/Controllers/PaymentController.php(42): App\\Services\\PaymentService->pay()",
        "#1 /workspace/vendor/laravel/framework/src/Illuminate/Routing/Controller.php(54): call_user_func_array()",
        "#2 /workspace/vendor/laravel/framework/src/Illuminate/Routing/ControllerDispatcher.php(43): dispatch()",
        "#3 {main}"
      ].join("\n");

      const frames = parseStackTrace(trace);

      expect(frames).toHaveLength(3);
      expect(frames[0].file).toBe("app/Http/Controllers/PaymentController.php");
      expect(frames[0].line).toBe(42);
      expect(frames[0].isApplication).toBe(true);
      expect(frames[0].isVendor).toBe(false);

      expect(frames[1].file).toBe("vendor/laravel/framework/src/Illuminate/Routing/Controller.php");
      expect(frames[1].line).toBe(54);
      expect(frames[1].isApplication).toBe(false);
      expect(frames[1].isVendor).toBe(true);
    });
  });

  describe("parseLaravelError - Error Types", () => {
    it("correctly identifies missing class errors with source file and line", () => {
      const errorText = [
        "PHP Fatal error: Uncaught Error: Class \"App\\Services\\PaymentService\" not found in /workspace/app/Http/Controllers/PaymentController.php:42",
        "Stack trace:",
        "#0 /workspace/vendor/laravel/framework/src/Illuminate/Routing/Controller.php(54): App\\Http\\Controllers\\PaymentController->index()"
      ].join("\n");

      const result = parseLaravelError(errorText);

      expect(result.errorType).toBe("Class not found");
      expect(result.message).toContain("App\\Services\\PaymentService");
      expect(result.sourceFile).toBe("app/Http/Controllers/PaymentController.php");
      expect(result.sourceLine).toBe(42);
      expect(result.canOpenInEditor).toBe(true);
    });

    it("correctly identifies undefined method errors", () => {
      const errorText =
        "Fatal error: Uncaught Error: Call to undefined method App\\Models\\User::generateReport() in /workspace/app/Http/Controllers/UserController.php:25";

      const result = parseLaravelError(errorText);

      expect(result.errorType).toBe("Method not found");
      expect(result.message).toContain("Call to undefined method App\\Models\\User::generateReport()");
      expect(result.sourceFile).toBe("app/Http/Controllers/UserController.php");
      expect(result.sourceLine).toBe(25);
    });

    it("correctly identifies Blade template errors and extracts original .blade.php path", () => {
      const errorText = [
        "Illuminate\\View\\ViewException: Undefined variable $userName (View: /workspace/resources/views/welcome.blade.php)",
        "in /workspace/storage/framework/views/987abc.php:12",
        "Stack trace:",
        "#0 /workspace/resources/views/welcome.blade.php:14"
      ].join("\n");

      const result = parseLaravelError(errorText);

      expect(result.errorType).toBe("Blade view error");
      expect(result.sourceFile).toBe("resources/views/welcome.blade.php");
      expect(result.sourceLine).toBe(14);
      expect(result.canOpenInEditor).toBe(true);
    });

    it("correctly identifies Database QueryException and highlights application origin", () => {
      const errorText = [
        "Illuminate\\Database\\QueryException: SQLSTATE[HY000]: General error: 1 no such table: users (Connection: sqlite, SQL: select * from \"users\") in /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php:825",
        "Stack trace:",
        "#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(415): runQueryCallback()",
        "#1 /workspace/app/Http/Controllers/UserController.php(18): App\\Models\\User::all()"
      ].join("\n");

      const result = parseLaravelError(errorText);

      expect(result.errorType).toBe("Database query exception");
      expect(result.message).toContain("SQLSTATE[HY000]");
      // Should prioritize the initiating application frame over deep vendor Connection.php
      expect(result.sourceFile).toBe("app/Http/Controllers/UserController.php");
      expect(result.sourceLine).toBe(18);
      expect(result.canOpenInEditor).toBe(true);
    });

    it("correctly identifies Vite manifest missing error", () => {
      const errorText =
        "Illuminate\\Foundation\\ViteManifestNotFoundException: Vite manifest not found at: /workspace/public/build/manifest.json";

      const result = parseLaravelError(errorText);

      expect(result.isViteManifestError).toBe(true);
      expect(result.errorType).toBe("Vite manifest not found");
      expect(result.message).toContain("Vite manifest not found");
    });

    it("gracefully handles errors without a reliable file location", () => {
      const errorText = "General runtime crash occurred in eval()'d code without location";

      const result = parseLaravelError(errorText);

      expect(result.errorType).toBe("Application Error");
      expect(result.canOpenInEditor).toBe(false);
      expect(result.sourceFile).toBeUndefined();
    });
  });
});

