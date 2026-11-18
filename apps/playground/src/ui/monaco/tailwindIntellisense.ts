import { tailwindClasses, tailwindVariants } from "virtual:tailwind-intellisense";

type Monaco = any;

function lower(s: string) {
  return s.toLowerCase();
}

const CLASSES = tailwindClasses ?? [];
const CLASSES_LOWER = CLASSES.map(lower);
const VARIANTS = (tailwindVariants ?? []).filter(Boolean);
const VARIANTS_LOWER = VARIANTS.map(lower);

function modelPrefix(model: any, position: any, maxChars = 400): string {
  try {
    const line = String(model.getLineContent(position.lineNumber) ?? "");
    const end = Math.max(0, position.column - 1);
    return line.slice(Math.max(0, end - maxChars), end);
  } catch {
    return "";
  }
}

function wordRange(monaco: Monaco, model: any, position: any, tokenLen: number) {
  const end = position.column;
  const start = Math.max(1, end - tokenLen);
  return new monaco.Range(position.lineNumber, start, position.lineNumber, end);
}

function isInClassString(prefix: string): { token: string; tokenLen: number } | null {
  // Cheap heuristic that works well for Blade/HTML/JSX:
  // detect class="...<cursor>" or className="...<cursor>" on the same line.
  const patterns = [
    // class="..."
    /(className|class)\s*=\s*(['"`])([^'"`]*?)$/,
    // className={'...'} / className={`...`}
    /(className|class)\s*=\s*\{\s*(['"`])([^'"`]*?)$/,
    // Vue-ish :class="'...'" / :class="`...`"
    /:class\s*=\s*(['"`])([^'"`]*?)$/
  ];

  let inside = "";
  for (const re of patterns) {
    const m = re.exec(prefix);
    if (!m) continue;
    inside = (m[m.length - 1] ?? "") as string;
    break;
  }
  if (!inside) return null;
  const parts = inside.split(/\s+/);
  const token = parts[parts.length - 1] ?? "";
  return { token, tokenLen: token.length };
}

function isInApply(prefix: string): { token: string; tokenLen: number } | null {
  // @apply foo bar <cursor>
  const m = /@apply\s+([^;}]*)$/.exec(prefix);
  if (!m) return null;
  const inside = (m[1] ?? "").replace(/\s+/g, " ");
  const parts = inside.split(" ").filter(Boolean);
  const token = parts[parts.length - 1] ?? "";
  return { token, tokenLen: token.length };
}

function findMatches(prefix: string, listLower: string[], list: string[], limit: number) {
  const q = lower(prefix);
  if (!q) return list.slice(0, limit);
  const out: string[] = [];
  for (let i = 0; i < listLower.length; i++) {
    if (listLower[i]!.startsWith(q)) out.push(list[i]!);
    if (out.length >= limit) return out;
  }
  // Fallback: substring match if no prefix hits.
  for (let i = 0; i < listLower.length && out.length < limit; i++) {
    if (listLower[i]!.includes(q)) out.push(list[i]!);
  }
  return out;
}

function buildSuggestions(monaco: Monaco, range: any, token: string) {
  const K = monaco.languages.CompletionItemKind;
  const limit = 60;

  const parts = token.split(":");
  const base = parts.length > 1 ? parts.slice(0, -1).join(":") : "";
  const last = parts[parts.length - 1] ?? "";
  const basePrefix = base ? base + ":" : "";

  const utilMatches = findMatches(last, CLASSES_LOWER, CLASSES, limit).map((c) => ({
    label: basePrefix + c,
    kind: K.Value,
    insertText: basePrefix + c,
    range
  }));

  const variantMatches = findMatches(last, VARIANTS_LOWER, VARIANTS, 30).map((v) => ({
    label: basePrefix + v + ":",
    kind: K.Keyword,
    insertText: basePrefix + v + ":",
    range,
    detail: "Tailwind variant"
  }));

  // If user typed nothing (fresh token), prefer variants first (like VSCode does).
  const combined = last ? [...variantMatches, ...utilMatches] : [...variantMatches, ...utilMatches];
  return combined.slice(0, 80);
}

const tailwindInstalledInstances = new WeakSet<object>();

export function installTailwindMonacoProviders(monaco: Monaco) {
  if (!monaco || typeof monaco !== "object" || tailwindInstalledInstances.has(monaco)) return () => {};
  tailwindInstalledInstances.add(monaco);

  const disposables: any[] = [];

  const register = (lang: string, mode: "class" | "apply") => {
    disposables.push(
      monaco.languages.registerCompletionItemProvider(lang, {
        triggerCharacters: ["-", ":", "[", "/", " "],
        provideCompletionItems(model: any, position: any) {
          const prefix = modelPrefix(model, position, 500);
          const ctx = mode === "apply" ? isInApply(prefix) : isInClassString(prefix);
          if (!ctx) return { suggestions: [] };
          const range = wordRange(monaco, model, position, ctx.tokenLen);
          return { suggestions: buildSuggestions(monaco, range, ctx.token) };
        }
      })
    );
  };

  // Blade files are language "html" in our editor.
  register("html", "class");
  register("typescript", "class");
  register("javascript", "class");
  register("css", "apply");

  return () => {
    for (const d of disposables) {
      try {
        d?.dispose?.();
      } catch {
        // ignore
      }
    }
    tailwindInstalledInstances.delete(monaco);
  };
}
