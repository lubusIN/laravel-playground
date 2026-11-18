import type * as MonacoType from "monaco-editor";
import { emmetHTML, emmetCSS, emmetJSX } from "emmet-monaco-es";

export const PLAYGROUND_THEME_NAME = "laravel-playground-light";

export const HTML_VOID_ELEMENTS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "menuitem",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);

export const TAILWIND_V4_DIRECTIVES = [
  "@theme",
  "@source",
  "@utility",
  "@variant",
  "@custom-variant",
  "@plugin",
  "@apply",
  "@config"
] as const;

export function isTailwindV4Directive(name: string): boolean {
  const normalized = name.startsWith("@") ? name : `@${name}`;
  return (TAILWIND_V4_DIRECTIVES as readonly string[]).includes(normalized);
}

/**
 * Filter out false diagnostic markers on recognized Tailwind CSS v4 directives
 * while preserving genuine syntax errors and other CSS diagnostics.
 */
export function filterTailwindCssMarkers(model: any, markers: any[]): any[] {
  if (!markers || markers.length === 0) return markers;

  return markers.filter((marker) => {
    const msg = (marker.message || "").toLowerCase();

    // Check if diagnostic is an "unknown at-rule" or unrecognized directive
    const isUnknownAtRule =
      msg.includes("unknown at rule") ||
      msg.includes("unknown at-rule") ||
      msg.includes("at-rule unknown") ||
      msg.includes("at-rule or selector expected");

    if (isUnknownAtRule) {
      for (const dir of TAILWIND_V4_DIRECTIVES) {
        if (msg.includes(dir.toLowerCase()) || msg.includes(dir.slice(1).toLowerCase())) {
          return false; // Suppress false unknown at-rule
        }
      }
    }

    // Check line content around the marker in the model
    if (model && typeof model.getLineContent === "function") {
      const lineContent = model.getLineContent(marker.startLineNumber) || "";
      const trimmed = lineContent.trim();

      // Check for Tailwind v4 @import 'tailwindcss' or @import "tailwindcss"
      if (/^@import\s+['"]tailwindcss(?:\/[^'"]*)?['"]\s*;?/.test(trimmed)) {
        if (
          isUnknownAtRule ||
          msg.includes("import") ||
          msg.includes("cannot find") ||
          msg.includes("stylesheet") ||
          msg.includes("load in parallel")
        ) {
          return false;
        }
      }

      // Check for other Tailwind v4 directives on this line
      for (const dir of TAILWIND_V4_DIRECTIVES) {
        if (trimmed.startsWith(dir)) {
          if (
            isUnknownAtRule ||
            msg.includes(dir.slice(1)) ||
            msg.includes("unknown")
          ) {
            return false;
          }
        }
      }
    }

    // Preserve all other diagnostics
    return true;
  });
}

/**
 * Configure Monaco with Laravel Playground light theme, typography settings,
 * CSS language service support for Tailwind CSS v4, and marker filtering.
 */
const markersFilteredInstances = new WeakSet<object>();

