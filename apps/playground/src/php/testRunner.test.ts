import { describe, it, expect } from "vitest";
import {
  detectTestingFramework,
  detectInMemoryDatabaseConfig,
  sanitizeTestPath,
  sanitizeCliParam,
  sanitizeRawArgs,
  parseTestCliArgs,
  isTestCommand,
  formatTestMetrics,
  getTestOutcomeTitle,
  buildRunnerArguments,
  generateTestRunnerPhpCode,
  parseJUnitReportXml,
  parseRiskyTestsFromOutput,
  parseRawTestOutput,
  DEFAULT_ISOLATED_TEST_DB,
  DEFAULT_JUNIT_REPORT_PATH
} from "./testRunner";

describe("Test Execution Layer — Framework & In-Memory Config Detection", () => {
  it("detects in-memory SQLite configuration from phpunit.xml", () => {
    const xmlWithMemory = `
      <phpunit>
        <php>
          <env name="DB_CONNECTION" value="sqlite"/>
          <env name="DB_DATABASE" value=":memory:"/>
        </php>
      </phpunit>
    `;
    expect(detectInMemoryDatabaseConfig(xmlWithMemory)).toBe(true);

    const xmlWithFile = `
      <phpunit>
        <php>
          <env name="DB_DATABASE" value="database/testing.sqlite"/>
        </php>
      </phpunit>
    `;
    expect(detectInMemoryDatabaseConfig(xmlWithFile)).toBe(false);
    expect(detectInMemoryDatabaseConfig("")).toBe(false);
    expect(detectInMemoryDatabaseConfig(null)).toBe(false);
  });
});

describe("Test Execution Layer — Framework Detection", () => {
  it("detects Pest when Pest kernel or tests/Pest.php exists", () => {
    const pestFiles = new Set(["/workspace/vendor/pestphp/pest/src/Kernel.php", "/workspace/tests/Pest.php"]);
    const framework = detectTestingFramework((p) => pestFiles.has(p));
    expect(framework).toBe("pest");
  });

  it("detects PHPUnit when PHPUnit application exists without Pest", () => {
    const phpunitFiles = new Set([
      "/workspace/vendor/phpunit/phpunit/src/TextUI/Application.php",
      "/workspace/phpunit.xml"
    ]);
    const framework = detectTestingFramework((p) => phpunitFiles.has(p));
    expect(framework).toBe("phpunit");
  });

  it("detects PHPUnit when only phpunit.xml exists", () => {
    const files = new Set(["/workspace/phpunit.xml"]);
    const framework = detectTestingFramework((p) => files.has(p));
    expect(framework).toBe("phpunit");
  });

  it("returns unknown when neither Pest nor PHPUnit exists", () => {
    const framework = detectTestingFramework(() => false);
    expect(framework).toBe("unknown");
  });
});

describe("Test Execution Layer — Argument & Path Sanitization", () => {
  it("validates and normalizes valid test file paths", () => {
    expect(sanitizeTestPath("tests/Unit/MoneyTest.php")).toBe("/workspace/tests/Unit/MoneyTest.php");
    expect(sanitizeTestPath("/workspace/tests/Feature/ExampleTest.php")).toBe("/workspace/tests/Feature/ExampleTest.php");
    expect(sanitizeTestPath("tests/Unit")).toBe("/workspace/tests/Unit");
  });

  it("rejects path traversal attacks", () => {
    expect(sanitizeTestPath("../../../etc/passwd")).toBeNull();
    expect(sanitizeTestPath("tests/../../etc/passwd")).toBeNull();
    expect(sanitizeTestPath("tests/..\0/secret")).toBeNull();
  });

  it("rejects paths outside tests directory", () => {
    expect(sanitizeTestPath("app/Models/User.php")).toBeNull();
    expect(sanitizeTestPath(".env")).toBeNull();
    expect(sanitizeTestPath("database/database.sqlite")).toBeNull();
  });

  it("strips dangerous shell metacharacters from parameters", () => {
    expect(sanitizeCliParam("valid-test; rm -rf /")).toBe("valid-test rm -rf /");
    expect(sanitizeCliParam("test && echo hack")).toBe("test  echo hack");
    expect(sanitizeCliParam("`id`")).toBe("id");
    expect(sanitizeCliParam("test | grep foo")).toBe("test  grep foo");
  });

  it("sanitizes raw arguments array", () => {
    const raw = ["--filter=hello", "tests/Unit/MoneyTest.php", "; rm -rf", "--stop-on-failure"];
    const cleaned = sanitizeRawArgs(raw);
    expect(cleaned).toContain("--filter=hello");
    expect(cleaned).toContain("tests/Unit/MoneyTest.php");
    expect(cleaned).toContain("--stop-on-failure");
    expect(cleaned).not.toContain("; rm -rf");
  });
});

