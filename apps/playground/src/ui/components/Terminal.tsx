import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ArtisanResult, PlaygroundApi, TerminalPromptEvent } from "../../php/client";
import { onTerminalPrompt } from "../../php/client";
import { fetchArtisanPageCommands, type ArtisanPageCommand } from "../artisanPage";
import { nodeRuntime, ProjectSyncService } from "../../node";

export type Suggestion = {
  value: string;
  display?: string;
  hint?: string;
};

function stripAnsi(str: string): string {
  return str.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, "");
}

/**
 * Shell-aware tokenizer that preserves quoted strings (both single and double quotes)
 */
export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let inDouble = false;
  let inSingle = false;

  for (let i = 0; i < input.length; i++) {
    const char = input[i];

    if (char === '"' && !inSingle) {
      inDouble = !inDouble;
      continue;
    } else if (char === "'" && !inDouble) {
      inSingle = !inSingle;
      continue;
    } else if (/\s/.test(char) && !inDouble && !inSingle) {
      if (current.length > 0) {
        tokens.push(current);
        current = "";
      }
    } else {
      current += char;
    }
  }

  if (current.length > 0) {
    tokens.push(current);
  }

  return tokens;
}

export function bestSuggestions(
  input: string,
  commands: ArtisanPageCommand[] | null,
  npmScripts: string[] = []
): Suggestion[] {
  const trimmed = input.trimStart();
  if (!trimmed) {
    return [];
  }

  const lower = trimmed.toLowerCase();

  // 1. Handle npm commands
  if (lower.startsWith("npm")) {
    if (lower === "npm run" || lower.startsWith("npm run ")) {
      const scriptQuery = lower.slice("npm run".length).trimStart();
      const matching = npmScripts.filter((s) => s.toLowerCase().startsWith(scriptQuery));
      return matching.slice(0, 5).map((s) => ({
        display: s,
        value: `npm run ${s}`,
        hint: `Script from package.json`
      }));
    }

    const standardNpmCmds: Suggestion[] = [
      { display: "npm install", value: "npm install", hint: "Install project dependencies" },
      { display: "npm run build", value: "npm run build", hint: "Build production assets with Vite" },
      { display: "npm run dev", value: "npm run dev", hint: "Start Vite development server" },
      { display: "npm ci", value: "npm ci", hint: "Install locked dependencies" },
      { display: "npm --version", value: "npm --version", hint: "Show installed npm version" },
      { display: "npm ls vite", value: "npm ls vite", hint: "List installed Vite package" }
    ];

    if (lower === "npm" || lower === "npm ") {
      return standardNpmCmds.slice(0, 5);
    }

    return standardNpmCmds
      .filter((c) => c.value.toLowerCase().startsWith(lower) || c.value.toLowerCase().includes(lower))
      .slice(0, 5);
  }

  // 2. Handle Node.js commands
  if (lower.startsWith("node")) {
    const nodeCmds: Suggestion[] = [
      { display: "node --version", value: "node --version", hint: "Show installed Node.js version" },
      { display: "node -v", value: "node -v", hint: "Show installed Node.js version" },
      { display: "node -e", value: 'node -e "console.log(\'Hello\')"', hint: "Evaluate inline script" }
    ];
    if (lower === "node" || lower === "node ") {
      return nodeCmds.slice(0, 5);
    }
    return nodeCmds.filter((c) => c.value.toLowerCase().startsWith(lower)).slice(0, 5);
  }

  // 3. Handle PHP and Artisan commands
  const isPhpArtisan = lower.startsWith("php artisan");
  const isBareArtisan = lower.startsWith("artisan");

  if (isPhpArtisan || isBareArtisan) {
    const prefix = isPhpArtisan ? "php artisan" : "artisan";
    const remainder = lower.slice(prefix.length).trimStart();

    // Default top Artisan commands if user only typed "php artisan" or "artisan"
    if (!remainder) {
      const topDefaults = ["migrate", "route:list", "about", "db:seed", "migrate:status"];
      return topDefaults.map((d) => {
        const found = commands?.find((c) => c.name === d);
        return {
          display: d,
          value: `${prefix} ${d}`,
          hint: found?.description ?? "Artisan command"
        };
      });
    }

    // Check for option suggestions (e.g. `php artisan migrate --s`)
    const parts = remainder.split(/\s+/);
    if (parts.length > 1 && parts[parts.length - 1].startsWith("-") && commands) {
      const cmdName = parts[0];
      const flagQuery = parts[parts.length - 1].replace(/^--?/, "");
      const exactCmd = commands.find((c) => c.name === cmdName);
      if (exactCmd && exactCmd.options?.length) {
        return exactCmd.options
          .filter((o) => o.name.toLowerCase().includes(flagQuery))
          .slice(0, 5)
          .map((o) => {
            const optFlag = o.name.startsWith("-") ? o.name : `--${o.name}`;
            return {
              display: optFlag,
              value: `${prefix} ${parts.slice(0, -1).join(" ")} ${optFlag}`,
              hint: o.description
            };
          });
      }
    }

    // Command name query
    if (commands && commands.length) {
      const query = parts[0] ?? "";
      const startsWithMatches: Suggestion[] = [];
      const containsMatches: Suggestion[] = [];

      for (const c of commands) {
        const nameLower = c.name.toLowerCase();
        if (nameLower.startsWith(query)) {
          startsWithMatches.push({
            display: c.name,
            value: `${prefix} ${c.name}`,
            hint: c.description ?? c.synopsis ?? c.signature
          });
        } else if (nameLower.includes(query)) {
          containsMatches.push({
            display: c.name,
            value: `${prefix} ${c.name}`,
            hint: c.description ?? c.synopsis ?? c.signature
          });
        }
        if (startsWithMatches.length >= 5) break;
      }

      return [...startsWithMatches, ...containsMatches].slice(0, 5);
    }

    return [];
  }

  // Handle generic `php` command suggestions
  if (lower.startsWith("php")) {
    const phpCmds: Suggestion[] = [
      { display: "php -v", value: "php -v", hint: "Show PHP version" },
      { display: "php artisan", value: "php artisan ", hint: "Run Laravel Artisan command" },
      { display: "php -r", value: 'php -r "echo \'Hello\';"', hint: "Run PHP code snippet" },
      { display: "php -m", value: "php -m", hint: "Show loaded PHP extensions" },
      { display: "php --info", value: "php --info", hint: "Show PHP configuration" }
    ];

    if (lower === "php" || lower === "php ") {
      return phpCmds.slice(0, 5);
    }

    return phpCmds
      .filter((c) => c.value.toLowerCase().startsWith(lower) || c.value.toLowerCase().includes(lower))
      .slice(0, 5);
  }

  // Bare Artisan command (e.g. typing `route:` or `mig`)
  if (lower.length >= 2 && commands && commands.length) {
    const startsWithMatches: Suggestion[] = [];
    const containsMatches: Suggestion[] = [];

    for (const c of commands) {
      const nameLower = c.name.toLowerCase();
      if (nameLower.startsWith(lower)) {
        startsWithMatches.push({
          display: c.name,
          value: `php artisan ${c.name}`,
          hint: c.description ?? c.synopsis ?? c.signature
        });
      } else if (nameLower.includes(lower)) {
        containsMatches.push({
          display: c.name,
          value: `php artisan ${c.name}`,
          hint: c.description ?? c.synopsis ?? c.signature
        });
      }
      if (startsWithMatches.length >= 5) break;
    }

    return [...startsWithMatches, ...containsMatches].slice(0, 5);
  }

  return [];
}

