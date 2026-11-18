import React, { useMemo, useState, useEffect } from "react";
import type { LogEntry } from "../../../php/client";
import { ModalTitle } from "../ModalTitle";

export interface ParsedLog {
  primary: string;
  secondary?: string;
  category: "Laravel Application" | "HTTP Request" | "Playground Runtime";
  url?: string;
  method?: string;
  status?: number;
  durationMs?: number;
  file?: string;
  line?: number;
  stack?: string;
  error?: string;
}

const HTTP_STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  301: "Moved Permanently",
  302: "Found",
  304: "Not Modified",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  405: "Method Not Allowed",
  419: "Page Expired",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
  504: "Gateway Timeout"
};

export function formatTimeOnly(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    const hours = String(d.getHours()).padStart(2, "0");
    const mins = String(d.getMinutes()).padStart(2, "0");
    const secs = String(d.getSeconds()).padStart(2, "0");
    return `${hours}:${mins}:${secs}`;
  } catch {
    return iso;
  }
}

export function formatFullTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZoneName: "short"
    });
  } catch {
    return iso;
  }
}

export function parseLogEntry(item: LogEntry): ParsedLog {
  const msg = (item.message ?? "").trim();
  const data = item.data;

  // 1. Overlay restoration: "restoreOverlay: unzipped 51 files (persistVendor=false)"
  const restoreMatch = msg.match(/^restoreOverlay:\s*unzipped\s+(\d+)\s+files/i);
  if (restoreMatch) {
    const count = restoreMatch[1];
    return {
      primary: "Project overlay restored",
      secondary: `${count} files restored`,
      category: "Playground Runtime"
    };
  }

  // 2. Overlay export: "exportOverlayZip: collected 51 files (vendor=false, hasApp=true)"
  const exportMatch = msg.match(/^exportOverlayZip:\s*collected\s+(\d+)\s+files/i);
  if (exportMatch) {
    const count = exportMatch[1];
    return {
      primary: "Project files exported",
      secondary: `${count} files collected`,
      category: "Playground Runtime"
    };
  }

  // 3. Blocked outbound request: "blocked outbound request: https://fonts.bunny.net/..."
  const blockedMatch = msg.match(/^blocked outbound request:\s*(https?:\/\/[^\s]+)/i);
  if (blockedMatch) {
    const fullUrl = blockedMatch[1];
    let host = fullUrl;
    try {
      host = new URL(fullUrl).hostname;
    } catch {}
    return {
      primary: "External request blocked",
      secondary: host,
      category: "Playground Runtime",
      url: fullUrl,
      method: typeof data?.method === "string" ? data.method : "GET"
    };
  }

  // 4. HTTP requests: "GET / → 200 (269ms)" or data with method & status
  const httpMatch = msg.match(/^([A-Z]+)\s+([^\s→]+)?\s*→\s*(\d+|\?)\s*(?:\((\d+)ms\))?/);
  if (httpMatch || (data && (data.method || data.status !== undefined))) {
    const method = (typeof data?.method === "string" ? data.method : httpMatch ? httpMatch[1] : "GET").toUpperCase();
    const path = typeof data?.url === "string"
      ? (() => {
          try {
            return new URL(data.url).pathname + new URL(data.url).search;
          } catch {
            return data.url;
          }
        })()
      : httpMatch && httpMatch[2]
        ? httpMatch[2]
        : "/";
    const statusNum =
      typeof data?.status === "number"
        ? data.status
        : httpMatch && httpMatch[3] && !isNaN(Number(httpMatch[3]))
          ? Number(httpMatch[3])
          : undefined;
    const duration =
      typeof data?.ms === "number"
        ? data.ms
        : httpMatch && httpMatch[4]
          ? Number(httpMatch[4])
          : undefined;

    const statusStr =
      statusNum !== undefined
        ? `${statusNum} ${HTTP_STATUS_TEXT[statusNum] || ""}`.trim()
        : "Pending";

    const durationStr = duration !== undefined ? `Completed in ${duration}ms` : undefined;

    return {
      primary: `${method} ${path} · ${statusStr}`,
      secondary: durationStr,
      category: "HTTP Request",
      method,
      url: typeof data?.url === "string" ? data.url : undefined,
      status: statusNum,
      durationMs: duration,
      error: typeof data?.errors === "string" ? data.errors : undefined
    };
  }

  // 5. PHP memory_limit
  const memMatch = msg.match(/Playground PHP memory_limit set to ([^\s]+)/i);
  if (memMatch) {
    return {
      primary: "PHP memory limit configured",
      secondary: `memory_limit set to ${memMatch[1]}`,
      category: "Playground Runtime"
    };
  }

  // 6. Runtime rotation / restart
  if (msg.includes("PHP runtime rotated")) {
    return {
      primary: "PHP runtime rotated",
      secondary: typeof data?.reason === "string" ? `Reason: ${data.reason}` : "Runtime recycled",
      category: "Playground Runtime"
    };
  }
  if (msg.includes("Restarting PHP-WASM worker runtime")) {
    return {
      primary: "Restarting PHP runtime",
      secondary: "WebAssembly worker re-initializing",
      category: "Playground Runtime"
    };
  }
  if (msg.includes("PHP-WASM worker runtime restarted successfully")) {
    return {
      primary: "PHP runtime restarted",
      secondary: "Worker operational",
      category: "Playground Runtime"
    };
  }
  if (msg.includes("WebAssembly memory capacity exceeded")) {
    return {
      primary: "WebAssembly memory limit exceeded",
      secondary: "Restarting worker runtime",
      category: "Playground Runtime",
      error: typeof data?.error === "string" ? data.error : undefined
    };
  }

  // 7. Autoload / Adminer tools
  const autoloadMatch = msg.match(/Detected missing required autoload file:\s*([^;]+)/i);
  if (autoloadMatch) {
    return {
      primary: "Missing autoload file patched",
      secondary: autoloadMatch[1].trim(),
      category: "Laravel Application"
    };
  }
  if (msg.includes("Adminer tools")) {
    return {
      primary: "Database tools installed",
      secondary: "/workspace/public/__tools__",
      category: "Playground Runtime"
    };
  }

  // 8. PHP error notices / warnings
  const phpErrorMatch = msg.match(/^PHP\s+([A-Za-z\s]+?):\s+([\s\S]+?)(?:\s+in\s+([^\s]+)\s+on\s+line\s+(\d+))?$/);
  if (phpErrorMatch) {
    const errorType = phpErrorMatch[1].trim();
    const errorBody = phpErrorMatch[2].trim();
    const filePath = phpErrorMatch[3];
    const lineNum = phpErrorMatch[4] ? Number(phpErrorMatch[4]) : undefined;
    return {
      primary: `${errorType}: ${errorBody.split("\n")[0]}`,
      secondary: filePath ? `${filePath}${lineNum ? `:${lineNum}` : ""}` : undefined,
      category: "Laravel Application",
      file: filePath,
      line: lineNum,
      stack: errorBody.includes("\n") ? errorBody : typeof data?.stack === "string" ? data.stack : undefined
    };
  }

  // 9. Composer execution output: "Composer: ..."
  if (msg.startsWith("Composer:")) {
    const detail = msg.replace(/^Composer:\s*/i, "").trim();
    return {
      primary: detail,
      secondary: "Composer Package Manager",
      category: "Playground Runtime",
      error: typeof data?.error === "string" ? data.error : undefined
    };
  }

  // 10. Default fallback: preserves original text without discarding anything
  const firstLine = msg.split("\n")[0];
  const secondLine = msg.includes("\n") ? msg.split("\n").slice(1).join(" ").trim() : undefined;
  const category: ParsedLog["category"] =
    item.source === "preview"
      ? data && (data.method || data.status)
        ? "HTTP Request"
        : "Laravel Application"
      : item.source === "worker"
        ? "Playground Runtime"
        : "Playground Runtime";

  return {
    primary: firstLine || item.message,
    secondary: secondLine,
    category,
    stack: typeof data?.stack === "string" ? data.stack : undefined,
    error: typeof data?.error === "string" ? data.error : typeof data?.errors === "string" ? data.errors : undefined
  };
}

