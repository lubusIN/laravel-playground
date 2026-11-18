/**
 * Laravel Playground — API Tester Service
 * Executes HTTP requests through the in-browser PHP-WASM Laravel runtime
 * and parses registered application routes without modifying project files.
 */

import type { PlaygroundApi } from "../../php/client";
import type {
  ApiRequestConfig,
  ApiResponseData,
  AuthType,
  BodyType,
  DiscoveredRoute,
  HttpMethod,
  KeyValuePair
} from "./types";

/**
 * Standard HTTP Status Text Mapping
 */
export function getHttpStatusText(statusCode: number): string {
  const map: Record<number, string> = {
    200: "OK",
    201: "Created",
    202: "Accepted",
    204: "No Content",
    301: "Moved Permanently",
    302: "Found",
    304: "Not Modified",
    307: "Temporary Redirect",
    308: "Permanent Redirect",
    400: "Bad Request",
    401: "Unauthorized",
    403: "Forbidden",
    404: "Not Found",
    405: "Method Not Allowed",
    409: "Conflict",
    419: "Page Expired (CSRF mismatch)",
    422: "Unprocessable Content",
    429: "Too Many Requests",
    500: "Internal Server Error",
    502: "Bad Gateway",
    503: "Service Unavailable",
    504: "Gateway Timeout"
  };
  return map[statusCode] || `HTTP ${statusCode}`;
}

/**
 * Format bytes into human-readable size
 */
export function formatByteSize(bytes: number): string {
  if (bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Format duration in milliseconds or seconds
 */
export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  return `${(durationMs / 1000).toFixed(2)}s`;
}

/**
 * Redact sensitive authorization tokens from strings, error messages, and logs
 */
export function redactSensitiveData(text: string, token?: string): string {
  if (!text) return text;
  let sanitized = text.replace(/Bearer\s+[A-Za-z0-9_\-.~+/]+=*/gi, "Bearer [REDACTED]");
  if (token && token.trim().length > 3) {
    sanitized = sanitized.split(token.trim()).join("[REDACTED]");
  }
  return sanitized;
}

/**
 * Generate a unique random row ID for key-value tables
 */
export function makePairId(): string {
  return "p_" + Math.random().toString(36).substring(2, 9);
}

/**
 * Parse query parameters from a raw URL or path string into structured KeyValuePair rows
 */
export function parseQueryParamsFromPath(urlOrPath: string): { cleanPath: string; params: KeyValuePair[] } {
  const qIdx = urlOrPath.indexOf("?");
  if (qIdx === -1) {
    return { cleanPath: urlOrPath, params: [] };
  }

  const cleanPath = urlOrPath.slice(0, qIdx);
  const search = urlOrPath.slice(qIdx + 1);
  const searchParams = new URLSearchParams(search);
  const params: KeyValuePair[] = [];

  for (const [key, value] of searchParams.entries()) {
    params.push({
      id: makePairId(),
      key,
      value,
      enabled: true
    });
  }

  return { cleanPath, params };
}

/**
 * Validate and construct the effective target URL.
 * Rejects external URLs to prevent SSRF or unintentional external proxies.
 */
export function buildEffectiveUrl(
  baseOrigin: string,
  rawPath: string,
  params: KeyValuePair[] = []
): { effectiveUrl: string; cleanPath: string; error?: string } {
  let trimmed = rawPath.trim();
  if (!trimmed) {
    trimmed = "/";
  }

  // Reject external protocols or schemes (e.g. http://, https://, ftp://, //)
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//i.test(trimmed) || /^\/\//.test(trimmed)) {
    try {
      const urlToParse = /^\/\//.test(trimmed) ? `http:${trimmed}` : trimmed;
      const parsedUrl = new URL(urlToParse);
      const originUrl = new URL(baseOrigin);
      if (parsedUrl.host !== originUrl.host) {
        return {
          effectiveUrl: "",
          cleanPath: "",
          error: "External URLs are not allowed. API Tester only targets routes in your active Laravel application (e.g. /api/users)."
        };
      }
      // If host matches, normalize path to relative
      trimmed = parsedUrl.pathname + parsedUrl.search;
    } catch {
      return {
        effectiveUrl: "",
        cleanPath: "",
        error: "External URLs are not allowed. API Tester only targets routes in your active Laravel application (e.g. /api/users)."
      };
    }
  }

  // Ensure leading slash
  if (!trimmed.startsWith("/")) {
    trimmed = `/${trimmed}`;
  }

  // Separate path from query string if user typed `?` in the URL bar
  const qIdx = trimmed.indexOf("?");
  const pathname = qIdx !== -1 ? trimmed.slice(0, qIdx) : trimmed;
  const initialSearch = qIdx !== -1 ? trimmed.slice(qIdx + 1) : "";

  let url: URL;
  try {
    url = new URL(pathname, baseOrigin);
  } catch (err: any) {
    return {
      effectiveUrl: "",
      cleanPath: pathname,
      error: `Invalid URL: ${err.message || String(err)}`
    };
  }

  // Append initial search params from path
  if (initialSearch) {
    const initialParams = new URLSearchParams(initialSearch);
    for (const [k, v] of initialParams.entries()) {
      url.searchParams.append(k, v);
    }
  }

  // Append enabled params from key-value pairs table (supporting repeated keys)
  for (const p of params) {
    if (p.enabled && p.key.trim()) {
      url.searchParams.append(p.key.trim(), p.value);
    }
  }

  return {
    effectiveUrl: url.toString(),
    cleanPath: pathname
  };
}

