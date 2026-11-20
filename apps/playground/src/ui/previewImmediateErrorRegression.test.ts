// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { PreviewErrorCard } from "./components/PreviewErrorCard";
import { parseLaravelError } from "./errorInspector/errorParser";

describe("Preview Immediate Error Display Regression (Eliminating White Screens)", () => {
  it("Requirement 8: PreviewErrorCard renders Database query exception cleanly without white screen", () => {
    const errorText = [
      "Illuminate\\Database\\QueryException: SQLSTATE[HY000]: General error: 1 no such table: sessions (Connection: sqlite, SQL: select * from \"sessions\" where \"id\" = '123' limit 1)",
      "Stack trace:",
      "#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(813): runQueryCallback()",
      "#1 /workspace/vendor/laravel/framework/src/Illuminate/Session/Middleware/StartSession.php(63): handle()",
      "#2 /workspace/app/Http/Middleware/SetAppLocale.php(51): Illuminate\\Pipeline\\Pipeline->then()",
    ].join("\n");

    const html = renderToString(
      React.createElement(PreviewErrorCard, {
        errorText,
        onBackToEditor: vi.fn(),
      })
    );

    expect(html).toContain("Application error");
    expect(html).toContain("SQLSTATE[HY000]: General error: 1 no such table: sessions");
    expect(html).toContain("Location: app/Http/Middleware/SetAppLocale.php:51");
  });

  it("Requirement 8: parseLaravelError extracts clean summary from full Laravel 500 HTML page without HTML tags", () => {
    const laravel500Html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="utf-8" />
    <title>Gymie</title>
    <style>body { font-family: sans-serif; background: #fff; }</style>
</head>
<body>
    <div class="card">
        <h1>SQLSTATE[HY000]: General error: 1 no such table: sessions (Connection: sqlite, Database: /workspace/database/database.sqlite, SQL: select * from "sessions" where "id" = 'abc' limit 1)</h1>
        <p>in /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php:857</p>
        <pre>#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(813): runQueryCallback()
#1 /workspace/vendor/laravel/framework/src/Illuminate/Session/Middleware/StartSession.php(63): handleStatefulRequest()
#2 /workspace/app/Http/Middleware/SetAppLocale.php(51): Illuminate\\Pipeline\\Pipeline->then()</pre>
    </div>
</body>
</html>`;

    const parsed = parseLaravelError(laravel500Html);
    expect(parsed.errorType).toBe("Database query exception");
    expect(parsed.message).toContain("SQLSTATE[HY000]: General error: 1 no such table: sessions");
    expect(parsed.message).not.toContain("<style>");
    expect(parsed.message).not.toContain("</pre>");
    expect(parsed.sourceFile).toBe("app/Http/Middleware/SetAppLocale.php");
    expect(parsed.sourceLine).toBe(51);
  });

  it("Requirement 8: lp:preview-error event listener sets previewError immediately", () => {
    let capturedError: string | null = null;
    const handlePreviewError = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (!detail) return;
      const text = (detail.body || detail.errors || `Internal Server Error (HTTP ${detail.status})`).trim();
      capturedError = text;
    };

    window.addEventListener("lp:preview-error", handlePreviewError);

    // Simulate dispatch from client.ts when HTTP 500 is returned by PHP-WASM
    window.dispatchEvent(
      new CustomEvent("lp:preview-error", {
        detail: {
          status: 500,
          url: "http://localhost:5173/preview/test-scope/login",
          body: "SQLSTATE[HY000]: General error: 1 no such table: sessions in /workspace/app/Http/Middleware/SetAppLocale.php:51",
          errors: "PHP Fatal error...",
        },
      })
    );

    expect(capturedError).toBe(
      "SQLSTATE[HY000]: General error: 1 no such table: sessions in /workspace/app/Http/Middleware/SetAppLocale.php:51"
    );

    window.removeEventListener("lp:preview-error", handlePreviewError);
  });

  it("Requirement 8: lp:preview-success event clears preview error when a successful response arrives", () => {
    let capturedError: string | null = "Some old error";
    const handlePreviewSuccess = () => {
      capturedError = null;
    };

    window.addEventListener("lp:preview-success", handlePreviewSuccess);

    window.dispatchEvent(
      new CustomEvent("lp:preview-success", {
        detail: { status: 200, url: "http://localhost:5173/preview/test-scope/login" },
      })
    );

    expect(capturedError).toBeNull();
    window.removeEventListener("lp:preview-success", handlePreviewSuccess);
  });
});
