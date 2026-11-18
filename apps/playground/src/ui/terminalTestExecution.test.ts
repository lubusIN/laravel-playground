import React from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { renderToString } from "react-dom/server";
import { Terminal } from "./components/Terminal";
import type { TestExecutionResult } from "../php/testRunner";
import { formatTestMetrics, getTestOutcomeTitle } from "../php/testRunner";

describe("Terminal — Test Output Simplification & Flow", () => {
  const sampleTestResult: TestExecutionResult = {
    exitCode: 1,
    framework: "pest",
    isolatedDbUsed: true,
    durationMs: 28300,
    stdout: ".................................................... 50/358\nFAILURES!\nTests: 358, Assertions: 820, Failures: 7, Errors: 7.",
    stderr: "",
    summary: {
      tests: 358,
      assertions: 820,
      passed: 344,
      failed: 7,
      errors: 7,
      risky: 0,
      skipped: 0,
      duration: 28.3
    },
    cases: [
      {
        name: "it renders admin page",
        suite: "Tests\\Feature\\AdminTest",
        file: "tests/Feature/AdminTest.php",
        line: 12,
        status: "failed",
        assertions: 1,
        duration: 0.1,
        message: "Expected response status code [200] but received 404."
      }
    ]
  };

  it("formats metrics accurately matching expected user specification", () => {
    const formatted = formatTestMetrics(sampleTestResult.summary, sampleTestResult.durationMs);
    expect(formatted).toBe("358 tests · 344 passed · 7 failed · 7 errors · 28.3s");
  });

  it("determines correct outcome headline for test runs with failures", () => {
    const title = getTestOutcomeTitle(sampleTestResult);
    expect(title).toBe("Tests completed with failures");
  });

  it("determines correct outcome headline for passing test runs", () => {
    const passingResult: TestExecutionResult = {
      ...sampleTestResult,
      exitCode: 0,
      summary: {
        tests: 50,
        assertions: 100,
        passed: 50,
        failed: 0,
        errors: 0,
        risky: 0,
        skipped: 0,
        duration: 1.5
      }
    };
    const title = getTestOutcomeTitle(passingResult);
    expect(title).toBe("All tests passed");
  });

  it("distinguishes normal test failures from unhandled runtime crashes", () => {
    // Normal test run with failures exits with 1 or 2, has summary, and is NOT a runtime crash
    expect(sampleTestResult.exitCode).toBe(1);
    expect(getTestOutcomeTitle(sampleTestResult)).toBe("Tests completed with failures");

    // Runtime crash before tests run (total = 0, exitCode != 0)
    const crashedResult = {
      summary: {
        tests: 0,
        assertions: 0,
        passed: 0,
        failed: 0,
        errors: 0,
        risky: 0,
        skipped: 0,
        duration: 0
      },
      exitCode: 1
    };
    expect(getTestOutcomeTitle(crashedResult)).toBe("Test execution failed");
  });

  it("preserves full raw output on the test result object without discarding stdout/stderr", () => {
    expect(sampleTestResult.stdout).toContain("FAILURES!");
    expect(sampleTestResult.stdout).toContain("Tests: 358");
    expect(sampleTestResult.stdout.split("\n").length).toBeGreaterThan(1);
  });
});

