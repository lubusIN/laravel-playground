import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

describe("Preview Mode Layout Specifications", () => {
  const appPath = path.resolve(__dirname, "App.tsx");
  const appContent = fs.readFileSync(appPath, "utf-8");

  it("conditionally hides the Header when view is 'preview'", () => {
    // Header should be conditionally rendered when view !== 'preview'
    expect(appContent).toMatch(/\{view\s*!==\s*["']preview["']\s*\?\s*\(\s*<Header/);
  });

  it("does not render any top toolbar or top controls in preview mode", () => {
    // Ensure no preview-specific top navigation bars exist
    expect(appContent).not.toContain("PreviewTopBar");
    expect(appContent).not.toContain("PreviewToolbar");
    expect(appContent).not.toContain("preview-header");
    expect(appContent).not.toContain("preview-top-toolbar");
  });

  it("ensures preview files drawer begins at top-0 instead of top-14", () => {
    expect(appContent).toContain('view === "preview"\n                ? "fixed top-0 bottom-0 left-0 z-40');
  });

  it("preserves bottom FloatingDock for switching between Editor and Preview", () => {
    expect(appContent).toContain("<FloatingDock");
    expect(appContent).toContain("onToggleLayout");
  });
});