export function setupPlaygroundMonaco(monaco: typeof MonacoType | any) {
  if (!monaco?.editor) return;

  // 1. Define refined light theme (balanced saturation, no neon red CSS properties)
  try {
    monaco.editor.defineTheme(PLAYGROUND_THEME_NAME, {
      base: "vs",
      inherit: true,
      rules: [
        // Comments: refined muted slate (#6E7781)
        { token: "comment", foreground: "6E7781", fontStyle: "italic" },
        { token: "comment.php", foreground: "6E7781", fontStyle: "italic" },
        { token: "comment.css", foreground: "6E7781", fontStyle: "italic" },
        { token: "comment.js", foreground: "6E7781", fontStyle: "italic" },

        // Keywords: distinct red-crimson (#CF222E)
        { token: "keyword", foreground: "CF222E" },
        { token: "keyword.php", foreground: "CF222E" },
        { token: "keyword.js", foreground: "CF222E" },
        { token: "keyword.blade", foreground: "CF222E" },

        // CSS properties & attributes: calm slate-blue (#0969DA) instead of neon red (#FF0000)
        { token: "attribute.name.css", foreground: "0969DA" },
        { token: "property.css", foreground: "0969DA" },
        { token: "attribute.value.css", foreground: "0A3069" },
        { token: "attribute.value.unit.css", foreground: "0550AE" },
        { token: "attribute.value.number.css", foreground: "0550AE" },
        { token: "keyword.css", foreground: "0550AE" },
        { token: "tag.css", foreground: "116329" },
        { token: "string.css", foreground: "0A3069" },

        // HTML / Blade attributes: elegant emerald-slate (#116329) instead of neon red
        { token: "attribute.name", foreground: "116329" },
        { token: "attribute.name.html", foreground: "116329" },
        { token: "tag", foreground: "0550AE" },
        { token: "tag.html", foreground: "0550AE" },

        // Strings: deep readable navy (#0A3069)
        { token: "string", foreground: "0A3069" },
        { token: "string.php", foreground: "0A3069" },
        { token: "string.js", foreground: "0A3069" },

        // Functions: royal purple (#8250DF)
        { token: "entity.name.function", foreground: "8250DF" },
        { token: "support.function", foreground: "8250DF" },
        { token: "identifier.function", foreground: "8250DF" },

        // Variables: amber-brown (#953800)
        { token: "variable", foreground: "953800" },
        { token: "variable.parameter", foreground: "953800" },
        { token: "variable.predefined", foreground: "0550AE" },

        // Numbers & constants: deep blue (#0550AE)
        { token: "number", foreground: "0550AE" },
        { token: "constant", foreground: "0550AE" },

        // Delimiters
        { token: "delimiter", foreground: "24292F" }
      ],
      colors: {
        "editor.background": "#FFFFFF",
        "editor.foreground": "#171717",
        "editorLineNumber.foreground": "#9299A3",
        "editorLineNumber.activeForeground": "#171717",
        "editor.lineHighlightBackground": "#F8F9FA",
        "editor.lineHighlightBorder": "#00000000",
        "editorGutter.background": "#FFFFFF",
        "editorHoverWidget.background": "#FFFFFF",
        "editorHoverWidget.border": "#E5E7EB",
        "editorHoverWidget.foreground": "#171717",
        "editorHoverWidget.statusBarBackground": "#F9FAFB",
        "editorCursor.foreground": "#171717",
        "editor.selectionBackground": "#E3EBF6",
        "editor.inactiveSelectionBackground": "#F0F4F8",
        "editorIndentGuide.background": "#E5E7EB",
        "editorIndentGuide.activeBackground": "#D1D5DB",
        "editorWidget.background": "#FFFFFF",
        "editorWidget.border": "#E5E7EB",
        "editorSuggestWidget.background": "#FFFFFF",
        "editorSuggestWidget.border": "#E5E7EB",
        "editorSuggestWidget.foreground": "#171717",
        "editorSuggestWidget.selectedBackground": "#F1F3F5",
        "editorSuggestWidget.selectedForeground": "#171717",
        "editorSuggestWidget.selectedIconForeground": "#171717",
        "editorSuggestWidget.highlightForeground": "#CF222E",
        "editorSuggestWidget.focusHighlightForeground": "#CF222E",
        "editorSuggestWidgetStatus.foreground": "#6B6B6B",
        "quickInputList.focusBackground": "#F1F3F5",
        "quickInputList.focusForeground": "#171717",
        "quickInputList.focusIconForeground": "#171717",
        "list.hoverBackground": "#F8F9FA",
        "list.hoverForeground": "#171717",
        "list.activeSelectionBackground": "#F1F3F5",
        "list.activeSelectionForeground": "#171717",
        "list.focusBackground": "#F1F3F5",
        "list.focusForeground": "#171717",
        "list.highlightForeground": "#CF222E",
        "list.focusHighlightForeground": "#CF222E"
      }
    });

    // Activate the theme
    monaco.editor.setTheme(PLAYGROUND_THEME_NAME);
  } catch {}

  // 2. Configure CSS / SCSS / LESS language services with Tailwind CSS v4 data provider
  if (monaco.languages?.css?.cssDefaults) {
    try {
      const existingOptions = monaco.languages.css.cssDefaults.options || {};
      monaco.languages.css.cssDefaults.setOptions({
        ...existingOptions,
        validate: true,
        lint: {
          ...(existingOptions.lint || {}),
          unknownAtRules: "ignore"
        },
        data: {
          useDefaultDataProvider: true,
          dataProviders: {
            tailwindV4: {
              version: 1.1,
              atDirectives: [
                {
                  name: "@theme",
                  description: "Tailwind CSS v4 theme configuration block for custom tokens, colors, fonts, and breakpoints."
                },
                {
                  name: "@source",
                  description: "Tailwind CSS v4 directive specifying source paths to scan for utility classes."
                },
                {
                  name: "@utility",
                  description: "Tailwind CSS v4 directive to define custom utility classes."
                },
                {
                  name: "@variant",
                  description: "Tailwind CSS v4 directive to define custom variants."
                },
                {
                  name: "@custom-variant",
                  description: "Tailwind CSS v4 directive to define custom media or attribute variants."
                },
                {
                  name: "@plugin",
                  description: "Tailwind CSS v4 directive to register a plugin."
                },
                {
                  name: "@apply",
                  description: "Inline any existing utility classes into your own custom CSS."
                },
                {
                  name: "@config",
                  description: "Tailwind CSS v4 directive to specify a legacy config file."
                }
              ]
            }
          }
        }
      });
      monaco.languages.css.cssDefaults.setModeConfiguration?.({
        completionItems: true,
        hovers: true,
        documentSymbols: true,
        definitions: true,
        references: true,
        documentHighlights: true,
        rename: true,
        colors: true,
        foldingRanges: true,
        diagnostics: true,
        selectionRanges: true,
        documentFormattingEdits: true,
        documentRangeFormattingEdits: true
      });
    } catch {}
  }

  for (const cssVariant of [monaco.languages?.css?.scssDefaults, monaco.languages?.css?.lessDefaults]) {
    if (!cssVariant) continue;
    try {
      const existing = cssVariant.options || {};
      cssVariant.setOptions?.({
        ...existing,
        validate: true,
        data: {
          ...(existing.data || {}),
          useDefaultDataProvider: true
        }
      });
    } catch {}
  }

  // 3. Configure built-in HTML language service (supports HTML5 tags, attributes, doctype, and Blade markup)
  if (monaco.languages?.html?.htmlDefaults) {
    try {
      const existingHtmlOpts = monaco.languages.html.htmlDefaults.options || {};
      monaco.languages.html.htmlDefaults.setOptions?.({
        ...existingHtmlOpts,
        suggest: {
          ...(existingHtmlOpts.suggest || {}),
          html5: true
        },
        data: {
          ...(existingHtmlOpts.data || {}),
          useDefaultDataProvider: true
        }
      });
      monaco.languages.html.htmlDefaults.setModeConfiguration?.({
        completionItems: true,
        hovers: true,
        documentSymbols: true,
        links: true,
        documentHighlights: true,
        rename: true,
        colors: true,
        foldingRanges: true,
        selectionRanges: true,
        diagnostics: true,
        documentFormattingEdits: true,
        documentRangeFormattingEdits: true
      });
    } catch {}
  }

  // 4. Configure built-in JavaScript and TypeScript language services
  const tsNamespace = monaco.languages?.typescript;
  if (tsNamespace) {
    const sharedCompilerOptions = {
      target: tsNamespace.ScriptTarget?.ESNext ?? 99,
      module: tsNamespace.ModuleKind?.ESNext ?? 99,
      moduleResolution: tsNamespace.ModuleResolutionKind?.NodeJs ?? 2,
      allowNonTsExtensions: true,
      allowJs: true,
      jsx: tsNamespace.JsxEmit?.ReactJSX ?? 4,
      esModuleInterop: true,
      allowSyntheticDefaultImports: true
    };

    for (const langDefaults of [tsNamespace.javascriptDefaults, tsNamespace.typescriptDefaults]) {
      if (!langDefaults) continue;
      try {
        langDefaults.setCompilerOptions?.({
          ...(langDefaults.getCompilerOptions?.() || {}),
          ...sharedCompilerOptions
        });
        langDefaults.setDiagnosticsOptions?.({
          noSemanticValidation: false,
          noSyntaxValidation: false
        });
        langDefaults.setEagerModelSync?.(true);
      } catch {}
    }
  }

  // 5. Configure built-in JSON language service
  if (monaco.languages?.json?.jsonDefaults) {
    try {
      monaco.languages.json.jsonDefaults.setDiagnosticsOptions?.({
        validate: true,
        allowComments: true,
        trailingCommas: "ignore"
      });
    } catch {}
  }

  // 6. Filter out Tailwind CSS false diagnostics without mutating frozen ESM module namespaces
  if (monaco && typeof monaco === "object" && !markersFilteredInstances.has(monaco)) {
    markersFilteredInstances.add(monaco);
    if (
      typeof monaco.editor?.onDidChangeMarkers === "function" &&
      typeof monaco.editor?.getModelMarkers === "function"
    ) {
      let filtering = false;
      monaco.editor.onDidChangeMarkers((uris: any[]) => {
        if (filtering) return;
        filtering = true;
        try {
          for (const uri of uris) {
            const model = monaco.editor.getModel?.(uri);
            if (!model) continue;
            const cssMarkers = monaco.editor.getModelMarkers({ owner: "css", resource: uri });
            if (!cssMarkers?.length) continue;
            const filtered = filterTailwindCssMarkers(model, cssMarkers);
            if (filtered.length !== cssMarkers.length) {
              monaco.editor.setModelMarkers(model, "css", filtered);
            }
          }
        } finally {
          filtering = false;
        }
      });
    } else if (
      monaco.editor &&
      Object.isExtensible(monaco.editor) &&
      typeof monaco.editor.setModelMarkers === "function"
    ) {
      try {
        const origSetModelMarkers = monaco.editor.setModelMarkers.bind(monaco.editor);
        monaco.editor.setModelMarkers = (model: any, owner: string, markers: any[]) => {
          if (owner === "css" && model) {
            markers = filterTailwindCssMarkers(model, markers);
          }
          return origSetModelMarkers(model, owner, markers);
        };
      } catch {}
    }
  }
}

