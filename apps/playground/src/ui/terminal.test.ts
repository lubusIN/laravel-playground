import React from "react";
import { describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { bestSuggestions, tokenize, EXAMPLE_COMMANDS, Terminal } from "./components/Terminal";
import type { ArtisanPageCommand } from "./artisanPage";

const mockArtisanCommands: ArtisanPageCommand[] = [
  { name: "about", description: "Display basic information about your application" },
  { name: "clear-compiled", description: "Remove the compiled class file" },
  { name: "completion", description: "Dump the shell completion script" },
  { name: "config:cache", description: "Create a cache file for faster configuration loading" },
  { name: "config:clear", description: "Remove the configuration cache file" },
  { name: "db:seed", description: "Seed the database with records" },
  {
    name: "migrate",
    description: "Run the database migrations",
    options: [
      { name: "--force", description: "Force the operation to run when in production" },
      { name: "--seed", description: "Indicates if the seed task should be re-run" }
    ]
  },
  { name: "migrate:fresh", description: "Drop all tables and re-run all migrations" },
  { name: "migrate:rollback", description: "Rollback the last database migration" },
  { name: "migrate:status", description: "Show the status of each migration" },
  { name: "route:list", description: "List all registered routes" },
  { name: "route:cache", description: "Create a route cache file for faster route registration" },
  { name: "route:clear", description: "Remove the route cache file" }
];

describe("Terminal shell tokenizer", () => {
  it("splits simple whitespace-separated commands", () => {
    expect(tokenize("php artisan route:list")).toEqual(["php", "artisan", "route:list"]);
    expect(tokenize("npm run build")).toEqual(["npm", "run", "build"]);
    expect(tokenize("node --version")).toEqual(["node", "--version"]);
  });

  it("preserves double-quoted string arguments without splitting them", () => {
    expect(tokenize('php -r "echo 2 + 2;"')).toEqual(["php", "-r", "echo 2 + 2;"]);
    expect(tokenize('node -e "console.log(\'Hello World\') "')).toEqual([
      "node",
      "-e",
      "console.log('Hello World') "
    ]);
  });

  it("preserves single-quoted string arguments without splitting them", () => {
    expect(tokenize("php -r 'echo 5 * 10;'")).toEqual(["php", "-r", "echo 5 * 10;"]);
  });

  it("handles empty or whitespace strings cleanly", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("   ")).toEqual([]);
  });
});

