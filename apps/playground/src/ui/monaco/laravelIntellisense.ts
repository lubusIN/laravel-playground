type Monaco = any;

export type LaravelIndex = {
  views: string[];
  routeNames: string[];
  envKeys: string[];
  configKeys: string[];
  classes: string[];
};

function uniqueSorted(items: string[]): string[] {
  return Array.from(new Set(items.filter(Boolean))).sort((a, b) => a.localeCompare(b));
}

function linePrefix(model: any, position: any): string {
  try {
    const line = model.getLineContent(position.lineNumber) ?? "";
    return line.slice(0, Math.max(0, position.column - 1));
  } catch {
    return "";
  }
}

function isBladeModel(model: any): boolean {
  const path = String(model?.uri?.path ?? "");
  return path.endsWith(".blade.php");
}

function inSingleOrDoubleQuotedString(prefix: string): boolean {
  // Very cheap heuristic: odd number of quotes means "we're inside".
  const single = (prefix.match(/'/g) ?? []).length;
  const dbl = (prefix.match(/"/g) ?? []).length;
  return single % 2 === 1 || dbl % 2 === 1;
}

function wordRange(monaco: Monaco, model: any, position: any) {
  const w = model.getWordUntilPosition(position);
  return new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn);
}

function bladeDirectiveRange(monaco: Monaco, model: any, position: any) {
  const w = model.getWordUntilPosition(position);
  let startColumn = w.startColumn;
  try {
    const line = model.getLineContent(position.lineNumber) ?? "";
    if (startColumn > 1 && line.charAt(startColumn - 2) === "@") {
      startColumn -= 1;
    }
  } catch {}
  return new monaco.Range(position.lineNumber, startColumn, position.lineNumber, w.endColumn);
}

function makeItems(monaco: Monaco, range: any, items: Array<{ label: string; insert?: string; detail?: string; kind?: any; snippet?: boolean }>) {
  return items.map((it) => ({
    label: it.label,
    kind: it.kind ?? monaco.languages.CompletionItemKind.Function,
    insertText: it.insert ?? it.label,
    insertTextRules: it.snippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
    detail: it.detail,
    range
  }));
}

function phpStaticSuggestions(monaco: Monaco, range: any) {
  const K = monaco.languages.CompletionItemKind;
  return makeItems(monaco, range, [
    { label: "echo", insert: "echo ${1:$var};", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    { label: "print", insert: "print ${1:$var};", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    { label: "return", insert: "return ${1};", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    { label: "throw", insert: "throw new \\Exception('${1:message}');", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    { label: "isset", insert: "isset(${1:$var})", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    { label: "empty", insert: "empty(${1:$var})", detail: "PHP keyword", kind: K.Keyword, snippet: true },
    {
      label: "if",
      insert: "if (${1:condition}) {\n    ${2}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "if/else",
      insert: "if (${1:condition}) {\n    ${2}\n} else {\n    ${3}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "foreach",
      insert: "foreach (${1:$items} as ${2:$item}) {\n    ${3}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "for",
      insert: "for (${1:$i = 0}; ${2:$i < $n}; ${3:$i++}) {\n    ${4}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "while",
      insert: "while (${1:condition}) {\n    ${2}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "switch",
      insert: "switch (${1:$value}) {\n    case ${2}:\n        ${3}\n        break;\n    default:\n        ${4}\n        break;\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "match",
      insert: "$result = match (${1:$value}) {\n    ${2} => ${3},\n    default => ${4},\n};",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    {
      label: "try/catch",
      insert: "try {\n    ${1}\n} catch (\\Throwable $e) {\n    ${2}\n}",
      detail: "PHP snippet",
      kind: K.Snippet,
      snippet: true
    },
    { label: "$this", insert: "$this", detail: "PHP", kind: K.Variable },
    { label: "$request", insert: "$request", detail: "Common variable", kind: K.Variable },
    { label: "$user", insert: "$user", detail: "Common variable", kind: K.Variable },
    { label: "$id", insert: "$id", detail: "Common variable", kind: K.Variable },
    { label: "dd()", insert: "dd(${1:$var});", detail: "Laravel helper", kind: K.Function, snippet: true },
    { label: "dump()", insert: "dump(${1:$var});", detail: "Laravel helper", kind: K.Function, snippet: true },
    { label: "logger()", insert: "logger(${1});", detail: "Laravel helper", kind: K.Function, snippet: true },
    { label: "request()", insert: "request(${1});", detail: "Laravel helper", kind: K.Function, snippet: true },
    { label: "auth()", insert: "auth()", detail: "Laravel helper", kind: K.Function },
    { label: "now()", insert: "now()", detail: "Laravel helper", kind: K.Function },
    { label: "route()", insert: "route('${1:name}'${2});", detail: "Generate URL to named route", kind: K.Function, snippet: true },
    { label: "view()", insert: "view('${1:view}'${2});", detail: "Render a Blade view", kind: K.Function, snippet: true },
    { label: "config()", insert: "config('${1:key}'${2});", detail: "Read config value", kind: K.Function, snippet: true },
    { label: "env()", insert: "env('${1:KEY}'${2});", detail: "Read env value", kind: K.Function, snippet: true }
  ]);
}

function routesFileSuggestions(monaco: Monaco, range: any) {
  const K = monaco.languages.CompletionItemKind;
  return makeItems(monaco, range, [
    {
      label: "Route::get()",
      insert: "Route::get('${1:/}', function () {\n    return view('${2:welcome}');\n});",
      detail: "Route definition",
      kind: K.Snippet,
      snippet: true
    },
    { label: "Route::post()", insert: "Route::post('${1:/}', ${2});", detail: "Route definition", kind: K.Function, snippet: true },
    { label: "Route::put()", insert: "Route::put('${1:/}', ${2});", detail: "Route definition", kind: K.Function, snippet: true },
    { label: "Route::patch()", insert: "Route::patch('${1:/}', ${2});", detail: "Route definition", kind: K.Function, snippet: true },
    { label: "Route::delete()", insert: "Route::delete('${1:/}', ${2});", detail: "Route definition", kind: K.Function, snippet: true },
    { label: "->name()", insert: "->name('${1:name}')", detail: "Name the route", kind: K.Method, snippet: true },
    { label: "->middleware()", insert: "->middleware('${1:auth}')", detail: "Attach middleware", kind: K.Method, snippet: true },
    { label: "Route::middleware()", insert: "Route::middleware(['${1:auth}'])->group(function () {\n    ${2}\n});", kind: K.Snippet, snippet: true }
  ]);
}

function bladeStaticSuggestions(monaco: Monaco, range: any) {
  const K = monaco.languages.CompletionItemKind;
  return makeItems(monaco, range, [
    { label: "{{ }}", insert: "{{ ${1} }}", detail: "Echo escaped", kind: K.Snippet, snippet: true },
    { label: "{!! !!}", insert: "{!! ${1} !!}", detail: "Echo unescaped", kind: K.Snippet, snippet: true },
    { label: "{{-- --}}", insert: "{{-- ${1} --}}", detail: "Blade comment", kind: K.Snippet, snippet: true },
    { label: "@if", insert: "@if (${1})\n    ${2}\n@endif", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@elseif", insert: "@elseif (${1})\n    ${2}", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@else", insert: "@else\n    ${1}", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@unless", insert: "@unless (${1})\n    ${2}\n@endunless", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@isset", insert: "@isset (${1})\n    ${2}\n@endisset", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@empty", insert: "@empty (${1})\n    ${2}\n@endempty", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@switch", insert: "@switch (${1})\n    @case(${2})\n        ${3}\n        @break\n    @default\n        ${4}\n@endswitch", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@foreach", insert: "@foreach (${1} as ${2})\n    ${3}\n@endforeach", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@forelse", insert: "@forelse (${1} as ${2})\n    ${3}\n@empty\n    ${4}\n@endforelse", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@for", insert: "@for (${1:$i = 0}; ${2:$i < 10}; ${3:$i++})\n    ${4}\n@endfor", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@while", insert: "@while (${1})\n    ${2}\n@endwhile", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@auth", insert: "@auth\n    ${1}\n@endauth", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@guest", insert: "@guest\n    ${1}\n@endguest", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@env", insert: "@env('${1:local}')\n    ${2}\n@endenv", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@production", insert: "@production\n    ${1}\n@endproduction", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@can", insert: "@can('${1:ability}')\n    ${2}\n@endcan", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@cannot", insert: "@cannot('${1:ability}')\n    ${2}\n@endcannot", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@error", insert: "@error('${1:field}')\n    ${2}\n@enderror", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@session", insert: "@session('${1:status}')\n    ${2}\n@endsession", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@csrf", insert: "@csrf", detail: "Blade directive", kind: K.Keyword },
    { label: "@method", insert: "@method('${1:PUT}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@vite", insert: "@vite(['resources/css/app.css', 'resources/js/app.js'])", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@extends", insert: "@extends('${1:layouts.app}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@section", insert: "@section('${1:content}')\n    ${2}\n@endsection", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@yield", insert: "@yield('${1:content}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@include", insert: "@include('${1:view}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@includeIf", insert: "@includeIf('${1:view}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@includeWhen", insert: "@includeWhen(${1:boolean}, '${2:view}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@each", insert: "@each('${1:view}', ${2:items}, '${3:item}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@push", insert: "@push('${1:scripts}')\n    ${2}\n@endpush", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@prepend", insert: "@prepend('${1:scripts}')\n    ${2}\n@endprepend", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@stack", insert: "@stack('${1:scripts}')", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@once", insert: "@once\n    ${1}\n@endonce", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@props", insert: "@props(['${1:prop}'])", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@aware", insert: "@aware(['${1:prop}'])", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@php", insert: "@php\n    ${1}\n@endphp", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@verbatim", insert: "@verbatim\n    ${1}\n@endverbatim", detail: "Blade directive", kind: K.Snippet, snippet: true },
    { label: "@class", insert: "@class(['${1}' => ${2:true}])", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@style", insert: "@style(['${1}' => ${2:true}])", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@checked", insert: "@checked(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@selected", insert: "@selected(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@disabled", insert: "@disabled(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@readonly", insert: "@readonly(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@required", insert: "@required(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@json", insert: "@json(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@dd", insert: "@dd(${1})", detail: "Blade directive", kind: K.Function, snippet: true },
    { label: "@dump", insert: "@dump(${1})", detail: "Blade directive", kind: K.Function, snippet: true }
  ]);
}

const laravelInstalledInstances = new WeakSet<object>();

export function installLaravelMonacoProviders(monaco: Monaco, getIndex: () => LaravelIndex) {
  if (!monaco || typeof monaco !== "object" || laravelInstalledInstances.has(monaco)) return () => {};
  laravelInstalledInstances.add(monaco);

  const disposables: any[] = [];

  disposables.push(
    monaco.languages.registerCompletionItemProvider("php", {
      provideCompletionItems(model: any, position: any) {
        const range = wordRange(monaco, model, position);
        const path = String(model?.uri?.path ?? "");
        const prefix = linePrefix(model, position);
        const idx = getIndex();

        const items: any[] = [];

        // Context: routes files.
        if (path.endsWith("/routes/web.php") || path.endsWith("/routes/api.php")) {
          items.push(...routesFileSuggestions(monaco, range));
        }

        // Context: view('...')
        if (prefix.includes("view(") && inSingleOrDoubleQuotedString(prefix)) {
          const viewItems = uniqueSorted(idx.views).slice(0, 200).map((v) => ({
            label: v,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: v,
            detail: "Blade view"
          }));
          items.push(...makeItems(monaco, range, viewItems));
        }

        // Context: route('...')
        if (prefix.includes("route(") && inSingleOrDoubleQuotedString(prefix)) {
          const routeItems = uniqueSorted(idx.routeNames).slice(0, 200).map((r) => ({
            label: r,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: r,
            detail: "Named route"
          }));
          items.push(...makeItems(monaco, range, routeItems));
        }

        // Context: config('...')
        if (prefix.includes("config(") && inSingleOrDoubleQuotedString(prefix)) {
          const configItems = uniqueSorted(idx.configKeys).slice(0, 300).map((c) => ({
            label: c,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: c,
            detail: "Config key"
          }));
          items.push(...makeItems(monaco, range, configItems));
        }

        // Context: env('...')
        if (prefix.includes("env(") && inSingleOrDoubleQuotedString(prefix)) {
          const envItems = uniqueSorted(idx.envKeys).slice(0, 200).map((k) => ({
            label: k,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: k,
            detail: "Env key"
          }));
          items.push(...makeItems(monaco, range, envItems));
        }

        // Context: "use Foo\Bar" imports.
        if (/^\s*use\s+[\w\\]*$/i.test(prefix)) {
          const classItems = uniqueSorted(idx.classes).slice(0, 300).map((c) => ({
            label: c,
            kind: monaco.languages.CompletionItemKind.Class,
            insert: c,
            detail: "Workspace class"
          }));
          items.push(...makeItems(monaco, range, classItems));
        }

        // Always include base helpers.
        items.push(...phpStaticSuggestions(monaco, range));

        return { suggestions: items };
      }
    })
  );

  disposables.push(
    monaco.languages.registerCompletionItemProvider("html", {
      triggerCharacters: ["@", "'", '"'],
      provideCompletionItems(model: any, position: any) {
        if (!isBladeModel(model)) return { suggestions: [] };
        const range = wordRange(monaco, model, position);
        const prefix = linePrefix(model, position);
        const idx = getIndex();
        const items: any[] = [];

        // Blade directives (replace the leading '@' so completions don't double it into '@@if').
        if (/(?:^|[\s>])@[a-zA-Z]*$/.test(prefix)) {
          const directiveRange = bladeDirectiveRange(monaco, model, position);
          items.push(...bladeStaticSuggestions(monaco, directiveRange));
        } else if (prefix.endsWith("{{") || prefix.endsWith("{!!")) {
          const braceLen = prefix.endsWith("{!!") ? 3 : 2;
          const braceRange = new monaco.Range(
            position.lineNumber,
            Math.max(1, position.column - braceLen),
            position.lineNumber,
            position.column
          );
          items.push(...bladeStaticSuggestions(monaco, braceRange));
        }

        // @include/@extends/@component('...')
        if (/(?:@include|@extends|@component)\s*\(/.test(prefix) && inSingleOrDoubleQuotedString(prefix)) {
          const viewItems = uniqueSorted(idx.views).slice(0, 200).map((v) => ({
            label: v,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: v,
            detail: "Blade view"
          }));
          items.push(...makeItems(monaco, range, viewItems));
        }

        // route('...') inside Blade.
        if (prefix.includes("route(") && inSingleOrDoubleQuotedString(prefix)) {
          const routeItems = uniqueSorted(idx.routeNames).slice(0, 200).map((r) => ({
            label: r,
            kind: monaco.languages.CompletionItemKind.Value,
            insert: r,
            detail: "Named route"
          }));
          items.push(...makeItems(monaco, range, routeItems));
        }

        return { suggestions: items };
      }
    })
  );

  return () => {
    for (const d of disposables) {
      try {
        d?.dispose?.();
      } catch {
        // ignore
      }
    }
    laravelInstalledInstances.delete(monaco);
  };
}