export function Terminal({
  api,
  onAfterRun,
  onClose,
  hideHeader = false,
  initialCommand
}: {
  api: PlaygroundApi;
  onAfterRun: () => void;
  onClose?: () => void;
  hideHeader?: boolean;
  initialCommand?: string;
}) {
  const [lines, setLines] = useState<string[]>(["Ready."]);
  const [input, setInput] = useState(initialCommand ?? "");
  const [busy, setBusy] = useState(false);
  const [activePrompt, setActivePrompt] = useState<TerminalPromptEvent | null>(null);
  const [commands, setCommands] = useState<ArtisanPageCommand[] | null>(null);
  const [npmScripts, setNpmScripts] = useState<string[]>(["build", "dev"]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [navigatedSuggestions, setNavigatedSuggestions] = useState(false);

  const outputRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const suggestionsRef = useRef<HTMLDivElement | null>(null);
  const shownStdoutLengthRef = useRef(0);

  // Command history across all runtimes
  const historyRef = useRef<string[]>([]);
  const historyIndexRef = useRef<number>(-1);
  const draftInputRef = useRef<string>("");

  const suggestions = useMemo(
    () => (commands && !activePrompt ? bestSuggestions(input, commands, npmScripts) : []),
    [commands, input, activePrompt, npmScripts]
  );

  // Sync initialCommand updates without unmounting
  useEffect(() => {
    if (initialCommand !== undefined) {
      setInput(initialCommand);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [initialCommand]);

  // Load package.json scripts for npm autocomplete
  useEffect(() => {
    let isMounted = true;
    api
      .readText("/workspace/package.json")
      .then((raw) => {
        if (!isMounted) return;
        try {
          const pkg = JSON.parse(raw);
          if (pkg && pkg.scripts && typeof pkg.scripts === "object") {
            setNpmScripts(Object.keys(pkg.scripts));
          }
        } catch {
          // ignore
        }
      })
      .catch(() => {});
    return () => {
      isMounted = false;
    };
  }, [api]);

  // Load Artisan commands documentation for autocomplete
  useEffect(() => {
    const t = setTimeout(() => {
      fetchArtisanPageCommands("12.x")
        .then((cmds) => setCommands(cmds))
        .catch((e) => setLines((prev) => [...prev, `[autocomplete] ${String(e)}`]));
    }, 200);
    return () => clearTimeout(t);
  }, []);

  // Update suggestions visibility when input changes
  useEffect(() => {
    if (input.trim().length > 0 && suggestions.length > 0) {
      setShowSuggestions(true);
      setSelectedIndex(0);
      setNavigatedSuggestions(false);
    } else {
      setShowSuggestions(false);
      setNavigatedSuggestions(false);
    }
  }, [input, suggestions.length]);

  // Smart auto-scroll during output execution
  useEffect(() => {
    if (!outputRef.current) return;
    const el = outputRef.current;
    const isNearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
    if (isNearBottom || busy) {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    }
  }, [lines, busy]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Listen for interactive prompt events from PHP runtime
  useEffect(() => {
    const handlePrompt = (prompt: TerminalPromptEvent) => {
      if (prompt.bufferedOutput) {
        shownStdoutLengthRef.current += prompt.bufferedOutput.length;
        const newLines = prompt.bufferedOutput
          .split("\n")
          .map((s) => s.replace(/\r/g, ""))
          .filter((s, i, arr) => !(i === arr.length - 1 && s === ""));
        if (newLines.length) {
          setLines((prev) => [...prev, ...newLines]);
        }
      }

      if (prompt.error) {
        setLines((prev) => [...prev, `[error] ${prompt.error}`]);
      }

      const promptLines: string[] = [];
      if (prompt.label) {
        promptLines.push(prompt.label);
      }
      if (prompt.options) {
        if (Array.isArray(prompt.options)) {
          prompt.options.forEach((opt, idx) => {
            promptLines.push(`  [${idx}] ${opt}`);
          });
        } else if (typeof prompt.options === "object") {
          Object.entries(prompt.options).forEach(([val, label]) => {
            promptLines.push(`  [${val}] ${label}`);
          });
        }
      }
      if (prompt.hint) {
        promptLines.push(`  (${prompt.hint})`);
      }
      if (prompt.default !== null && prompt.default !== undefined && prompt.default !== "") {
        promptLines.push(`  (default: ${prompt.default})`);
      }

      if (promptLines.length) {
        setLines((prev) => [...prev, ...promptLines]);
      }

      setActivePrompt(prompt);
      setInput("");
      setShowSuggestions(false);
      setTimeout(() => inputRef.current?.focus(), 10);
    };

    const cleanup = onTerminalPrompt(handlePrompt);
    return () => {
      if (typeof cleanup === "function") cleanup();
    };
  }, []);

  useEffect(() => {
    const handleNodeOutput = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail && typeof detail.chunk === "string") {
        const cleaned = stripAnsi(detail.chunk).trimEnd();
        if (cleaned) {
          setLines((prev) => [...prev, cleaned]);
        }
      }
    };
    window.addEventListener("lp:node-output", handleNodeOutput);
    return () => window.removeEventListener("lp:node-output", handleNodeOutput);
  }, []);

  async function runArtisanCmd(args: string[], rawCommandLine: string) {
    setBusy(true);
    setActivePrompt(null);
    shownStdoutLengthRef.current = 0;
    try {
      setLines((prev) => [...prev, `$ ${rawCommandLine}`]);
      const result: ArtisanResult = await api.runArtisan(args);

      const remainingStdout = result.stdout.slice(shownStdoutLengthRef.current);
      if (remainingStdout.trim()) {
        setLines((prev) => [...prev, remainingStdout.trimEnd()]);
      }
      if (result.stderr.trim()) {
        setLines((prev) => [...prev, result.stderr.trimEnd()]);
      }
      setLines((prev) => [...prev, `[exit ${result.exitCode}]`]);

      try {
        window.dispatchEvent(
          new CustomEvent("lp:artisan-ran", { detail: { args, exitCode: result.exitCode } })
        );
      } catch {
        // ignore
      }
      onAfterRun();
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
      setActivePrompt(null);
    }
  }

  async function runPhpCmd(args: string[], rawCommandLine: string) {
    setBusy(true);
    setActivePrompt(null);
    shownStdoutLengthRef.current = 0;
    try {
      setLines((prev) => [...prev, `$ ${rawCommandLine}`]);
      let result: ArtisanResult;

      if (typeof api.runPhp === "function") {
        result = await api.runPhp(args);
      } else {
        // Fallback if worker thread has not refreshed yet
        if (args.length === 0 || args[0] === "-v" || args[0] === "--version") {
          result = {
            exitCode: 0,
            stdout: "PHP 8.3 (cli) (built: WebAssembly)\n",
            stderr: ""
          };
        } else if (args[0] === "-r") {
          const codeSnippet = args.slice(1).join(" ");
          result = await api.runArtisan(["tinker", "--execute", codeSnippet]);
        } else {
          result = {
            exitCode: 1,
            stdout: "",
            stderr: `php: command '${args.join(" ")}' not supported\n`
          };
        }
      }

      if (result.stdout.trim()) {
        setLines((prev) => [...prev, result.stdout.trimEnd()]);
      }
      if (result.stderr.trim()) {
        setLines((prev) => [...prev, result.stderr.trimEnd()]);
      }
      setLines((prev) => [...prev, `[exit ${result.exitCode}]`]);
      onAfterRun();
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
    }
  }

  async function runNode(cmd: string, args: string[], rawCommandLine: string) {
    setBusy(true);
    setActivePrompt(null);
    try {
      setLines((prev) => [...prev, `$ ${rawCommandLine}`]);

      const isBuild =
        (cmd === "npm" || cmd === "pnpm" || cmd === "yarn") && args[0] === "run" && args[1] === "build";
      const isInstall =
        (cmd === "npm" || cmd === "pnpm" || cmd === "yarn") &&
        (args[0] === "install" ||
          args[0] === "i" ||
          args[0] === "ci" ||
          args[0] === "add" ||
          args[0] === "remove" ||
          args[0] === "update");

      const syncService = new ProjectSyncService(api, nodeRuntime);

      if (isBuild || isInstall || cmd === "npx") {
        setLines((prev) => [...prev, "[node] Syncing project files to Node runtime..."]);
        await syncService.syncToNode();
      }

      let buffer = "";
      const handleChunk = (chunk: string) => {
        const cleaned = stripAnsi(chunk);
        buffer += cleaned;
        const parts = buffer.split("\n");
        if (parts.length > 1) {
          const completed = parts.slice(0, -1);
          buffer = parts[parts.length - 1] ?? "";
          setLines((prev) => [...prev, ...completed]);
        }
      };

      const result = await nodeRuntime.spawn(cmd, args, {
        cwd: "/project",
        onOutput: handleChunk
      });

      if (buffer.trim()) {
        setLines((prev) => [...prev, buffer]);
        buffer = "";
      }

      setLines((prev) => [...prev, `[exit ${result.exitCode}]`]);

      if (isBuild && result.exitCode === 0) {
        setLines((prev) => [...prev, "[node] Validating and syncing build artifacts to Laravel..."]);
        const syncRes = await syncService.syncFromNode();
        setLines((prev) => [
          ...prev,
          `[node] Assets synchronized (${syncRes.copiedAssets.length} asset files). Refreshing preview...`
        ]);
        onAfterRun();
      } else if (isInstall && result.exitCode === 0) {
        const syncRes = await syncService.syncFromNode();
        if (syncRes.packageJsonUpdated || syncRes.packageLockUpdated) {
          setLines((prev) => [...prev, "[node] Synchronized package files to workspace."]);
        }
      }
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
    }
  }

  async function submitPromptAnswer() {
    if (!activePrompt) return;
    const currentPrompt = activePrompt;
    let answer = input.trim();
    if (!answer && currentPrompt.default !== null && currentPrompt.default !== undefined) {
      answer = String(currentPrompt.default);
    }

    if (Array.isArray(currentPrompt.options) && /^\d+$/.test(answer)) {
      const idx = parseInt(answer, 10);
      if (currentPrompt.options[idx] !== undefined) {
        answer = currentPrompt.options[idx];
      }
    }

    if (currentPrompt.hidden) {
      setLines((prev) => [...prev, `> ********`]);
    } else {
      setLines((prev) => [...prev, `> ${answer}`]);
    }

    setInput("");
    setActivePrompt(null);

    try {
      await api.submitTerminalInput(currentPrompt.id, answer);
    } catch (err) {
      setLines((prev) => [...prev, `[error submitting input] ${String(err)}`]);
    }
  }

  async function cancelPrompt() {
    if (!activePrompt) return;
    const id = activePrompt.id;
    setActivePrompt(null);
    setInput("");
    setLines((prev) => [...prev, `^C [cancelled]`]);
    try {
      await api.cancelTerminalInput(id);
    } catch {
      // ignore
    }
  }

  // Centralized command dispatcher
  async function executeCommand(cmdOverride?: string) {
    const raw = (cmdOverride ?? input).trim();
    if (!raw) return;

    setInput("");
    setShowSuggestions(false);
    setNavigatedSuggestions(false);

    // Save to history across all command types
    if (!historyRef.current.length || historyRef.current[historyRef.current.length - 1] !== raw) {
      historyRef.current.push(raw);
    }
    historyIndexRef.current = -1;
    draftInputRef.current = "";

    // 1. Built-in shell commands
    if (raw === "clear") {
      setLines(["Ready."]);
      return;
    }
    if (raw === "help") {
      setLines((prev) => [
        ...prev,
        "$ help",
        "Supported commands:",
        "  php -v / php -r \"<code>\" / php -m",
        "  php artisan <command> [args...]",
        "  artisan <command> [args...]",
        "  node <args...> (e.g. `node --version`, `node -e \"...\"`)",
        "  npm <args...> (e.g. `npm install`, `npm run build`, `npm ls vite`)",
        "  npx <command> [args...]",
        "  clear",
        "",
        "Tip: Interactive prompts (make:filament-user, etc.) are fully supported."
      ]);
      return;
    }

    const tokens = tokenize(raw);
    if (!tokens.length) return;
    const head = tokens[0];

    // 2. Composer CLI check: helpful error message
    if (head === "composer") {
      setLines((prev) => [
        ...prev,
        `$ ${raw}`,
        "Composer CLI commands are not available yet.",
        "Use the Packages interface to manage dependencies.",
        "[exit 1]"
      ]);
      return;
    }

    // 3. Node and npm -> Vivari
    if (head === "node" || head === "npm" || head === "npx" || head === "pnpm" || head === "yarn") {
      await runNode(head, tokens.slice(1), raw);
      return;
    }

    // 4. PHP commands -> PHP-WASM
    if (head === "php") {
      if (tokens[1] === "artisan") {
        await runArtisanCmd(tokens.slice(2), raw);
        return;
      }
      await runPhpCmd(tokens.slice(1), raw);
      return;
    }

    // 5. Artisan alias -> PHP-WASM
    if (head === "artisan") {
      await runArtisanCmd(tokens.slice(1), raw);
      return;
    }

    // 6. Direct Artisan command match (e.g. `route:list`, `migrate`)
    if (commands && commands.some((c) => c.name === head)) {
      await runArtisanCmd(tokens, raw);
      return;
    }

    // 7. Unsupported command handling
    setLines((prev) => [
      ...prev,
      `$ ${raw}`,
      `Command not supported: ${head}`,
      "[exit 1]"
    ]);
  }

  function applySuggestion(suggestionItem?: Suggestion | string) {
    let chosen: string | undefined;
    if (typeof suggestionItem === "string") {
      chosen = suggestionItem;
    } else if (suggestionItem && typeof suggestionItem === "object") {
      chosen = suggestionItem.value;
    } else {
      chosen = suggestions[selectedIndex]?.value;
    }
    if (!chosen) return;

    setInput(chosen.endsWith(" ") ? chosen : chosen + " ");
    setShowSuggestions(false);
    setNavigatedSuggestions(false);
    inputRef.current?.focus();
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "c" && (e.ctrlKey || e.metaKey)) {
      if (activePrompt) {
        e.preventDefault();
        cancelPrompt();
        return;
      }
      if (busy) {
        e.preventDefault();
        nodeRuntime.cancelCurrentCommand();
        setLines((prev) => [...prev, "^C [process cancelled]"]);
        setBusy(false);
        return;
      }
    }

    if (e.key === "Escape") {
      if (activePrompt) {
        e.preventDefault();
        cancelPrompt();
        return;
      }
      if (showSuggestions) {
        e.preventDefault();
        setShowSuggestions(false);
        setNavigatedSuggestions(false);
        return;
      }
    }

    if (e.key === "Enter") {
      e.preventDefault();
      if (activePrompt) {
        submitPromptAnswer().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]));
        return;
      }

      // If user explicitly navigated suggestions with arrow keys, execute chosen suggestion
      if (showSuggestions && navigatedSuggestions && suggestions[selectedIndex]) {
        const chosen = suggestions[selectedIndex].value;
        setShowSuggestions(false);
        setNavigatedSuggestions(false);
        executeCommand(chosen).catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]));
      } else {
        setShowSuggestions(false);
        setNavigatedSuggestions(false);
        executeCommand().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]));
      }
      return;
    }

    if (!activePrompt) {
      if (e.key === "Tab") {
        if (showSuggestions && suggestions.length > 0) {
          e.preventDefault();
          applySuggestion();
        }
      } else if (e.key === "ArrowDown") {
        if (showSuggestions && suggestions.length > 0) {
          e.preventDefault();
          setNavigatedSuggestions(true);
          setSelectedIndex((i) => (i < suggestions.length - 1 ? i + 1 : 0));
        } else {
          // Navigate forward in command history across runtimes
          const history = historyRef.current;
          if (historyIndexRef.current !== -1) {
            e.preventDefault();
            if (historyIndexRef.current < history.length - 1) {
              historyIndexRef.current += 1;
              setInput(history[historyIndexRef.current] ?? "");
            } else {
              historyIndexRef.current = -1;
              setInput(draftInputRef.current);
            }
          }
        }
      } else if (e.key === "ArrowUp") {
        if (showSuggestions && suggestions.length > 0) {
          e.preventDefault();
          setNavigatedSuggestions(true);
          setSelectedIndex((i) => (i > 0 ? i - 1 : suggestions.length - 1));
        } else {
          // Navigate backward in command history across runtimes
          const history = historyRef.current;
          if (history.length > 0) {
            e.preventDefault();
            if (historyIndexRef.current === -1) {
              draftInputRef.current = input;
              historyIndexRef.current = history.length - 1;
            } else if (historyIndexRef.current > 0) {
              historyIndexRef.current -= 1;
            }
            setInput(history[historyIndexRef.current] ?? "");
          }
        }
      }
    }
  }

  function renderOutputLine(line: string, index: number) {
    let colorClass = "text-slate-700";

    if (line.startsWith("$ ")) {
      colorClass = "text-slate-900 font-semibold";
    } else if (line.startsWith("> ")) {
      colorClass = "text-slate-900 font-medium";
    } else if (line.startsWith("[error]") || line.startsWith("Command not supported:")) {
      colorClass = "text-rose-600 font-medium";
    } else if (line.startsWith("[node]")) {
      colorClass = "text-slate-500";
    } else if (line.startsWith("[exit 0]")) {
      colorClass = "text-slate-400 text-xs";
    } else if (line.startsWith("[exit")) {
      colorClass = "text-rose-600 text-xs font-semibold";
    } else if (line.includes("✓") || line.includes("built successfully") || line.includes("built in")) {
      colorClass = "text-emerald-600 font-medium";
    } else if (line.startsWith("Ready.")) {
      colorClass = "text-slate-400 select-none";
    }

    return (
      <div key={index} className={`whitespace-pre-wrap break-words ${colorClass}`}>
        {line}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-white">
      {!hideHeader ? (
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
          <div className="text-xs font-medium text-slate-500">Terminal</div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 transition"
              onClick={() => setLines(["Ready."])}
            >
              Clear
            </button>
            {onClose ? (
              <button
                type="button"
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50 transition"
                onClick={onClose}
                title="Hide panel"
              >
                Hide
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Main Output Panel: primary element, large visible height, monospace font */}
      <div
        ref={outputRef}
        className="flex-1 min-h-0 overflow-auto p-4 font-mono text-[13px] leading-relaxed select-text space-y-0.5 bg-slate-50/50"
      >
        {lines.map(renderOutputLine)}
      </div>

      {/* Bottom Input Area with floating autocomplete */}
      <div className="relative border-t border-slate-200/90 bg-white p-3 shrink-0">
        {/* Floating Autocomplete Dropdown anchored to command input */}
        {showSuggestions && suggestions.length > 0 && !activePrompt && (
          <div
            ref={suggestionsRef}
            className="absolute bottom-full mb-1.5 left-3 w-80 max-w-[calc(100%-24px)] z-30 bg-white rounded-xl border border-slate-200 shadow-lg ring-1 ring-black/5 p-1 overflow-hidden animate-in fade-in slide-in-from-bottom-1 duration-100"
          >
            <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-400 px-2 py-1 select-none">
              Suggestions
            </div>
            <div className="space-y-0.5 max-h-48 overflow-auto">
              {suggestions.map((s, i) => (
                <div
                  key={`${s.value}_${i}`}
                  className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer text-xs font-mono transition ${
                    i === selectedIndex
                      ? "bg-slate-100 text-slate-900 font-medium"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    applySuggestion(s);
                  }}
                >
                  <span className="truncate">{s.display ?? s.value}</span>
                  {s.hint && (
                    <span className="ml-2 text-[11px] text-slate-400 font-sans truncate shrink-0 max-w-[130px]">
                      {s.hint}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Command Input Row */}
        <div className="flex items-center gap-2">
          <div
            className={`flex-1 flex items-center gap-2 px-3 py-2 rounded-xl border transition ${
              activePrompt
                ? "border-amber-400 bg-amber-50/20 focus-within:ring-1 focus-within:ring-amber-400"
                : "border-slate-200 bg-slate-50/60 focus-within:border-slate-400 focus-within:bg-white focus-within:ring-1 focus-within:ring-slate-300"
            }`}
          >
            {activePrompt ? (
              <span className="font-mono text-xs font-bold text-amber-600 animate-pulse select-none">&gt;</span>
            ) : (
              <span className="font-mono text-xs font-semibold text-slate-400 select-none">$</span>
            )}

            <input
              ref={inputRef}
              type={activePrompt?.hidden ? "password" : "text"}
              className="w-full bg-transparent font-mono text-[13px] text-slate-900 placeholder:text-slate-400 outline-none"
              placeholder={
                activePrompt
                  ? activePrompt.placeholder ||
                    (activePrompt.default !== null && activePrompt.default !== undefined && activePrompt.default !== ""
                      ? `Default: ${activePrompt.default}`
                      : "Type answer and press Enter...")
                  : busy
                  ? "Running command…"
                  : "Enter command (e.g. php artisan route:list, npm run build)"
              }
              disabled={busy && !activePrompt}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
            />
          </div>

          {activePrompt ? (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800 transition"
                onClick={() =>
                  submitPromptAnswer().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]))
                }
              >
                Submit
              </button>
              <button
                type="button"
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 transition shadow-2xs"
                onClick={cancelPrompt}
                title="Cancel prompt (Esc or Ctrl+C)"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white shadow-2xs hover:bg-slate-800 disabled:opacity-40 transition shrink-0"
              disabled={busy || !input.trim()}
              onClick={() => executeCommand().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]))}
            >
              Run
            </button>
          )}
        </div>

        {/* Tips / shortcuts footer */}
        <div className="mt-1.5 px-0.5 flex items-center justify-between text-[11px] text-slate-400 select-none">
          {activePrompt ? (
            <span className="text-amber-700 font-medium">
              Waiting for input · Press <kbd className="font-mono font-semibold">Enter</kbd> to submit,{" "}
              <kbd className="font-mono font-semibold">Esc</kbd> to cancel
            </span>
          ) : (
            <>
              <span>
                <span className="font-medium text-slate-500">Tips:</span> <kbd className="font-mono">Tab</kbd> accepts suggestion · <kbd className="font-mono">Enter</kbd> executes · Type <code className="font-mono text-slate-500">help</code>
              </span>
              <span>
                <code className="font-mono text-slate-500">clear</code> clears output
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