export function FloatingLogsCard({
  logs = [],
  onClose,
  onClear
}: {
  logs: LogEntry[];
  onClose: () => void;
  onClear: () => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "error" | "warn" | "info">("all");
  const [expandedIndices, setExpandedIndices] = useState<Set<number>>(new Set());
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  // Close on Escape key
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Counts based on actual log records
  const counts = useMemo(() => {
    let error = 0;
    let warn = 0;
    let info = 0;
    for (const l of logs) {
      if (l.level === "error") error++;
      else if (l.level === "warn") warn++;
      else info++;
    }
    return { all: logs.length, error, warn, info };
  }, [logs]);

  // Filtered and searched logs
  const filteredLogs = useMemo(() => {
    return logs
      .map((item, originalIndex) => ({ item, originalIndex }))
      .filter(({ item }) => {
        if (filter !== "all" && item.level !== filter) return false;
        if (query.trim()) {
          const q = query.toLowerCase();
          const parsed = parseLogEntry(item);
          const searchPool = [
            item.message,
            parsed.primary,
            parsed.secondary,
            parsed.category,
            parsed.url,
            parsed.method,
            parsed.file,
            parsed.error,
            parsed.stack,
            item.source,
            item.level
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();

          return searchPool.includes(q);
        }
        return true;
      });
  }, [logs, filter, query]);

  function toggleExpand(index: number) {
    setExpandedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }

  function copyLogItem(item: LogEntry, index: number) {
    const time = formatFullTimestamp(item.ts);
    const parsed = parseLogEntry(item);
    const details = [
      `Timestamp: ${time}`,
      `Severity: ${item.level.toUpperCase()}`,
      `Source: ${parsed.category} (${item.source})`,
      `Summary: ${parsed.primary}`,
      parsed.secondary ? `Detail: ${parsed.secondary}` : null,
      parsed.method ? `Method: ${parsed.method}` : null,
      parsed.url ? `URL: ${parsed.url}` : null,
      parsed.status !== undefined ? `Status: ${parsed.status}` : null,
      parsed.durationMs !== undefined ? `Duration: ${parsed.durationMs}ms` : null,
      parsed.file ? `File: ${parsed.file}${parsed.line ? `:${parsed.line}` : ""}` : null,
      parsed.error ? `Error: ${parsed.error}` : null,
      parsed.stack ? `Stack Trace:\n${parsed.stack}` : null,
      `Raw Message: ${item.message}`,
      item.data && Object.keys(item.data).length > 0 ? `Data: ${JSON.stringify(item.data, null, 2)}` : null
    ]
      .filter(Boolean)
      .join("\n");

    navigator.clipboard?.writeText(details).catch(() => {});
    setCopiedIndex(index);
    setTimeout(() => setCopiedIndex(null), 1500);
  }

  function copyAllLogs() {
    if (!filteredLogs.length) return;
    const text = filteredLogs
      .map(({ item }) => {
        const time = formatTimeOnly(item.ts);
        const parsed = parseLogEntry(item);
        let line = `[${time}] [${item.level.toUpperCase()}] [${parsed.category}] ${parsed.primary}`;
        if (parsed.secondary) line += ` (${parsed.secondary})`;
        line += `\nRaw: ${item.message}`;
        return line;
      })
      .join("\n\n");

    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 1500);
  }

  return (
    <div
      className="fixed bottom-[156px] left-1/2 -translate-x-1/2 z-40 w-[740px] max-w-[96vw] h-[520px] max-h-[calc(100vh-190px)] bg-white text-[#171717] rounded-2xl shadow-[0_25px_60px_-15px_rgba(0,0,0,0.35)] ring-1 ring-black/5 overflow-hidden flex flex-col animate-in fade-in zoom-in-95 duration-150"
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-modal="true"
      aria-label="Logs"
    >
      {/* ============================================================== */}
      {/* 1. FIXED HEADER: Title, Subtitle, Close, Search + Filters row  */}
      {/* ============================================================== */}
      <div className="shrink-0 bg-white border-b border-[#E5E5E5]">
        {/* Title and Close */}
        <div className="flex items-start justify-between px-6 pt-5 pb-2.5">
          <div>
            <ModalTitle>Logs</ModalTitle>
            <p className="text-[13px] font-normal leading-[18px] text-[#6B6B6B] mt-0.5 font-sans">
              Application and Playground activity
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-[#71717A] hover:bg-[#F8F8F8] hover:text-[#171717] transition cursor-pointer"
            title="Close logs"
            aria-label="Close logs"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Search on Left (expanding), Severity Filters on Right in ONE Row */}
        <div className="px-6 pb-3 pt-1">
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-3.5 w-full">
            {/* Search Input: expands to occupy all remaining available width */}
            <div className="relative min-w-0 flex-1 w-full">
              <div className="absolute left-3 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-[#71717A]">
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="11" cy="11" r="8" />
                  <path d="m21 21-4.3-4.3" />
                </svg>
              </div>
              <input
                className="w-full rounded-lg border border-[#E5E5E5] bg-white pl-8 pr-7 py-1.5 text-[13px] text-[#171717] placeholder-[#71717A] outline-none focus:border-red-500 focus:ring-1 focus:ring-red-500 shadow-2xs transition font-sans"
                placeholder="Search logs..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              {query ? (
                <button
                  type="button"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#71717A] hover:text-[#171717] p-0.5 rounded cursor-pointer"
                  onClick={() => setQuery("")}
                  title="Clear search"
                >
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              ) : null}
            </div>

            {/* Severity Filters: All, Errors, Warnings, Info */}
            <div className="flex items-center gap-1 sm:gap-1.5 shrink-0 flex-wrap">
              <button
                type="button"
                className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition cursor-pointer ${
                  filter === "all"
                    ? "bg-[#171717] text-white font-medium"
                    : "text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F8F8F8]"
                }`}
                onClick={() => setFilter("all")}
              >
                All {counts.all}
              </button>
              <button
                type="button"
                className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition cursor-pointer ${
                  filter === "error"
                    ? "bg-[#FEE2E2] text-[#991B1B] font-medium border border-[#FECACA]"
                    : "text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F8F8F8]"
                }`}
                onClick={() => setFilter("error")}
              >
                Errors {counts.error}
              </button>
              <button
                type="button"
                className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition cursor-pointer ${
                  filter === "warn"
                    ? "bg-[#FEF3C7] text-[#92400E] font-medium border border-[#FDE68A]"
                    : "text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F8F8F8]"
                }`}
                onClick={() => setFilter("warn")}
              >
                Warnings {counts.warn}
              </button>
              <button
                type="button"
                className={`rounded-lg px-2.5 py-1 text-[12px] font-medium transition cursor-pointer ${
                  filter === "info"
                    ? "bg-[#F3F4F6] text-[#171717] font-medium border border-[#E5E7EB]"
                    : "text-[#6B6B6B] hover:text-[#171717] hover:bg-[#F8F8F8]"
                }`}
                onClick={() => setFilter("info")}
              >
                Info {counts.info}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ============================================================== */}
      {/* 2. SCROLLABLE LOG ENTRIES LIST                                  */}
      {/* ============================================================== */}
      <div className="overflow-y-auto flex-1 min-h-0 divide-y divide-[#E5E5E5] bg-white">
        {!filteredLogs.length ? (
          <div className="py-16 px-6 text-center text-[13px] text-[#6B6B6B] font-sans">
            {!logs.length ? (
              <div>
                <p className="font-medium text-[#171717]">No logs available</p>
                <p className="text-[#6B6B6B] mt-1">Application and Playground activity will appear here as you work.</p>
              </div>
            ) : query.trim() ? (
              <div>
                <p className="font-medium text-[#171717]">No logs matching &ldquo;{query}&rdquo;</p>
                <p className="text-[#6B6B6B] mt-1">Try refining your search terms or clearing the filter.</p>
              </div>
            ) : (
              <div>
                <p className="font-medium text-[#171717]">No {filter} logs found</p>
                <p className="text-[#6B6B6B] mt-1">There are no records matching the selected severity level.</p>
              </div>
            )}
          </div>
        ) : (
          filteredLogs.map(({ item, originalIndex }) => {
            const isExpanded = expandedIndices.has(originalIndex);
            const parsed = parseLogEntry(item);
            const timeStr = formatTimeOnly(item.ts);

            return (
              <div
                key={`${item.ts}_${originalIndex}`}
                className="group px-6 py-3 hover:bg-[#F8F8F8] transition cursor-pointer select-none"
                onClick={() => toggleExpand(originalIndex)}
                role="button"
                tabIndex={0}
                aria-expanded={isExpanded}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    toggleExpand(originalIndex);
                  }
                }}
              >
                {/* Row Header: Severity + Message + Time + Chevron */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    {/* Severity Badge: 11-12px, weight 500, restrained */}
                    <span
                      className={`inline-block px-1.5 py-0.5 text-[11px] font-medium leading-[14px] rounded uppercase tracking-wider shrink-0 mt-0.5 text-center min-w-[42px] ${
                        item.level === "error"
                          ? "text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA]"
                          : item.level === "warn"
                            ? "text-[#92400E] bg-[#FEF3C7] border border-[#FDE68A]"
                            : "text-[#4B5563] bg-[#F3F4F6] border border-[#E5E7EB]"
                      }`}
                    >
                      {item.level === "warn" ? "WARN" : item.level.toUpperCase()}
                    </span>

                    {/* Summary and optional secondary detail */}
                    <div className="min-w-0 flex-1">
                      <div className="text-[14px] font-medium leading-[20px] text-[#171717] break-words font-sans">
                        {parsed.primary}
                      </div>
                      {parsed.secondary ? (
                        <div className="text-[13px] font-normal leading-[18px] text-[#6B6B6B] mt-0.5 font-mono break-all">
                          {parsed.secondary}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {/* Timestamp and expand chevron */}
                  <div className="flex items-center gap-2 shrink-0 pt-0.5">
                    <span className="text-[12px] font-medium leading-[16px] text-[#6B6B6B] font-mono tabular-nums">
                      {timeStr}
                    </span>
                    <svg
                      className={`h-3.5 w-3.5 text-[#71717A] group-hover:text-[#171717] transition-transform duration-150 ${
                        isExpanded ? "rotate-180" : ""
                      }`}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5" />
                    </svg>
                  </div>
                </div>

                {/* Inline Expandable Technical Details: Simplified & Lightweight */}
                {isExpanded ? (
                  <div
                    className="mt-2.5 ml-[54px] rounded-lg border border-[#E5E5E5] bg-[#F8F8F8] p-3 text-[12px] space-y-2.5 cursor-auto"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {/* Raw message block */}
                    <div>
                      <div className="text-[11px] font-medium text-[#6B6B6B] uppercase tracking-wider mb-1 font-sans">
                        Raw Message
                      </div>
                      <pre className="font-mono text-[12px] font-normal text-[#171717] bg-white border border-[#E5E5E5] rounded p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed max-h-40 select-text">
                        {item.message}
                      </pre>
                    </div>

                    {/* Technical details grid: compact 2-column layout */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 text-[12px] font-sans">
                      <div>
                        <span className="text-[#6B6B6B]">Timestamp: </span>
                        <span className="text-[#171717] font-mono select-text">{formatFullTimestamp(item.ts)}</span>
                      </div>
                      <div>
                        <span className="text-[#6B6B6B]">Category: </span>
                        <span className="text-[#171717] font-medium select-text">{parsed.category}</span>
                      </div>
                      <div>
                        <span className="text-[#6B6B6B]">Severity: </span>
                        <span className="text-[#171717] uppercase font-medium select-text">{item.level}</span>
                      </div>
                      <div>
                        <span className="text-[#6B6B6B]">Source: </span>
                        <span className="text-[#171717] font-mono select-text">{item.source}</span>
                      </div>
                      {parsed.method ? (
                        <div>
                          <span className="text-[#6B6B6B]">HTTP Method: </span>
                          <span className="text-[#171717] font-mono font-medium select-text">{parsed.method}</span>
                        </div>
                      ) : null}
                      {parsed.status !== undefined ? (
                        <div>
                          <span className="text-[#6B6B6B]">HTTP Status: </span>
                          <span className="text-[#171717] font-mono select-text">{parsed.status}</span>
                        </div>
                      ) : null}
                      {parsed.durationMs !== undefined ? (
                        <div>
                          <span className="text-[#6B6B6B]">Duration: </span>
                          <span className="text-[#171717] font-mono select-text">{parsed.durationMs}ms</span>
                        </div>
                      ) : null}
                      {parsed.file ? (
                        <div className="sm:col-span-2">
                          <span className="text-[#6B6B6B]">Location: </span>
                          <span className="text-[#171717] font-mono break-all select-text">
                            {parsed.file}{parsed.line ? `:${parsed.line}` : ""}
                          </span>
                        </div>
                      ) : null}
                      {parsed.url ? (
                        <div className="sm:col-span-2">
                          <span className="text-[#6B6B6B]">URL: </span>
                          <span className="text-[#171717] font-mono break-all select-text">{parsed.url}</span>
                        </div>
                      ) : null}
                    </div>

                    {/* Stack trace if present */}
                    {parsed.stack ? (
                      <div>
                        <div className="text-[11px] font-medium text-[#6B6B6B] uppercase tracking-wider mb-1 font-sans">
                          Stack Trace
                        </div>
                        <pre className="font-mono text-[12px] text-red-900 bg-red-50/70 border border-red-200/60 rounded p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed max-h-48 select-text">
                          {parsed.stack}
                        </pre>
                      </div>
                    ) : null}

                    {/* Error message if present */}
                    {parsed.error && !parsed.stack ? (
                      <div>
                        <div className="text-[11px] font-medium text-[#6B6B6B] uppercase tracking-wider mb-1 font-sans">
                          Error Details
                        </div>
                        <pre className="font-mono text-[12px] text-red-900 bg-red-50/70 border border-red-200/60 rounded p-2 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed max-h-36 select-text">
                          {parsed.error}
                        </pre>
                      </div>
                    ) : null}

                    {/* Action button */}
                    <div className="pt-1 flex items-center justify-end">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E5E5] bg-white px-2.5 py-1 text-[12px] font-medium text-[#171717] hover:bg-[#F8F8F8] transition shadow-2xs font-sans cursor-pointer"
                        onClick={() => copyLogItem(item, originalIndex)}
                      >
                        {copiedIndex === originalIndex ? (
                          <>
                            <svg className="h-3.5 w-3.5 text-emerald-600" viewBox="0 0 20 20" fill="currentColor">
                              <path fillRule="evenodd" d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z" clipRule="evenodd" />
                            </svg>
                            <span className="text-emerald-700 font-medium">Copied entry</span>
                          </>
                        ) : (
                          <>
                            <svg className="h-3.5 w-3.5 text-[#71717A]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                            </svg>
                            <span>Copy entry</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* ============================================================== */}
      {/* 3. FIXED FOOTER: Count on Left, Copy all + Clear on Right      */}
      {/* ============================================================== */}
      <div className="px-6 py-2.5 border-t border-[#E5E5E5] bg-white text-[13px] text-[#6B6B6B] flex items-center justify-between shrink-0 font-sans">
        <div className="font-normal">
          {filteredLogs.length === logs.length
            ? `Showing ${logs.length} ${logs.length === 1 ? "entry" : "entries"}`
            : `Showing ${filteredLogs.length} of ${logs.length} entries`}
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={!filteredLogs.length}
            className={`text-[13px] font-medium transition px-2 py-1 rounded-lg ${
              filteredLogs.length
                ? "text-[#171717] hover:bg-[#F8F8F8] cursor-pointer"
                : "text-[#71717A]/40 cursor-not-allowed"
            }`}
            onClick={copyAllLogs}
            title="Copy current filtered logs"
          >
            {copiedAll ? (
              <span className="text-emerald-600 font-medium">Copied all!</span>
            ) : (
              <span>Copy all</span>
            )}
          </button>
          <button
            type="button"
            disabled={!logs.length}
            className={`text-[13px] font-medium transition px-2 py-1 rounded-lg ${
              logs.length
                ? "text-[#71717A] hover:text-red-600 hover:bg-[#F8F8F8] cursor-pointer"
                : "text-[#71717A]/40 cursor-not-allowed"
            }`}
            onClick={onClear}
            title="Clear logs from view"
          >
            Clear
          </button>
        </div>
      </div>
    </div>
  );
}
