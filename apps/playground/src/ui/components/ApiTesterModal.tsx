import React, { useEffect, useMemo, useRef, useState } from "react";
import type { PlaygroundApi } from "../../php/client";
import { ModalTitle } from "./ModalTitle";
import type {
  ApiRequestConfig,
  ApiResponseData,
  AuthType,
  BodyType,
  DiscoveredRoute,
  HttpMethod,
  KeyValuePair
} from "../apiTester/types";
import {
  executeApiRequest,
  fetchProjectRoutes,
  formatByteSize,
  formatDuration,
  makePairId,
  parseQueryParamsFromPath,
  redactSensitiveData,
  validateRequestBody
} from "../apiTester/apiTesterService";

export interface ApiTesterModalProps {
  open?: boolean;
  api: PlaygroundApi | null;
  projectId?: string;
  onClose: () => void;
}

const HTTP_METHODS: HttpMethod[] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

export function getMethodColorClass(method: HttpMethod | string): {
  badge: string;
  text: string;
  bg: string;
  border: string;
} {
  switch (method.toUpperCase()) {
    case "GET":
      return {
        badge: "bg-sky-50 text-sky-700 border-sky-200",
        text: "text-sky-700",
        bg: "bg-sky-50",
        border: "border-sky-300"
      };
    case "POST":
      return {
        badge: "bg-emerald-50 text-emerald-700 border-emerald-200",
        text: "text-emerald-700",
        bg: "bg-emerald-50",
        border: "border-emerald-300"
      };
    case "PUT":
      return {
        badge: "bg-amber-50 text-amber-700 border-amber-200",
        text: "text-amber-700",
        bg: "bg-amber-50",
        border: "border-amber-300"
      };
    case "PATCH":
      return {
        badge: "bg-orange-50 text-orange-700 border-orange-200",
        text: "text-orange-700",
        bg: "bg-orange-50",
        border: "border-orange-300"
      };
    case "DELETE":
      return {
        badge: "bg-rose-50 text-rose-700 border-rose-200",
        text: "text-rose-700",
        bg: "bg-rose-50",
        border: "border-rose-300"
      };
    default:
      return {
        badge: "bg-purple-50 text-purple-700 border-purple-200",
        text: "text-purple-700",
        bg: "bg-purple-50",
        border: "border-purple-300"
      };
  }
}

export function getStatusBadgeClass(status: number): string {
  if (status >= 200 && status < 300) {
    return "bg-emerald-50 text-emerald-700 border-emerald-200";
  }
  if (status >= 300 && status < 400) {
    return "bg-blue-50 text-blue-700 border-blue-200";
  }
  if (status >= 400 && status < 500) {
    return "bg-amber-50 text-amber-700 border-amber-200";
  }
  return "bg-rose-50 text-rose-700 border-rose-200";
}

const JSON_TOKEN_REGEX = /("(?:\\u[\da-fA-F]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\btrue\b|\bfalse\b|\bnull\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|[{}[\],:])/g;

export interface JsonToken {
  type: "key" | "string" | "number" | "boolean" | "null" | "punc" | "ws";
  text: string;
}

export function tokenizeJsonLine(line: string): JsonToken[] {
  JSON_TOKEN_REGEX.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  const tokens: JsonToken[] = [];

  while ((match = JSON_TOKEN_REGEX.exec(line)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "ws", text: line.slice(lastIndex, match.index) });
    }
    const val = match[0];
    if (val.endsWith(":")) {
      tokens.push({ type: "key", text: val.slice(0, -1) });
      tokens.push({ type: "punc", text: ":" });
    } else if (val.startsWith('"')) {
      tokens.push({ type: "string", text: val });
    } else if (val === "true" || val === "false") {
      tokens.push({ type: "boolean", text: val });
    } else if (val === "null") {
      tokens.push({ type: "null", text: val });
    } else if (!isNaN(Number(val))) {
      tokens.push({ type: "number", text: val });
    } else {
      tokens.push({ type: "punc", text: val });
    }
    lastIndex = match.index + val.length;
  }

  if (lastIndex < line.length) {
    tokens.push({ type: "ws", text: line.slice(lastIndex) });
  }

  return tokens;
}

export function getJsonTokenClass(type: JsonToken["type"]): string {
  switch (type) {
    case "key":
      return "text-[#0369a1] font-medium"; // Sky-700
    case "string":
      return "text-[#047857]"; // Emerald-700
    case "number":
      return "text-[#2563eb]"; // Blue-600
    case "boolean":
      return "text-[#b45309] font-medium"; // Amber-700
    case "null":
      return "text-[#64748b] italic"; // Slate-500
    case "punc":
      return "text-[#64748b]"; // Slate-500
    default:
      return "text-[#171717]";
  }
}