/**
 * Validate request body according to selected body type
 */
export function validateRequestBody(
  bodyType: BodyType,
  bodyText: string
): { valid: boolean; error?: string; bytes?: Uint8Array } {
  if (bodyType === "none" || !bodyText.trim()) {
    return { valid: true };
  }

  if (bodyType === "json") {
    try {
      JSON.parse(bodyText);
    } catch (err: any) {
      return {
        valid: false,
        error: `Invalid JSON syntax: ${err.message || "Parse error"}`
      };
    }
    return {
      valid: true,
      bytes: new TextEncoder().encode(bodyText)
    };
  }

  // Raw text body
  return {
    valid: true,
    bytes: new TextEncoder().encode(bodyText)
  };
}

/**
 * Build effective HTTP headers combining user-entered rows, auth, and body defaults.
 * Avoids overriding explicitly entered headers.
 */
export function buildEffectiveHeaders(
  headers: KeyValuePair[],
  authType: AuthType,
  authToken: string,
  bodyType: BodyType,
  bodyBytes?: Uint8Array,
  host?: string
): Record<string, string> {
  const result: Record<string, string> = {};
  const lowerKeys = new Set<string>();

  // 1. User-defined headers
  for (const h of headers) {
    if (h.enabled && h.key.trim()) {
      const k = h.key.trim();
      result[k] = h.value;
      lowerKeys.add(k.toLowerCase());
    }
  }

  // 2. Authentication header (Bearer Token)
  if (authType === "bearer" && authToken.trim() && !lowerKeys.has("authorization")) {
    result["Authorization"] = `Bearer ${authToken.trim()}`;
    lowerKeys.add("authorization");
  }

  // 3. Content-Type default
  if (bodyType === "json" && !lowerKeys.has("content-type")) {
    result["Content-Type"] = "application/json";
    lowerKeys.add("content-type");
  } else if (bodyType === "text" && !lowerKeys.has("content-type")) {
    result["Content-Type"] = "text/plain; charset=utf-8";
    lowerKeys.add("content-type");
  }

  // 4. Accept header default
  if (!lowerKeys.has("accept")) {
    result["Accept"] = "application/json, text/plain, */*";
    lowerKeys.add("accept");
  }

  // 5. Content-Length header if body bytes exist
  if (bodyBytes && bodyBytes.byteLength > 0 && !lowerKeys.has("content-length")) {
    result["Content-Length"] = String(bodyBytes.byteLength);
    lowerKeys.add("content-length");
  }

  // 6. Host header
  if (host && !lowerKeys.has("host")) {
    result["Host"] = host;
  }

  return result;
}

/**
 * Execute an API request through the active Laravel PHP-WASM application instance
 */
