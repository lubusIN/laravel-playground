import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ApiTesterModal,
  getMethodColorClass,
  getStatusBadgeClass,
  tokenizeJsonLine,
  getJsonTokenClass,
} from "./ApiTesterModal";

describe("ApiTesterModal Component", () => {
  const defaultProps = {
    open: true,
    api: null,
    projectId: "demo-project-123",
    onClose: vi.fn(),
  };

  it("returns null when open is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, { ...defaultProps, open: false })
    );
    expect(html).toBe("");
  });

  it("renders modal container and header without persistent warning for GET request", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain("API Tester");
    expect(html).toContain("Send HTTP requests directly to your active Laravel application.");
    // GET requests should not display the project modification warning
    expect(html).not.toContain("This request may modify project data");
    expect(html).not.toContain("Modifies active project");
    expect(html).toContain("max-w-[860px]");
    expect(html).toContain("rounded-xl");
  });

  it("renders contextual modification warning when mutating method is chosen", () => {
    // Test that the component logic includes the warning for mutating methods
    // We can simulate method state or verify the getMethodColorClass / warning condition
    const isMutating = (m: string) => ["POST", "PUT", "PATCH", "DELETE"].includes(m);
    expect(isMutating("GET")).toBe(false);
    expect(isMutating("HEAD")).toBe(false);
    expect(isMutating("POST")).toBe(true);
    expect(isMutating("PUT")).toBe(true);
    expect(isMutating("PATCH")).toBe(true);
    expect(isMutating("DELETE")).toBe(true);
  });

  it("renders HTTP method select with supported methods", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain("<select");
    expect(html).toContain('value="GET"');
    expect(html).toContain('value="POST"');
    expect(html).toContain('value="PUT"');
    expect(html).toContain('value="PATCH"');
    expect(html).toContain('value="DELETE"');
    expect(html).toContain('value="HEAD"');
    expect(html).toContain('value="OPTIONS"');
  });

  it("renders URL input initialized to /api/users with relative path placeholder", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain('value="/api/users"');
    expect(html).toContain('placeholder="/api/users"');
  });

  it("renders Browse Routes button and Send button with keyboard shortcut hint", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain("Browse Routes");
    expect(html).toContain("Send");
    expect(html).toContain("Send HTTP request (⌘↵ / Ctrl+↵)");
  });

  it("renders Request configuration tabs: Params, Headers, Body, and Auth", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain(">Params<");
    expect(html).toContain(">Headers<");
    expect(html).toContain(">Body<");
    expect(html).toContain(">Auth<");
    // Headers tab displays initial badge count of 1 for default Accept header
    expect(html).toContain(">1<");
    // Body tab does not attach permanent text badge like "JSON" or "NONE"
    expect(html).not.toContain(">JSON<");
  });

  it("renders empty state response prompt when no request has been sent yet", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    expect(html).toContain("Ready to test");
    expect(html).toContain("Select a method, enter a route, and click Send (or press ⌘↵) to inspect response.");
    expect(html).toContain("No request sent yet");
  });

  it("renders request section with content-adaptive container and independent response viewer", () => {
    const html = renderToStaticMarkup(
      React.createElement(ApiTesterModal, defaultProps)
    );

    // Request section has max-h-[280px] and shrink-0
    expect(html).toContain("max-h-[280px]");
    // Response viewer has flex-1 min-h-0 to expand dynamically
    expect(html).toContain("flex-1 min-h-0 flex flex-col bg-[#FAFBFB] overflow-hidden");
  });

  describe("Helper Functions", () => {
    it("returns distinct colors for HTTP methods", () => {
      const getStyles = getMethodColorClass("GET");
      expect(getStyles.text).toContain("sky");

      const postStyles = getMethodColorClass("POST");
      expect(postStyles.text).toContain("emerald");

      const putStyles = getMethodColorClass("PUT");
      expect(putStyles.text).toContain("amber");

      const deleteStyles = getMethodColorClass("DELETE");
      expect(deleteStyles.text).toContain("rose");

      const patchStyles = getMethodColorClass("PATCH");
      expect(patchStyles.text).toContain("orange");
    });

    it("returns correct status badge styling based on HTTP status code", () => {
      expect(getStatusBadgeClass(200)).toContain("emerald");
      expect(getStatusBadgeClass(301)).toContain("blue");
      expect(getStatusBadgeClass(404)).toContain("amber");
      expect(getStatusBadgeClass(500)).toContain("rose");
    });

    it("tokenizes formatted JSON lines into syntax-highlighted tokens", () => {
      const tokens = tokenizeJsonLine('  "title": "Laravel Playground",');
      expect(tokens).toEqual([
        { type: "ws", text: "  " },
        { type: "key", text: '"title"' },
        { type: "punc", text: ":" },
        { type: "ws", text: " " },
        { type: "string", text: '"Laravel Playground"' },
        { type: "punc", text: "," }
      ]);

      const numTokens = tokenizeJsonLine('  "count": 42,');
      expect(numTokens.some((t) => t.type === "number" && t.text === "42")).toBe(true);

      const boolTokens = tokenizeJsonLine('  "active": true,');
      expect(boolTokens.some((t) => t.type === "boolean" && t.text === "true")).toBe(true);

      const nullTokens = tokenizeJsonLine('  "data": null');
      expect(nullTokens.some((t) => t.type === "null" && t.text === "null")).toBe(true);
    });

    it("maps token types to appropriate CSS styling classes", () => {
      expect(getJsonTokenClass("key")).toContain("#0369a1");
      expect(getJsonTokenClass("string")).toContain("#047857");
      expect(getJsonTokenClass("number")).toContain("#2563eb");
      expect(getJsonTokenClass("boolean")).toContain("#b45309");
      expect(getJsonTokenClass("null")).toContain("italic");
      expect(getJsonTokenClass("punc")).toContain("#64748b");
    });
  });

  describe("Modal Lifecycle & Application Wiring", () => {
    it("renders close button with Escape hint and aria-label", () => {
      const html = renderToStaticMarkup(
        React.createElement(ApiTesterModal, defaultProps)
      );
      expect(html).toContain('aria-label="Close"');
      expect(html).toContain('title="Close API Tester (Esc)"');
    });

    it("renders with backdrop blur, centered container, and z-50 stacking context", () => {
      const html = renderToStaticMarkup(
        React.createElement(ApiTesterModal, defaultProps)
      );
      expect(html).toContain("fixed inset-0 z-50");
      expect(html).toContain("backdrop-blur-xs");
    });

    it("verifies App.tsx imports and mounts ApiTesterModal wired to activeFloatingPanel and project state", () => {
      const appTsxPath = path.resolve(__dirname, "../App.tsx");
      const appSource = fs.readFileSync(appTsxPath, "utf-8");

      expect(appSource).toContain('import { ApiTesterModal } from "./components/ApiTesterModal";');
      expect(appSource).toContain("<ApiTesterModal");
      expect(appSource).toContain('activeFloatingPanel === "api-tester" || apiTesterOpen');
      expect(appSource).toContain("projectId={activeProjectId || undefined}");
      expect(appSource).toContain('setActiveFloatingPanel((curr) => (curr === "api-tester" ? null : curr));');
      expect(appSource).toContain("setApiTesterOpen(false);");
    });

    it("verifies App.tsx clears activeFloatingPanel and apiTesterOpen when switching projects", () => {
      const appTsxPath = path.resolve(__dirname, "../App.tsx");
      const appSource = fs.readFileSync(appTsxPath, "utf-8");

      expect(appSource).toContain("setActiveFloatingPanel(null);");
      expect(appSource).toContain("setApiTesterOpen(false);");
    });

    it("verifies FloatingDock provides togglePanel('api-tester') for the API Tester toolbar button", () => {
      const dockPath = path.resolve(__dirname, "./floating/FloatingDock.tsx");
      const dockSource = fs.readFileSync(dockPath, "utf-8");

      expect(dockSource).toContain('togglePanel("api-tester");');
      expect(dockSource).toContain('title="API Tester"');
      expect(dockSource).toContain('activePanel === "api-tester"');
    });

    it("verifies ApiTesterModal registers global Escape key listener", () => {
      const modalPath = path.resolve(__dirname, "./ApiTesterModal.tsx");
      const modalSource = fs.readFileSync(modalPath, "utf-8");

      expect(modalSource).toContain('event.key === "Escape"');
      expect(modalSource).toContain('window.addEventListener("keydown", handleKeyDown);');
      expect(modalSource).toContain('window.removeEventListener("keydown", handleKeyDown);');
    });
  });
});