export function ApiTesterModal({
  open = true,
  api,
  projectId,
  onClose
}: ApiTesterModalProps) {
  // Request configuration state
  const [method, setMethod] = useState<HttpMethod>("GET");
  const [url, setUrl] = useState<string>("/api/users");
  const [activeTab, setActiveTab] = useState<"params" | "headers" | "body" | "auth">("params");
  const [params, setParams] = useState<KeyValuePair[]>([
    { id: makePairId(), key: "", value: "", enabled: true }
  ]);
  const [headers, setHeaders] = useState<KeyValuePair[]>([
    { id: makePairId(), key: "Accept", value: "application/json", enabled: true }
  ]);
  const [bodyType, setBodyType] = useState<BodyType>("none");
  const [bodyText, setBodyText] = useState<string>('{\n  "name": "Example"\n}');
  const [authType, setAuthType] = useState<AuthType>("none");
  const [authToken, setAuthToken] = useState<string>("");
  const [showToken, setShowToken] = useState(false);

  // Response & execution state
  const [response, setResponse] = useState<ApiResponseData | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [activeResponseTab, setActiveResponseTab] = useState<"body" | "headers">("body");
  const [responseFormat, setResponseFormat] = useState<"pretty" | "raw">("pretty");
  const [copied, setCopied] = useState(false);

  // Sequence tracking to avoid stale race conditions
  const requestSeqRef = useRef(0);

  // Route discovery state
  const [showRoutePicker, setShowRoutePicker] = useState(false);
  const [discoveredRoutes, setDiscoveredRoutes] = useState<DiscoveredRoute[]>([]);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routeSearchQuery, setRouteSearchQuery] = useState("");

  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const routePickerRef = useRef<HTMLDivElement | null>(null);

  // Reset request/response state when switching project
  useEffect(() => {
    setResponse(null);
    setRuntimeError(null);
    setDiscoveredRoutes([]);
    setShowRoutePicker(false);
    requestSeqRef.current++;
  }, [projectId]);

  // Handle click outside route picker
  useEffect(() => {
    if (!showRoutePicker) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (routePickerRef.current && !routePickerRef.current.contains(e.target as Node)) {
        setShowRoutePicker(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showRoutePicker]);

  // Sync params to URL query string when params table changes
  const updateUrlFromParams = (newParams: KeyValuePair[]) => {
    setParams(newParams);
    const qIdx = url.indexOf("?");
    const cleanPath = qIdx !== -1 ? url.slice(0, qIdx) : url;
    const searchParams = new URLSearchParams();

    for (const p of newParams) {
      if (p.enabled && p.key.trim()) {
        searchParams.append(p.key.trim(), p.value);
      }
    }

    const qs = searchParams.toString();
    setUrl(qs ? `${cleanPath}?${qs}` : cleanPath);
  };

  // Sync query string from URL bar to params table
  const handleUrlChange = (newUrl: string) => {
    setUrl(newUrl);
    if (newUrl.includes("?")) {
      const { params: extracted } = parseQueryParamsFromPath(newUrl);
      if (extracted.length > 0) {
        setParams(extracted);
      }
    }
  };

  // Fetch registered routes on opening route picker
  const handleToggleRoutePicker = async () => {
    if (showRoutePicker) {
      setShowRoutePicker(false);
      return;
    }

    setShowRoutePicker(true);
    if (discoveredRoutes.length === 0) {
      setRoutesLoading(true);
      try {
        const routes = await fetchProjectRoutes(api);
        setDiscoveredRoutes(routes);
      } catch {
        // ignore
      } finally {
        setRoutesLoading(false);
      }
    }
  };

  // Selecting a discovered route populates method and URL
  const handleSelectRoute = (route: DiscoveredRoute) => {
    let primaryMethod: HttpMethod = "GET";
    const upper = route.method.toUpperCase();
    if (upper.includes("POST")) primaryMethod = "POST";
    else if (upper.includes("PUT")) primaryMethod = "PUT";
    else if (upper.includes("PATCH")) primaryMethod = "PATCH";
    else if (upper.includes("DELETE")) primaryMethod = "DELETE";
    else if (upper.includes("OPTIONS")) primaryMethod = "OPTIONS";
    else if (upper.includes("HEAD")) primaryMethod = "HEAD";

    setMethod(primaryMethod);
    setUrl(route.uri);
    setShowRoutePicker(false);
    setRouteSearchQuery("");

    // If mutating method selected and body is none, suggest json
    if (primaryMethod === "POST" || primaryMethod === "PUT" || primaryMethod === "PATCH") {
      if (bodyType === "none") {
        setBodyType("json");
        setActiveTab("body");
      }
    }

    setTimeout(() => urlInputRef.current?.focus(), 50);
  };

  // Send the HTTP request
  const handleSend = async () => {
    if (isSending) return;

    // Validate JSON before sending
    if (bodyType === "json") {
      const validation = validateRequestBody("json", bodyText);
      if (!validation.valid) {
        setRuntimeError(validation.error || "Invalid JSON syntax");
        setActiveTab("body");
        return;
      }
    }

    setRuntimeError(null);
    setIsSending(true);

    const seq = ++requestSeqRef.current;

    const config: ApiRequestConfig = {
      method,
      url,
      params,
      headers,
      bodyType,
      bodyText,
      authType,
      authToken
    };

    try {
      const origin = typeof window !== "undefined" ? window.location.origin : "http://localhost";
      const res = await executeApiRequest(api, config, origin);
      if (seq !== requestSeqRef.current) return;
      setResponse(res);
      setActiveResponseTab("body");
    } catch (err: any) {
      if (seq !== requestSeqRef.current) return;
      const safeError = redactSensitiveData(err.message || String(err), authToken);
      setRuntimeError(safeError);
    } finally {
      if (seq === requestSeqRef.current) {
        setIsSending(false);
      }
    }
  };

  // Copy response body or headers
  const handleCopyResponse = async () => {
    if (!response) return;
    let textToCopy = "";

    if (activeResponseTab === "headers") {
      textToCopy = Object.entries(response.headers)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
        .join("\n");
    } else {
      // Body tab
      if (responseFormat === "pretty" && response.isJson) {
        if (response.jsonData !== undefined) {
          textToCopy = JSON.stringify(response.jsonData, null, 2);
        } else {
          try {
            textToCopy = JSON.stringify(JSON.parse(response.bodyText), null, 2);
          } catch {
            textToCopy = response.bodyText;
          }
        }
      } else {
        textToCopy = response.bodyText;
      }
    }

    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  // Close on Escape key
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        if (showRoutePicker) {
          setShowRoutePicker(false);
          return;
        }
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, showRoutePicker, onClose]);

  // Keyboard shortcut listener for Cmd+Enter / Ctrl+Enter and Escape
  const handleContainerKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      if (showRoutePicker) {
        setShowRoutePicker(false);
        return;
      }
      onClose();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
      e.preventDefault();
      handleSend();
    }
  };

  // Filtered routes for the route picker
  const filteredRoutes = useMemo(() => {
    if (!routeSearchQuery.trim()) return discoveredRoutes;
    const q = routeSearchQuery.toLowerCase().trim();
    return discoveredRoutes.filter(
      (r) =>
        r.uri.toLowerCase().includes(q) ||
        r.method.toLowerCase().includes(q) ||
        (r.name && r.name.toLowerCase().includes(q))
    );
  }, [discoveredRoutes, routeSearchQuery]);

  // Contextual project modification warning (only for mutating methods)
  const isMutatingMethod = ["POST", "PUT", "PATCH", "DELETE"].includes(method.toUpperCase());

  // Count indicators
  const enabledParamsCount = params.filter((p) => p.enabled && p.key.trim()).length;
  const enabledHeadersCount = headers.filter((h) => h.enabled && h.key.trim()).length;
  const isBodyConfigured = bodyType !== "none" && bodyText.trim().length > 0;
  const isAuthConfigured = authType === "bearer" && authToken.trim().length > 0;

  // Formatted response calculations
  const parsedResponseJson = useMemo(() => {
    if (!response || !response.isJson) return null;
    if (response.jsonData !== undefined) {
      try {
        return JSON.stringify(response.jsonData, null, 2);
      } catch {
        return null;
      }
    }
    try {
      return JSON.stringify(JSON.parse(response.bodyText), null, 2);
    } catch {
      return null;
    }
  }, [response]);

  const jsonLines = useMemo(() => {
    if (!parsedResponseJson) return [];
    return parsedResponseJson.split("\n");
  }, [parsedResponseJson]);

  const isLargeJsonResponse = jsonLines.length > 1500;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-xs animate-in fade-in duration-150"
      onMouseDown={onClose}
    >
      <div
        className="flex w-full max-w-[860px] max-h-[88vh] h-[740px] flex-col overflow-hidden rounded-xl border border-[#DADDE2] bg-white text-[#171717] shadow-xl animate-in zoom-in-95 duration-150 relative font-sans"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleContainerKeyDown}
      >
        {/* ============================================================== */}
        {/* 1. MODAL HEADER */}
        {/* ============================================================== */}
        <div className="flex shrink-0 items-start justify-between border-b border-[#DADDE2] px-6 py-3.5 bg-white">
          <div className="flex items-center gap-3">
            <div>
              <ModalTitle>API Tester</ModalTitle>
              <p className="mt-0.5 text-xs text-[#667085]">
                Send HTTP requests directly to your active Laravel application.
              </p>
            </div>
            {isMutatingMethod && (
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-amber-700 bg-amber-50 rounded-md border border-amber-200 animate-in fade-in duration-100">
                <svg className="w-3 h-3 text-amber-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>This request may modify project data</span>
              </span>
            )}
          </div>

          <button
            type="button"
            className="rounded-lg p-1 text-[#667085] hover:bg-[#F6F6F6] hover:text-[#171717] transition cursor-pointer"
            onClick={onClose}
            aria-label="Close"
            title="Close API Tester (Esc)"
          >
            <svg className="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* ============================================================== */}
        {/* 2. REQUEST URL BAR & SEND ACTION */}
        {/* ============================================================== */}
        <div className="border-b border-[#DADDE2] bg-[#FAFBFB] px-6 py-3 shrink-0 relative">
          <div className="flex items-center gap-2">
            {/* Method Dropdown Selector */}
            <div className="relative shrink-0">
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as HttpMethod)}
                className={`h-[38px] rounded-lg border border-[#DADDE2] bg-white px-3 pr-7 text-xs font-bold cursor-pointer transition focus:outline-none focus:border-[#171717] focus:ring-1 focus:ring-[#171717] appearance-none ${
                  getMethodColorClass(method).text
                }`}
                title="Select HTTP method"
              >
                {HTTP_METHODS.map((m) => (
                  <option key={m} value={m} className="font-semibold text-[#171717]">
                    {m}
                  </option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-[#667085]">
                <svg className="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
            </div>

            {/* URL Input */}
            <div className="relative flex-1">
              <input
                ref={urlInputRef}
                type="text"
                value={url}
                onChange={(e) => handleUrlChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder="/api/users"
                className="h-[38px] w-full rounded-lg border border-[#DADDE2] bg-white px-3 font-mono text-[13px] text-[#171717] placeholder-[#8C95A6] outline-none transition focus:border-[#171717] focus:ring-1 focus:ring-[#171717]"
              />
            </div>

            {/* Browse Routes Toggle Button */}
            <button
              type="button"
              onClick={handleToggleRoutePicker}
              className={`h-[38px] px-3 rounded-lg border text-xs font-medium transition cursor-pointer flex items-center gap-1.5 shrink-0 ${
                showRoutePicker
                  ? "border-[#171717] bg-[#F0F1F3] text-[#171717] font-semibold"
                  : "border-[#DADDE2] bg-white text-[#667085] hover:text-[#171717] hover:bg-[#F6F6F6]"
              }`}
              title="Browse registered application routes"
            >
              <svg className="w-3.5 h-3.5 text-current" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 20l-5.447-2.724A1 1 0 013 16.382V5.618a1 1 0 011.447-.894L9 7m0 13l6-3m-6 3V7m6 10l4.553 2.276A1 1 0 0021 18.382V7.618a1 1 0 00-.553-.894L15 4m0 13V4m0 0L9 7" />
              </svg>
              <span className="hidden sm:inline">Browse Routes</span>
            </button>

            {/* Send Request Action Button */}
            <button
              type="button"
              disabled={isSending}
              onClick={handleSend}
              className="h-[38px] px-5 rounded-lg bg-[#EF3028] text-white hover:bg-[#DC2626] font-semibold text-xs shadow-2xs transition disabled:opacity-50 flex items-center gap-1.5 shrink-0 cursor-pointer"
              title="Send HTTP request (⌘↵ / Ctrl+↵)"
            >
              {isSending ? (
                <>
                  <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                  </svg>
                  <span>Sending…</span>
                </>
              ) : (
                <>
                  <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 12L3.269 3.126A59.768 59.768 0 0121.485 12 59.77 59.77 0 013.27 20.876L5.999 12zm0 0h7.5" />
                  </svg>
                  <span>Send</span>
                </>
              )}
            </button>
          </div>

          {/* ============================================================== */}
          {/* ROUTE PICKER POPOVER DROPDOWN */}
          {/* ============================================================== */}
          {showRoutePicker && (
            <div
              ref={routePickerRef}
              className="absolute left-6 right-6 top-full mt-1.5 z-40 max-h-72 rounded-xl border border-[#DADDE2] bg-white shadow-xl flex flex-col overflow-hidden animate-in fade-in slide-in-from-top-1 duration-100"
            >
              <div className="p-2 border-b border-[#E5E5E5] bg-[#F8F9FA] flex items-center justify-between gap-2">
                <div className="relative flex-1">
                  <input
                    type="text"
                    value={routeSearchQuery}
                    onChange={(e) => setRouteSearchQuery(e.target.value)}
                    placeholder="Search routes (e.g. /api/users, GET, users.index)..."
                    className="w-full pl-8 pr-3 py-1 bg-white border border-[#DADDE2] rounded-lg text-xs font-mono outline-none focus:border-[#171717]"
                    autoFocus
                  />
                  <svg className="w-3.5 h-3.5 text-[#8C95A6] absolute left-2.5 top-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                </div>
                <button
                  type="button"
                  onClick={() => setShowRoutePicker(false)}
                  className="p-1 text-[#8C95A6] hover:text-[#171717] rounded cursor-pointer"
                  title="Close route browser"
                >
                  ✕
                </button>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#F0F1F3]">
                {routesLoading ? (
                  <div className="p-6 text-center text-xs text-[#667085] flex items-center justify-center gap-2">
                    <svg className="w-4 h-4 animate-spin text-amber-600" viewBox="0 0 24 24" fill="none">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z" />
                    </svg>
                    <span>Discovering routes via php artisan route:list…</span>
                  </div>
                ) : filteredRoutes.length === 0 ? (
                  <div className="p-6 text-center text-xs text-[#667085]">
                    {discoveredRoutes.length === 0
                      ? "No registered routes discovered or Artisan route:list returned empty."
                      : "No routes match your search query."}
                  </div>
                ) : (
                  filteredRoutes.map((r, i) => (
                    <div
                      key={`${r.method}_${r.uri}_${i}`}
                      onClick={() => handleSelectRoute(r)}
                      className="px-4 py-2 hover:bg-[#F8F9FA] cursor-pointer flex items-center justify-between text-xs transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border font-mono ${
                            getMethodColorClass(r.method).badge
                          }`}
                        >
                          {r.method}
                        </span>
                        <span className="font-mono text-xs text-[#171717] font-medium truncate">
                          {r.uri}
                        </span>
                      </div>
                      {r.name && (
                        <span className="ml-2 text-[11px] font-sans text-[#8C95A6] truncate shrink-0 max-w-[200px]">
                          {r.name}
                        </span>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        {/* Runtime Error Notice (if execution crashed before HTTP response) */}
        {runtimeError && (
          <div className="px-6 py-2.5 bg-rose-50 border-b border-rose-200 text-xs text-rose-800 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <svg className="w-4 h-4 text-rose-600 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <span className="font-medium">{runtimeError}</span>
            </div>
            <button
              type="button"
              onClick={() => setRuntimeError(null)}
              className="text-rose-500 hover:text-rose-800 font-bold ml-2 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* ============================================================== */}
        {/* 3. SPLIT MAIN AREA: ADAPTIVE REQUEST CONFIG & EXPANDED RESPONSE */}
        {/* ============================================================== */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* Top Section: Request Configuration (Adapts to content height, max-h-[280px]) */}
          <div className="shrink-0 flex flex-col border-b border-[#DADDE2] bg-white max-h-[280px] overflow-hidden">
            {/* Request Configuration Tabs */}
            <div className="flex items-center border-b border-[#E5E5E5] px-6 bg-[#FAFBFB] text-xs font-medium text-[#667085] gap-6 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab("params")}
                className={`py-2.5 border-b-2 font-medium transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === "params"
                    ? "border-[#171717] text-[#171717] font-semibold"
                    : "border-transparent text-[#667085] hover:text-[#171717]"
                }`}
              >
                <span>Params</span>
                {enabledParamsCount > 0 && (
                  <span className="px-1.5 py-0.2 bg-[#EAEAEA] text-[#171717] rounded-full text-[10px] font-bold">
                    {enabledParamsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("headers")}
                className={`py-2.5 border-b-2 font-medium transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === "headers"
                    ? "border-[#171717] text-[#171717] font-semibold"
                    : "border-transparent text-[#667085] hover:text-[#171717]"
                }`}
              >
                <span>Headers</span>
                {enabledHeadersCount > 0 && (
                  <span className="px-1.5 py-0.2 bg-[#EAEAEA] text-[#171717] rounded-full text-[10px] font-bold">
                    {enabledHeadersCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("body")}
                className={`py-2.5 border-b-2 font-medium transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === "body"
                    ? "border-[#171717] text-[#171717] font-semibold"
                    : "border-transparent text-[#667085] hover:text-[#171717]"
                }`}
              >
                <span>Body</span>
                {isBodyConfigured && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Body configured" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("auth")}
                className={`py-2.5 border-b-2 font-medium transition cursor-pointer flex items-center gap-1.5 ${
                  activeTab === "auth"
                    ? "border-[#171717] text-[#171717] font-semibold"
                    : "border-transparent text-[#667085] hover:text-[#171717]"
                }`}
              >
                <span>Auth</span>
                {isAuthConfigured && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" title="Bearer token active" />
                )}
              </button>
            </div>

            {/* Request Configuration Tab Content Area (Scrolls independently if needed) */}
            <div className="overflow-y-auto p-4 bg-white max-h-[220px]">
              {/* Tab: Params */}
              {activeTab === "params" && (
                <div className="space-y-2">
                  <div className="text-[11px] text-[#8C95A6] font-medium mb-1">
                    Query Parameters (appended to URL query string)
                  </div>
                  <div className="space-y-1.5">
                    {params.map((p, idx) => (
                      <div key={p.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={p.enabled}
                          onChange={(e) => {
                            const updated = [...params];
                            updated[idx].enabled = e.target.checked;
                            updateUrlFromParams(updated);
                          }}
                          className="rounded text-[#171717] focus:ring-0 cursor-pointer"
                        />
                        <input
                          type="text"
                          placeholder="Key"
                          value={p.key}
                          onChange={(e) => {
                            const updated = [...params];
                            updated[idx].key = e.target.value;
                            updateUrlFromParams(updated);
                          }}
                          className="flex-1 h-8 px-2.5 bg-[#FAFBFB] border border-[#DADDE2] rounded-lg font-mono text-xs outline-none focus:bg-white focus:border-[#171717]"
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={p.value}
                          onChange={(e) => {
                            const updated = [...params];
                            updated[idx].value = e.target.value;
                            updateUrlFromParams(updated);
                          }}
                          className="flex-1 h-8 px-2.5 bg-[#FAFBFB] border border-[#DADDE2] rounded-lg font-mono text-xs outline-none focus:bg-white focus:border-[#171717]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const updated = params.filter((item) => item.id !== p.id);
                            updateUrlFromParams(
                              updated.length ? updated : [{ id: makePairId(), key: "", value: "", enabled: true }]
                            );
                          }}
                          className="p-1 text-[#8C95A6] hover:text-[#DC2626] cursor-pointer"
                          title="Remove parameter"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      updateUrlFromParams([...params, { id: makePairId(), key: "", value: "", enabled: true }]);
                    }}
                    className="mt-1.5 text-xs font-semibold text-[#171717] hover:underline cursor-pointer inline-flex items-center gap-1"
                  >
                    <span>+</span>
                    <span>Add Parameter</span>
                  </button>
                </div>
              )}

              {/* Tab: Headers */}
              {activeTab === "headers" && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] text-[#8C95A6] font-medium">HTTP Request Headers</span>
                    <button
                      type="button"
                      onClick={() => {
                        setHeaders([
                          { id: makePairId(), key: "Accept", value: "application/json", enabled: true },
                          { id: makePairId(), key: "Content-Type", value: "application/json", enabled: true }
                        ]);
                      }}
                      className="text-[11px] text-[#667085] hover:text-[#171717] underline cursor-pointer"
                    >
                      Reset JSON defaults
                    </button>
                  </div>

                  <div className="space-y-1.5">
                    {headers.map((h, idx) => (
                      <div key={h.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={h.enabled}
                          onChange={(e) => {
                            const updated = [...headers];
                            updated[idx].enabled = e.target.checked;
                            setHeaders(updated);
                          }}
                          className="rounded text-[#171717] focus:ring-0 cursor-pointer"
                        />
                        <input
                          type="text"
                          placeholder="Header (e.g. Accept, Content-Type)"
                          value={h.key}
                          onChange={(e) => {
                            const updated = [...headers];
                            updated[idx].key = e.target.value;
                            setHeaders(updated);
                          }}
                          className="flex-1 h-8 px-2.5 bg-[#FAFBFB] border border-[#DADDE2] rounded-lg font-mono text-xs outline-none focus:bg-white focus:border-[#171717]"
                        />
                        <input
                          type="text"
                          placeholder="Value"
                          value={h.value}
                          onChange={(e) => {
                            const updated = [...headers];
                            updated[idx].value = e.target.value;
                            setHeaders(updated);
                          }}
                          className="flex-1 h-8 px-2.5 bg-[#FAFBFB] border border-[#DADDE2] rounded-lg font-mono text-xs outline-none focus:bg-white focus:border-[#171717]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const updated = headers.filter((item) => item.id !== h.id);
                            setHeaders(
                              updated.length ? updated : [{ id: makePairId(), key: "", value: "", enabled: true }]
                            );
                          }}
                          className="p-1 text-[#8C95A6] hover:text-[#DC2626] cursor-pointer"
                          title="Remove header"
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setHeaders([...headers, { id: makePairId(), key: "", value: "", enabled: true }]);
                    }}
                    className="mt-1.5 text-xs font-semibold text-[#171717] hover:underline cursor-pointer inline-flex items-center gap-1"
                  >
                    <span>+</span>
                    <span>Add Header</span>
                  </button>
                </div>
              )}

              {/* Tab: Body */}
              {activeTab === "body" && (
                <div className="flex flex-col space-y-2">
                  {/* Body Type Selection: None | JSON | Text */}
                  <div className="flex items-center justify-between shrink-0">
                    <div className="flex items-center gap-4 text-xs font-medium text-[#171717]">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="bodyType"
                          checked={bodyType === "none"}
                          onChange={() => setBodyType("none")}
                        />
                        <span>None</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="bodyType"
                          checked={bodyType === "json"}
                          onChange={() => setBodyType("json")}
                        />
                        <span>JSON</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="bodyType"
                          checked={bodyType === "text"}
                          onChange={() => setBodyType("text")}
                        />
                        <span>Raw Text</span>
                      </label>
                    </div>

                    {bodyType === "json" && (
                      <button
                        type="button"
                        onClick={() => {
                          try {
                            const parsed = JSON.parse(bodyText);
                            setBodyText(JSON.stringify(parsed, null, 2));
                          } catch {
                            // ignore
                          }
                        }}
                        className="text-[11px] font-medium text-[#667085] hover:text-[#171717] underline cursor-pointer"
                      >
                        Format JSON
                      </button>
                    )}
                  </div>

                  {bodyType === "none" ? (
                    <div className="py-4 text-center text-xs text-[#8C95A6] italic">
                      {method === "GET" || method === "HEAD"
                        ? "GET requests typically do not have a request body."
                        : "This request has no body payload."}
                    </div>
                  ) : (
                    <div className="flex flex-col">
                      <textarea
                        value={bodyText}
                        onChange={(e) => setBodyText(e.target.value)}
                        placeholder={bodyType === "json" ? '{\n  "key": "value"\n}' : "Enter raw text..."}
                        className="w-full h-[120px] p-2.5 rounded-lg border border-[#DADDE2] bg-[#FAFBFB] font-mono text-xs text-[#171717] outline-none focus:bg-white focus:border-[#171717] resize-none leading-relaxed"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Tab: Auth */}
              {activeTab === "auth" && (
                <div className="space-y-3 max-w-lg">
                  <div className="space-y-1.5">
                    <span className="text-[11px] text-[#8C95A6] font-medium">Authentication Method</span>
                    <div className="flex items-center gap-4 text-xs font-medium text-[#171717]">
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="authType"
                          checked={authType === "none"}
                          onChange={() => setAuthType("none")}
                        />
                        <span>No Authentication</span>
                      </label>
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="radio"
                          name="authType"
                          checked={authType === "bearer"}
                          onChange={() => setAuthType("bearer")}
                        />
                        <span>Bearer Token</span>
                      </label>
                    </div>
                  </div>

                  {authType === "bearer" && (
                    <div className="space-y-1.5 animate-in fade-in duration-100">
                      <label className="text-[11px] font-semibold text-[#171717]">
                        Bearer Token
                      </label>
                      <div className="relative">
                        <input
                          type={showToken ? "text" : "password"}
                          value={authToken}
                          onChange={(e) => setAuthToken(e.target.value)}
                          placeholder="Paste Sanctum, Passport, or API token here..."
                          className="w-full h-8 pl-2.5 pr-20 bg-[#FAFBFB] border border-[#DADDE2] rounded-lg font-mono text-xs text-[#171717] outline-none focus:bg-white focus:border-[#171717]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowToken(!showToken)}
                          className="absolute right-1 top-1 bottom-1 px-2 flex items-center gap-1 text-[11px] font-medium text-[#667085] hover:text-[#171717] bg-transparent hover:bg-[#F0F1F3] rounded transition cursor-pointer"
                          title={showToken ? "Hide token" : "Show token"}
                          aria-label={showToken ? "Hide token" : "Show token"}
                        >
                          {showToken ? (
                            <>
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18" />
                              </svg>
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                <path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                              </svg>
                              <span>Show</span>
                            </>
                          )}
                        </button>
                      </div>
                      <p className="text-[11px] text-[#8C95A6]">
                        Sent as <code className="font-mono text-[#171717]">Authorization: Bearer &lt;token&gt;</code>. Never saved to persistent files or logs.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Section: Response Viewer (Automatically uses all remaining height) */}
          <div className="flex-1 min-h-0 flex flex-col bg-[#FAFBFB] overflow-hidden">
            {/* Response Status & Action Bar */}
            <div className="px-6 py-2.5 border-b border-[#DADDE2] bg-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-[#171717]">Response</span>

                {response ? (
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-xs font-bold border ${getStatusBadgeClass(
                        response.status
                      )}`}
                    >
                      {`${response.status} ${response.statusText}`}
                    </span>
                    <span className="text-xs text-[#8C95A6]">·</span>
                    <span className="text-xs text-[#667085] font-mono">
                      {formatDuration(response.durationMs)}
                    </span>
                    {typeof response.bytesLength === "number" && (
                      <>
                        <span className="text-xs text-[#8C95A6]">·</span>
                        <span className="text-xs text-[#667085] font-mono">
                          {formatByteSize(response.bytesLength)}
                        </span>
                      </>
                    )}
                  </div>
                ) : (
                  <span className="text-xs text-[#8C95A6]">No request sent yet</span>
                )}
              </div>

              {response && (
                <div className="flex items-center gap-2.5">
                  {/* Response Tabs: Body vs Headers */}
                  <div className="flex items-center bg-[#F0F1F3] p-0.5 rounded-lg border border-[#E5E5E5] text-xs">
                    <button
                      type="button"
                      onClick={() => setActiveResponseTab("body")}
                      className={`px-2.5 py-0.5 rounded-md font-medium transition cursor-pointer ${
                        activeResponseTab === "body"
                          ? "bg-white text-[#171717] shadow-xs font-semibold"
                          : "text-[#667085] hover:text-[#171717]"
                      }`}
                    >
                      Body
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveResponseTab("headers")}
                      className={`px-2.5 py-0.5 rounded-md font-medium transition cursor-pointer ${
                        activeResponseTab === "headers"
                          ? "bg-white text-[#171717] shadow-xs font-semibold"
                          : "text-[#667085] hover:text-[#171717]"
                      }`}
                    >
                      Headers
                    </button>
                  </div>

                  {/* Body Format: Pretty vs Raw (only if viewing body and not empty) */}
                  {activeResponseTab === "body" && response.bodyText.trim().length > 0 && (
                    <div className="flex items-center bg-[#F0F1F3] p-0.5 rounded-lg border border-[#E5E5E5] text-xs">
                      <button
                        type="button"
                        onClick={() => setResponseFormat("pretty")}
                        className={`px-2.5 py-0.5 rounded-md font-medium transition cursor-pointer ${
                          responseFormat === "pretty"
                            ? "bg-white text-[#171717] shadow-xs font-semibold"
                            : "text-[#667085] hover:text-[#171717]"
                        }`}
                        title="Formatted view"
                      >
                        Pretty
                      </button>
                      <button
                        type="button"
                        onClick={() => setResponseFormat("raw")}
                        className={`px-2.5 py-0.5 rounded-md font-medium transition cursor-pointer ${
                          responseFormat === "raw"
                            ? "bg-white text-[#171717] shadow-xs font-semibold"
                            : "text-[#667085] hover:text-[#171717]"
                        }`}
                        title="Raw response content"
                      >
                        Raw
                      </button>
                    </div>
                  )}

                  {/* Copy Action Button */}
                  <button
                    type="button"
                    onClick={handleCopyResponse}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#DADDE2] bg-white text-xs font-medium text-[#667085] hover:text-[#171717] hover:bg-[#F6F6F6] transition cursor-pointer"
                    title="Copy response content to clipboard"
                  >
                    {copied ? (
                      <>
                        <svg className="w-3.5 h-3.5 text-emerald-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                        </svg>
                        <span className="text-emerald-600 font-semibold">Copied!</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                          <path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
                        </svg>
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>

            {/* Response Content Viewer Area */}
            <div className="flex-1 min-h-0 overflow-auto bg-white select-text">
              {!response ? (
                /* Empty state prompt */
                <div className="h-full flex flex-col items-center justify-center text-center text-[#8C95A6] font-sans p-6">
                  <svg className="w-8 h-8 text-[#DADDE2] mb-2" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                  </svg>
                  <p className="text-xs font-medium text-[#171717]">Ready to test</p>
                  <p className="text-[11px] text-[#8C95A6] mt-0.5">
                    Select a method, enter a route, and click Send (or press ⌘↵) to inspect response.
                  </p>
                </div>
              ) : activeResponseTab === "headers" ? (
                /* Headers View */
                <div className="p-4 space-y-1 font-mono text-xs">
                  {Object.entries(response.headers).map(([name, val]) => (
                    <div key={name} className="flex items-start gap-2 py-1 border-b border-[#F0F1F3] last:border-0">
                      <span className="font-semibold text-[#171717] shrink-0 min-w-[150px]">{name}:</span>
                      <span className="text-[#667085] break-all">
                        {Array.isArray(val) ? val.join(", ") : val}
                      </span>
                    </div>
                  ))}
                </div>
              ) : response.bodyText.trim().length === 0 ? (
                /* Empty Body */
                <div className="h-full flex items-center justify-center text-center text-xs text-[#8C95A6] italic font-sans p-6">
                  Response body is empty (0 bytes).
                </div>
              ) : responseFormat === "raw" ? (
                /* Raw Body View */
                <pre className="font-mono text-[12px] leading-relaxed text-[#171717] whitespace-pre-wrap break-words p-4 select-text">
                  {response.bodyText}
                </pre>
              ) : response.isJson && parsedResponseJson ? (
                /* Pretty JSON View with syntax highlighting & line numbers */
                <div className="flex font-mono text-[12px] leading-5 select-text min-w-full">
                  {/* Line numbers gutter */}
                  <div className="select-none text-[#94a3b8] text-right pr-3 pl-3 py-3 font-mono text-[11px] leading-5 border-r border-[#E5E7EB] bg-[#FAFBFB] shrink-0 min-w-[40px]">
                    {jsonLines.map((_, i) => (
                      <div key={i}>{i + 1}</div>
                    ))}
                  </div>

                  {/* Syntax-highlighted code lines */}
                  <div className="py-3 pl-3 pr-4 flex-1 overflow-x-auto min-w-0">
                    {isLargeJsonResponse ? (
                      <pre className="font-mono text-[12px] leading-5 text-[#171717] whitespace-pre">
                        {parsedResponseJson}
                      </pre>
                    ) : (
                      jsonLines.map((line, lineIdx) => {
                        const tokens = tokenizeJsonLine(line);
                        return (
                          <div key={lineIdx} className="whitespace-pre">
                            {tokens.map((token, tokIdx) => (
                              <span key={tokIdx} className={getJsonTokenClass(token.type)}>
                                {token.text}
                              </span>
                            ))}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : (
                /* Non-JSON or Malformed JSON in Pretty mode */
                <div className="p-4 space-y-2">
                  <div className="text-[11px] font-medium text-amber-700 bg-amber-50 px-2.5 py-1 rounded border border-amber-200 inline-block font-sans">
                    Formatting unavailable (non-JSON or malformed payload)
                  </div>
                  <pre className="font-mono text-[12px] leading-relaxed text-[#171717] whitespace-pre-wrap break-words select-text">
                    {response.bodyText}
                  </pre>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
