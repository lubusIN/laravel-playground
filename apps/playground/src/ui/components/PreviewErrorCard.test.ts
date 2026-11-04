import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { PreviewErrorCard } from "./PreviewErrorCard";

describe("PreviewErrorCard", () => {
  it("renders with Application error heading and Back to Editor button", () => {
    const html = renderToString(
      React.createElement(PreviewErrorCard, {
        errorText: 'ReflectionException: Class "view" does not exist',
        onBackToEditor: vi.fn()
      })
    );

    expect(html).toContain("Application error");
    expect(html).toContain("Back to Editor");
    expect(html).toContain("Class &quot;view&quot; does not exist");
    // Destructive Reset Playground button must NOT be present
    expect(html).not.toContain("Reset Playground");
  });

  it("detects missing dependency errors and offers Restore Dependencies action", () => {
    const html = renderToString(
      React.createElement(PreviewErrorCard, {
        errorText: 'Fatal error: Class "Laravel\\Sanctum\\Sanctum" not found in /workspace/app/Providers/AppServiceProvider.php',
        onBackToEditor: vi.fn(),
        onRestoreDependencies: vi.fn()
      })
    );

    expect(html).toContain("Restore Dependencies");
    expect(html).toContain("Sanctum");
  });

  it("shows clean summary of the first significant error", () => {
    const multiLineError = [
      "Symfony\\Component\\ErrorHandler\\Error\\FatalError: Uncaught ReflectionException: Class \"view\" does not exist",
      "Stack trace:",
      "#0 /workspace/vendor/laravel/framework/src/Illuminate/Container/Container.php(938): ReflectionClass->__construct('view')",
      "#1 /workspace/vendor/laravel/framework/src/Illuminate/Container/Container.php(811): Illuminate\\Container\\Container->build('view')"
    ].join("\n");

    const html = renderToString(
      React.createElement(PreviewErrorCard, {
        errorText: multiLineError,
        onBackToEditor: vi.fn()
      })
    );

    expect(html).toContain("Class &quot;view&quot; does not exist");
  });

  it("detects Vite manifest missing error and offers Build Assets action", () => {
    const html = renderToString(
      React.createElement(PreviewErrorCard, {
        errorText: 'Illuminate\\Foundation\\ViteManifestNotFoundException: Vite manifest not found at: /workspace/public/build/manifest.json',
        onBackToEditor: vi.fn(),
        onBuildAssets: vi.fn()
      })
    );

    expect(html).toContain("Frontend assets required");
    expect(html).toContain("Build Assets");
    expect(html).toContain("Vite manifest not found");
  });
});