describe("Test Execution Layer — CLI Argument Parsing", () => {
  it("identifies all forms of test command invocations", () => {
    expect(isTestCommand("pest", [])).toBe(true);
    expect(isTestCommand("phpunit", [])).toBe(true);
    expect(isTestCommand("vendor/bin/pest", [])).toBe(true);
    expect(isTestCommand("./vendor/bin/pest", [])).toBe(true);
    expect(isTestCommand("vendor/bin/phpunit", [])).toBe(true);
    expect(isTestCommand("artisan", ["test"])).toBe(true);
    expect(isTestCommand("artisan", ["test", "--filter=foo"])).toBe(true);
    expect(isTestCommand("php", ["artisan", "test"])).toBe(true);
    expect(isTestCommand("php", ["vendor/bin/pest"])).toBe(true);
    expect(isTestCommand("php", ["vendor/bin/phpunit"])).toBe(true);

    // Non-test commands
    expect(isTestCommand("artisan", ["migrate"])).toBe(false);
    expect(isTestCommand("php", ["artisan", "route:list"])).toBe(false);
    expect(isTestCommand("composer", ["install"])).toBe(false);
  });

  it("parses filter arguments correctly", () => {
    const parsed1 = parseTestCliArgs(["artisan", "test", "--filter=converts decimal"]);
    expect(parsed1.scope).toBe("filter");
    expect(parsed1.filter).toBe("converts decimal");

    const parsed2 = parseTestCliArgs(["pest", "--filter", "MoneyTest"]);
    expect(parsed2.scope).toBe("filter");
    expect(parsed2.filter).toBe("MoneyTest");
  });

  it("parses testsuite arguments correctly", () => {
    const parsed = parseTestCliArgs(["artisan", "test", "--testsuite=Unit"]);
    expect(parsed.scope).toBe("suite");
    expect(parsed.suiteName).toBe("Unit");
  });

  it("parses specific file arguments correctly", () => {
    const parsed = parseTestCliArgs(["vendor/bin/pest", "tests/Unit/MoneyTest.php"]);
    expect(parsed.scope).toBe("file");
    expect(parsed.filePath).toBe("/workspace/tests/Unit/MoneyTest.php");
  });

  it("parses bail and color options", () => {
    const parsed = parseTestCliArgs(["pest", "--bail", "--no-colors"]);
    expect(parsed.bail).toBe(true);
    expect(parsed.colors).toBe(false);
  });
});

describe("Test Execution Layer — Argument Building & Configuration", () => {
  it("builds Pest argument list with junit logging and configuration", () => {
    const args = buildRunnerArguments("pest", { scope: "all" }, DEFAULT_JUNIT_REPORT_PATH, true);
    expect(args[0]).toBe("pest");
    expect(args).toContain("--configuration=/workspace/phpunit.xml");
    expect(args).toContain(`--log-junit=${DEFAULT_JUNIT_REPORT_PATH}`);
    expect(args).toContain("--colors=always");
  });

  it("builds PHPUnit argument list for a specific suite", () => {
    const args = buildRunnerArguments(
      "phpunit",
      { scope: "suite", suiteName: "Feature", bail: true },
      DEFAULT_JUNIT_REPORT_PATH,
      true
    );
    expect(args[0]).toBe("phpunit");
    expect(args).toContain("--testsuite=Feature");
    expect(args).toContain("--stop-on-failure");
  });

  it("builds argument list for a single file target", () => {
    const args = buildRunnerArguments(
      "pest",
      { scope: "file", filePath: "/workspace/tests/Unit/MoneyTest.php" },
      DEFAULT_JUNIT_REPORT_PATH,
      false
    );
    expect(args).toContain("tests/Unit/MoneyTest.php");
    expect(args).not.toContain("--configuration=/workspace/phpunit.xml");
  });
});

