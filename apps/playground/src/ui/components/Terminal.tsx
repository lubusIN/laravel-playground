import React, { useEffect, useMemo, useRef, useState } from "react";
import type { ArtisanResult, PlaygroundApi, TerminalPromptEvent } from "../../php/client";
import { onTerminalPrompt, onComposerOutput } from "../../php/client";
import { fetchArtisanPageCommands, type ArtisanPageCommand } from "../artisanPage";
import { nodeRuntime, ProjectSyncService, inspectRollupStage, verifyRollupInstallation } from "../../node";
import { parsePhpCliArgs } from "../../php/phpCliParser";
import { ModalTitle } from "./ModalTitle";

export type Suggestion = {
  value: string;
  display?: string;
  hint?: string;
};

export const EXAMPLE_COMMANDS = [
  { label: "composer install", cmd: "composer install" },
  { label: "php -v", cmd: "php -v" },
  { label: "php artisan route:list", cmd: "php artisan route:list" },
  { label: "php artisan migrate", cmd: "php artisan migrate" },
  { label: "php -r ...", cmd: 'php -r "echo \'Laravel \' . app()->version() . PHP_EOL;"' },
  { label: "node --version", cmd: "node --version" },
  { label: "npm run build", cmd: "npm run build" },
  { label: "npm install", cmd: "npm install" }
];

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

/**
 * Filters out suggestions that match the already-typed command exactly,
 * unless additional arguments or completion extensions are available.
 */
function filterExactCompletions(raw: Suggestion[], input: string): Suggestion[] {
  const trimmed = input.trim();
  if (!trimmed || !raw.length) return raw;

  // Filter out any suggestion that is an exact duplicate of what is already fully typed
  const nonExact = raw.filter((s) => s.value.trim() !== trimmed);

  // If there are other suggestions that extend the input or offer alternatives, return them
  if (nonExact.length > 0) {
    return nonExact;
  }

  // If the ONLY suggestion(s) match what the user already typed with no further arguments, hide suggestions
  if (raw.every((s) => s.value.trim() === trimmed)) {
    return [];
  }

  return raw;
}

