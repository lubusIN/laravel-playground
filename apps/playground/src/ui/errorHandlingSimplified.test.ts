import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { PreviewErrorCard } from "./components/PreviewErrorCard";
import { parseLaravelError, resolveWorkspaceFullPath, maskSecrets } from "./errorInspector/errorParser";

/**
 * Simulates the refined detectPreviewError logic in App.tsx
 */
function simulateDetectPreviewError(docMock: {
  innerText: string;
  innerHTML?: string;
} | null): string | null {
  if (!docMock) return null;

  const text = (docMock.innerText || "").trim();
  if (!text) return null;

  // 1. Missing Vite build assets: Genuine Playground runtime failure requiring Build Assets action
  const isMissingViteAssets =
    /ViteManifestNotFoundException/i.test(text) ||
    /Vite manifest not found/i.test(text);

  if (isMissingViteAssets) {
    return text.length > 10000 ? text.slice(0, 10000) + "\n\n…(truncated)" : text;
  }

  // 2. Fatal Composer autoloader crash where PHP cannot boot Laravel at all
  const isFatalAutoloadCrash =
    /composer detected issues/i.test(text) ||
    (/failed opening required.*autoload\.php/i.test(text) && !(docMock.innerHTML || "").includes("ignition-app"));

  if (isFatalAutoloadCrash) {
    return text.length > 10000 ? text.slice(0, 10000) + "\n\n…(truncated)" : text;
  }

  // 3. Raw 503 Service Unavailable when runtime dependencies are missing before Laravel boots
  if (text.startsWith("503 Service Unavailable: Dependencies missing")) {
    return text;
  }

  // 4. Standard Laravel application exceptions (ParseError, missing class, QueryException,
  // Blade exceptions, HTTP 500, etc.) rendered by Laravel's native error page:
  // Do NOT show an overlay or modal! Leave previewError as null so Laravel's native
  // exception page remains completely visible and interactive in the iframe.
  return null;
}