describe("Test Execution Layer — PHP In-Process Bootstrap Code", () => {
  it("generates strict environment isolation variables", () => {
    const phpCode = generateTestRunnerPhpCode("pest", ["pest"], {
      isolatedDbPath: DEFAULT_ISOLATED_TEST_DB,
      reportXmlPath: DEFAULT_JUNIT_REPORT_PATH,
      hasPhpunitXml: true
    });

    // Verifies strict testing environment isolation
    expect(phpCode).toContain("putenv('APP_ENV=testing');");
    expect(phpCode).toContain("putenv('DB_CONNECTION=sqlite');");
    expect(phpCode).toContain(`$isolatedDb = '${DEFAULT_ISOLATED_TEST_DB}';`);
    expect(phpCode).toContain('putenv("DB_DATABASE={$isolatedDb}");');
    expect(phpCode).toContain("putenv('CACHE_STORE=array');");
    expect(phpCode).toContain("putenv('SESSION_DRIVER=array');");
    expect(phpCode).toContain("putenv('MAIL_MAILER=array');");
    expect(phpCode).toContain("putenv('QUEUE_CONNECTION=sync');");

    // Verifies route and config cache clearing and consistent localhost URL
    expect(phpCode).toContain("putenv('APP_ROUTES_CACHE');");
    expect(phpCode).toContain("putenv('APP_CONFIG_CACHE');");
    expect(phpCode).toContain("putenv('APP_URL=http://localhost');");
    expect(phpCode).toContain("$_SERVER['HTTP_HOST'] = 'localhost';");

    // Verifies that outer Console Kernel boot is OMITTED to prevent 77 risky tests
    expect(phpCode).not.toContain("Illuminate\\Contracts\\Console\\Kernel::class");
  });

  it("sets DB_DATABASE to :memory: when usesInMemoryDb is configured", () => {
    const phpCode = generateTestRunnerPhpCode("pest", ["pest"], {
      isolatedDbPath: DEFAULT_ISOLATED_TEST_DB,
      reportXmlPath: DEFAULT_JUNIT_REPORT_PATH,
      hasPhpunitXml: true,
      usesInMemoryDb: true
    });

    expect(phpCode).toContain("putenv('DB_DATABASE=:memory:');");
    expect(phpCode).toContain("$_ENV['DB_DATABASE'] = ':memory:';");
    expect(phpCode).not.toContain('putenv("DB_DATABASE={$isolatedDb}");');
  });

  it("generates Pest kernel initialization for Pest framework", () => {
    const phpCode = generateTestRunnerPhpCode("pest", ["pest"], {
      isolatedDbPath: DEFAULT_ISOLATED_TEST_DB,
      reportXmlPath: DEFAULT_JUNIT_REPORT_PATH,
      hasPhpunitXml: true
    });

    expect(phpCode).toContain("Pest\\TestSuite::getInstance('/workspace'");
    expect(phpCode).toContain("Pest\\Kernel::boot($testSuite");
  });

  it("generates PHPUnit Application run for PHPUnit framework", () => {
    const phpCode = generateTestRunnerPhpCode("phpunit", ["phpunit"], {
      isolatedDbPath: DEFAULT_ISOLATED_TEST_DB,
      reportXmlPath: DEFAULT_JUNIT_REPORT_PATH,
      hasPhpunitXml: true
    });

    expect(phpCode).toContain("new \\PHPUnit\\TextUI\\Application()");
    expect(phpCode).toContain("$runner->run($argv)");
  });
});