function getRawSuggestions(
  trimmed: string,
  commands: ArtisanPageCommand[] | null,
  npmScripts: string[] = []
): Suggestion[] {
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

  // 3. Handle Composer commands
  if (lower.startsWith("composer")) {
    const composerCmds: Suggestion[] = [
      { display: "composer install", value: "composer install", hint: "Install dependencies from composer.lock" },
      { display: "composer install --no-dev", value: "composer install --no-dev", hint: "Install dependencies excluding dev packages" },
      { display: "composer update", value: "composer update", hint: "Update dependencies from composer.json" },
      { display: "composer require", value: "composer require ", hint: "Require and install a package" },
      { display: "composer remove", value: "composer remove ", hint: "Remove a package from dependencies" },
      { display: "composer dump-autoload", value: "composer dump-autoload", hint: "Regenerate autoload files" },
      { display: "composer validate", value: "composer validate", hint: "Validate composer.json and composer.lock" },
      { display: "composer --version", value: "composer --version", hint: "Show installed Composer version" }
    ];
    if (lower === "composer" || lower === "composer ") {
      return composerCmds.slice(0, 5);
    }
    return composerCmds
      .filter((c) => c.value.toLowerCase().startsWith(lower) || c.value.toLowerCase().includes(lower))
      .slice(0, 5);
  }

  // 4. Handle PHP and Artisan commands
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
      { display: "php -d memory_limit=512M artisan", value: "php -d memory_limit=512M artisan ", hint: "Run Artisan with 512M memory limit" },
      { display: "php --memory-limit", value: "php --memory-limit", hint: "Show or set playground PHP memory limit" },
      { display: "php -r", value: 'php -r "echo \'Hello\';"', hint: "Run PHP code snippet" },
      { display: "php -m", value: "php -m", hint: "Show loaded PHP extensions" },
      { display: "php --info", value: "php --info", hint: "Show PHP configuration" },
      { display: "php --ini", value: "php --ini", hint: "Show PHP INI file configuration" }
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

export function bestSuggestions(
  input: string,
  commands: ArtisanPageCommand[] | null,
  npmScripts: string[] = []
): Suggestion[] {
  const trimmed = input.trimStart();
  if (!trimmed) {
    return [];
  }

  const raw = getRawSuggestions(trimmed, commands, npmScripts);
  return filterExactCompletions(raw, input);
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
  const [lines, setLines] = useState<string[]>(["Ready. Enter a command below."]);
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
  const userScrolledUpRef = useRef(false);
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

  // Track scroll position to prevent force-scrolling if user inspected output
  const handleScroll = () => {
    if (!outputRef.current) return;
    const el = outputRef.current;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    userScrolledUpRef.current = distanceFromBottom > 60;
  };

  // Smart auto-scroll: follow bottom only if user hasn't scrolled up
  useEffect(() => {
    if (!outputRef.current) return;
    const el = outputRef.current;
    if (!userScrolledUpRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [lines]);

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
    userScrolledUpRef.current = false;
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
      setLines((prev) => [...prev, `Process exited with code ${result.exitCode}`]);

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
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }

  async function runPhpCmd(args: string[], rawCommandLine: string) {
    setBusy(true);
    setActivePrompt(null);
    userScrolledUpRef.current = false;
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
      setLines((prev) => [...prev, `Process exited with code ${result.exitCode}`]);

      const parsed = parsePhpCliArgs(args);
      if (parsed.commandType === "artisan") {
        try {
          window.dispatchEvent(
            new CustomEvent("lp:artisan-ran", { detail: { args, exitCode: result.exitCode } })
          );
        } catch {
          // ignore
        }
      }
      onAfterRun();
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }

  async function runComposerCmd(args: string[], rawCommandLine: string) {
    setBusy(true);
    setActivePrompt(null);
    userScrolledUpRef.current = false;
    try {
      setLines((prev) => [...prev, `$ ${rawCommandLine}`]);

      let buffer = "";
      const cleanupOutput = onComposerOutput((evt) => {
        if (!evt || typeof evt.chunk !== "string") return;
        const cleaned = stripAnsi(evt.chunk);
        buffer += cleaned;
        const parts = buffer.split("\n");
        if (parts.length > 1) {
          const completed = parts.slice(0, -1);
          buffer = parts[parts.length - 1] ?? "";
          setLines((prev) => [...prev, ...completed]);
        }
      });

      try {
        const result: ArtisanResult = await api.runComposer(args);

        if (buffer.trim()) {
          setLines((prev) => [...prev, buffer]);
          buffer = "";
        }

        if (result.stderr && result.stderr.trim()) {
          const cleanedErr = stripAnsi(result.stderr).trimEnd();
          if (cleanedErr && !result.stdout.includes(cleanedErr)) {
            setLines((prev) => [...prev, cleanedErr]);
          }
        }

        setLines((prev) => [...prev, `Process exited with code ${result.exitCode}`]);

        if (result.exitCode === 0) {
          onAfterRun();
        }
      } finally {
        cleanupOutput();
      }
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 10);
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
        await syncService.syncToNode({ isInstall });
      }

      const fs = nodeRuntime.getFs();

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

      if (isBuild) {
        const hasVite = await fs.exists("/project/node_modules/vite");
        if (!hasVite) {
          setLines((prev) => [...prev, "[node] Dependencies not found. Running npm install..."]);
          await syncService.syncToNode({ isInstall: true });
          await nodeRuntime.spawn("npm", ["install"], {
            cwd: "/project",
            env: { npm_config_prefer_offline: "false" },
            onOutput: handleChunk,
          });
          const rollupCheck = await verifyRollupInstallation(nodeRuntime, fs);
          if (!rollupCheck.valid) {
            setLines((prev) => [...prev, `[error] ${rollupCheck.error}`]);
            throw new Error(rollupCheck.error);
          }
        }
        // Stage 4: After syncing workspace files into Vivari for next command
        await inspectRollupStage(4, "After syncing workspace files into Vivari for next command", fs);
        // Stage 5: Immediately before executing npm run build
        await inspectRollupStage(5, "Immediately before executing npm run build", fs);
      } else if (isInstall) {
        // Stage 1: Before npm install
        await inspectRollupStage(1, "Before npm install", fs);
      }

      const result = await nodeRuntime.spawn(cmd, args, {
        cwd: "/project",
        env: isInstall ? { npm_config_prefer_offline: "false" } : undefined,
        onOutput: handleChunk
      });

      if (buffer.trim()) {
        setLines((prev) => [...prev, buffer]);
        buffer = "";
      }

      setLines((prev) => [...prev, `Process exited with code ${result.exitCode}`]);

      if (isInstall) {
        // Stage 2: Immediately after npm finishes, before any workspace synchronization
        await inspectRollupStage(2, "Immediately after npm finishes (before sync)", fs);

        if (result.exitCode === 0) {
          const rollupCheck = await verifyRollupInstallation(nodeRuntime, fs);
          if (!rollupCheck.valid) {
            setLines((prev) => [...prev, `[error] ${rollupCheck.error}`]);
            throw new Error(rollupCheck.error);
          }
        }
      }

      if (isBuild && result.exitCode === 0) {
        setLines((prev) => [...prev, "[node] Validating and syncing build artifacts to Laravel..."]);
        const syncRes = await syncService.syncFromNode();
        setLines((prev) => [
          ...prev,
          `[node] Assets synchronized (${syncRes.copiedAssets.length} asset files). Refreshing preview...`
        ]);
        onAfterRun();
      } else if (isInstall && result.exitCode === 0) {
        const syncRes = await syncService.syncFromNode({ requireManifest: false });
        if (syncRes.packageJsonUpdated || syncRes.packageLockUpdated) {
          setLines((prev) => [...prev, "[node] Synchronized package files to workspace."]);
        }
        // Stage 3: After syncing Vivari files back to workspace
        await inspectRollupStage(3, "After syncing Vivari files back to workspace", fs);
      }
    } catch (e) {
      setLines((prev) => [...prev, `[error] ${String(e)}`]);
    } finally {
      setBusy(false);
      setTimeout(() => inputRef.current?.focus(), 10);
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

    userScrolledUpRef.current = false;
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
    } finally {
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }

  async function cancelPrompt() {
    if (!activePrompt) return;
    const id = activePrompt.id;
    setActivePrompt(null);
    setInput("");
    userScrolledUpRef.current = false;
    setLines((prev) => [...prev, `^C [cancelled]`]);
    try {
      await api.cancelTerminalInput(id);
    } catch {
      // ignore
    } finally {
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }

  // Centralized command dispatcher
  async function executeCommand(cmdOverride?: string) {
    const raw = (cmdOverride ?? input).trim();
    if (!raw) return;

    setInput("");
    setShowSuggestions(false);
    setNavigatedSuggestions(false);
    userScrolledUpRef.current = false;

    // Save to history across all command types
    if (!historyRef.current.length || historyRef.current[historyRef.current.length - 1] !== raw) {
      historyRef.current.push(raw);
    }
    historyIndexRef.current = -1;
    draftInputRef.current = "";

    // 1. Built-in shell commands
    if (raw === "clear") {
      setLines(["Ready. Enter a command below."]);
      return;
    }
    if (raw === "help") {
      setLines((prev) => [
        ...prev,
        "$ help",
        "Supported commands:",
        "  composer <command> [args...] (e.g. `composer install`, `composer require <pkg>`)",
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

    // 2. Composer CLI -> PHP-WASM
    if (head === "composer") {
      await runComposerCmd(tokens.slice(1), raw);
      return;
    }

    // 3. Node and npm -> Vivari
    if (head === "node" || head === "npm" || head === "npx" || head === "pnpm" || head === "yarn") {
      await runNode(head, tokens.slice(1), raw);
      return;
    }

    // 4. PHP commands -> PHP-WASM
    if (head === "php") {
      const phpArgs = tokens.slice(1);
      const parsed = parsePhpCliArgs(phpArgs);
      if (parsed.commandType === "artisan") {
        await runArtisanCmd(phpArgs, raw);
        return;
      }
      await runPhpCmd(phpArgs, raw);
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
      "Process exited with code 1"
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
    let colorClass = "text-[#171717]";

    if (line.startsWith("$ ")) {
      colorClass = "text-[#171717] font-semibold mt-2.5 first:mt-0";
    } else if (line.startsWith("> ")) {
      colorClass = "text-[#171717] font-medium";
    } else if (line.startsWith("[error]") || line.startsWith("Command not supported:")) {
      colorClass = "text-[#DC2626] font-medium";
    } else if (line.startsWith("[node]")) {
      colorClass = "text-[#6B6B6B]";
    } else if (line.startsWith("Process exited with code 0") || line.startsWith("[exit 0]")) {
      colorClass = "text-[#6B6B6B] text-[12px] my-1";
    } else if (line.startsWith("Process exited with code") || line.startsWith("[exit")) {
      colorClass = "text-[#DC2626] text-[12px] font-medium my-1";
    } else if (line.includes("✓") || line.includes("built successfully") || line.includes("built in")) {
      colorClass = "text-[#15803D] font-medium";
    } else if (line.startsWith("Ready. Enter a command below.") || line.startsWith("Ready.")) {
      colorClass = "text-[#6B6B6B] select-none";
    }

    return (
      <div key={index} className={`whitespace-pre-wrap break-words ${colorClass}`}>
        {line}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-white text-[#171717] font-sans">
      {/* 1. Header: ModalTitle on left, Clear + Close on right */}
      {!hideHeader ? (
        <div className="px-5 py-3.5 flex items-center justify-between border-b border-[#E5E5E5] bg-white shrink-0 font-sans">
          <ModalTitle>Terminal</ModalTitle>

          <div className="flex items-center gap-2">
            {/* Clear Output Button */}
            <button
              type="button"
              className="rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1 text-xs font-medium text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
              onClick={() => {
                setLines(["Ready. Enter a command below."]);
                setTimeout(() => inputRef.current?.focus(), 10);
              }}
              title="Clear terminal output"
            >
              Clear
            </button>

            {/* Close Modal Button */}
            {onClose ? (
              <button
                type="button"
                className="rounded-lg p-1 text-[#71717A] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
                onClick={onClose}
                title="Close terminal"
                aria-label="Close terminal"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* 2. Examples Chips Row: Small, lightweight inline chips above the console */}
      <div className="px-5 py-2 flex items-center gap-2 border-b border-[#E5E5E5] bg-white shrink-0 overflow-x-auto no-scrollbar font-sans">
        <span className="text-[11px] font-medium text-[#8C95A6] select-none shrink-0">Examples:</span>
        <div className="flex items-center gap-1.5 shrink-0">
          {EXAMPLE_COMMANDS.map((ex) => (
            <button
              key={ex.label}
              type="button"
              className="inline-flex shrink-0 items-center rounded-lg border border-[#E5E5E5] bg-[#F8F9FA] px-2 py-0.5 font-mono text-[11px] text-[#6B6B6B] hover:border-[#D4D4D4] hover:bg-white hover:text-[#171717] transition cursor-pointer"
              onClick={() => {
                setInput(ex.cmd);
                setTimeout(() => inputRef.current?.focus(), 10);
              }}
              title={`Insert "${ex.cmd}" into prompt`}
            >
              {ex.label}
            </button>
          ))}
        </div>
      </div>

      {/* 3. One Continuous Terminal Console Surface (bg-[#F8F9FA]) */}
      <div
        className="flex-1 min-h-0 flex flex-col bg-[#F8F9FA] font-mono text-[13px] leading-[20px] text-[#171717] cursor-text select-text relative"
        onClick={() => inputRef.current?.focus()}
      >
        {/* Scrollable output area */}
        <div
          ref={outputRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto px-5 py-3.5 space-y-1"
        >
          {lines.map(renderOutputLine)}
        </div>

        {/* Integrated Active Command Prompt line at the bottom of the console surface */}
        <div
          className="relative px-5 pb-3 pt-1 shrink-0 bg-[#F8F9FA]"
          onClick={(e) => {
            e.stopPropagation();
            inputRef.current?.focus();
          }}
        >
          {/* Autocomplete suggestions dropdown anchored directly above prompt */}
          {showSuggestions && suggestions.length > 0 && !activePrompt && (
            <div
              ref={suggestionsRef}
              className="absolute bottom-full mb-1.5 left-5 right-5 sm:right-auto sm:w-80 max-h-44 z-30 bg-white rounded-xl border border-[#E5E5E5] shadow-lg p-1 overflow-y-auto animate-in fade-in slide-in-from-bottom-1 duration-100 font-sans cursor-default"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="text-[10px] uppercase tracking-wider font-semibold text-[#8C95A6] px-2.5 py-1 select-none">
                Suggestions
              </div>
              <div className="space-y-0.5 font-mono">
                {suggestions.map((s, i) => (
                  <div
                    key={`${s.value}_${i}`}
                    className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg cursor-pointer text-xs transition ${
                      i === selectedIndex
                        ? "bg-[#F0F1F3] text-[#171717] font-medium"
                        : "text-[#6B6B6B] hover:bg-[#F8F9FA] hover:text-[#171717]"
                    }`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      applySuggestion(s);
                    }}
                  >
                    <span className="truncate">{s.display ?? s.value}</span>
                    {s.hint && (
                      <span className="ml-2 text-[11px] text-[#8C95A6] font-sans truncate shrink-0 max-w-[130px]">
                        {s.hint}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Minimal prompt row */}
          <div className="flex items-center gap-2">
            {activePrompt ? (
              <span className="font-bold text-amber-600 animate-pulse select-none font-mono">&gt;</span>
            ) : (
              <span className="font-normal text-[#6B6B6B] select-none font-mono">$</span>
            )}

            <input
              ref={inputRef}
              type={activePrompt?.hidden ? "password" : "text"}
              className="flex-1 bg-transparent border-0 p-0 text-[#171717] placeholder:text-[#8C95A6] focus:outline-none focus:ring-0 font-mono text-[13px] leading-[20px]"
              placeholder={
                activePrompt
                  ? activePrompt.placeholder ||
                    (activePrompt.default !== null && activePrompt.default !== undefined && activePrompt.default !== ""
                      ? `Default: ${activePrompt.default}`
                      : "Type answer and press Enter...")
                  : busy
                  ? "Running command…"
                  : ""
              }
              disabled={busy && !activePrompt}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={handleKeyDown}
              autoFocus
            />

            {/* Interactive prompt submit / cancel buttons */}
            {activePrompt && (
              <div className="flex items-center gap-1.5 shrink-0 font-sans text-xs">
                <button
                  type="button"
                  className="rounded-lg px-2 py-0.5 bg-[#171717] text-white hover:bg-[#262626] transition cursor-pointer"
                  onClick={() =>
                    submitPromptAnswer().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]))
                  }
                >
                  Submit
                </button>
                <button
                  type="button"
                  className="rounded-lg px-2 py-0.5 border border-[#E5E5E5] bg-white text-[#6B6B6B] hover:text-[#171717] transition cursor-pointer"
                  onClick={cancelPrompt}
                >
                  Cancel
                </button>
              </div>
            )}

            {/* Accessible Return button for touchscreen / mouse click */}
            {!busy && !activePrompt && input.trim() && (
              <button
                type="button"
                className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-[#E5E5E5] bg-white px-2 py-0.5 text-[11px] font-sans text-[#6B6B6B] hover:text-[#171717] hover:border-[#D4D4D4] transition cursor-pointer shrink-0"
                onClick={() => executeCommand().catch((err) => setLines((prev) => [...prev, `[error] ${String(err)}`]))}
                title="Execute command (Enter)"
                aria-label="Execute command"
              >
                <span>↵</span>
                <span>Enter</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4. Footer: Short keyboard hints on left, running/ready state on right */}
      <div className="px-5 py-2 flex items-center justify-between text-[11px] text-[#8C95A6] font-sans border-t border-[#E5E5E5] bg-white shrink-0 select-none">
        {activePrompt ? (
          <span className="text-amber-700 font-medium">
            Waiting for input · Enter to submit · Esc to cancel
          </span>
        ) : (
          <span>
            Enter to run · ↑↓ history · Tab autocomplete
          </span>
        )}
        <span className="flex items-center gap-1.5 text-[#6B6B6B]">
          <span
            className={`inline-block w-1.5 h-1.5 rounded-full ${
              busy ? "bg-amber-500 animate-pulse" : "bg-emerald-500"
            }`}
          />
          <span>{busy ? "Running…" : "Ready"}</span>
        </span>
      </div>
    </div>
  );
}
