/**
 * Laravel Playground — Test Execution Layer
 * Provides reliable, isolated, and structured execution of PHPUnit and Pest test suites
 * inside the PHP-WASM runtime without subprocesses or shebang errors.
 */

import { parsePhpCliArgs } from "./phpCliParser";

export type TestingFramework = "pest" | "phpunit" | "unknown";

export type TestScope = "all" | "suite" | "file" | "filter";

export interface TestCaseResult {
  name: string;
  suite: string;
  file: string;
  line?: number;
  status: "passed" | "failed" | "error" | "risky" | "skipped";
  assertions: number;
  duration: number; // in seconds
  message?: string;
  trace?: string;
  location?: string;
  type?: string;
  expected?: string;
  actual?: string;
  expectedLabel?: string;
  actualLabel?: string;
  failureSummary?: string;
}

export interface TestSuiteSummary {
  tests: number;
  assertions: number;
  passed: number;
  failed: number;
  errors: number;
  risky: number;
  skipped: number;
  duration: number; // in seconds
}

export interface TestExecutionResult {
  exitCode: number;
  framework: TestingFramework;
  summary: TestSuiteSummary;
  cases: TestCaseResult[];
  stdout: string;
  stderr: string;
  isolatedDbUsed: boolean;
  durationMs: number;
}

export interface TestRunOptions {
  scope?: TestScope;
  suiteName?: string;
  filePath?: string;
  filter?: string;
  colors?: boolean;
  bail?: boolean;
  rawArgs?: string[];
  isolatedDbPath?: string;
}

/**
 * Default isolated database path inside workspace storage.
 * Keeps test migrations and records completely isolated from /workspace/database/database.sqlite.
 */
export const DEFAULT_ISOLATED_TEST_DB = "/workspace/storage/framework/testing-isolated.sqlite";

/**
 * Default path for machine-readable JUnit report inside temporary filesystem.
 */
export const DEFAULT_JUNIT_REPORT_PATH = "/tmp/junit-report.xml";

/**
 * Detect whether phpunit.xml specifies an in-memory SQLite database (:memory:).
 */
