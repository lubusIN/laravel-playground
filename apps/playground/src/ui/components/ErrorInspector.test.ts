import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { ErrorInspector, type ErrorInspectorProps } from "./ErrorInspector";

describe("ErrorInspector Component", () => {
  const missingClassError = [
    "PHP Fatal error: Uncaught Error: Class \"App\\Services\\PaymentService\" not found in /workspace/app/Http/Controllers/PaymentController.php:42",
    "Stack trace:",
    "#0 /workspace/vendor/laravel/framework/src/Illuminate/Routing/Controller.php(54): App\\Http\\Controllers\\PaymentController->index()",
    "#1 /workspace/vendor/laravel/framework/src/Illuminate/Routing/ControllerDispatcher.php(43): dispatch()"
  ].join("\n");

  const defaultProps: ErrorInspectorProps = {
    errorText: missingClassError,
    onOpenInEditor: vi.fn(),
    onBackToEditor: vi.fn(),
    onViewLogs: vi.fn(),
    onDismiss: vi.fn()
  };

  it("renders with standardized Error Inspector visual layout matching design tokens", () => {
    const html = renderToString(React.createElement(ErrorInspector, defaultProps));

    // Heading: 16px / 600 / #171717
    expect(html).toContain("Application error");
    expect(html).toContain("text-[16px]");
    expect(html).toContain("font-semibold");
    expect(html).toContain("text-[#171717]");

    // Container: 12px radius, #E5E7EB border, white bg
    expect(html).toContain("rounded-[12px]");
    expect(html).toContain("border-[#E5E7EB]");
    expect(html).toContain("bg-white");

    // Restrained red error indicators
    expect(html).toContain("Class not found");
    expect(html).toContain("text-red-700");
    expect(html).toContain("bg-red-50/40");

    // Error message
    expect(html).toContain("App\\Services\\PaymentService");

    // Source location card
    expect(html).toContain("app/Http/Controllers/PaymentController.php");
    expect(html).toContain("Line 42");

    // Open in Editor primary button: red #EF3028, 38px height, 8px radius, Inter 13px / 600
    expect(html).toContain("Open in Editor");
    expect(html).toContain("bg-[#EF3028]");
    expect(html).toContain("h-[38px]");
    expect(html).toContain("rounded-lg");
    expect(html).toContain("text-[13px]");

    // Collapsed stack trace toggle & Copy error
    expect(html).toContain("View stack trace");
    expect(html).toContain("Copy error");
  });

  it("prioritizes application stack frame when exception was thrown in vendor code", () => {
    const dbError = [
      "Illuminate\\Database\\QueryException: SQLSTATE[HY000]: General error: 1 no such table: users (Connection: sqlite, SQL: select * from \"users\") in /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php:825",
      "Stack trace:",
      "#0 /workspace/vendor/laravel/framework/src/Illuminate/Database/Connection.php(415): runQueryCallback()",
      "#1 /workspace/app/Http/Controllers/UserController.php(18): App\\Models\\User::all()"
    ].join("\n");

    const html = renderToString(
      React.createElement(ErrorInspector, {
        ...defaultProps,
        errorText: dbError
      })
    );

    expect(html).toContain("Database query exception");
    expect(html).toContain("SQLSTATE[HY000]");
    // Must identify the calling application file instead of vendor Connection.php
    expect(html).toContain("app/Http/Controllers/UserController.php");
    expect(html).toContain("Line 18");
    expect(html).toContain("Open in Editor");
  });

  it("maps Blade exceptions back to .blade.php template files", () => {
    const bladeError = [
      "Illuminate\\View\\ViewException: Undefined variable $userName (View: /workspace/resources/views/welcome.blade.php)",
      "in /workspace/storage/framework/views/987abc.php:12",
      "Stack trace:",
      "#0 /workspace/resources/views/welcome.blade.php:14"
    ].join("\n");

    const html = renderToString(
      React.createElement(ErrorInspector, {
        ...defaultProps,
        errorText: bladeError
      })
    );

    expect(html).toContain("Blade view error");
    expect(html).toContain("resources/views/welcome.blade.php");
    expect(html).toContain("Line 14");
    expect(html).toContain("Open in Editor");
  });

  it("handles errors without reliable source locations without fabricating Open in Editor action", () => {
    const unknownError = "General runtime crash occurred in eval()'d code without location";

    const html = renderToString(
      React.createElement(ErrorInspector, {
        ...defaultProps,
        errorText: unknownError
      })
    );

    expect(html).toContain("Application error");
    expect(html).not.toContain("Open in Editor");
    expect(html).toContain("Back to Editor");
  });

  it("offers Build Assets and Frontend assets required for Vite manifest errors", () => {
    const viteError =
      "Illuminate\\Foundation\\ViteManifestNotFoundException: Vite manifest not found at: /workspace/public/build/manifest.json";

    const html = renderToString(
      React.createElement(ErrorInspector, {
        ...defaultProps,
        errorText: viteError,
        onBuildAssets: vi.fn()
      })
    );

    expect(html).toContain("Frontend assets required");
    expect(html).toContain("Build Assets");
    expect(html).toContain("Back to Editor");
    expect(html).toContain("Vite manifest not found");
  });

  it("supports non-destructive inspection of underlying Laravel error pages", () => {
    const html = renderToString(
      React.createElement(ErrorInspector, {
        ...defaultProps,
        hasUnderlyingPage: true
      })
    );

    expect(html).toContain("View error page");
  });
});