describe("Test Execution Layer — Machine-Readable JUnit Report Parsing", () => {
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Tests\\Unit\\MoneyTest" file="tests/Unit/MoneyTest.php" tests="3" assertions="5" errors="0" failures="1" skipped="0" time="0.35">
    <testcase name="it converts decimal amounts" class="Tests\\Unit\\MoneyTest" classname="Tests.Unit.MoneyTest" file="tests/Unit/MoneyTest.php" line="5" assertions="2" time="0.25"/>
    <testcase name="it handles failing assertion" class="Tests\\Unit\\MoneyTest" classname="Tests.Unit.MoneyTest" file="tests/Unit/MoneyTest.php" line="18" assertions="2" time="0.05">
      <failure message="Failed asserting that two strings are identical.">Expected: 'GY-2'&#10;Actual: 'GY-1'</failure>
    </testcase>
    <testcase name="it handles skipped test" class="Tests\\Unit\\MoneyTest" classname="Tests.Unit.MoneyTest" file="tests/Unit/MoneyTest.php" line="30" assertions="0" time="0.01">
      <skipped/>
    </testcase>
    <testcase name="it handles error" class="Tests\\Unit\\MoneyTest" classname="Tests.Unit.MoneyTest" file="tests/Unit/MoneyTest.php" line="40" assertions="1" time="0.04">
      <error message="SQLSTATE[HY000]: General error: 1 no such table: countries">Trace details here</error>
    </testcase>
  </testsuite>
</testsuites>`;

  it("parses structured test cases accurately from JUnit XML", () => {
    const { summary, cases } = parseJUnitReportXml(sampleXml);

    expect(cases.length).toBe(4);

    // Case 1: passed
    expect(cases[0].name).toBe("it converts decimal amounts");
    expect(cases[0].status).toBe("passed");
    expect(cases[0].assertions).toBe(2);
    expect(cases[0].duration).toBe(0.25);

    // Case 2: failed
    expect(cases[1].name).toBe("it handles failing assertion");
    expect(cases[1].status).toBe("failed");
    expect(cases[1].message).toContain("Failed asserting that two strings are identical.");
    expect(cases[1].trace).toContain("Expected: 'GY-2'");
    expect(cases[1].expected).toBe("'GY-2'");
    expect(cases[1].actual).toBe("'GY-1'");
    expect(cases[1].failureSummary).toBe("Assertion failed");

    // Case 3: skipped
    expect(cases[2].status).toBe("skipped");

    // Case 4: error
    expect(cases[3].status).toBe("error");
    expect(cases[3].message).toContain("no such table: countries");

    // Summary
    expect(summary.tests).toBe(4);
    expect(summary.passed).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.errors).toBe(1);
    expect(summary.assertions).toBe(5);
  });
});

describe("Test Execution Layer — Risky Tests Detection & Diagnostics", () => {
  const riskyStdout = `PHPUnit 12.5.33 by Sebastian Bergmann and contributors.

Runtime:       PHP 8.3.30
Configuration: /workspace/phpunit.xml

RR                                                                  2 / 2 (100%)

Time: 00:00.126, Memory: 62.50 MB

There were 2 risky tests:

1) Tests\\Unit\\MoneyTest::it converts decimal amounts
* Test code or tested code removed error handlers other than its own
* Test code or tested code removed exception handlers other than its own

/workspace/tests/Unit/MoneyTest.php:17

2) Tests\\Unit\\MoneyTest::it renders minor units
* Test code or tested code did not remove its own error handlers

