import { describe, it, expect, vi } from "vitest";
import {
  PLAYGROUND_THEME_NAME,
  TAILWIND_V4_DIRECTIVES,
  isTailwindV4Directive,
  filterTailwindCssMarkers,
  setupPlaygroundMonaco
} from "./playgroundEditorSetup";

describe("Monaco Editor Setup and Tailwind v4 Diagnostics", () => {
  it("recognizes all standard Tailwind CSS v4 directives", () => {
    expect(isTailwindV4Directive("@theme")).toBe(true);
    expect(isTailwindV4Directive("theme")).toBe(true);
    expect(isTailwindV4Directive("@source")).toBe(true);
    expect(isTailwindV4Directive("@utility")).toBe(true);
    expect(isTailwindV4Directive("@variant")).toBe(true);
    expect(isTailwindV4Directive("@custom-variant")).toBe(true);
    expect(isTailwindV4Directive("@plugin")).toBe(true);
    expect(isTailwindV4Directive("@apply")).toBe(true);
    expect(isTailwindV4Directive("@config")).toBe(true);

    // Non-tailwind directives
    expect(isTailwindV4Directive("@foobar")).toBe(false);
  });

  it("filters out false diagnostic markers for Tailwind v4 directives like @theme and @source", () => {
    const mockModel = {
      getLineContent: (line: number) => {
        if (line === 1) return "@import 'tailwindcss';";
        if (line === 2) return "@source '../views';";
        if (line === 3) return "@theme { --color-brand: #ff2d20; }";
        if (line === 4) return "@custom-variant pointer-coarse (@media (pointer: coarse));";
        return "";
      }
    };

    const markers = [
      {
        message: "Unknown at rule @theme",
        startLineNumber: 3,
        startColumn: 1,
        endLineNumber: 3,
        endColumn: 7,
        severity: 4
      },
      {
        message: "Unknown at rule @source",
        startLineNumber: 2,
        startColumn: 1,
        endLineNumber: 2,
        endColumn: 8,
        severity: 4
      },
      {
        message: "Import statements do not load in parallel",
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 23,
        severity: 4
      },
      {
        message: "Unknown at rule @custom-variant",
        startLineNumber: 4,
        startColumn: 1,
        endLineNumber: 4,
        endColumn: 16,
        severity: 4
      }
    ];

    const filtered = filterTailwindCssMarkers(mockModel, markers);
    expect(filtered).toEqual([]);
  });

  it("preserves genuine CSS errors and warnings while filtering Tailwind false positives", () => {
    const mockModel = {
      getLineContent: (line: number) => {
        if (line === 1) return "@import 'tailwindcss';";
        if (line === 2) return "body { color: ; }"; // genuine error: missing value
        if (line === 3) return "h1 { unknown-property: 12px; }"; // genuine warning
        if (line === 4) return "@unknown-weird-directive { display: block; }"; // genuine unknown at-rule
        return "";
      }
    };

    const markers = [
      {
        message: "Import statements do not load in parallel",
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 23,
        severity: 4
      },
      {
        message: "property value expected",
        startLineNumber: 2,
        startColumn: 15,
        endLineNumber: 2,
        endColumn: 16,
        severity: 8
      },
      {
        message: "Unknown property: 'unknown-property'",
        startLineNumber: 3,
        startColumn: 6,
        endLineNumber: 3,
        endColumn: 22,
        severity: 4
      },
      {
        message: "Unknown at rule @unknown-weird-directive",
        startLineNumber: 4,
        startColumn: 1,
        endLineNumber: 4,
        endColumn: 25,
        severity: 4
      }
    ];

    const filtered = filterTailwindCssMarkers(mockModel, markers);

    // Should have filtered out the @import 'tailwindcss' warning, but preserved genuine errors
    expect(filtered.length).toBe(3);
    expect(filtered.map((m) => m.message)).toEqual([
      "property value expected",
      "Unknown property: 'unknown-property'",
      "Unknown at rule @unknown-weird-directive"
    ]);
  });

  it("registers playground light theme with required colors and configures CSS language service", () => {
    let definedThemeName = "";
    let definedThemeData: any = null;
    let activeTheme = "";
    let cssOptions: any = null;

    const mockMonaco: any = {
      editor: {
        defineTheme: vi.fn((name: string, data: any) => {
          definedThemeName = name;
          definedThemeData = data;
        }),
        setTheme: vi.fn((name: string) => {
          activeTheme = name;
        }),
        setModelMarkers: vi.fn()
      },
      languages: {
        css: {
          cssDefaults: {
            options: {},
            setOptions: vi.fn((opts: any) => {
              cssOptions = opts;
            })
          }
        }
      }
    };

    setupPlaygroundMonaco(mockMonaco);

    // Verified theme definition
    expect(mockMonaco.editor.defineTheme).toHaveBeenCalled();
    expect(definedThemeName).toBe(PLAYGROUND_THEME_NAME);
    expect(activeTheme).toBe(PLAYGROUND_THEME_NAME);

    // Verified theme colors
    const colors = definedThemeData.colors;
    expect(colors["editor.background"]).toBe("#FFFFFF");
    expect(colors["editor.foreground"]).toBe("#171717");
    expect(colors["editorLineNumber.foreground"]).toBe("#9299A3");
    expect(colors["editorLineNumber.activeForeground"]).toBe("#171717");
    expect(colors["editor.lineHighlightBackground"]).toBe("#F8F9FA");
    expect(colors["editor.lineHighlightBorder"]).toBe("#00000000");

    // Verified IntelliSense / suggest widget colors
    expect(colors["editorSuggestWidget.background"]).toBe("#FFFFFF");
    expect(colors["editorSuggestWidget.foreground"]).toBe("#171717");
    expect(colors["editorSuggestWidget.selectedBackground"]).toBe("#F1F3F5");
    expect(colors["editorSuggestWidget.selectedForeground"]).toBe("#171717");
    expect(colors["editorSuggestWidget.selectedIconForeground"]).toBe("#171717");
    expect(colors["editorSuggestWidget.border"]).toBe("#E5E7EB");
    expect(colors["editorSuggestWidget.highlightForeground"]).toBe("#CF222E");
    expect(colors["editorSuggestWidget.focusHighlightForeground"]).toBe("#CF222E");
    expect(colors["editorSuggestWidgetStatus.foreground"]).toBe("#6B6B6B");
    expect(colors["list.hoverBackground"]).toBe("#F8F9FA");
    expect(colors["list.hoverForeground"]).toBe("#171717");
    expect(colors["list.activeSelectionBackground"]).toBe("#F1F3F5");
    expect(colors["list.activeSelectionForeground"]).toBe("#171717");
    expect(colors["list.focusBackground"]).toBe("#F1F3F5");
    expect(colors["list.focusForeground"]).toBe("#171717");

    // Verified CSS property rules do not use bright red
    const rules = definedThemeData.rules;
    const cssPropertyRule = rules.find((r: any) => r.token === "property.css");
    expect(cssPropertyRule?.foreground).toBe("0969DA");
    expect(cssPropertyRule?.foreground).not.toBe("FF0000");

    // Verified CSS data provider registered for Tailwind v4
    expect(mockMonaco.languages.css.cssDefaults.setOptions).toHaveBeenCalled();
    expect(cssOptions.data?.dataProviders?.tailwindV4).toBeDefined();
    expect(cssOptions.data.dataProviders.tailwindV4.atDirectives.map((d: any) => d.name)).toContain("@theme");
    expect(cssOptions.data.dataProviders.tailwindV4.atDirectives.map((d: any) => d.name)).toContain("@source");
    expect(cssOptions.data.dataProviders.tailwindV4.atDirectives.map((d: any) => d.name)).toContain("@utility");
  });

  it("configures high-contrast light theme tokens for IntelliSense to prevent white-on-light-gray regression", () => {
    let definedThemeData: any = null;

    const mockMonaco: any = {
      editor: {
        defineTheme: vi.fn((_name: string, data: any) => {
          definedThemeData = data;
        }),
        setTheme: vi.fn(),
        setModelMarkers: vi.fn()
      }
    };

    setupPlaygroundMonaco(mockMonaco);

    const colors = definedThemeData.colors;

    // Selected row must have dark text (#171717), not white or undefined
    expect(colors["editorSuggestWidget.selectedForeground"]).toBe("#171717");
    expect(colors["editorSuggestWidget.selectedForeground"]).not.toBe("#FFFFFF");

    // Selected row background should be #F1F3F5
    expect(colors["editorSuggestWidget.selectedBackground"]).toBe("#F1F3F5");

    // Match highlight must not use oversaturated #EF3028
    expect(colors["editorSuggestWidget.highlightForeground"]).toBe("#CF222E");
    expect(colors["editorSuggestWidget.highlightForeground"]).not.toBe("#EF3028");
    expect(colors["editorSuggestWidget.focusHighlightForeground"]).toBe("#CF222E");
  });
});

