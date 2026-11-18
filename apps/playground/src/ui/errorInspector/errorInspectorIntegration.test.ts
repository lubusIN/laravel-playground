import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { parseLaravelError, resolveWorkspaceFullPath, maskSecrets } from "./errorParser";
import { ErrorInspector } from "../components/ErrorInspector";

describe("Laravel Error Inspector - Integration & Diagnostic Scenarios", () => {
  it("Scenario 1 & 2: Missing class produces useful error, identifies source file and line, and enables Open in Editor", () => {
    const errorOutput = [
      "PHP Fatal error: Uncaught Error: Class \"App\\Services\\PaymentService\" not found in /workspace/app/Http/Controllers/PaymentController.php:42",
      "Stack trace:",
      "#0 /workspace/vendor/laravel/framework/src/Illuminate/Routing/Controller.php(54): App\\Http\\Controllers\\PaymentController->index()",
      "#1 /workspace/vendor/laravel/framework/src/Illuminate/Routing/ControllerDispatcher.php(43): dispatch()"
    ].join("\n");

    const parsed = parseLaravelError(errorOutput, {
      httpStatus: 500,
      requestPath: "/checkout"
    });

    expect(parsed.errorType).toBe("Class not found");
    expect(parsed.message).toBe("App\\Services\\PaymentService");
    expect(parsed.sourceFile).toBe("app/Http/Controllers/PaymentController.php");
    expect(parsed.sourceLine).toBe(42);
    expect(parsed.canOpenInEditor).toBe(true);

    const onOpenInEditor = vi.fn();
    const html = renderToString(
      React.createElement(ErrorInspector, {
        errorText: errorOutput,
        errorDetail: parsed,
        onOpenInEditor
      })
    );

    expect(html).toContain("Class not found");
    expect(html).toContain("App\\Services\\PaymentService");
    expect(html).toContain("app/Http/Controllers/PaymentController.php");
    expect(html).toContain("Line 42");
    expect(html).toContain("Open in Editor");
  });

  it("Scenario 3: Resolves workspace paths safely and blocks path traversal attempts", () => {
    expect(resolveWorkspaceFullPath("app/Http/Controllers/PaymentController.php")).toBe(
      "/workspace/app/Http/Controllers/PaymentController.php"
    );
    expect(resolveWorkspaceFullPath("../../../etc/shadow")).toBeNull();
    expect(resolveWorkspaceFullPath("resources/views/welcome.blade.php")).toBe(
      "/workspace/resources/views/welcome.blade.php"
    );
  });

  it("Scenario 4: Blade template exception correctly identifies original .blade.php path", () => {
    const bladeError = [
      "Illuminate\\View\\ViewException: Undefined variable $items (View: /workspace/resources/views/dashboard.blade.php) in /workspace/storage/framework/views/comp123.php on line 20",
      "Stack trace:",
      "#0 /workspace/resources/views/dashboard.blade.php:15"
    ].join("\n");

    const parsed = parseLaravelError(bladeError);

    expect(parsed.errorType).toBe("Blade view error");
    expect(parsed.sourceFile).toBe("resources/views/dashboard.blade.php");
    expect(parsed.sourceLine).toBe(15);
    expect(parsed.canOpenInEditor).toBe(true);
  });

  it("Scenario 5: Database QueryException surfaces query error and highlights application frame over vendor Connection.php", () => {
    const dbError = [
      "Illuminate\\Database\\QueryException: SQLSTATE[HY000]: General error: 1 no such table: orders (Connection: sqlite, SQL: select * from \"orders\") in /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php:825",
      "Stack trace:",
      "#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(415): runQueryCallback()",
      "#1 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(380): select()",
      "#2 /workspace/app/Http/Controllers/OrderController.php(34): App\\Models\\Order::all()"
    ].join("\n");

    const parsed = parseLaravelError(dbError);

    expect(parsed.errorType).toBe("Database query exception");
    expect(parsed.message).toContain("SQLSTATE[HY000]");
    expect(parsed.sourceFile).toBe("app/Http/Controllers/OrderController.php");
    expect(parsed.sourceLine).toBe(34);
    expect(parsed.canOpenInEditor).toBe(true);

    expect(parsed.stackFrames).toHaveLength(3);
    expect(parsed.stackFrames[0].isVendor).toBe(true);
    expect(parsed.stackFrames[2].isApplication).toBe(true);
  });

  it("Scenario 6: Preserves vendor stack frames in disclosure without losing technical details", () => {
    const errorText = [
      "Fatal error: Uncaught Exception: Test in /workspace/app/Services/Test.php:10",
      "Stack trace:",
      "#0 /workspace/vendor/monolog/monolog/src/Logger.php(100): log()",
      "#1 /workspace/app/Services/Test.php(10): run()"
    ].join("\n");

    const parsed = parseLaravelError(errorText);
    const html = renderToString(React.createElement(ErrorInspector, { errorText, errorDetail: parsed }));

    expect(html).toContain("View stack trace");
    expect(parsed.stackFrames.some((f) => f.isVendor && f.file.includes("monolog"))).toBe(true);
  });

  it("Scenario 7: Normal Laravel 200 responses and intentional 404 pages are preserved", () => {
    // Normal 200 OK HTML text
    const normalHtml = "<html><body><h1>Welcome to Laravel</h1></body></html>";
    const parsedNormal = parseLaravelError(normalHtml, { httpStatus: 200 });
    // Does not produce actionable error
    expect(parsedNormal.canOpenInEditor).toBe(false);

    // Intentional 404 page
    const notFoundText = "404 Not Found. The page you requested could not be found.";
    const parsed404 = parseLaravelError(notFoundText, { httpStatus: 404 });
    expect(parsed404.canOpenInEditor).toBe(false);
  });

  it("Scenario 8: API JSON responses are not incorrectly converted to file errors", () => {
    const jsonValidationResponse = JSON.stringify({
      message: "The email field is required.",
      errors: { email: ["The email field is required."] }
    });

    const parsed = parseLaravelError(jsonValidationResponse, { httpStatus: 422 });
    expect(parsed.canOpenInEditor).toBe(false);
  });

  it("Scenario 9: Masking prevents credentials and secrets from leaking into copies and logs", () => {
    const sensitiveLog = [
      "SQLSTATE[HY000] Connection refused for user 'root' with password 'super_secret_db_pass'",
      "APP_KEY=base64:AbCdEf1234567890AbCdEf1234567890AbCdEf1234567890=",
      "Authorization: Bearer secret-auth-token-xyz",
      "Cookie: laravel_session=secret_session_token_123"
    ].join("\n");

    const masked = maskSecrets(sensitiveLog);

    expect(masked).not.toContain("super_secret_db_pass");
    expect(masked).not.toContain("AbCdEf1234567890AbCdEf1234567890AbCdEf1234567890=");
    expect(masked).not.toContain("secret-auth-token-xyz");
    expect(masked).not.toContain("secret_session_token_123");

    expect(masked).toContain("password '[MASKED]'");
    expect(masked).toContain("base64:[MASKED]");
    expect(masked).toContain("Bearer [MASKED]");
    expect(masked).toContain("laravel_session=[MASKED]");
  });
});
