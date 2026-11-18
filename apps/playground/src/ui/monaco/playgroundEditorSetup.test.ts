import { describe, it, expect, vi } from "vitest";
import {
  PLAYGROUND_THEME_NAME,
  TAILWIND_V4_DIRECTIVES,
  isTailwindV4Directive,
  filterTailwindCssMarkers,
  setupPlaygroundMonaco,
  installEmmetMonaco,
  computeHtmlAutoCloseTag,
  installHtmlAutoClosingTags,
  languageForPath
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

  it("enables built-in HTML, CSS/SCSS/LESS, JavaScript/TypeScript, and JSON language services", () => {
    const htmlSetOptions = vi.fn();
    const htmlSetModeConfig = vi.fn();
    const cssSetOptions = vi.fn();
    const scssSetOptions = vi.fn();
    const lessSetOptions = vi.fn();
    const jsSetCompiler = vi.fn();
    const jsSetDiag = vi.fn();
    const jsSetEager = vi.fn();
    const tsSetCompiler = vi.fn();
    const tsSetDiag = vi.fn();
    const tsSetEager = vi.fn();
    const jsonSetDiag = vi.fn();

    const mockMonaco: any = {
      editor: {
        defineTheme: vi.fn(),
        setTheme: vi.fn(),
        setModelMarkers: vi.fn()
      },
      languages: {
        html: {
          htmlDefaults: {
            options: {},
            setOptions: htmlSetOptions,
            setModeConfiguration: htmlSetModeConfig
          }
        },
        css: {
          cssDefaults: { options: {}, setOptions: cssSetOptions, setModeConfiguration: vi.fn() },
          scssDefaults: { options: {}, setOptions: scssSetOptions },
          lessDefaults: { options: {}, setOptions: lessSetOptions }
        },
        typescript: {
          ScriptTarget: { ESNext: 99 },
          ModuleKind: { ESNext: 99 },
          ModuleResolutionKind: { NodeJs: 2 },
          JsxEmit: { ReactJSX: 4 },
          javascriptDefaults: {
            getCompilerOptions: () => ({}),
            setCompilerOptions: jsSetCompiler,
            setDiagnosticsOptions: jsSetDiag,
            setEagerModelSync: jsSetEager
          },
          typescriptDefaults: {
            getCompilerOptions: () => ({}),
            setCompilerOptions: tsSetCompiler,
            setDiagnosticsOptions: tsSetDiag,
            setEagerModelSync: tsSetEager
          }
        },
        json: {
          jsonDefaults: {
            setDiagnosticsOptions: jsonSetDiag
          }
        }
      }
    };

    setupPlaygroundMonaco(mockMonaco);

    expect(htmlSetOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        suggest: expect.objectContaining({ html5: true }),
        data: expect.objectContaining({ useDefaultDataProvider: true })
      })
    );
    expect(htmlSetModeConfig).toHaveBeenCalledWith(
      expect.objectContaining({ completionItems: true, hovers: true, diagnostics: true })
    );
    expect(cssSetOptions).toHaveBeenCalled();
    expect(scssSetOptions).toHaveBeenCalledWith(expect.objectContaining({ validate: true }));
    expect(lessSetOptions).toHaveBeenCalledWith(expect.objectContaining({ validate: true }));

    expect(jsSetCompiler).toHaveBeenCalledWith(expect.objectContaining({ allowJs: true, jsx: 4 }));
    expect(tsSetCompiler).toHaveBeenCalledWith(expect.objectContaining({ allowJs: true, target: 99 }));
    expect(jsSetDiag).toHaveBeenCalledWith({ noSemanticValidation: false, noSyntaxValidation: false });
    expect(tsSetDiag).toHaveBeenCalledWith({ noSemanticValidation: false, noSyntaxValidation: false });
    expect(jsSetEager).toHaveBeenCalledWith(true);
    expect(tsSetEager).toHaveBeenCalledWith(true);

    expect(jsonSetDiag).toHaveBeenCalledWith(
      expect.objectContaining({ validate: true, allowComments: true, trailingCommas: "ignore" })
    );
  });

  it("installs emmet-monaco-es across HTML, PHP/Blade, CSS/SCSS/LESS, and JS/TS and expands abbreviations", () => {
    const providers: Record<string, any> = {};
    const disposeFns: Array<ReturnType<typeof vi.fn>> = [];

    class MockRange {
      constructor(
        public startLineNumber: number,
        public startColumn: number,
        public endLineNumber: number,
        public endColumn: number
      ) {}
    }

    const mockMonaco: any = {
      Range: MockRange,
      languages: {
        CompletionItemKind: { Property: 9 },
        CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
        registerCompletionItemProvider: vi.fn((lang: string, provider: any) => {
          providers[lang] = provider;
          const dispose = vi.fn();
          disposeFns.push(dispose);
          return { dispose };
        })
      }
    };

    const cleanup = installEmmetMonaco(mockMonaco);

    expect(Object.keys(providers)).toEqual(
      expect.arrayContaining(["html", "php", "css", "scss", "less", "javascript", "typescript"])
    );

    const makeHtmlModel = (lineText: string, tokens: Array<{ offset: number; type: string; language: string }>) => ({
      getLineContent: () => lineText,
      tokenization: {
        _tokens: {
          _defaultBackgroundTokenizer: {
            _tokenizerWithStateStore: {
              getStartState: () => ({ clone: () => ({}) }),
              tokenizationSupport: {
                tokenize: () => ({ tokens })
              }
            }
          }
        }
      }
    });

    // Expanding `!` yields HTML5 DOCTYPE + document skeleton
    const doctypeModel = makeHtmlModel("!", [{ offset: 0, type: "", language: "html" }]);
    const doctypeCompletion = providers.html.provideCompletionItems(doctypeModel, { lineNumber: 1, column: 2 });
    expect(doctypeCompletion?.suggestions?.[0]?.insertText).toContain("<!DOCTYPE html>");

    // Expanding `div.card>p` yields nested HTML elements
    const abbrModel = makeHtmlModel("div.card>p", [{ offset: 0, type: "", language: "html" }]);
    const abbrCompletion = providers.html.provideCompletionItems(abbrModel, { lineNumber: 1, column: 11 });
    expect(abbrCompletion?.suggestions?.[0]?.insertText).toContain('<div class="card">');
    expect(abbrCompletion?.suggestions?.[0]?.insertText).toContain("<p>");

    // Inside attribute values (`class="..."`), Emmet stays silent so Tailwind IntelliSense is unobstructed
    const attrModel = makeHtmlModel('<div class="flex">', [
      { offset: 0, type: "delimiter.html", language: "html" },
      { offset: 1, type: "tag.html", language: "html" },
      { offset: 4, type: "", language: "html" },
      { offset: 5, type: "attribute.name.html", language: "html" },
      { offset: 10, type: "delimiter.html", language: "html" },
      { offset: 11, type: "attribute.value.html", language: "html" }
    ]);
    const attrCompletion = providers.html.provideCompletionItems(attrModel, { lineNumber: 1, column: 17 });
    expect(attrCompletion).toBeUndefined();

    cleanup();
    expect(disposeFns.length).toBeGreaterThanOrEqual(7);
    for (const d of disposeFns) {
      expect(d).toHaveBeenCalledTimes(1);
    }
  });

  it("computes automatic closing tags for HTML and Blade components while skipping void/special syntax", () => {
    expect(computeHtmlAutoCloseTag("<div>", "")).toBe("</div>");
    expect(computeHtmlAutoCloseTag('<div class="p-4">', "")).toBe("</div>");
    expect(computeHtmlAutoCloseTag('<x-ui.button type="submit">', "")).toBe("</x-ui.button>");
    expect(computeHtmlAutoCloseTag('<div data-expr="a > b">', "")).toBe("</div>");

    // Void elements, self-closing, PHP arrows, comments, DOCTYPE, and already-closed tags must be skipped
    expect(computeHtmlAutoCloseTag("<br>", "")).toBeNull();
    expect(computeHtmlAutoCloseTag('<img src="a.png">', "")).toBeNull();
    expect(computeHtmlAutoCloseTag('<input type="text">', "")).toBeNull();
    expect(computeHtmlAutoCloseTag("<x-badge />", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("$user->", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("['key' =>", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("<!-- comment -->", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("<!DOCTYPE html>", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("<?= $x ?>", "")).toBeNull();
    expect(computeHtmlAutoCloseTag("<div>", "</div>")).toBeNull();
  });

  it("installs editor auto-closing tag handler on '>' and preserves cursor position", () => {
    let listener: ((event: any) => void) | null = null;
    const executeEdits = vi.fn();

    class MockRange {
      constructor(
        public startLineNumber: number,
        public startColumn: number,
        public endLineNumber: number,
        public endColumn: number
      ) {}
    }

    class MockSelection {
      constructor(
        public selectionStartLineNumber: number,
        public selectionStartColumn: number,
        public positionLineNumber: number,
        public positionColumn: number
      ) {}
    }

    const mockModel = {
      getLanguageId: () => "html",
      getLineCount: () => 1,
      getLineMaxColumn: () => 10,
      getValueInRange: (r: MockRange) => {
        if (r.startColumn === 1 && r.endColumn === 10) return "<section>";
        return "";
      }
    };

    const mockEditor: any = {
      getModel: () => mockModel,
      getPosition: () => ({ lineNumber: 1, column: 10 }),
      executeEdits,
      onDidChangeModelContent: (cb: (event: any) => void) => {
        listener = cb;
        return { dispose: vi.fn() };
      }
    };

    const mockMonaco: any = { Range: MockRange, Selection: MockSelection };
    const dispose = installHtmlAutoClosingTags(mockEditor, mockMonaco);

    listener!({
      changes: [{ text: ">", range: { startLineNumber: 1, startColumn: 9, endLineNumber: 1, endColumn: 9 } }]
    });

    expect(executeEdits).toHaveBeenCalledTimes(1);
    const [, edits, selections] = executeEdits.mock.calls[0];
    expect(edits[0].text).toBe("</section>");
    expect(edits[0].range.startColumn).toBe(10);
    expect(selections[0].positionColumn).toBe(10);

    dispose();
  });

  it("maps web, PHP, Blade, stylesheet, and config extensions to Monaco language ids", () => {
    expect(languageForPath("resources/views/welcome.blade.php")).toBe("html");
    expect(languageForPath("public/index.html")).toBe("html");
    expect(languageForPath("app/Models/User.php")).toBe("php");
    expect(languageForPath("resources/js/app.js")).toBe("javascript");
    expect(languageForPath("resources/js/app.jsx")).toBe("javascript");
    expect(languageForPath("resources/js/app.ts")).toBe("typescript");
    expect(languageForPath("resources/js/app.tsx")).toBe("typescript");
    expect(languageForPath("resources/css/app.css")).toBe("css");
    expect(languageForPath("resources/css/app.scss")).toBe("scss");
    expect(languageForPath("resources/css/app.less")).toBe("less");
    expect(languageForPath("composer.json")).toBe("json");
    expect(languageForPath("public/logo.svg")).toBe("xml");
    expect(languageForPath("README.md")).toBe("markdown");
    expect(languageForPath("docker-compose.yml")).toBe("yaml");
    expect(languageForPath(".env")).toBe("plaintext");
  });
});