describe("Laravel Playground — Simplified Error Handling & Separation of Concerns", () => {
  describe("1. Standard Laravel Exceptions (Native Rendering Preserved)", () => {
    it("leaves previewError null for ParseError so Laravel native exception page remains fully visible", () => {
      const ignitionParseError = {
        innerText: "ParseError: syntax error, unexpected token ';' in /workspace/app/Http/Controllers/HomeController.php:25 Stack trace: #0 ...",
        innerHTML: "<div id='ignition-app'><div class='trace'>...</div></div>"
      };

      const result = simulateDetectPreviewError(ignitionParseError);
      expect(result).toBeNull();
    });

    it("leaves previewError null for Class not found exceptions so Laravel native exception page remains interactive", () => {
      const missingClassError = {
        innerText: "Error: Class 'App\\Services\\PaymentService' not found in /workspace/app/Http/Controllers/PaymentController.php:42 Stack trace: ...",
        innerHTML: "<div class='ignition-container'><div class='code-snippet'>...</div></div>"
      };

      const result = simulateDetectPreviewError(missingClassError);
      expect(result).toBeNull();
    });

    it("leaves previewError null for QueryException / SQL exceptions", () => {
      const sqlError = {
        innerText: "Illuminate\\Database\\QueryException: SQLSTATE[HY000]: General error: no such table: users (Connection: sqlite, SQL: select * from users)",
        innerHTML: "<div class='symfony-exception'>...</div>"
      };

      const result = simulateDetectPreviewError(sqlError);
      expect(result).toBeNull();
    });

    it("leaves previewError null for Blade ViewException", () => {
      const bladeError = {
        innerText: "Illuminate\\View\\ViewException: Undefined variable $items (View: /workspace/resources/views/dashboard.blade.php)",
        innerHTML: "<div class='ignition-view-exception'>...</div>"
      };

      const result = simulateDetectPreviewError(bladeError);
      expect(result).toBeNull();
    });

    it("leaves previewError null for generic HTTP 500 / unhandled application exceptions", () => {
      const appError = {
        innerText: "Exception: Order could not be processed at this time in /workspace/app/Actions/ProcessOrder.php:19",
        innerHTML: "<html><body><div class='error-page'>500 Server Error</div></body></html>"
      };

      const result = simulateDetectPreviewError(appError);
      expect(result).toBeNull();
    });

    it("leaves previewError null for normal pages, 404 Not Found, and API JSON responses", () => {
      expect(simulateDetectPreviewError({ innerText: "Welcome to Laravel Playground!" })).toBeNull();
      expect(simulateDetectPreviewError({ innerText: "404 | Not Found" })).toBeNull();
      expect(simulateDetectPreviewError({ innerText: '{"error": "Unauthorized", "code": 401}' })).toBeNull();
    });
  });

  describe("2. Genuine Playground Runtime Errors (Minimal Recovery UI Displayed)", () => {
    it("detects ViteManifestNotFoundException and sets previewError for Build Assets recovery", () => {
      const viteMissingError = {
        innerText: "Illuminate\\Foundation\\ViteManifestNotFoundException: Vite manifest not found at: /workspace/public/build/manifest.json"
      };

      const result = simulateDetectPreviewError(viteMissingError);
      expect(result).not.toBeNull();
      expect(result).toContain("ViteManifestNotFoundException");

      // Verify PreviewErrorCard renders "Frontend assets required" with "Build Assets" action
      const onBuildAssets = vi.fn();
      const onBackToEditor = vi.fn();
      const html = renderToString(
        React.createElement(PreviewErrorCard, {
          errorText: result!,
          onBuildAssets,
          onBackToEditor
        })
      );

      expect(html).toContain("Frontend assets required");
      expect(html).toContain("Build Assets");
      expect(html).toContain("Back to Editor");
    });

    it("detects fatal Composer autoloader crash and sets previewError for Restore Dependencies recovery", () => {
      const composerBrokenError = {
        innerText: "Composer detected issues in your platform: Your Composer dependencies require a PHP version '>= 8.2.0'."
      };

      const result = simulateDetectPreviewError(composerBrokenError);
      expect(result).not.toBeNull();
      expect(result).toContain("Composer detected issues");

      const onRestoreDependencies = vi.fn();
      const html = renderToString(
        React.createElement(PreviewErrorCard, {
          errorText: result!,
          onRestoreDependencies
        })
      );

      expect(html).toContain("Application error");
      expect(html).toContain("Restore Dependencies");
      expect(html).toContain("Back to Editor");
    });

    it("detects raw 503 Dependencies missing before Laravel boots", () => {
      const raw503 = {
        innerText: "503 Service Unavailable: Dependencies missing. Please wait for composer install."
      };

      const result = simulateDetectPreviewError(raw503);
      expect(result).toBe("503 Service Unavailable: Dependencies missing. Please wait for composer install.");
    });
  });

  describe("3. Preserved Infrastructure & Navigation Utilities", () => {
    it("normalizes and resolves workspace paths while preventing directory traversal attacks", () => {
      expect(resolveWorkspaceFullPath("app/Http/Controllers/HomeController.php")).toBe(
        "/workspace/app/Http/Controllers/HomeController.php"
      );
      expect(resolveWorkspaceFullPath("/workspace/app/Models/User.php")).toBe(
        "/workspace/app/Models/User.php"
      );
      expect(resolveWorkspaceFullPath("../../../etc/passwd")).toBeNull();
      expect(resolveWorkspaceFullPath("/etc/shadow")).toBeNull();
    });

    it("masks secrets in error messages and stack traces", () => {
      const messageWithSecrets = "Database connection failed with password=supersecretpass and token=lp_live_99887766554433221100";
      const sanitized = maskSecrets(messageWithSecrets);
      expect(sanitized).not.toContain("supersecretpass");
      expect(sanitized).not.toContain("lp_live_99887766554433221100");
      expect(sanitized).toContain("[MASKED]");
    });

    it("parses error details accurately without inventing nonexistent files or lines", () => {
      const errorText = "PHP Fatal error: Class 'App\\Services\\BillingService' not found in /workspace/app/Services/CheckoutService.php:88";
      const parsed = parseLaravelError(errorText);

      expect(parsed.errorType).toBe("Class not found");
      expect(parsed.message).toBe("App\\Services\\BillingService");
      expect(parsed.sourceFile).toBe("app/Services/CheckoutService.php");
      expect(parsed.sourceLine).toBe(88);
      expect(parsed.canOpenInEditor).toBe(true);
    });

    it("provides contextual Open in Editor action in PreviewErrorCard when source is identified", () => {
      const errorWithSource = "Fatal error: Class 'Foo' not found in /workspace/app/Models/Post.php:15";
      const onOpenInEditor = vi.fn();

      const html = renderToString(
        React.createElement(PreviewErrorCard, {
          errorText: errorWithSource,
          onOpenInEditor
        })
      );

      expect(html).toContain("Open in Editor");
      expect(html).toContain("Location: app/Models/Post.php:15");
    });
  });
});