export async function executeApiRequest(
  api: PlaygroundApi | null,
  config: ApiRequestConfig,
  origin = typeof window !== "undefined" ? window.location.origin : "http://localhost"
): Promise<ApiResponseData> {
  // 1. Validate body before executing request
  const bodyValidation = validateRequestBody(config.bodyType, config.bodyText);
  if (!bodyValidation.valid) {
    throw new Error(bodyValidation.error || "Invalid request body");
  }

  // 2. Build effective URL
  const { effectiveUrl, error: urlError } = buildEffectiveUrl(origin, config.url, config.params);
  if (urlError) {
    throw new Error(urlError);
  }

  const host = typeof window !== "undefined" ? window.location.host : "localhost";
  const effectiveHeaders = buildEffectiveHeaders(
    config.headers,
    config.authType,
    config.authToken,
    config.bodyType,
    bodyValidation.bytes,
    host
  );

  const reqPayload = {
    url: effectiveUrl,
    method: config.method,
    headers: effectiveHeaders,
    body: bodyValidation.bytes
  };

  const startedAt = performance.now();
  let rawResponse: any;

  try {
    if (!api || typeof (api as any).request !== "function") {
      throw new Error("HTTP request execution is unavailable in this environment.");
    }
    rawResponse = await (api as any).request(reqPayload);
  } catch (err: any) {
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    const rawMsg = err.message || String(err);
    const safeMsg = redactSensitiveData(rawMsg, config.authToken);
    throw new Error(`Runtime error: ${safeMsg} (after ${durationMs}ms)`);
  }

  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  const statusCode = typeof rawResponse?.httpStatusCode === "number" ? rawResponse.httpStatusCode : 200;
  const statusText = getHttpStatusText(statusCode);

  // Normalize response headers
  const respHeaders: Record<string, string[] | string> = {};
  let contentType = "";

  if (rawResponse?.headers && typeof rawResponse.headers === "object") {
    for (const [k, v] of Object.entries(rawResponse.headers)) {
      respHeaders[k.toLowerCase()] = v as any;
      if (k.toLowerCase() === "content-type") {
        if (Array.isArray(v) && v.length) {
          contentType = v[0];
        } else if (typeof v === "string") {
          contentType = v;
        }
      }
    }
  }

  // Decode response bytes
  let bytesLength = 0;
  let bodyText = "";

  if (rawResponse?.bytes) {
    if (rawResponse.bytes instanceof Uint8Array) {
      bytesLength = rawResponse.bytes.byteLength;
      bodyText = new TextDecoder("utf-8", { fatal: false }).decode(rawResponse.bytes);
    } else if (Array.isArray(rawResponse.bytes)) {
      const uint8 = new Uint8Array(rawResponse.bytes);
      bytesLength = uint8.byteLength;
      bodyText = new TextDecoder("utf-8", { fatal: false }).decode(uint8);
    }
  }

  // Try JSON parsing if content-type is json or body looks like JSON
  let isJson = false;
  let jsonData: any = undefined;

  const trimmedBody = bodyText.trim();
  const seemsJson =
    contentType.includes("json") ||
    (trimmedBody.startsWith("{") && trimmedBody.endsWith("}")) ||
    (trimmedBody.startsWith("[") && trimmedBody.endsWith("]"));

  if (seemsJson && trimmedBody) {
    try {
      jsonData = JSON.parse(trimmedBody);
      isJson = true;
    } catch {
      isJson = false;
    }
  }

  return {
    status: statusCode,
    statusText,
    durationMs,
    headers: respHeaders,
    contentType,
    bodyText,
    isJson,
    jsonData,
    bytesLength,
    errors: rawResponse?.errors || undefined
  };
}

/**
 * Parse output of `php artisan route:list --json` into structured DiscoveredRoute array
 */
export function parseRegisteredRoutes(stdout: string): DiscoveredRoute[] {
  if (!stdout || !stdout.trim()) {
    return [];
  }

  const jsonStart = stdout.indexOf("[");
  const jsonEnd = stdout.lastIndexOf("]");
  if (jsonStart === -1 || jsonEnd === -1 || jsonEnd <= jsonStart) {
    return [];
  }

  const jsonSlice = stdout.slice(jsonStart, jsonEnd + 1);
  let parsed: any[];
  try {
    parsed = JSON.parse(jsonSlice);
  } catch {
    return [];
  }

  if (!Array.isArray(parsed)) {
    return [];
  }

  const routes: DiscoveredRoute[] = [];

  for (const item of parsed) {
    if (!item || typeof item.uri !== "string") continue;

    // Filter internal dev/ignition routes
    const uri = item.uri.replace(/^\/+/, "");
    if (uri.startsWith("_ignition") || uri.startsWith("__tools__")) {
      continue;
    }

    const rawMethod = typeof item.method === "string" ? item.method : "GET";
    // If method is GET|HEAD, simplify to GET
    const cleanMethod = rawMethod.replace(/\|HEAD/g, "");

    routes.push({
      method: cleanMethod,
      uri: `/${uri}`,
      name: item.name || null,
      action: item.action || null,
      middleware: Array.isArray(item.middleware) ? item.middleware : []
    });
  }

  // Sort routes: API routes (/api/*) first, then alphabetical by URI
  routes.sort((a, b) => {
    const aIsApi = a.uri.startsWith("/api");
    const bIsApi = b.uri.startsWith("/api");
    if (aIsApi && !bIsApi) return -1;
    if (!aIsApi && bIsApi) return 1;
    return a.uri.localeCompare(b.uri);
  });

  return routes;
}

/**
 * Fetch and discover registered application routes from active Laravel project
 */
export async function fetchProjectRoutes(api: PlaygroundApi | null): Promise<DiscoveredRoute[]> {
  if (!api || typeof api.runArtisan !== "function") {
    return [];
  }

  try {
    const result = await api.runArtisan(["route:list", "--json"]);
    if (result.stdout) {
      return parseRegisteredRoutes(result.stdout);
    }
    return [];
  } catch {
    return [];
  }
}