/**
 * Enable Emmet abbreviation expansion via `emmet-monaco-es` across HTML,
 * Blade (`html`), PHP markup, CSS/SCSS/LESS, and JS/TS/JSX/TSX.
 */
const emmetInstalledInstances = new WeakSet<object>();

export function installEmmetMonaco(monaco: typeof MonacoType | any): () => void {
  if (!monaco?.languages || typeof monaco !== "object") return () => {};
  if (emmetInstalledInstances.has(monaco)) return () => {};
  emmetInstalledInstances.add(monaco);

  const disposers: Array<() => void> = [];
  try {
    disposers.push(emmetHTML(monaco, ["html", "php"]));
    disposers.push(emmetCSS(monaco, ["css", "scss", "less"]));
    disposers.push(emmetJSX(monaco, ["javascript", "typescript"]));
  } catch (err) {
    console.warn("Failed to initialize Emmet for Monaco:", err);
  }

  return () => {
    for (const dispose of disposers) {
      try {
        dispose?.();
      } catch {}
    }
    emmetInstalledInstances.delete(monaco);
  };
}

/**
 * Determine if typing `>` just completed an opening HTML or Blade component tag
 * and return the matching closing tag (`</tagName>`), or null if none should be inserted.
 */
export function computeHtmlAutoCloseTag(textBeforeCursor: string, textAfterCursor: string): string | null {
  if (!textBeforeCursor || !textBeforeCursor.endsWith(">")) {
    return null;
  }

  // Ignore PHP/JS arrow operators (->, =>), self-closing (/>), comments (-->), and PHP close tags (?>)
  if (
    textBeforeCursor.endsWith("->") ||
    textBeforeCursor.endsWith("=>") ||
    textBeforeCursor.endsWith("/>") ||
    textBeforeCursor.endsWith("-->") ||
    textBeforeCursor.endsWith("?>")
  ) {
    return null;
  }

  // Scan backwards for matching unquoted '<'
  let quoteChar: string | null = null;
  let ltIndex = -1;
  const searchStart = Math.max(0, textBeforeCursor.length - 1000);
  for (let i = textBeforeCursor.length - 2; i >= searchStart; i--) {
    const ch = textBeforeCursor[i];
    if (quoteChar) {
      if (ch === quoteChar && textBeforeCursor[i - 1] !== "\\") {
        quoteChar = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      continue;
    }
    if (ch === ">") {
      // Encountered a previous tag boundary before finding an open '<'
      return null;
    }
    if (ch === "<") {
      ltIndex = i;
      break;
    }
  }

  if (ltIndex === -1 || quoteChar !== null) {
    return null;
  }

  const inner = textBeforeCursor.slice(ltIndex + 1, textBeforeCursor.length - 1);
  if (!inner || inner.startsWith("/") || inner.startsWith("!") || inner.startsWith("?") || inner.startsWith("%")) {
    return null;
  }

  const tagMatch = /^([a-zA-Z][a-zA-Z0-9:.-]*)(?:[\s/]|$)/.exec(inner);
  if (!tagMatch) {
    return null;
  }

  const tagName = tagMatch[1];
  if (HTML_VOID_ELEMENTS.has(tagName.toLowerCase())) {
    return null;
  }

  // Do not insert duplicate closing tag if one already follows the cursor
  const escapedTag = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`^\\s*</${escapedTag}\\s*>`, "i").test(textAfterCursor)) {
    return null;
  }

  return `</${tagName}>`;
}