export function detectInMemoryDatabaseConfig(xmlContent: string | null | undefined): boolean {
  if (!xmlContent) return false;
  return /<env\s+name=["']DB_DATABASE["']\s+value=["'](:memory:)["']/i.test(xmlContent);
}

/**
 * Detect whether a project uses Pest, PHPUnit, or has no testing framework installed.
 */
export function detectTestingFramework(fileChecker: (path: string) => boolean): TestingFramework {
  const hasPestKernel =
    fileChecker("/workspace/vendor/pestphp/pest/src/Kernel.php") ||
    fileChecker("/workspace/vendor/pestphp/pest");
  const hasPestConfig = fileChecker("/workspace/tests/Pest.php");

  if (hasPestKernel || hasPestConfig) {
    return "pest";
  }

  const hasPhpunitApp =
    fileChecker("/workspace/vendor/phpunit/phpunit/src/TextUI/Application.php") ||
    fileChecker("/workspace/vendor/phpunit/phpunit");
  const hasPhpunitXml =
    fileChecker("/workspace/phpunit.xml") ||
    fileChecker("/workspace/phpunit.xml.dist");

  if (hasPhpunitApp || hasPhpunitXml) {
    return "phpunit";
  }

  return "unknown";
}

/**
 * Sanitize a file path to prevent directory traversal or access outside the test suite.
 */
export function sanitizeTestPath(path: string | undefined | null): string | null {
  if (!path) return null;
  const trimmed = path.trim().replace(/^['"]|['"]$/g, "");

  // Prevent directory traversal
  if (trimmed.includes("..") || trimmed.includes("\0")) {
    return null;
  }

  // Prevent command injection characters
  if (/[;&|`$\n\r<>]/.test(trimmed)) {
    return null;
  }

  // Normalize path relative to /workspace
  let normalized = trimmed.startsWith("/") ? trimmed : `/workspace/${trimmed}`;
  if (!normalized.startsWith("/workspace/")) {
    normalized = `/workspace/${trimmed.replace(/^\/+/, "")}`;
  }

  // Must target tests/ directory or test file
  const relPath = normalized.replace(/^\/workspace\//, "");
  if (!relPath.startsWith("tests/") && !relPath.endsWith("Test.php") && !relPath.startsWith("test/")) {
    return null;
  }

  return normalized;
}

/**
 * Sanitize CLI parameters (e.g. filter, testsuite name).
 */
export function sanitizeCliParam(param: string | undefined | null): string {
  if (!param) return "";
  const trimmed = param.trim().replace(/^['"]|['"]$/g, "");
  // Remove dangerous shell metacharacters
  return trimmed.replace(/[;&|`$\n\r<>]/g, "");
}

/**
 * Sanitize raw CLI arguments passed from terminal or artisan.
 */
export function sanitizeRawArgs(args: string[]): string[] {
  const clean: string[] = [];
  for (const arg of args) {
    if (!arg) continue;
    const trimmed = arg.trim();
    // Drop dangerous metacharacters
    if (/[;&|`$\n\r<>]/.test(trimmed)) continue;
    clean.push(trimmed);
  }
  return clean;
}

/**
 * Parse CLI arguments into structured TestRunOptions.
 * Handles:
 *   artisan test --filter="converts decimal"
 *   vendor/bin/pest tests/Unit/MoneyTest.php
 *   vendor/bin/phpunit --testsuite=Unit
 */
export function parseTestCliArgs(args: string[]): TestRunOptions {
  const options: TestRunOptions = {
    scope: "all",
    rawArgs: []
  };

  const remainingArgs: string[] = [];
  let i = 0;

  // Skip leading runtime/binary prefixes (e.g. php, -d memory_limit=..., artisan, test, pest, phpunit)
  while (i < args.length) {
    const a = args[i];
    if (a === "php") {
      i++;
      continue;
    }
    if (a === "-d") {
      i += 2;
      continue;
    }
    if (a.startsWith("-d") && a.length > 2) {
      i++;
      continue;
    }
    if (
      a === "artisan" ||
      a === "test" ||
      a === "pest" ||
      a === "phpunit" ||
      a === "vendor/bin/pest" ||
      a === "./vendor/bin/pest" ||
      a === "vendor/bin/phpunit" ||
      a === "./vendor/bin/phpunit" ||
      a === "vendor/phpunit/phpunit/phpunit" ||
      a === "vendor/pestphp/pest/bin/pest"
    ) {
      i++;
      continue;
    }
    break;
  }

  while (i < args.length) {
    const arg = args[i];

    if (arg === "--filter") {
      i++;
      if (i < args.length) {
        options.scope = "filter";
        options.filter = sanitizeCliParam(args[i]);
      }
      i++;
      continue;
    }

    if (arg.startsWith("--filter=")) {
      options.scope = "filter";
      options.filter = sanitizeCliParam(arg.slice("--filter=".length));
      i++;
      continue;
    }

    if (arg === "--testsuite") {
      i++;
      if (i < args.length) {
        options.scope = "suite";
        options.suiteName = sanitizeCliParam(args[i]);
      }
      i++;
      continue;
    }

    if (arg.startsWith("--testsuite=")) {
      options.scope = "suite";
      options.suiteName = sanitizeCliParam(arg.slice("--testsuite=".length));
      i++;
      continue;
    }

    if (arg === "--bail" || arg === "--stop-on-failure") {
      options.bail = true;
      i++;
      continue;
    }

    if (arg === "--no-colors" || arg === "--colors=never") {
      options.colors = false;
      i++;
      continue;
    }

    if (arg === "--colors" || arg === "--colors=always") {
      options.colors = true;
      i++;
      continue;
    }

    // Direct test file or directory target (e.g. tests/Unit/MoneyTest.php or tests/Unit)
    if (!arg.startsWith("-")) {
      const sanitized = sanitizeTestPath(arg);
      if (sanitized) {
        options.scope = "file";
        options.filePath = sanitized;
        i++;
        continue;
      }
    }

    // Pass through safe flags like --compact, --profile, --log-junit, etc.
    if (arg.startsWith("-")) {
      remainingArgs.push(arg);
    }

    i++;
  }

  options.rawArgs = remainingArgs;
  return options;
}

/**
 * Determine whether a command line invocation is a testing command.
 */
export function isTestCommand(head: string, args: string[]): boolean {
  if (head === "pest" || head === "phpunit") return true;
  if (head === "vendor/bin/pest" || head === "./vendor/bin/pest") return true;
  if (head === "vendor/bin/phpunit" || head === "./vendor/bin/phpunit") return true;

  if (head === "artisan" && args.length > 0 && args[0] === "test") return true;
  if (head === "php") {
    // Check if php args invoke artisan test (including when -d flags are used)
    const parsed = parsePhpCliArgs(args);
    if (parsed.commandType === "artisan" && parsed.artisanArgs && parsed.artisanArgs[0] === "test") {
      return true;
    }
    if (parsed.commandType === "script" && parsed.scriptPath) {
      const script = parsed.scriptPath;
      if (
        script === "vendor/bin/pest" ||
        script === "./vendor/bin/pest" ||
        script === "vendor/bin/phpunit" ||
        script === "./vendor/bin/phpunit" ||
        script === "vendor/phpunit/phpunit/phpunit" ||
        script === "vendor/pestphp/pest/bin/pest"
      ) {
        return true;
      }
    }
    if (args.length > 0) {
      if (args[0] === "artisan" && args.length > 1 && args[1] === "test") return true;
      if (args[0] === "vendor/bin/pest" || args[0] === "./vendor/bin/pest") return true;
      if (args[0] === "vendor/bin/phpunit" || args[0] === "./vendor/bin/phpunit") return true;
      if (args[0] === "vendor/phpunit/phpunit/phpunit") return true;
      if (args[0] === "vendor/pestphp/pest/bin/pest") return true;
    }
  }

  return false;
}

/**
 * Format compact test summary metrics for Terminal.
 * Example output:
 *   358 tests · 344 passed · 7 failed · 7 errors · 28.3s
 *   10 tests · 10 passed · 1.4s
 */
export function formatTestMetrics(summary: TestSuiteSummary, durationMs: number): string {
  const parts: string[] = [];
  const total = (summary as any).total ?? summary.tests ?? 0;
  parts.push(`${total} ${total === 1 ? "test" : "tests"}`);

  const passed = summary.passed ?? 0;
  if (passed > 0 || total === 0) {
    parts.push(`${passed} passed`);
  }

  const failed = summary.failed ?? 0;
  if (failed > 0) {
    parts.push(`${failed} failed`);
  }

  const errors = summary.errors ?? (summary as any).error ?? 0;
  if (errors > 0) {
    parts.push(`${errors} ${errors === 1 ? "error" : "errors"}`);
  }

  const skipped = summary.skipped ?? 0;
  if (skipped > 0) {
    parts.push(`${skipped} skipped`);
  }

  const risky = summary.risky ?? 0;
  if (risky > 0) {
    parts.push(`${risky} risky`);
  }

  const durationSec = durationMs > 0
    ? (durationMs / 1000).toFixed(1)
    : (summary.duration || 0).toFixed(1);
  parts.push(`${durationSec}s`);

  return parts.join(" · ");
}

/**
 * Determine the outcome title for test execution in Terminal.
 */
export function getTestOutcomeTitle(result: { summary: TestSuiteSummary; exitCode: number }): string {
  const { summary, exitCode } = result;
  const total = (summary as any).total ?? summary.tests ?? 0;
  const failed = summary.failed ?? 0;
  const errors = summary.errors ?? (summary as any).error ?? 0;

  if (total === 0 && exitCode !== 0) {
    return "Test execution failed";
  }
  if (failed > 0 || errors > 0 || exitCode !== 0) {
    return "Tests completed with failures";
  }
  if (total === 0) {
    return "No tests found";
  }
  return "All tests passed";
}

/**
 * Build the CLI argument list for Pest or PHPUnit.
 */
export function buildRunnerArguments(
  framework: TestingFramework,
  options: TestRunOptions,
  reportPath: string,
  hasPhpunitXml: boolean
): string[] {
  const binary = framework === "pest" ? "pest" : "phpunit";
  const args: string[] = [binary];

  // 1. Pass configuration file if present
  if (hasPhpunitXml) {
    args.push("--configuration=/workspace/phpunit.xml");
  }

  // 2. Machine-readable JUnit report output
  args.push(`--log-junit=${reportPath}`);

  // 3. Colors
  if (options.colors === false) {
    args.push("--colors=never");
  } else {
    args.push("--colors=always");
  }

  // 4. Bail on first failure if requested
  if (options.bail) {
    args.push("--stop-on-failure");
  }

  // 5. Execution scope
  if (options.scope === "suite" && options.suiteName) {
    args.push(`--testsuite=${options.suiteName}`);
  } else if (options.scope === "filter" && options.filter) {
    args.push(`--filter=${options.filter}`);
  } else if (options.scope === "file" && options.filePath) {
    // Relative path preferred by Pest and PHPUnit
    const rel = options.filePath.replace(/^\/workspace\//, "");
    args.push(rel);
  }

  // 6. Additional raw arguments
  if (options.rawArgs && options.rawArgs.length > 0) {
    for (const raw of options.rawArgs) {
      if (raw === "--log-junit" || raw.startsWith("--log-junit=")) continue;
      if (raw === "--configuration" || raw.startsWith("--configuration=")) continue;
      args.push(raw);
    }
  }

  return args;
}

/**
 * Generate PHP code to execute tests in-process within PHP-WASM.
 *
 * CRITICAL ENVIRONMENT ISOLATION & FIXES:
 * 1. Sets APP_ENV=testing, DB_CONNECTION=sqlite, and points DB_DATABASE to the isolated SQLite file.
 * 2. Overrides CACHE_STORE, SESSION_DRIVER, MAIL_MAILER, QUEUE_CONNECTION to array/sync drivers.
 * 3. DOES NOT boot Laravel Console Kernel prior to starting the test runner, preserving pristine
 *    error/exception handler stacks and resolving the 77 "risky tests" warning.
 * 4. Bypasses file shebangs (#!/usr/bin/env php) by calling \Pest\Kernel or \PHPUnit\TextUI\Application directly.
 */
export function generateTestRunnerPhpCode(
  framework: TestingFramework,
  runnerArgv: string[],
  config: {
    isolatedDbPath: string;
    reportXmlPath: string;
    hasPhpunitXml: boolean;
    usesInMemoryDb?: boolean;
  }
): string {
  const argvJson = JSON.stringify(runnerArgv).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const isolatedDb = config.isolatedDbPath.replace(/\\/g, "/");

  const runnerCode =
    framework === "pest"
      ? `
if (class_exists('\\Pest\\TestSuite') && class_exists('\\Pest\\Kernel')) {
    $input = new \\Symfony\\Component\\Console\\Input\\ArgvInput($argv);
    $testSuite = \\Pest\\TestSuite::getInstance('/workspace', $input->getParameterOption('--test-directory', 'tests'));
    $colors = $input->getParameterOption('--colors', 'always') !== 'never';
    $output = new \\Symfony\\Component\\Console\\Output\\ConsoleOutput(\\Symfony\\Component\\Console\\Output\\ConsoleOutput::VERBOSITY_NORMAL, $colors);
    try {
        $kernel = \\Pest\\Kernel::boot($testSuite, $input, $output);
        $exitCode = $kernel->handle($argv, $argv);
        $kernel->terminate();
        exit((int) $exitCode);
    } catch (\\Throwable $e) {
        fwrite(STDERR, (string) $e . PHP_EOL);
        exit(1);
    }
}
`
      : `
if (class_exists('\\PHPUnit\\TextUI\\Application')) {
    try {
        $runner = new \\PHPUnit\\TextUI\\Application();
        $exitCode = $runner->run($argv);
        exit((int) $exitCode);
    } catch (\\Throwable $e) {
        fwrite(STDERR, (string) $e . PHP_EOL);
        exit(1);
    }
}
`;

  const dbConfigPhp = config.usesInMemoryDb
    ? `putenv('DB_DATABASE=:memory:');
$_ENV['DB_DATABASE'] = ':memory:';
$_SERVER['DB_DATABASE'] = ':memory:';`
    : `$isolatedDb = '${isolatedDb}';
putenv("DB_DATABASE={$isolatedDb}");
$_ENV['DB_DATABASE'] = $isolatedDb;
$_SERVER['DB_DATABASE'] = $isolatedDb;`;

  return `<?php
// Ensure workspace directory
chdir('/workspace');

// 1. ISOLATE ENVIRONMENT (CRITICAL FOR SAFETY & REPRODUCIBILITY)
putenv('APP_ENV=testing');
$_ENV['APP_ENV'] = 'testing';
$_SERVER['APP_ENV'] = 'testing';

putenv('DB_CONNECTION=sqlite');
$_ENV['DB_CONNECTION'] = 'sqlite';
$_SERVER['DB_CONNECTION'] = 'sqlite';

${dbConfigPhp}

putenv('CACHE_STORE=array');
$_ENV['CACHE_STORE'] = 'array';
$_SERVER['CACHE_STORE'] = 'array';

putenv('SESSION_DRIVER=array');
$_ENV['SESSION_DRIVER'] = 'array';
$_SERVER['SESSION_DRIVER'] = 'array';

putenv('MAIL_MAILER=array');
$_ENV['MAIL_MAILER'] = 'array';
$_SERVER['MAIL_MAILER'] = 'array';

putenv('QUEUE_CONNECTION=sync');
$_ENV['QUEUE_CONNECTION'] = 'sync';
$_SERVER['QUEUE_CONNECTION'] = 'sync';

// Clear cached bootstrap files and overrides so testing never uses preview cache paths
$cacheDir = '/workspace/bootstrap/cache';
if (is_dir($cacheDir)) {
    $cacheFiles = [
        'config.playground.php',
        'services.playground.php',
        'packages.playground.php',
        'routes.playground.php',
        'events.playground.php',
        'config.php',
        'services.php',
        'packages.php',
        'routes-v7.php',
        'events.php'
    ];
    foreach ($cacheFiles as $f) {
        $p = $cacheDir . '/' . $f;
        if (file_exists($p)) @unlink($p);
    }
}

// Clear cache env variables
putenv('APP_ROUTES_CACHE');
unset($_ENV['APP_ROUTES_CACHE'], $_SERVER['APP_ROUTES_CACHE']);
putenv('APP_CONFIG_CACHE');
unset($_ENV['APP_CONFIG_CACHE'], $_SERVER['APP_CONFIG_CACHE']);
putenv('APP_PACKAGES_CACHE');
unset($_ENV['APP_PACKAGES_CACHE'], $_SERVER['APP_PACKAGES_CACHE']);
putenv('APP_SERVICES_CACHE');
unset($_ENV['APP_SERVICES_CACHE'], $_SERVER['APP_SERVICES_CACHE']);
putenv('APP_EVENTS_CACHE');
unset($_ENV['APP_EVENTS_CACHE'], $_SERVER['APP_EVENTS_CACHE']);

// Consistent localhost URL for testing HTTP requests
putenv('APP_URL=http://localhost');
$_ENV['APP_URL'] = 'http://localhost';
$_SERVER['APP_URL'] = 'http://localhost';
$_SERVER['HTTP_HOST'] = 'localhost';
$_SERVER['SERVER_NAME'] = 'localhost';
$_SERVER['SERVER_PORT'] = '80';
$_SERVER['HTTPS'] = 'off';

// Standard streams
if (!defined('STDIN')) define('STDIN', fopen('php://stdin', 'r'));
if (!defined('STDOUT')) define('STDOUT', fopen('php://stdout', 'w'));
if (!defined('STDERR')) define('STDERR', fopen('php://stderr', 'w'));

// Load Composer autoloader
if (!file_exists('/workspace/vendor/autoload.php')) {
    fwrite(STDERR, "vendor/autoload.php not found. Please run composer install first." . PHP_EOL);
    exit(1);
}
require_once '/workspace/vendor/autoload.php';

// Prepare arguments for in-process runner
$argv = json_decode('${argvJson}', true) ?: [];
$_SERVER['argv'] = $argv;
$_SERVER['argc'] = count($argv);

// Note: Do NOT boot \\Illuminate\\Contracts\\Console\\Kernel here!
// Running in a clean state avoids corrupting PHPUnit error/exception handlers.

${runnerCode}

// Fallback if target classes could not be loaded
if (class_exists('\\PHPUnit\\TextUI\\Application')) {
    try {
        $runner = new \\PHPUnit\\TextUI\\Application();
        exit((int) $runner->run($argv));
    } catch (\\Throwable $e) {
        fwrite(STDERR, (string) $e . PHP_EOL);
        exit(1);
    }
}

fwrite(STDERR, "No compatible testing runner (Pest or PHPUnit) could be initialized from vendor." . PHP_EOL);
exit(1);
`;
}

/**
 * Splits a raw failure/error XML body into message text and stack trace.
 */
export function splitFailureBody(rawBody: string): { message: string; trace: string } {
  const trimmed = (rawBody || "").trim();
  if (!trimmed) return { message: "", trace: "" };

  const lines = trimmed.split(/\r?\n/);
  const msgLines: string[] = [];
  const traceLines: string[] = [];
  let inTrace = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmedLine = line.trim();

    // Recognize stack trace frame headers:
    // 1. Absolute paths: /workspace/...:186 or C:\...:186
    // 2. Relative paths: tests/...:40, vendor/...:12, app/...:15
    // 3. PHP backtraces: #0 /workspace/...:15 or #0 [internal function]
    // 4. "at /workspace/..." or "at tests/..."
    const isFrame =
      /^(?:#\d+\s+|at\s+)?(?:\/|[a-zA-Z]:[\\/]|(?:tests|vendor|app|src|bootstrap)\/)[^\s:]+\.(?:php|phtml|inc)(?::\d+|\(\d+\))/i.test(trimmedLine) ||
      /^#\d+\s+\[internal function\]/i.test(trimmedLine);

    if (!inTrace) {
      if (isFrame) {
        inTrace = true;
        traceLines.push(line);
      } else {
        // If an empty line is immediately followed by a frame, treat everything after as trace
        if (trimmedLine === "") {
          const nextNonEmpty = lines.slice(i + 1).find((l) => l.trim() !== "");
          if (
            nextNonEmpty &&
            (/^(?:#\d+\s+|at\s+)?(?:\/|[a-zA-Z]:[\\/]|(?:tests|vendor|app|src|bootstrap)\/)[^\s:]+\.(?:php|phtml|inc)(?::\d+|\(\d+\))/i.test(nextNonEmpty.trim()) ||
              /^#\d+\s+\[internal function\]/i.test(nextNonEmpty.trim()))
          ) {
            inTrace = true;
            continue;
          }
        }
        msgLines.push(line);
      }
    } else {
      traceLines.push(line);
    }
  }

  const message = msgLines.join("\n").trim();
  const trace = traceLines.join("\n").trim();

  if (!message && traceLines.length > 0) {
    return { message: traceLines[0], trace: traceLines.slice(1).join("\n").trim() };
  }

  return { message, trace };
}

/**
 * Resolves the most accurate source file and line from testcase metadata and failure stack trace.
 * Avoids choosing internal eval frames or vendor framework code.
 */
export function extractSourceLocation(
  file: string,
  xmlLine?: number,
  trace?: string
): { file: string; line?: number; locationString: string } {
  let cleanFile = (file || "").replace(/^\/workspace\//, "").replace(/\\/g, "/");

  if (!trace) {
    const locStr = cleanFile ? (xmlLine ? `${cleanFile}:${xmlLine}` : cleanFile) : "";
    return { file: cleanFile, line: xmlLine, locationString: locStr };
  }

  // 1. Search for the specific test file in the stack trace
  if (cleanFile) {
    const escaped = cleanFile.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const testFileRegex = new RegExp(`(?:/workspace/)?${escaped}(?::|\\()(\\d+)`, "i");
    const match = trace.match(testFileRegex);
    if (match && match[1]) {
      const lineNum = parseInt(match[1], 10);
      if (!isNaN(lineNum) && lineNum > 0) {
        return { file: cleanFile, line: lineNum, locationString: `${cleanFile}:${lineNum}` };
      }
    }
  }

  // 2. Search for any test or app project frame outside vendor and eval
  const frameRegex = /(?:^|\n)(?:#\d+\s+|at\s+)?(?:\/workspace\/)?((?:tests|app|src)\/[^\s:()]+\.php)(?::|\()(\d+)/i;
  const frameMatch = trace.match(frameRegex);
  if (frameMatch && frameMatch[1] && frameMatch[2]) {
    const frameFile = frameMatch[1].replace(/^\/workspace\//, "");
    const lineNum = parseInt(frameMatch[2], 10);
    if (!isNaN(lineNum) && lineNum > 0) {
      return { file: frameFile, line: lineNum, locationString: `${frameFile}:${lineNum}` };
    }
  }

  // 3. Fallback to XML line if provided
  const locStr = cleanFile ? (xmlLine ? `${cleanFile}:${xmlLine}` : cleanFile) : "";
  return { file: cleanFile, line: xmlLine, locationString: locStr };
}

export interface AssertionDetails {
  summary: string;
  expected?: string;
  actual?: string;
  expectedLabel?: string;
  actualLabel?: string;
  additionalMessage?: string;
}

/**
 * Parses assertion details (expected, actual, and summary) from failure message.
 * Does not invent values if not provided by the test runner.
 */
export function extractAssertionDetails(
  message?: string,
  type?: string
): AssertionDetails {
  const text = (message || "").trim();

  // If there's an error type and it's not an ExpectationFailedException
  if (type && !type.includes("ExpectationFailed") && !type.includes("Assertion")) {
    return {
      summary: text || `${type} encountered`
    };
  }

  if (!text) {
    return { summary: "Assertion failed" };
  }

  // Pattern 1: Laravel HTTP response status code
  // E.g.: "Expected response status code [200] but received 404."
  // or "Expected response status code [200] but received [404]."
  const statusMatch = text.match(
    /Expected (?:response )?status(?: code)?\s*[:\[]?\s*(\d+)\]?\s*but received\s*\[?(\d+)\]?/i
  );
  if (statusMatch) {
    return {
      summary: "Assertion failed",
      expected: statusMatch[1],
      actual: statusMatch[2],
      expectedLabel: "Expected response status",
      actualLabel: "Actual response status"
    };
  }

  // Pattern 2a: Explicit Expected / Actual block
  // E.g.:
  // Expected: 'GY-2'
  // Actual:   'GY-1'
  const expActMatch = text.match(/Expected:\s*([^\r\n]+)\s*\n\s*Actual:\s*([^\r\n]+)/i);
  if (expActMatch) {
    return {
      summary: "Assertion failed",
      expected: expActMatch[1].trim(),
      actual: expActMatch[2].trim(),
      expectedLabel: "Expected",
      actualLabel: "Actual"
    };
  }

  // Pattern 2b: PHPUnit diff output
  if (text.includes("--- Expected") && text.includes("+++ Actual")) {
    const expMatch = text.match(/-\s*([^\r\n]+)/);
    const actMatch = text.match(/\+\s*([^\r\n]+)/);
    if (expMatch && actMatch) {
      return {
        summary: "Assertion failed",
        expected: expMatch[1].trim(),
        actual: actMatch[1].trim(),
        expectedLabel: "Expected",
        actualLabel: "Actual"
      };
    }
  }

  // Pattern 3: "Failed asserting that <actual> matches expected <expected>."
  const matchesExpected = text.match(
    /Failed asserting that\s+(.*?)\s+matches expected\s+(.*?)\.?$/is
  );
  if (matchesExpected) {
    return {
      summary: "Assertion failed",
      expected: matchesExpected[2].trim(),
      actual: matchesExpected[1].trim(),
      expectedLabel: "Expected",
      actualLabel: "Actual"
    };
  }

  // Pattern 4: "Failed asserting that false is true." / "Failed asserting that true is false."
  const boolMatch = text.match(/Failed asserting that\s+(true|false)\s+is\s+(true|false)\.?/i);
  if (boolMatch) {
    return {
      summary: "Assertion failed",
      expected: boolMatch[2].toLowerCase(),
      actual: boolMatch[1].toLowerCase(),
      expectedLabel: "Expected",
      actualLabel: "Actual"
    };
  }

  // Pattern 5: "Failed asserting that <actual> is identical to <expected>."
  const identicalMatch = text.match(
    /Failed asserting that\s+(.*?)\s+is (?:identical to|equal to)\s+(.*?)\.?$/is
  );
  if (identicalMatch) {
    return {
      summary: "Assertion failed",
      expected: identicalMatch[2].trim(),
      actual: identicalMatch[1].trim(),
      expectedLabel: "Expected",
      actualLabel: "Actual"
    };
  }

  // Pattern 6: If it starts with "Failed asserting that ...", use that as the summary
  if (text.startsWith("Failed asserting that")) {
    const lines = text.split(/\r?\n/).filter(Boolean);
    const firstLine = lines[0];
    const rest = lines.slice(1).join("\n").trim();
    return {
      summary: firstLine,
      additionalMessage: rest || undefined
    };
  }

  // Default: Use message as summary
  const lines = text.split(/\r?\n/).filter(Boolean);
  return {
    summary: lines[0] || "Assertion failed",
    additionalMessage: lines.length > 1 ? lines.slice(1).join("\n") : undefined
  };
}

/**
 * Combines XML attribute message with XML body content into clean message and trace.
 */
export function parseFailureBody(
  attrMsg: string,
  bodyContent: string,
  type?: string
): { message: string; trace: string } {
  const { message: bodyMsg, trace } = splitFailureBody(bodyContent);

  let message = "";
  if (attrMsg && bodyMsg) {
    if (bodyMsg.includes(attrMsg)) {
      message = bodyMsg;
    } else if (attrMsg.includes(bodyMsg)) {
      message = attrMsg;
    } else {
      message = `${attrMsg}\n${bodyMsg}`;
    }
  } else {
    message = attrMsg || bodyMsg;
  }

  return { message, trace: trace || (attrMsg ? bodyContent : "") };
}

/**
 * Parse machine-readable JUnit XML report into structured test results.
 */
export function parseJUnitReportXml(
  xmlContent: string,
  stdout = "",
  stderr = ""
): { summary: TestSuiteSummary; cases: TestCaseResult[] } {
  const cases: TestCaseResult[] = [];
  const riskyMap = parseRiskyTestsFromOutput(stdout);

  // Match all <testcase ...> ... </testcase> or <testcase .../>
  const testcaseRegex = /<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/gi;
  let match: RegExpExecArray | null;

  while ((match = testcaseRegex.exec(xmlContent)) !== null) {
    const attrsStr = match[1];
    const bodyStr = match[3] || "";

    const name = extractAttr(attrsStr, "name") || "unknown";
    const classname = extractAttr(attrsStr, "classname") || extractAttr(attrsStr, "class") || "";
    const file = extractAttr(attrsStr, "file") || "";
    const lineStr = extractAttr(attrsStr, "line");
    const line = lineStr ? parseInt(lineStr, 10) : undefined;
    const assertions = parseInt(extractAttr(attrsStr, "assertions") || "0", 10);
    const duration = parseFloat(extractAttr(attrsStr, "time") || "0");

    let status: TestCaseResult["status"] = "passed";
    let message: string | undefined;
    let trace: string | undefined;
    let type: string | undefined;

    // Check failure
    const failureMatch = /<failure\b([^>]*?)>([\s\S]*?)<\/failure>/i.exec(bodyStr);
    if (failureMatch) {
      status = "failed";
      type = extractAttr(failureMatch[1], "type") || undefined;
      const attrMsg = decodeXmlEntities(extractAttr(failureMatch[1], "message") || "");
      const bodyContent = decodeXmlEntities(failureMatch[2].trim());
      const parsed = parseFailureBody(attrMsg, bodyContent, type);
      message = parsed.message;
      trace = parsed.trace;
    } else {
      // Check error
      const errorMatch = /<error\b([^>]*?)>([\s\S]*?)<\/error>/i.exec(bodyStr);
      if (errorMatch) {
        status = "error";
        type = extractAttr(errorMatch[1], "type") || undefined;
        const attrMsg = decodeXmlEntities(extractAttr(errorMatch[1], "message") || "");
        const bodyContent = decodeXmlEntities(errorMatch[2].trim());
        const parsed = parseFailureBody(attrMsg, bodyContent, type);
        message = parsed.message;
        trace = parsed.trace;
      } else {
        // Check skipped
        const skippedMatch = /<skipped\b/i.test(bodyStr) || /<skipped\/>/i.test(bodyStr);
        if (skippedMatch) {
          status = "skipped";
        }
      }
    }

    // Check if test was flagged as risky in console output
    if (status === "passed") {
      const cleanName = name.replace(/^dataset\s*/i, "").trim();
      for (const [riskyName, riskyReason] of riskyMap.entries()) {
        if (name.includes(riskyName) || cleanName.includes(riskyName) || riskyName.includes(cleanName)) {
          status = "risky";
          message = riskyReason;
          break;
        }
      }
    }

    const parsedLoc = extractSourceLocation(file, line, trace);
    const assertion =
      status === "failed" || status === "error"
        ? extractAssertionDetails(message, type)
        : undefined;

    cases.push({
      name,
      suite: classname,
      file: parsedLoc.file,
      line: parsedLoc.line,
      status,
      assertions: isNaN(assertions) ? 0 : assertions,
      duration: isNaN(duration) ? 0 : duration,
      message,
      trace,
      type,
      location: parsedLoc.locationString || undefined,
      expected: assertion?.expected,
      actual: assertion?.actual,
      expectedLabel: assertion?.expectedLabel,
      actualLabel: assertion?.actualLabel,
      failureSummary: assertion?.summary
    });
  }

  // Calculate summary
  let passed = 0;
  let failed = 0;
  let errors = 0;
  let risky = 0;
  let skipped = 0;
  let assertions = 0;
  let duration = 0;

  for (const c of cases) {
    assertions += c.assertions;
    duration += c.duration;
    switch (c.status) {
      case "passed":
        passed++;
        break;
      case "failed":
        failed++;
        break;
      case "error":
        errors++;
        break;
      case "risky":
        risky++;
        break;
      case "skipped":
        skipped++;
        break;
    }
  }

  // If JUnit reported 0 cases but tests were run, fallback to stdout parser
  if (cases.length === 0) {
    return parseRawTestOutput(stdout, stderr);
  }

  return {
    summary: {
      tests: cases.length,
      assertions,
      passed,
      failed,
      errors,
      risky,
      skipped,
      duration: Math.round(duration * 1000) / 1000
    },
    cases
  };
}

/**
 * Extract risky tests and reasons from PHPUnit / Pest console output.
 */
export function parseRiskyTestsFromOutput(stdout: string): Map<string, string> {
  const riskyMap = new Map<string, string>();
  if (!stdout.includes("risky test") && !stdout.includes("Risky:")) {
    return riskyMap;
  }

  // Matches section:
  // There were X risky tests:
  // 1) P\Tests\Unit\MoneyTest::__pest_evaluable_...
  // * Test code or tested code removed error handlers other than its own
  const riskySectionMatch = stdout.match(/There were \d+ risky tests?:([\s\S]*?)(?=(?:\n\n[A-Z\s!]+|\n\nTime:|\nOK|\nFAILURES|\z))/i);
  if (!riskySectionMatch) {
    return riskyMap;
  }

  const section = riskySectionMatch[1];
  const items = section.split(/\n\s*\d+\)\s+/).filter(Boolean);

  for (const item of items) {
    const lines = item.trim().split("\n");
    const testHeader = lines[0] || "";
    const reasons = lines
      .filter((l) => l.trim().startsWith("*"))
      .map((l) => l.trim().replace(/^\*\s*/, ""))
      .join("; ");

    // Extract method or description
    const cleanHeader = testHeader
      .replace(/^P\\Tests\\/, "Tests\\")
      .replace(/::__pest_evaluable_/, "::")
      .trim();

    riskyMap.set(cleanHeader, reasons || "Test considered risky by PHPUnit");
  }

  return riskyMap;
}

/**
 * Fallback parser for raw PHPUnit / Pest text output when XML is unavailable.
 */
export function parseRawTestOutput(
  stdout: string,
  stderr = ""
): { summary: TestSuiteSummary; cases: TestCaseResult[] } {
  let tests = 0;
  let assertions = 0;
  let passed = 0;
  let failed = 0;
  let errors = 0;
  let risky = 0;
  let skipped = 0;
  let duration = 0;

  const combined = `${stdout}\n${stderr}`;

  // Time: 00:00.530, Memory: 62.50 MB
  const timeMatch = combined.match(/Time:\s*([0-9:]+(?:\.[0-9]+)?)/i);
  if (timeMatch) {
    const parts = timeMatch[1].split(":");
    if (parts.length === 2) {
      duration = parseFloat(parts[0]) * 60 + parseFloat(parts[1]);
    } else {
      duration = parseFloat(parts[0]);
    }
  }

  // Pest style:
  // Tests:    8 passed (15 assertions)
  // Tests:    8 passed, 1 failed (15 assertions)
  const pestMatch = combined.match(/Tests:\s*([^(\n]+)(?:\(([^)]+)\))?/i);
  if (pestMatch) {
    const parts = pestMatch[1].split(",");
    for (const p of parts) {
      const numMatch = p.match(/(\d+)\s*([a-zA-Z]+)/);
      if (numMatch) {
        const count = parseInt(numMatch[1], 10);
        const type = numMatch[2].toLowerCase();
        if (type.startsWith("pass")) passed = count;
        else if (type.startsWith("fail")) failed = count;
        else if (type.startsWith("err")) errors = count;
        else if (type.startsWith("risk")) risky = count;
        else if (type.startsWith("skip") || type.startsWith("todo")) skipped = count;
      }
    }
    if (pestMatch[2]) {
      const assertMatch = pestMatch[2].match(/(\d+)\s*assertions?/i);
      if (assertMatch) assertions = parseInt(assertMatch[1], 10);
    }
    tests = passed + failed + errors + risky + skipped;
  }

  // Standard PHPUnit style:
  // OK (8 tests, 15 assertions)
  // FAILURES! Tests: 85, Assertions: 310, Failures: 4.
  // ERRORS! Tests: 78, Assertions: 287, Errors: 4, Failures: 3, Risky: 77.
  const phpunitOkMatch = combined.match(/OK\s*\((\d+)\s*tests?,\s*(\d+)\s*assertions?\)/i);
  if (phpunitOkMatch) {
    tests = parseInt(phpunitOkMatch[1], 10);
    assertions = parseInt(phpunitOkMatch[2], 10);
    passed = tests;
  }

  const phpunitFailMatch = combined.match(/(?:FAILURES!|ERRORS!)[^\n]*\n?Tests:\s*(\d+),\s*Assertions:\s*(\d+)([^\n.]*)/i);
  if (phpunitFailMatch) {
    tests = parseInt(phpunitFailMatch[1], 10);
    assertions = parseInt(phpunitFailMatch[2], 10);
    const rest = phpunitFailMatch[3] || "";
    const fMatch = rest.match(/Failures:\s*(\d+)/i);
    if (fMatch) failed = parseInt(fMatch[1], 10);
    const eMatch = rest.match(/Errors:\s*(\d+)/i);
    if (eMatch) errors = parseInt(eMatch[1], 10);
    const rMatch = rest.match(/Risky:\s*(\d+)/i);
    if (rMatch) risky = parseInt(rMatch[1], 10);
    const sMatch = rest.match(/Skipped:\s*(\d+)/i);
    if (sMatch) skipped = parseInt(sMatch[1], 10);
    passed = Math.max(0, tests - failed - errors - risky - skipped);
  }

  return {
    summary: {
      tests,
      assertions,
      passed,
      failed,
      errors,
      risky,
      skipped,
      duration: Math.round(duration * 1000) / 1000
    },
    cases: []
  };
}

// Helpers for XML parsing
function extractAttr(attrsStr: string, attrName: string): string | null {
  const reg = new RegExp(`${attrName}=["']([^"']*)["']`, "i");
  const m = reg.exec(attrsStr);
  return m ? m[1] : null;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