OK, but there were issues!
Tests: 2, Assertions: 4, Risky: 2.`;

  it("extracts risky test names and reasons from stdout", () => {
    const riskyMap = parseRiskyTestsFromOutput(riskyStdout);
    expect(riskyMap.size).toBe(2);

    const reasons = Array.from(riskyMap.values());
    expect(reasons[0]).toContain("removed error handlers other than its own");
    expect(reasons[1]).toContain("did not remove its own error handlers");
  });

  it("marks passing JUnit test cases as risky when flagged in output", () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="Tests\\Unit\\MoneyTest" tests="2">
    <testcase name="it converts decimal amounts" class="Tests\\Unit\\MoneyTest" assertions="2" time="0.05"/>
    <testcase name="it renders minor units" class="Tests\\Unit\\MoneyTest" assertions="2" time="0.05"/>
  </testsuite>
</testsuites>`;

    const { summary, cases } = parseJUnitReportXml(xml, riskyStdout);
    expect(summary.risky).toBe(2);
    expect(summary.passed).toBe(0);
    expect(cases[0].status).toBe("risky");
    expect(cases[0].message).toContain("removed error handlers other than its own");
    expect(cases[1].status).toBe("risky");
  });
});

describe("Test Execution Layer — Raw Output Fallback Parser", () => {
  it("parses PHPUnit successful summary line", () => {
    const stdout = "OK (85 tests, 312 assertions)";
    const { summary } = parseRawTestOutput(stdout);
    expect(summary.tests).toBe(85);
    expect(summary.assertions).toBe(312);
    expect(summary.passed).toBe(85);
    expect(summary.failed).toBe(0);
  });

  it("parses PHPUnit failures summary line", () => {
    const stdout = "FAILURES!\nTests: 85, Assertions: 310, Failures: 4.";
    const { summary } = parseRawTestOutput(stdout);
    expect(summary.tests).toBe(85);
    expect(summary.assertions).toBe(310);
    expect(summary.failed).toBe(4);
    expect(summary.passed).toBe(81);
  });

  it("parses PHPUnit errors & risky summary line", () => {
    const stdout = "ERRORS!\nTests: 78, Assertions: 287, Errors: 4, Failures: 3, Risky: 77.";
    const { summary } = parseRawTestOutput(stdout);
    expect(summary.tests).toBe(78);
    expect(summary.assertions).toBe(287);
    expect(summary.errors).toBe(4);
    expect(summary.failed).toBe(3);
    expect(summary.risky).toBe(77);
  });

  it("parses Pest summary format", () => {
    const stdout = "Tests:    8 passed (15 assertions)\nDuration: 0.24s";
    const { summary } = parseRawTestOutput(stdout);
    expect(summary.tests).toBe(8);
    expect(summary.passed).toBe(8);
    expect(summary.assertions).toBe(15);
  });
});

