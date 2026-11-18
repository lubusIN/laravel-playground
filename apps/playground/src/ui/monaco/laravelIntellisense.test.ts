import { describe, it, expect, vi } from "vitest";
import { installLaravelMonacoProviders, type LaravelIndex } from "./laravelIntellisense";

function createMockMonaco() {
  const registered: Record<string, any[]> = {};

  class MockRange {
    constructor(
      public startLineNumber: number,
      public startColumn: number,
      public endLineNumber: number,
      public endColumn: number
    ) {}
  }

  return {
    registered,
    monaco: {
      Range: MockRange,
      languages: {
        CompletionItemKind: {
          Function: 1,
          Field: 4,
          Value: 12,
          Keyword: 13,
          Snippet: 26,
          File: 16
        },
        CompletionItemInsertTextRule: {
          InsertAsSnippet: 4
        },
        registerCompletionItemProvider: vi.fn((lang: string, provider: any) => {
          registered[lang] = registered[lang] ?? [];
          registered[lang].push(provider);
          return { dispose: vi.fn() };
        })
      }
    }
  };
}

function createMockModel(path: string, lines: string[]) {
  return {
    uri: { path, toString: () => `lp:${path}` },
    getLineContent: (lineNumber: number) => lines[lineNumber - 1] ?? "",
    getWordUntilPosition: (position: { lineNumber: number; column: number }) => {
      const line = lines[position.lineNumber - 1] ?? "";
      const before = line.slice(0, position.column - 1);
      const match = /[a-zA-Z0-9_.-]+$/.exec(before);
      const word = match ? match[0] : "";
      return {
        word,
        startColumn: position.column - word.length,
        endColumn: position.column
      };
    }
  };
}

const sampleIndex: LaravelIndex = {
  views: ["welcome", "layouts.app", "components.button"],
  routeNames: ["home", "posts.index"],
  envKeys: ["APP_NAME"],
  configKeys: ["app.name"],
  classes: ["App\\Models\\User"]
};

describe("Laravel Blade IntelliSense", () => {
  it("replaces the leading @ when completing Blade directives so @if does not become @@if", () => {
    const { monaco, registered } = createMockMonaco();
    const dispose = installLaravelMonacoProviders(monaco, () => sampleIndex);

    const htmlProviders = registered.html ?? [];
    expect(htmlProviders.length).toBeGreaterThan(0);
    expect(htmlProviders[0].triggerCharacters).toContain("@");

    const model = createMockModel("/workspace/resources/views/welcome.blade.php", ["    @if"]);
    const result = htmlProviders[0].provideCompletionItems(model, { lineNumber: 1, column: 8 });
    const ifItem = result.suggestions.find((s: any) => s.label === "@if");

    expect(ifItem).toBeDefined();
    // '@if' starts at column 5, '@if' ends at column 8 -> replaces '@if' cleanly
    expect(ifItem.range.startColumn).toBe(5);
    expect(ifItem.range.endColumn).toBe(8);

    const labels = result.suggestions.map((s: any) => s.label);
    expect(labels).toContain("@forelse");
    expect(labels).toContain("@switch");
    expect(labels).toContain("@error");
    expect(labels).toContain("@props");
    expect(labels).toContain("@csrf");

    dispose();
  });

  it("replaces typed {{ braces when offering Blade echo snippet", () => {
    const { monaco, registered } = createMockMonaco();
    const dispose = installLaravelMonacoProviders(monaco, () => sampleIndex);
    const provider = registered.html[0];

    const model = createMockModel("/workspace/resources/views/welcome.blade.php", ["  {{"]);
    const result = provider.provideCompletionItems(model, { lineNumber: 1, column: 5 });
    const echoItem = result.suggestions.find((s: any) => s.label === "{{ }}");

    expect(echoItem).toBeDefined();
    expect(echoItem.range.startColumn).toBe(3);
    expect(echoItem.range.endColumn).toBe(5);

    dispose();
  });

  it("does not emit Blade directives inside plain HTML files", () => {
    const { monaco, registered } = createMockMonaco();
    const dispose = installLaravelMonacoProviders(monaco, () => sampleIndex);
    const provider = registered.html[0];

    const model = createMockModel("/workspace/public/index.html", ["@if"]);
    const result = provider.provideCompletionItems(model, { lineNumber: 1, column: 4 });
    expect(result.suggestions).toEqual([]);

    dispose();
  });

  it("provides Blade view and route name completions inside quoted helpers", () => {
    const { monaco, registered } = createMockMonaco();
    const dispose = installLaravelMonacoProviders(monaco, () => sampleIndex);
    const provider = registered.html[0];

    const routeModel = createMockModel("/workspace/resources/views/welcome.blade.php", ['{{ route("']);
    const routeResult = provider.provideCompletionItems(routeModel, { lineNumber: 1, column: 11 });
    expect(routeResult.suggestions.map((s: any) => s.label)).toContain("posts.index");

    const viewModel = createMockModel("/workspace/resources/views/welcome.blade.php", ["@include('"]);
    const viewResult = provider.provideCompletionItems(viewModel, { lineNumber: 1, column: 11 });
    expect(viewResult.suggestions.map((s: any) => s.label)).toContain("layouts.app");

    dispose();
  });
});

