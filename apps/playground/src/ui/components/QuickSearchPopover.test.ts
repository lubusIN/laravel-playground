import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QuickSearchPopover, type QuickSearchPopoverProps } from "./QuickSearchPopover";

describe("QuickSearchPopover Component", () => {
  const defaultProps: QuickSearchPopoverProps = {
    isOpen: true,
    initialMode: "files",
    projectName: "Test Playground",
    api: null,
    onClose: vi.fn(),
    onOpenFile: vi.fn()
  };

  it("returns null when isOpen is false", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, { ...defaultProps, isOpen: false })
    );
    expect(html).toBe("");
  });

  it("renders search input, files mode and shortcuts when isOpen is true", () => {
    const html = renderToStaticMarkup(React.createElement(QuickSearchPopover, defaultProps));

    expect(html).toContain("Search files by name or path...");
    expect(html).toContain("Files");
    expect(html).toContain("Code");
    expect(html).toContain("↑↓ Navigate");
    expect(html).toContain("↵ Open");
    expect(html).toContain("Esc Close");
  });

  it("renders Replace toggle button and options bar in Code mode", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "code"
      })
    );

    expect(html).toContain("Search code across project...");
    expect(html).toContain("Replace");
    expect(html).toContain("Entire Project");
    expect(html).toContain("Current File");
    expect(html).toContain("Aa");
    expect(html).toContain("\\b");
    expect(html).toContain(".*");
    expect(html).toContain("Include Vendor");
  });

  it("disables Current File scope button when activeFilePath is not provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "code",
        activeFilePath: undefined
      })
    );

    expect(html).toContain("cursor-not-allowed");
    expect(html).toContain("No active file open in editor");
  });

  it("enables Current File scope button with file title when activeFilePath is provided", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "code",
        activeFilePath: "/workspace/app/Models/User.php"
      })
    );

    expect(html).toContain("Search in User.php");
    expect(html).not.toContain("No active file open in editor");
  });

  it("renders Replace row with Replace and Replace All buttons when initialReplace is true", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "code",
        initialReplace: true
      })
    );

    expect(html).toContain("Replace with...");
    expect(html).toContain("Replace All");
    expect(html).toContain("Find in files...");
  });

  it("does not render Replace input row when in files mode", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "files",
        initialReplace: false
      })
    );

    expect(html).not.toContain("Replace with...");
  });

  it("renders file indexed indicator in footer", () => {
    const html = renderToStaticMarkup(
      React.createElement(QuickSearchPopover, {
        ...defaultProps,
        initialMode: "files"
      })
    );

    expect(html).toContain("files indexed");
  });
});

