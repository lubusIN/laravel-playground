import React, { useMemo, useState } from "react";
import type { TestCaseResult, TestExecutionResult } from "../../php/testRunner";
import { extractAssertionDetails } from "../../php/testRunner";

export interface TerminalTestResultsProps {
  result: TestExecutionResult;
  isRunning?: boolean;
  initialFilter?: FilterStatus;
  initialExpandedCaseKey?: string;
  onRerun?: () => void;
  onOpenFile?: (filePath: string, line?: number) => void;
  onSwitchToRaw?: () => void;
}

type FilterStatus = "all" | "failed" | "error" | "passed" | "skipped" | "risky";

interface FileGroup {
  filePath: string;
  directory: string;
  fileName: string;
  cases: TestCaseResult[];
  passedCount: number;
  failedCount: number;
  errorCount: number;
  skippedCount: number;
  riskyCount: number;
  duration: number;
}

function stripAnsi(str: string): string {
  return str.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, "");
}

export function TerminalTestResults({
  result,
  isRunning = false,
  initialFilter = "all",
  initialExpandedCaseKey,
  onRerun,
  onOpenFile,
  onSwitchToRaw
}: TerminalTestResultsProps) {
  const { summary, cases = [], framework, isolatedDbUsed, durationMs } = result;

  const rawOutput = [result.stdout, result.stderr].filter(Boolean).join("\n\n");
  const rawOutputClean = useMemo(() => stripAnsi(rawOutput).trim(), [rawOutput]);
  const rawOutputLineCount = useMemo(() => {
    if (!rawOutputClean) return 0;
    return rawOutputClean.split("\n").length;
  }, [rawOutputClean]);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<FilterStatus>(initialFilter);

  // Track file group collapse overrides (by default, files with failures/errors are expanded)
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});

  // Individual test details are collapsed by default; only one test detail per file group
  const [expandedCasePerGroup, setExpandedCasePerGroup] = useState<Record<string, string | null>>({});

  // Stack traces collapsed by default
  const [openTraces, setOpenTraces] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Filter cases based on search query and status filter
  const filteredCases = useMemo(() => {
    let list = cases;

    if (statusFilter === "failed") {
      list = list.filter((c) => c.status === "failed");
    } else if (statusFilter === "error") {
      list = list.filter((c) => c.status === "error");
    } else if (statusFilter === "passed") {
      list = list.filter((c) => c.status === "passed");
    } else if (statusFilter === "skipped") {
      list = list.filter((c) => c.status === "skipped");
    } else if (statusFilter === "risky") {
      list = list.filter((c) => c.status === "risky");
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.file.toLowerCase().includes(q) ||
          c.suite.toLowerCase().includes(q) ||
          (c.message && c.message.toLowerCase().includes(q))
      );
    }

    return list;
  }, [cases, statusFilter, searchQuery]);

  // Group filtered cases by test file, sorting failing/error groups first
  const fileGroups = useMemo<FileGroup[]>(() => {
    const map = new Map<string, TestCaseResult[]>();

    for (const testCase of filteredCases) {
      const fileKey = testCase.file || "Other Tests";
      const existing = map.get(fileKey) || [];
      existing.push(testCase);
      map.set(fileKey, existing);
    }

    const groups: FileGroup[] = [];

    for (const [filePath, rawGroupCases] of map.entries()) {
      let passedCount = 0;
      let failedCount = 0;
      let errorCount = 0;
      let skippedCount = 0;
      let riskyCount = 0;
      let duration = 0;

      for (const c of rawGroupCases) {
        duration += c.duration;
        if (c.status === "passed") passedCount++;
        else if (c.status === "failed") failedCount++;
        else if (c.status === "error") errorCount++;
        else if (c.status === "skipped") skippedCount++;
        else if (c.status === "risky") riskyCount++;
      }

      // Sort cases within each file: error and failed first, then risky, skipped, then passed
      const statusPriority: Record<string, number> = {
        error: 0,
        failed: 1,
        risky: 2,
        skipped: 3,
        passed: 4
      };
      const sortedCases = [...rawGroupCases].sort(
        (a, b) => (statusPriority[a.status] ?? 5) - (statusPriority[b.status] ?? 5)
      );

      const normalized = filePath.replace(/\\/g, "/");
      const lastSlash = normalized.lastIndexOf("/");
      const fileName = lastSlash !== -1 ? normalized.slice(lastSlash + 1) : normalized;
      const directory = lastSlash !== -1 ? normalized.slice(0, lastSlash) : "";

      groups.push({
        filePath,
        directory,
        fileName,
        cases: sortedCases,
        passedCount,
        failedCount,
        errorCount,
        skippedCount,
        riskyCount,
        duration
      });
    }

    // Sort groups: files with errors or failures appear first
    groups.sort((a, b) => {
      const aFail = a.failedCount + a.errorCount;
      const bFail = b.failedCount + b.errorCount;
      if (aFail !== bFail) return bFail - aFail;
      return a.filePath.localeCompare(b.filePath);
    });

    return groups;
  }, [filteredCases]);

  const toggleGroup = (filePath: string, defaultCollapsed: boolean) => {
    setCollapsedGroups((prev) => {
      const current = prev[filePath] ?? defaultCollapsed;
      return {
        ...prev,
        [filePath]: !current
      };
    });
  };

  const toggleCase = (groupFilePath: string, caseKey: string) => {
    setExpandedCasePerGroup((prev) => ({
      ...prev,
      [groupFilePath]: prev[groupFilePath] === caseKey ? null : caseKey
    }));
  };

  const collapseAll = () => {
    const all: Record<string, boolean> = {};
    for (const g of fileGroups) {
      all[g.filePath] = true;
    }
    setCollapsedGroups(all);
  };

  const expandAll = () => {
    const all: Record<string, boolean> = {};
    for (const g of fileGroups) {
      all[g.filePath] = false;
    }
    setCollapsedGroups(all);
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // ignore
    }
  };

  const hasFailures = summary.failed > 0;
  const hasErrors = summary.errors > 0;
  const allPassed = summary.tests > 0 && !hasFailures && !hasErrors;
  const couldNotStart = summary.tests === 0 && result.exitCode !== 0 && !isRunning;

  let outcomeHeadline = "Tests completed with failures";
  if (isRunning) {
    outcomeHeadline = "Running tests...";
  } else if (couldNotStart) {
    outcomeHeadline = "Test execution could not start";
  } else if (allPassed) {
    outcomeHeadline = "All tests passed";
  } else if (hasFailures || hasErrors) {
    outcomeHeadline = "Tests completed with failures";
  } else if (summary.tests === 0) {
    outcomeHeadline = "No tests found";
  } else {
    outcomeHeadline = "Tests completed";
  }

  return (
    <div className="flex flex-col h-full bg-[#FAFAFA] text-[#171717] font-sans overflow-hidden select-text">
      {/* 1. Compact Summary Bar */}
      <div className="px-5 py-3 bg-white border-b border-[#E5E5E5] shrink-0">
        {/* Row 1: Headline and Re-run action */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {isRunning ? (
              <svg className="w-4 h-4 text-amber-500 animate-spin shrink-0" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z" />
              </svg>
            ) : couldNotStart ? (
              <svg className="w-4 h-4 text-[#DC2626] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
            ) : allPassed ? (
              <svg className="w-4 h-4 text-[#15803D] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            ) : (
              <svg className="w-4 h-4 text-[#DC2626] shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            )}

            <span className="text-[13px] font-semibold text-[#171717]">
              {outcomeHeadline}
            </span>

            <span className="text-xs text-[#8C95A6]">·</span>
            <span className="text-xs text-[#6B6B6B]">
              {`${framework === "pest" ? "Pest" : "PHPUnit"} suite`}
            </span>

            {isolatedDbUsed ? (
              <span className="text-[11px] text-[#6B6B6B] font-mono bg-[#F5F5F5] px-1.5 py-0.5 rounded border border-[#E5E5E5]">
                sqlite:isolated
              </span>
            ) : (
              <span className="text-[11px] text-[#6B6B6B] font-mono bg-[#F5F5F5] px-1.5 py-0.5 rounded border border-[#E5E5E5]">
                sqlite::memory:
              </span>
            )}
          </div>

          {onRerun && (
            <button
              type="button"
              disabled={isRunning}
              onClick={onRerun}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-[#E5E5E5] bg-white text-[#171717] hover:bg-[#F5F5F5] disabled:opacity-50 transition cursor-pointer"
              title="Re-run test suite"
            >
              <svg className="w-3.5 h-3.5 text-[#6B6B6B]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>Re-run</span>
            </button>
          )}
        </div>

        {/* Row 2: Tests, Assertions, and Duration */}
        <div className="flex items-center gap-1.5 mt-1 text-xs text-[#6B6B6B]">
          <span>{`${summary.tests} tests`}</span>
          <span>·</span>
          <span>{`${summary.assertions} assertions`}</span>
          <span>·</span>
          <span>{summary.duration > 0 ? `${summary.duration}s` : `${Math.round(durationMs / 100) / 10}s`}</span>
        </div>

        {/* Row 3: Breakdown counts */}
        <div className="flex items-center gap-3 mt-1.5 text-xs">
          <span className="font-medium text-[#15803D]">{`${summary.passed} passed`}</span>
          {summary.failed > 0 && (
            <span className="font-medium text-[#DC2626]">{`${summary.failed} failed`}</span>
          )}
          {summary.errors > 0 && (
            <span className="font-medium text-[#D97706]">{`${summary.errors} error${summary.errors > 1 ? "s" : ""}`}</span>
          )}
          {summary.risky > 0 && (
            <span className="font-medium text-amber-700">{`${summary.risky} risky`}</span>
          )}
          {summary.skipped > 0 && (
            <span className="text-[#6B6B6B]">{`${summary.skipped} skipped`}</span>
          )}
        </div>
      </div>

      {/* 2. Filter & Search Toolbar */}
      <div className="px-5 py-2 bg-[#F8F9FA] border-b border-[#E5E5E5] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
        {/* Status Pills */}
        <div className="flex items-center gap-1 overflow-x-auto text-xs">
          <button
            type="button"
            onClick={() => setStatusFilter("all")}
            className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
              statusFilter === "all"
                ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
            }`}
          >
            {`All (${summary.tests})`}
          </button>

          {summary.failed > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter("failed")}
              className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
                statusFilter === "failed"
                  ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                  : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
              }`}
            >
              {`Failed (${summary.failed})`}
            </button>
          )}

          {summary.errors > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter("error")}
              className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
                statusFilter === "error"
                  ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                  : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
              }`}
            >
              {`Errors (${summary.errors})`}
            </button>
          )}

          <button
            type="button"
            onClick={() => setStatusFilter("passed")}
            className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
              statusFilter === "passed"
                ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
            }`}
          >
            {`Passed (${summary.passed})`}
          </button>

          {summary.skipped > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter("skipped")}
              className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
                statusFilter === "skipped"
                  ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                  : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
              }`}
            >
              {`Skipped (${summary.skipped})`}
            </button>
          )}

          {summary.risky > 0 && (
            <button
              type="button"
              onClick={() => setStatusFilter("risky")}
              className={`px-2.5 py-1 rounded-md transition font-medium cursor-pointer ${
                statusFilter === "risky"
                  ? "bg-white text-[#171717] shadow-xs font-semibold border border-[#D4D4D4]"
                  : "text-[#6B6B6B] hover:text-[#171717] hover:bg-black/5 border border-transparent"
              }`}
            >
              {`Risky (${summary.risky})`}
            </button>
          )}
        </div>

        {/* Search Input & Expand/Collapse Toggles */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search tests..."
              className="w-48 sm:w-56 pl-7 pr-6 py-1 bg-white border border-[#E5E5E5] rounded-md text-xs text-[#171717] placeholder:text-[#8C95A6] focus:outline-none focus:border-[#171717] transition"
            />
            <svg
              className="w-3.5 h-3.5 text-[#8C95A6] absolute left-2 top-2"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-1.5 top-1.5 p-0.5 text-[#8C95A6] hover:text-[#171717]"
              >
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            )}
          </div>

          <div className="flex items-center text-xs text-[#6B6B6B]">
            <button
              type="button"
              onClick={collapseAll}
              className="p-1 hover:text-[#171717] hover:bg-white rounded transition cursor-pointer"
              title="Collapse all files"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 15l7-7 7 7" />
              </svg>
            </button>
            <button
              type="button"
              onClick={expandAll}
              className="p-1 hover:text-[#171717] hover:bg-white rounded transition cursor-pointer"
              title="Expand all files"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
              </svg>
            </button>
          </div>
        </div>
      </div>

      {/* 3. Grouped Test List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-5 py-3 space-y-3">
        {fileGroups.length === 0 ? (
          <div className="py-12 text-center text-xs text-[#6B6B6B]">
            {cases.length === 0 ? (
              <div>
                <p className="font-medium text-[#171717] mb-1">No test cases reported in report</p>
                <p>Switch to the Terminal tab to view full raw console logs.</p>
                {onSwitchToRaw && (
                  <button
                    type="button"
                    onClick={onSwitchToRaw}
                    className="mt-3 px-3 py-1.5 rounded-lg border border-[#E5E5E5] bg-white text-xs font-medium text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
                  >
                    View Raw Output
                  </button>
                )}
              </div>
            ) : (
              <div>
                <p className="font-medium text-[#171717] mb-1">No tests match your filter</p>
                <p>Try clearing your search query or switching status filters.</p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery("");
                    setStatusFilter("all");
                  }}
                  className="mt-2 text-xs text-blue-600 hover:underline cursor-pointer"
                >
                  Reset filters
                </button>
              </div>
            )}
          </div>
        ) : (
          fileGroups.map((group) => {
            const groupHasFailures = group.failedCount > 0 || group.errorCount > 0;
            // File groups containing failures/errors are expanded by default; passed files collapsed by default
            const defaultCollapsed = !groupHasFailures;
            const isGroupCollapsed = collapsedGroups[group.filePath] ?? defaultCollapsed;

            return (
              <div
                key={group.filePath}
                className="bg-white border border-[#E5E5E5] rounded-xl shadow-xs overflow-hidden"
              >
                {/* File Group Header */}
                <div
                  onClick={() => toggleGroup(group.filePath, defaultCollapsed)}
                  className={`px-4 py-2.5 flex items-center justify-between cursor-pointer select-none transition ${
                    groupHasFailures
                      ? "bg-red-50/40 hover:bg-red-50/70 border-b border-red-100/60"
                      : "bg-[#FAFAFA] hover:bg-[#F5F5F5] border-b border-[#F0F0F0]"
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <svg
                      className={`w-3.5 h-3.5 text-[#6B6B6B] transition-transform duration-150 shrink-0 ${
                        isGroupCollapsed ? "" : "rotate-90"
                      }`}
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth={2}
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                    </svg>

                    <div className="min-w-0">
                      <span className="font-mono text-xs font-semibold text-[#171717] mr-1.5">
                        {group.fileName}
                      </span>
                      {group.directory && (
                        <span className="font-mono text-[11px] text-[#8C95A6] truncate">
                          {group.directory}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {group.failedCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-red-100 text-red-700">
                        {`${group.failedCount} failed`}
                      </span>
                    )}
                    {group.errorCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-100 text-amber-800">
                        {`${group.errorCount} error${group.errorCount > 1 ? "s" : ""}`}
                      </span>
                    )}
                    {group.passedCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded text-[11px] font-medium text-[#15803D]">
                        {`${group.passedCount} passed`}
                      </span>
                    )}
                    <span className="text-[11px] text-[#8C95A6] font-mono">
                      {Math.round(group.duration * 1000)}ms
                    </span>
                  </div>
                </div>

                {/* Test Cases inside File */}
                {!isGroupCollapsed && (
                  <div className="divide-y divide-[#F0F0F0]">
                    {group.cases.map((testCase, idx) => {
                      const caseKey = `${group.filePath}_${testCase.name}_${idx}`;
                      // Details are collapsed by default; only one test detail expanded per group
                      const isExpanded =
                        expandedCasePerGroup[group.filePath] === caseKey ||
                        initialExpandedCaseKey === caseKey ||
                        initialExpandedCaseKey === "all";
                      const isTraceOpen = openTraces[caseKey] === true;
                      const hasDetail = Boolean(testCase.message || testCase.trace || testCase.expected);

                      const assertion =
                        testCase.expected || testCase.actual || testCase.failureSummary
                          ? {
                              summary:
                                testCase.failureSummary ||
                                (testCase.status === "error" ? testCase.message || "Error" : "Assertion failed"),
                              expected: testCase.expected,
                              actual: testCase.actual,
                              expectedLabel: testCase.expectedLabel || "Expected",
                              actualLabel: testCase.actualLabel || "Actual",
                              additionalMessage:
                                testCase.failureSummary !== testCase.message ? testCase.message : undefined
                            }
                          : extractAssertionDetails(testCase.message, testCase.type);

                      const locationText =
                        testCase.location ||
                        (testCase.file ? (testCase.line ? `${testCase.file}:${testCase.line}` : testCase.file) : "");

                      return (
                        <div key={caseKey} className="group">
                          {/* Test Row */}
                          <div
                            onClick={() => {
                              if (hasDetail) toggleCase(group.filePath, caseKey);
                            }}
                            className={`px-4 py-2 flex items-start justify-between gap-3 text-xs transition ${
                              hasDetail ? "cursor-pointer hover:bg-[#F9FAFB]" : "cursor-default"
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              {/* Status Icon */}
                              <div className="mt-0.5 shrink-0">
                                {testCase.status === "passed" && (
                                  <svg className="w-3.5 h-3.5 text-[#16A34A]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                  </svg>
                                )}
                                {testCase.status === "failed" && (
                                  <svg className="w-3.5 h-3.5 text-[#DC2626]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                                  </svg>
                                )}
                                {testCase.status === "error" && (
                                  <svg className="w-3.5 h-3.5 text-[#D97706]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                  </svg>
                                )}
                                {testCase.status === "risky" && (
                                  <svg className="w-3.5 h-3.5 text-amber-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                                  </svg>
                                )}
                                {testCase.status === "skipped" && (
                                  <svg className="w-3.5 h-3.5 text-[#9CA3AF]" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <circle cx="12" cy="12" r="9" />
                                  </svg>
                                )}
                              </div>

                              {/* Test Name */}
                              <div className="min-w-0">
                                <span className="font-mono text-[13px] leading-tight break-words text-[#171717] font-medium">
                                  {testCase.name}
                                </span>
                              </div>
                            </div>

                            {/* Duration & Expand Chevron */}
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="font-mono text-[11px] text-[#8C95A6]">
                                {testCase.duration > 0
                                  ? `${Math.round(testCase.duration * 1000)}ms`
                                  : "<1ms"}
                              </span>

                              {hasDetail && (
                                <svg
                                  className={`w-3.5 h-3.5 text-[#8C95A6] transition-transform duration-100 ${
                                    isExpanded ? "rotate-180" : ""
                                  }`}
                                  fill="none"
                                  viewBox="0 0 24 24"
                                  stroke="currentColor"
                                  strokeWidth={2}
                                >
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                                </svg>
                              )}
                            </div>
                          </div>

                          {/* Expanded Detail Panel */}
                          {hasDetail && isExpanded && (
                            <div className="px-4 pb-3 pt-2 bg-[#FAFAFA] border-t border-[#F0F0F0] text-xs space-y-2.5">
                              {/* Error / Failure message */}
                              {testCase.status === "error" ? (
                                <div>
                                  {testCase.type && (
                                    <div className="font-mono text-[12px] font-semibold text-[#B45309] mb-1">
                                      {testCase.type}
                                    </div>
                                  )}
                                  <div className="font-sans text-[13px] text-[#171717] font-medium leading-[20px] whitespace-pre-wrap break-words">
                                    {testCase.message || "An unexpected error occurred during test execution."}
                                  </div>
                                </div>
                              ) : (
                                <div>
                                  <div className="font-sans text-[13px] text-[#DC2626] font-semibold leading-[20px]">
                                    {assertion.summary}
                                  </div>
                                  {assertion.additionalMessage && (
                                    <div className="mt-1 font-sans text-[12px] text-[#4A4A4A] leading-[18px] whitespace-pre-wrap break-words">
                                      {assertion.additionalMessage}
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Expected / Actual when available */}
                              {assertion.expected && assertion.actual && (
                                <div className="p-2.5 bg-white rounded-lg border border-[#E5E5E5] font-mono text-[12px] space-y-1">
                                  <div className="flex items-baseline gap-2">
                                    <span className="text-[#6B6B6B] min-w-[170px] shrink-0">
                                      {`${assertion.expectedLabel || "Expected"}:`}
                                    </span>
                                    <span className="text-[#15803D] font-semibold break-all">
                                      {assertion.expected}
                                    </span>
                                  </div>
                                  <div className="flex items-baseline gap-2">
                                    <span className="text-[#6B6B6B] min-w-[170px] shrink-0">
                                      {`${assertion.actualLabel || "Actual"}:`}
                                    </span>
                                    <span className="text-[#DC2626] font-semibold break-all">
                                      {assertion.actual}
                                    </span>
                                  </div>
                                </div>
                              )}

                              {/* Clickable Source Location */}
                              <div className="font-mono text-[12px] pt-1">
                                {locationText ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (onOpenFile && testCase.file) {
                                        onOpenFile(testCase.file, testCase.line);
                                      }
                                    }}
                                    className="text-blue-600 hover:text-blue-800 hover:underline transition cursor-pointer text-left font-mono"
                                    title="Open source file in Editor"
                                  >
                                    {locationText}
                                  </button>
                                ) : (
                                  <span className="text-[#8C95A6]">Location unavailable</span>
                                )}
                              </div>

                              {/* Action Bar: View stack trace on Left, Copy error on Right */}
                              <div className="flex items-center justify-between pt-1 border-t border-[#EAEAEA] text-xs">
                                {testCase.trace ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setOpenTraces((prev) => ({ ...prev, [caseKey]: !prev[caseKey] }));
                                    }}
                                    className="text-[12px] font-mono text-[#6B6B6B] hover:text-[#171717] hover:underline cursor-pointer flex items-center gap-1"
                                  >
                                    <span>{isTraceOpen ? "Hide stack trace" : "View stack trace"}</span>
                                    <svg
                                      className={`w-3 h-3 transition-transform ${isTraceOpen ? "rotate-180" : ""}`}
                                      fill="none"
                                      viewBox="0 0 24 24"
                                      stroke="currentColor"
                                    >
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                    </svg>
                                  </button>
                                ) : (
                                  <div />
                                )}

                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    const copyParts = [
                                      testCase.name,
                                      testCase.type ? `Type: ${testCase.type}` : "",
                                      testCase.message || "",
                                      assertion.expected && assertion.actual
                                        ? `${assertion.expectedLabel || "Expected"}: ${assertion.expected}\n${assertion.actualLabel || "Actual"}: ${assertion.actual}`
                                        : "",
                                      locationText ? `Location: ${locationText}` : "",
                                      testCase.trace ? `\nStack trace:\n${testCase.trace}` : ""
                                    ].filter(Boolean);
                                    handleCopy(caseKey, copyParts.join("\n\n"));
                                  }}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-[#E5E5E5] bg-white text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
                                  title="Copy error details"
                                >
                                  {copiedKey === caseKey ? (
                                    <>
                                      <svg className="w-3 h-3 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                      </svg>
                                      <span className="text-green-600 font-semibold">Copied!</span>
                                    </>
                                  ) : (
                                    <>
                                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                                      </svg>
                                      <span>Copy error</span>
                                    </>
                                  )}
                                </button>
                              </div>

                              {/* Stack Trace Box */}
                              {testCase.trace && isTraceOpen && (
                                <div className="mt-2 p-2.5 bg-[#1E1E1E] text-[#D4D4D4] rounded-lg font-mono text-[11px] leading-[17px] max-h-56 overflow-y-auto whitespace-pre-wrap break-words">
                                  {testCase.trace}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}

        {/* Collapsible Raw Output Disclosure */}
        <details className="mt-4 border border-[#E5E5E5] rounded-xl bg-white overflow-hidden text-xs group">
          <summary className="px-4 py-2.5 bg-[#F9FAFB] hover:bg-[#F3F4F6] cursor-pointer font-medium text-[#171717] flex items-center justify-between select-none list-none">
            <div className="flex items-center gap-2">
              <svg
                className="w-3.5 h-3.5 text-[#6B6B6B] transition-transform group-open:rotate-90"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth={2}
              >
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
              </svg>
              <span className="font-semibold text-[#171717]">View Raw Output</span>
              {rawOutputLineCount > 0 && (
                <span className="text-[11px] font-mono text-[#6B6B6B] bg-[#EAEAEA] px-1.5 py-0.5 rounded">
                  {`${rawOutputLineCount} ${rawOutputLineCount === 1 ? "line" : "lines"}`}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              {rawOutputClean && (
                <button
                  type="button"
                  onClick={() => handleCopy("raw-output", rawOutputClean)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border border-[#E5E5E5] bg-white text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F5F5F5] transition cursor-pointer"
                  title="Copy full raw output"
                >
                  {copiedKey === "raw-output" ? (
                    <>
                      <svg className="w-3 h-3 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                      <span className="text-green-600 font-semibold">Copied!</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                        <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                      </svg>
                      <span>Copy Raw Output</span>
                    </>
                  )}
                </button>
              )}
            </div>
          </summary>
          <div className="p-3.5 bg-[#1E1E1E] text-[#D4D4D4] font-mono text-[11px] leading-[17px] max-h-80 overflow-y-auto whitespace-pre-wrap break-words select-text border-t border-[#E5E5E5]">
            {rawOutputClean ? rawOutputClean : <span className="text-[#8C95A6] italic">(No raw output available)</span>}
          </div>
        </details>
      </div>
    </div>
  );
}
