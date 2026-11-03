import type * as MonacoType from "monaco-editor";

export const PLAYGROUND_THEME_NAME = "laravel-playground-light";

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

  // 2. Configure CSS language service with Tailwind CSS v4 data provider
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
    } catch {}
  }

  // 3. Intercept setModelMarkers to filter out Tailwind false diagnostics
  const key = "__lp_markers_filtered__";
  if (!(monaco as any)[key]) {
    (monaco as any)[key] = true;
    const origSetModelMarkers = monaco.editor.setModelMarkers.bind(monaco.editor);
    monaco.editor.setModelMarkers = (model: any, owner: string, markers: any[]) => {
      if (owner === "css" && model) {
        markers = filterTailwindCssMarkers(model, markers);
      }
      return origSetModelMarkers(model, owner, markers);
    };
  }
}