/**
 * Automatically insert closing tags when typing `>` in HTML and Blade templates,
 * placing the cursor between the opening and closing tags.
 */
export function installHtmlAutoClosingTags(
  editor: MonacoType.editor.IStandaloneCodeEditor | any,
  monaco: typeof MonacoType | any
): () => void {
  if (!editor?.onDidChangeModelContent || !monaco?.Selection || !monaco?.Range) {
    return () => {};
  }

  let isApplyingAutoClose = false;

  const disposable = editor.onDidChangeModelContent((event: any) => {
    if (isApplyingAutoClose || event?.isUndoing || event?.isRedoing) {
      return;
    }
    if (!event?.changes || event.changes.length !== 1) {
      return;
    }
    const change = event.changes[0];
    if (change.text !== ">") {
      return;
    }

    const model = editor.getModel?.();
    if (!model) return;
    const langId = model.getLanguageId?.();
    if (langId !== "html") {
      return;
    }

    const afterLine = change.range?.startLineNumber ?? editor.getPosition?.()?.lineNumber;
    const afterColumn = change.range
      ? change.range.startColumn + change.text.length
      : editor.getPosition?.()?.column;
    if (!afterLine || !afterColumn) return;

    const lineStart = Math.max(1, afterLine - 10);
    const textBefore = model.getValueInRange(
      new monaco.Range(lineStart, 1, afterLine, afterColumn)
    );
    const lineCount = model.getLineCount?.() ?? afterLine;
    const lineEnd = Math.min(lineCount, afterLine + 2);
    const maxCol = model.getLineMaxColumn?.(lineEnd) ?? afterColumn + 100;
    const textAfter = model.getValueInRange(
      new monaco.Range(afterLine, afterColumn, lineEnd, maxCol)
    );

    const closingTag = computeHtmlAutoCloseTag(textBefore, textAfter);
    if (!closingTag) return;

    isApplyingAutoClose = true;
    try {
      const insertRange = new monaco.Range(afterLine, afterColumn, afterLine, afterColumn);
      const cursorSelection = new monaco.Selection(afterLine, afterColumn, afterLine, afterColumn);
      editor.executeEdits("html-auto-close-tag", [{ range: insertRange, text: closingTag }], [cursorSelection]);
    } finally {
      isApplyingAutoClose = false;
    }
  });

  return () => {
    try {
      disposable?.dispose?.();
    } catch {}
  };
}

/**
 * Map a workspace file path to its Monaco Editor language identifier.
 */
export function languageForPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".blade.php") || lower.endsWith(".html") || lower.endsWith(".htm")) return "html";
  if (lower.endsWith(".php")) return "php";
  if (lower.endsWith(".json") || lower.endsWith(".jsonc")) return "json";
  if (lower.endsWith(".ts") || lower.endsWith(".tsx") || lower.endsWith(".mts") || lower.endsWith(".cts")) {
    return "typescript";
  }
  if (lower.endsWith(".js") || lower.endsWith(".jsx") || lower.endsWith(".mjs") || lower.endsWith(".cjs")) {
    return "javascript";
  }
  if (lower.endsWith(".css")) return "css";
  if (lower.endsWith(".scss")) return "scss";
  if (lower.endsWith(".less")) return "less";
  if (lower.endsWith(".xml") || lower.endsWith(".svg")) return "xml";
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) return "markdown";
  if (lower.endsWith(".yml") || lower.endsWith(".yaml")) return "yaml";
  return "plaintext";
}

