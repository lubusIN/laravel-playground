import React from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { TerminalTestResults } from "./TerminalTestResults";
import type { TestExecutionResult } from "../../php/testRunner";

describe("TerminalTestResults Component", () => {
  const sampleResult: TestExecutionResult = {
    exitCode: 1,
    framework: "pest",
    isolatedDbUsed: false,
    durationMs: 1420,
    stdout: "Pest test output",
    stderr: "",
    summary: {
      tests: 4,
      assertions: 12,
      passed: 2,
      failed: 1,
      errors: 1,
      risky: 0,
      skipped: 0,
      duration: 1.42
    },
    cases: [
      {
        name: "it renders the admin login page",
        suite: "Tests\\Feature\\AdminPanelRenderingTest",
        file: "tests/Feature/AdminPanelRenderingTest.php",
        line: 11,
        status: "passed",
        assertions: 2,
        duration: 0.35,
        location: "tests/Feature/AdminPanelRenderingTest.php:11"
      },
      {
        name: "it allows active users to access dashboard",
        suite: "Tests\\Feature\\AdminPanelRenderingTest",
        file: "tests/Feature/AdminPanelRenderingTest.php",
        line: 25,
        status: "passed",
        assertions: 2,
        duration: 0.12,
        location: "tests/Feature/AdminPanelRenderingTest.php:25"
      },
      {
        name: "it prevents unauthorized access to settings",
        suite: "Tests\\Feature\\AdminPanelRenderingTest",
        file: "tests/Feature/AdminPanelRenderingTest.php",
        line: 38,
        status: "failed",
        assertions: 1,
        duration: 0.08,
        message: "Expected response status code [403] but received 404.",
        trace: "at tests/Feature/AdminPanelRenderingTest.php:40\n#0 vendor/laravel/framework/src/Illuminate/Testing/TestResponse.php(185)",
        location: "tests/Feature/AdminPanelRenderingTest.php:38"
      },
      {
        name: "it calculates tax amounts accurately",
        suite: "Tests\\Unit\\MoneyTest",
        file: "tests/Unit/MoneyTest.php",
        line: 45,
        status: "error",
        assertions: 0,
        duration: 0.02,
        message: "Call to a member function getTable() on null",
        trace: "at vendor/filament/filament/src/Tables/Concerns/InteractsWithTable.php:120",
        location: "tests/Unit/MoneyTest.php:45"
      }
    ]
  };

  it("renders compact execution summary with metrics, framework, and database mode", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult,
        onRerun: vi.fn(),
        onOpenFile: vi.fn()
      })
    );

    // Headline and framework
    expect(html).toContain("Pest suite");
    expect(html).toContain("1.42s");
    expect(html).toContain("sqlite::memory:");

    // Summary counts
    expect(html).toContain("4 tests");
    expect(html).toContain("12 assertions");
    expect(html).toContain("2 passed");
    expect(html).toContain("1 failed");
    expect(html).toContain("1 error");

    // Action button
    expect(html).toContain("Re-run");
  });

  it("indicates passing status when all tests pass", () => {
    const passedResult: TestExecutionResult = {
      ...sampleResult,
      exitCode: 0,
      summary: {
        tests: 2,
        assertions: 4,
        passed: 2,
        failed: 0,
        errors: 0,
        risky: 0,
        skipped: 0,
        duration: 0.45
      },
      cases: sampleResult.cases.slice(0, 2)
    };

    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: passedResult
      })
    );

    expect(html).toContain("All tests passed");
  });

  it("indicates completed with failures status when test failures or errors exist", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult
      })
    );

    expect(html).toContain("Tests completed with failures");
    // Ensure large yellow badge was removed
    expect(html).not.toContain("Errors Encountered");
  });

  it("indicates isolated disk database when isolatedDbUsed is true", () => {
    const diskResult: TestExecutionResult = {
      ...sampleResult,
      isolatedDbUsed: true
    };

    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: diskResult
      })
    );

    expect(html).toContain("sqlite:isolated");
  });

  it("groups tests by file and displays file breakdown badges", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult
      })
    );

    // File names displayed in group headers
    expect(html).toContain("AdminPanelRenderingTest.php");
    expect(html).toContain("tests/Feature");
    expect(html).toContain("MoneyTest.php");
    expect(html).toContain("tests/Unit");

    // Group breakdown badges
    expect(html).toContain("1 failed");
    expect(html).toContain("1 error");
    expect(html).toContain("2 passed");
  });

  it("renders structured failure details with expected/actual differences, clickable location, and copy error", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult,
        initialExpandedCaseKey: "all"
      })
    );
    expect(html).toContain("Assertion failed");
    expect(html).toContain("Expected response status:");
    expect(html).toContain("403");
    expect(html).toContain("Actual response status:");
    expect(html).toContain("404");
    expect(html).toContain("tests/Feature/AdminPanelRenderingTest.php:38");
    expect(html).toContain("Call to a member function getTable() on null");
    expect(html).toContain("tests/Unit/MoneyTest.php:45");
    expect(html).toContain("Copy error");
    expect(html).toContain("View stack trace");
  });

  it("keeps individual test details collapsed by default initially", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult
      })
    );
    // Test name is visible in row
    expect(html).toContain("it prevents unauthorized access to settings");
    // But expanded details like "Copy error" or "View stack trace" are collapsed initially
    expect(html).not.toContain("Copy error");
    expect(html).not.toContain("View stack trace");
  });

  it("displays running state feedback while tests are actively executing", () => {
    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: sampleResult,
        isRunning: true
      })
    );

    expect(html).toContain("Running tests...");
  });

  it("renders empty state notice when test cases array is empty", () => {
    const emptyResult: TestExecutionResult = {
      ...sampleResult,
      cases: []
    };

    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: emptyResult,
        onSwitchToRaw: vi.fn()
      })
    );

    expect(html).toContain("No test cases reported in report");
    expect(html).toContain("View Raw Output");
  });

  it("renders collapsible View Raw Output disclosure with line count and Copy Raw Output button", () => {
    const rawResult: TestExecutionResult = {
      ...sampleResult,
      stdout: "PHPUnit 12.5.33 by Sebastian Bergmann\n...\nOK (3 tests, 3 assertions)",
      stderr: ""
    };

    const html = renderToString(
      React.createElement(TerminalTestResults, {
        result: rawResult
      })
    );

    // Collapsible disclosure title and line count
    expect(html).toContain("View Raw Output");
    expect(html).toContain("3 lines");
    expect(html).toContain("Copy Raw Output");
    expect(html).toContain("OK (3 tests, 3 assertions)");
  });
});
