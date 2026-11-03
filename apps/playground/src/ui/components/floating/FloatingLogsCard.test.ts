import { describe, it, expect, vi } from "vitest";
import React from "react";
import fs from "fs";
import path from "path";
import { renderToStaticMarkup } from "react-dom/server";
import {
  FloatingLogsCard,
  parseLogEntry,
  formatTimeOnly,
  formatFullTimestamp
} from "./FloatingLogsCard";
import type { LogEntry } from "../../../php/client";

describe("FloatingLogsCard & Log Parser", () => {
  const sampleLogs: LogEntry[] = [
    {
      ts: "2026-11-03T11:00:50.000Z",
      source: "worker",
      level: "info",
      message: "restoreOverlay: unzipped 51 files (persistVendor=false)"
    },
    {
      ts: "2026-11-03T11:00:50.500Z",
      source: "sw",
      level: "warn",
      message: "blocked outbound request: https://fonts.bunny.net/css?family=figtree:400,600&display=swap",
      data: { url: "https://fonts.bunny.net/css?family=figtree:400,600&display=swap", method: "GET" }
    },
    {
      ts: "2026-11-03T11:00:50.800Z",
      source: "preview",
      level: "info",
      message: "GET / → 200 (269ms)",
      data: { method: "GET", url: "http://localhost/hello", status: 200, ms: 269 }
    },
    {
      ts: "2026-11-03T11:00:51.000Z",
      source: "worker",
      level: "info",
      message: "exportOverlayZip: collected 51 files (vendor=false, hasApp=true)"
    },
    {
      ts: "2026-11-03T11:00:52.000Z",
      source: "preview",
      level: "error",
      message: "PHP Fatal error: Class 'App\\Models\\NonExistent' not found in /workspace/routes/web.php on line 25",
      data: { file: "/workspace/routes/web.php", line: 25 }
    }
  ];

  describe("Log message parsing & summaries", () => {
    it("parses restoreOverlay into clean primary and secondary summaries", () => {
      const parsed = parseLogEntry(sampleLogs[0]);
      expect(parsed.primary).toBe("Project overlay restored");
      expect(parsed.secondary).toBe("51 files restored");
      expect(parsed.category).toBe("Playground Runtime");
    });

    it("parses blocked outbound request with extracted hostname", () => {
      const parsed = parseLogEntry(sampleLogs[1]);
      expect(parsed.primary).toBe("External request blocked");
      expect(parsed.secondary).toBe("fonts.bunny.net");
      expect(parsed.category).toBe("Playground Runtime");
      expect(parsed.url).toContain("fonts.bunny.net");
    });

    it("parses HTTP requests into status string and duration", () => {
      const parsed = parseLogEntry(sampleLogs[2]);
      expect(parsed.primary).toBe("GET /hello · 200 OK");
      expect(parsed.secondary).toBe("Completed in 269ms");
      expect(parsed.category).toBe("HTTP Request");
      expect(parsed.status).toBe(200);
      expect(parsed.durationMs).toBe(269);
    });

    it("parses exportOverlayZip into clean summary", () => {
      const parsed = parseLogEntry(sampleLogs[3]);
      expect(parsed.primary).toBe("Project files exported");
      expect(parsed.secondary).toBe("51 files collected");
      expect(parsed.category).toBe("Playground Runtime");
    });

    it("parses PHP errors into clean headline and file location", () => {
      const parsed = parseLogEntry(sampleLogs[4]);
      expect(parsed.primary).toContain("Fatal error: Class 'App\\Models\\NonExistent' not found");
      expect(parsed.secondary).toBe("/workspace/routes/web.php:25");
      expect(parsed.category).toBe("Laravel Application");
      expect(parsed.file).toBe("/workspace/routes/web.php");
      expect(parsed.line).toBe(25);
    });

    it("preserves original message when log pattern is not specifically matched", () => {
      const customLog: LogEntry = {
        ts: "2026-11-03T11:00:53.000Z",
        source: "worker",
        level: "info",
        message: "Custom system log line without predefined pattern"
      };
      const parsed = parseLogEntry(customLog);
      expect(parsed.primary).toBe("Custom system log line without predefined pattern");
      expect(parsed.category).toBe("Playground Runtime");
    });

    it("formats timestamps consistently", () => {
      const timeStr = formatTimeOnly("2026-11-03T11:00:50.000Z");
      expect(timeStr).toMatch(/^\d{2}:\d{2}:\d{2}$/);

      const fullTimeStr = formatFullTimestamp("2026-11-03T11:00:50.000Z");
      expect(fullTimeStr).toContain("2026");
    });
  });

  describe("FloatingLogsCard UI & Typography", () => {
    it("renders standardized modal title 'Logs' with 16px 600 weight Inter typography and log entry titles with 14px 500 weight", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: sampleLogs,
          onClose: vi.fn(),
          onClear: vi.fn()
        })
      );

      // Must be named "Logs", not "PHP error log"
      expect(html).toContain("Logs");
      expect(html).not.toContain("PHP error log");
      expect(html).toContain("Application and Playground activity");

      // Verify standardized modal title typography classes (Inter 16px 600 weight 24px line-height #171717)
      expect(html).toContain("text-[16px]");
      expect(html).toContain("font-semibold");
      expect(html).toContain("leading-[24px]");
      expect(html).toContain("text-[#171717]");
      expect(html).toContain("text-[13px]"); // Subtitle

      // Verify log entry title typography classes (Inter 14px 500 weight 20px line-height #171717)
      expect(html).toContain("text-[14px]");
      expect(html).toContain("font-medium");
      expect(html).toContain("leading-[20px]");
    });

    it("renders a close button calling onClose", () => {
      const onCloseMock = vi.fn();
      const el = React.createElement(FloatingLogsCard, {
        logs: sampleLogs,
        onClose: onCloseMock,
        onClear: vi.fn()
      });
      expect(el.props.onClose).toBe(onCloseMock);

      const html = renderToStaticMarkup(el);
      expect(html).toContain('title="Close logs"');
      expect(html).toContain('aria-label="Close logs"');
    });

    it("renders search input expanding to fill remaining width and severity filters aligned to right with 12-16px gap", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: sampleLogs,
          onClose: vi.fn(),
          onClear: vi.fn()
        })
      );

      expect(html).toContain('placeholder="Search logs..."');
      expect(html).toContain("All 5");
      expect(html).toContain("Errors 1");
      expect(html).toContain("Warnings 1");
      expect(html).toContain("Info 3");

      const filePath = path.resolve(__dirname, "./FloatingLogsCard.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Verify flex layout expanding search and keeping filters aligned to the right
      expect(content).toContain("flex flex-col sm:flex-row sm:items-center");
      expect(content).toContain("min-w-0 flex-1 w-full");
      expect(content).toContain("shrink-0");
      expect(content).not.toContain("sm:justify-between");
      expect(content).not.toContain("sm:max-w-[42%]");
    });

    it("places Copy all and Clear in the footer with visible entry count", () => {
      const onClearMock = vi.fn();
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: sampleLogs,
          onClose: vi.fn(),
          onClear: onClearMock
        })
      );

      // Footer elements
      expect(html).toContain("Showing 5 entries");
      expect(html).toContain("Copy all");
      expect(html).toContain("Clear");

      const filePath = path.resolve(__dirname, "./FloatingLogsCard.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Footer container contains Showing count, Copy all, and Clear
      expect(content).toContain("Showing ${logs.length}");
      expect(content).toContain("copyAllLogs");
      expect(content).toContain("onClear");
    });

    it("keeps entries collapsed by default upon opening the modal", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: sampleLogs,
          onClose: vi.fn(),
          onClear: vi.fn()
        })
      );

      // All rows should have aria-expanded="false"
      expect(html).toContain('aria-expanded="false"');
      expect(html).not.toContain('aria-expanded="true"');

      // Expanded details ("Raw Message", "Stack Trace", etc.) must NOT be rendered initially
      expect(html).not.toContain("Raw Message");
    });

    it("renders compact log rows with subtle #E5E5E5 dividers and restrained severity badges", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: sampleLogs,
          onClose: vi.fn(),
          onClear: vi.fn()
        })
      );

      // Dividers
      expect(html).toContain("divide-[#E5E5E5]");

      // Restrained severity labels
      expect(html).toContain("INFO");
      expect(html).toContain("WARN");
      expect(html).toContain("ERROR");

      // Summaries from parsed logs
      expect(html).toContain("Project overlay restored");
      expect(html).toContain("51 files restored");
      expect(html).toContain("External request blocked");
      expect(html).toContain("fonts.bunny.net");
      expect(html).toContain("GET /hello · 200 OK");
      expect(html).toContain("Project files exported");
    });

    it("renders clean empty state without fabricating fake logs when logs array is empty", () => {
      const html = renderToStaticMarkup(
        React.createElement(FloatingLogsCard, {
          logs: [],
          onClose: vi.fn(),
          onClear: vi.fn()
        })
      );

      expect(html).toContain("No logs available");
      expect(html).toContain("Application and Playground activity will appear here as you work.");
      expect(html).not.toContain("Laravel Playground initialized. Booting PHP");
    });

    it("ensures log list scrolls independently while header and footer remain fixed", () => {
      const filePath = path.resolve(__dirname, "./FloatingLogsCard.tsx");
      const content = fs.readFileSync(filePath, "utf-8");

      // Scrollable container has overflow-y-auto, flex-1, min-h-0
      expect(content).toContain("overflow-y-auto flex-1 min-h-0");

      // Fixed header and footer have shrink-0
      expect(content).toContain("shrink-0 bg-white border-b border-[#E5E5E5]"); // Header
      expect(content).toContain("shrink-0 font-sans"); // Footer
    });
  });
});