describe("Terminal unified bestSuggestions", () => {
  it("returns empty suggestions on empty or blank input", () => {
    expect(bestSuggestions("", mockArtisanCommands)).toEqual([]);
    expect(bestSuggestions("   ", mockArtisanCommands)).toEqual([]);
  });

  it("suggests Artisan commands when typing 'php artisan mig'", () => {
    const res = bestSuggestions("php artisan mig", mockArtisanCommands);
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(5);

    // Displays short command name and sets full command in value
    expect(res.some((s) => s.display === "migrate" && s.value === "php artisan migrate")).toBe(true);
    expect(res.some((s) => s.display === "migrate:fresh" && s.value === "php artisan migrate:fresh")).toBe(true);
    expect(res.some((s) => s.display === "migrate:rollback" && s.value === "php artisan migrate:rollback")).toBe(true);
    expect(res.some((s) => s.display === "migrate:status" && s.value === "php artisan migrate:status")).toBe(true);
  });

  it("suggests Artisan commands when typing 'artisan mig'", () => {
    const res = bestSuggestions("artisan mig", mockArtisanCommands);
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(5);
    expect(res.some((s) => s.display === "migrate" && s.value === "artisan migrate")).toBe(true);
  });

  it("suggests command options when exact command matches and typing a flag", () => {
    const res = bestSuggestions("php artisan migrate --s", mockArtisanCommands);
    expect(res.some((s) => s.display === "--seed" && s.value === "php artisan migrate --seed")).toBe(true);
  });

  it("suggests php commands when typing 'php '", () => {
    const res = bestSuggestions("php ", mockArtisanCommands);
    expect(res.some((s) => s.value === "php -v")).toBe(true);
    expect(res.some((s) => s.value === "php artisan ")).toBe(true);
    expect(res.some((s) => s.value.startsWith("php -r"))).toBe(true);
    expect(res.length).toBeLessThanOrEqual(5);
  });

  it("suggests package.json scripts when typing 'npm run'", () => {
    const scripts = ["dev", "build", "test", "lint"];
    const res = bestSuggestions("npm run", mockArtisanCommands, scripts);
    expect(res.length).toBeGreaterThan(0);
    expect(res.length).toBeLessThanOrEqual(5);
    expect(res.some((s) => s.display === "dev" && s.value === "npm run dev")).toBe(true);
    expect(res.some((s) => s.display === "build" && s.value === "npm run build")).toBe(true);
    expect(res.some((s) => s.display === "test" && s.value === "npm run test")).toBe(true);
    // Must NOT contain Artisan commands
    expect(res.some((s) => s.value.includes("route:list"))).toBe(false);
  });

  it("suggests npm commands when typing 'npm' without showing Artisan commands", () => {
    const res = bestSuggestions("npm", mockArtisanCommands);
    expect(res.some((s) => s.value === "npm install")).toBe(true);
    expect(res.some((s) => s.value === "npm run build")).toBe(true);
    expect(res.some((s) => s.value.includes("route:list"))).toBe(false);

    const lsRes = bestSuggestions("npm ls", mockArtisanCommands);
    expect(lsRes.some((s) => s.value === "npm ls vite")).toBe(true);
  });

  it("suggests node commands when typing 'node'", () => {
    const res = bestSuggestions("node", mockArtisanCommands);
    expect(res.some((s) => s.value === "node --version")).toBe(true);
    expect(res.some((s) => s.value === "node -v")).toBe(true);
    expect(res.some((s) => s.value.includes("route:list"))).toBe(false);
  });

  it("suggests bare Artisan commands when typing 'route:'", () => {
    const res = bestSuggestions("route:", mockArtisanCommands);
    expect(res.some((s) => s.display === "route:list" && s.value === "php artisan route:list")).toBe(true);
    expect(res.length).toBeLessThanOrEqual(5);
  });

  it("suggests composer CLI commands including install and options", () => {
    const res = bestSuggestions("composer", mockArtisanCommands);
    expect(res.length).toBeGreaterThan(0);
    expect(res.some((s) => s.value === "composer install")).toBe(true);
    expect(res.some((s) => s.value === "composer install --no-dev")).toBe(true);
    expect(res.some((s) => s.value === "composer update")).toBe(true);
    expect(res.some((s) => s.value.includes("route:list"))).toBe(false);

    const installRes = bestSuggestions("composer inst", mockArtisanCommands);
    expect(installRes.some((s) => s.value === "composer install")).toBe(true);
    expect(installRes.some((s) => s.value === "composer install --no-dev")).toBe(true);
  });

  it("filters out suggestions when the typed input is already an exact match with no further completions", () => {
    // Exact command with no children/flags
    expect(bestSuggestions("php -v", mockArtisanCommands)).toEqual([]);
    expect(bestSuggestions("node --version", mockArtisanCommands)).toEqual([]);
    expect(bestSuggestions("php artisan migrate:status", mockArtisanCommands)).toEqual([]);
    expect(bestSuggestions("composer install --no-dev", mockArtisanCommands)).toEqual([]);
  });

  it("preserves completions when an exact command prefix has subcommands or arguments available", () => {
    // "php artisan migrate" matches an exact command, but subcommands like migrate:fresh, migrate:rollback exist
    const migrateRes = bestSuggestions("php artisan migrate", mockArtisanCommands);
    expect(migrateRes.length).toBeGreaterThan(0);
    expect(migrateRes.some((s) => s.value === "php artisan migrate:fresh")).toBe(true);
    expect(migrateRes.some((s) => s.value === "php artisan migrate:rollback")).toBe(true);
    // The duplicate exact "php artisan migrate" should be filtered out
    expect(migrateRes.some((s) => s.value === "php artisan migrate")).toBe(false);

    // "composer install" matches an exact command, but flag --no-dev exists
    const composerRes = bestSuggestions("composer install", mockArtisanCommands);
    expect(composerRes.length).toBeGreaterThan(0);
    expect(composerRes.some((s) => s.value === "composer install --no-dev")).toBe(true);
    expect(composerRes.some((s) => s.value === "composer install")).toBe(false);
  });
});

describe("Terminal EXAMPLE_COMMANDS", () => {
  it("includes all requested example commands for user convenience", () => {
    const labels = EXAMPLE_COMMANDS.map((e) => e.label);
    expect(labels).toEqual([
      "composer install",
      "php -v",
      "php artisan route:list",
      "php artisan migrate",
      "php -r ...",
      "node --version",
      "npm run build",
      "npm install"
    ]);

    const phpR = EXAMPLE_COMMANDS.find((e) => e.label === "php -r ...");
    expect(phpR?.cmd).toBe('php -r "echo \'Laravel \' . app()->version() . PHP_EOL;"');

    const composerInstall = EXAMPLE_COMMANDS.find((e) => e.label === "composer install");
    expect(composerInstall?.cmd).toBe("composer install");
  });
});

describe("Terminal Compact Test Output & Navigation", () => {
  const mockApi: any = {
    readText: vi.fn().mockResolvedValue("{}"),
    runArtisan: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
    runPhp: vi.fn().mockResolvedValue({ exitCode: 0, stdout: "", stderr: "" }),
    runTests: vi.fn()
  };

  it("renders terminal with prompt and title", () => {
    const html = renderToString(
      React.createElement(Terminal, {
        api: mockApi,
        onAfterRun: vi.fn(),
        projectId: "proj-1"
      })
    );

    expect(html).toContain("Terminal");
    expect(html).toContain("Ready. Enter a command below.");
    expect(html).toContain("Browse Commands");
    expect(html).toContain("Clear");
  });

  it("suggests test runner commands when typing test prefixes", () => {
    const pesRes = bestSuggestions("pes", mockArtisanCommands);
    expect(pesRes.length).toBeGreaterThan(0);
    expect(pesRes.some((s) => s.value === "pest")).toBe(true);

    const pestRes = bestSuggestions("pest", mockArtisanCommands);
    expect(pestRes.length).toBeGreaterThan(0);
    expect(pestRes.some((s) => s.value.startsWith("pest --filter"))).toBe(true);

    const phpunitRes = bestSuggestions("phpuni", mockArtisanCommands);
    expect(phpunitRes.length).toBeGreaterThan(0);
    expect(phpunitRes.some((s) => s.value === "phpunit")).toBe(true);
  });
});