describe("Test Execution Layer — Test Command Detection & CLI Parsing", () => {
  it("detects supported test execution commands", () => {
    // php artisan test
    expect(isTestCommand("php", ["artisan", "test"])).toBe(true);
    expect(isTestCommand("php", ["artisan", "test", "--filter=test_example"])).toBe(true);
    expect(isTestCommand("php", ["-d", "memory_limit=512M", "artisan", "test"])).toBe(true);

    // artisan test
    expect(isTestCommand("artisan", ["test"])).toBe(true);
    expect(isTestCommand("artisan", ["test", "--bail"])).toBe(true);

    // pest & phpunit
    expect(isTestCommand("pest", [])).toBe(true);
    expect(isTestCommand("phpunit", ["--testsuite=Unit"])).toBe(true);
    expect(isTestCommand("vendor/bin/pest", ["tests/Feature"])).toBe(true);
    expect(isTestCommand("vendor/bin/phpunit", [])).toBe(true);
    expect(isTestCommand("php", ["vendor/bin/pest"])).toBe(true);
    expect(isTestCommand("php", ["vendor/bin/phpunit"])).toBe(true);
  });

  it("never classifies non-test Artisan commands or other commands as tests", () => {
    expect(isTestCommand("php", ["artisan", "route:list"])).toBe(false);
    expect(isTestCommand("php", ["artisan", "migrate"])).toBe(false);
    expect(isTestCommand("php", ["artisan", "db:seed"])).toBe(false);
    expect(isTestCommand("php", ["artisan", "make:model", "Post"])).toBe(false);
    expect(isTestCommand("artisan", ["route:list"])).toBe(false);
    expect(isTestCommand("artisan", ["migrate:status"])).toBe(false);
    expect(isTestCommand("php", ["-v"])).toBe(false);
    expect(isTestCommand("php", ["-r", "echo 1;"])).toBe(false);
    expect(isTestCommand("composer", ["install"])).toBe(false);
    expect(isTestCommand("npm", ["run", "test"])).toBe(false);
  });

  it("skips leading binary/runtime prefixes in parseTestCliArgs", () => {
    // php artisan test --filter="UserTest"
    const parsed1 = parseTestCliArgs(["php", "artisan", "test", "--filter=UserTest"]);
    expect(parsed1.scope).toBe("filter");
    expect(parsed1.filter).toBe("UserTest");

    // php -d memory_limit=512M artisan test tests/Feature/LoginTest.php
    const parsed2 = parseTestCliArgs([
      "php",
      "-d",
      "memory_limit=512M",
      "artisan",
      "test",
      "tests/Feature/LoginTest.php"
    ]);
    expect(parsed2.scope).toBe("file");
    expect(parsed2.filePath).toBe("/workspace/tests/Feature/LoginTest.php");

    // vendor/bin/pest --bail
    const parsed3 = parseTestCliArgs(["vendor/bin/pest", "--bail"]);
    expect(parsed3.bail).toBe(true);
  });
});

describe("Test Execution Layer — Compact Terminal Metrics Formatting", () => {
  it("formats metrics matching the exact required format with failures and errors", () => {
    const summary = {
      tests: 358,
      assertions: 820,
      passed: 344,
      failed: 7,
      errors: 7,
      risky: 0,
      skipped: 0,
      duration: 28.3
    };

    const formatted = formatTestMetrics(summary, 28300);
    expect(formatted).toBe("358 tests · 344 passed · 7 failed · 7 errors · 28.3s");
  });

  it("formats metrics cleanly when all tests pass", () => {
    const summary = {
      tests: 42,
      assertions: 98,
      passed: 42,
      failed: 0,
      errors: 0,
      risky: 0,
      skipped: 0,
      duration: 1.2
    };

    const formatted = formatTestMetrics(summary, 1200);
    expect(formatted).toBe("42 tests · 42 passed · 1.2s");
  });

  it("formats metrics with skipped and risky tests", () => {
    const summary = {
      tests: 10,
      assertions: 20,
      passed: 7,
      failed: 1,
      errors: 0,
      risky: 1,
      skipped: 1,
      duration: 0.5
    };

    const formatted = formatTestMetrics(summary, 500);
    expect(formatted).toBe("10 tests · 7 passed · 1 failed · 1 skipped · 1 risky · 0.5s");
  });

  it("determines correct outcome titles", () => {
    expect(
      getTestOutcomeTitle({
        summary: { tests: 10, assertions: 20, passed: 10, failed: 0, errors: 0, risky: 0, skipped: 0, duration: 1 },
        exitCode: 0
      })
    ).toBe("All tests passed");

    expect(
      getTestOutcomeTitle({
        summary: { tests: 10, assertions: 18, passed: 9, failed: 1, errors: 0, risky: 0, skipped: 0, duration: 1 },
        exitCode: 1
      })
    ).toBe("Tests completed with failures");

    expect(
      getTestOutcomeTitle({
        summary: { tests: 0, assertions: 0, passed: 0, failed: 0, errors: 0, risky: 0, skipped: 0, duration: 0 },
        exitCode: 0
      })
    ).toBe("No tests found");

    expect(
      getTestOutcomeTitle({
        summary: { tests: 0, assertions: 0, passed: 0, failed: 0, errors: 0, risky: 0, skipped: 0, duration: 0 },
        exitCode: 1
      })
    ).toBe("Test execution failed");
  });
});
