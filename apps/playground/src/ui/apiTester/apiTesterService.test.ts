import { describe, it, expect, vi } from "vitest";
import {
  buildEffectiveUrl,
  buildEffectiveHeaders,
  validateRequestBody,
  executeApiRequest,
  parseRegisteredRoutes,
  getHttpStatusText,
  parseQueryParamsFromPath,
  formatByteSize,
  formatDuration,
  redactSensitiveData
} from "./apiTesterService";
import type { ApiRequestConfig } from "./types";

describe("API Tester Service — URL & Query Building", () => {
  const origin = "http://localhost:5173";

  it("normalizes relative paths and prepends origin", () => {
    const { effectiveUrl, cleanPath } = buildEffectiveUrl(origin, "/api/users");
    expect(effectiveUrl).toBe("http://localhost:5173/api/users");
    expect(cleanPath).toBe("/api/users");

    const withoutSlash = buildEffectiveUrl(origin, "api/users");
    expect(withoutSlash.effectiveUrl).toBe("http://localhost:5173/api/users");
  });

  it("merges query parameters from URL string and key-value rows", () => {
    const { effectiveUrl } = buildEffectiveUrl(origin, "/api/users?page=1", [
      { id: "1", key: "limit", value: "25", enabled: true },
      { id: "2", key: "sort", value: "asc", enabled: false } // disabled
    ]);

    expect(effectiveUrl).toBe("http://localhost:5173/api/users?page=1&limit=25");
  });

  it("supports repeated parameter keys", () => {
    const { effectiveUrl } = buildEffectiveUrl(origin, "/api/filter", [
      { id: "1", key: "tag", value: "laravel", enabled: true },
      { id: "2", key: "tag", value: "php", enabled: true }
    ]);

    expect(effectiveUrl).toBe("http://localhost:5173/api/filter?tag=laravel&tag=php");
  });

  it("rejects external URLs to prevent SSRF", () => {
    const res1 = buildEffectiveUrl(origin, "https://example.com/api/steal");
    expect(res1.error).toContain("External URLs are not allowed");

    const res2 = buildEffectiveUrl(origin, "//evil.com/api/steal");
    expect(res2.error).toContain("External URLs are not allowed");
  });

  it("parses query parameters from URL path into structured rows", () => {
    const { cleanPath, params } = parseQueryParamsFromPath("/api/users?role=admin&active=1");
    expect(cleanPath).toBe("/api/users");
    expect(params.length).toBe(2);
    expect(params[0].key).toBe("role");
    expect(params[0].value).toBe("admin");
    expect(params[1].key).toBe("active");
    expect(params[1].value).toBe("1");
  });
});

describe("API Tester Service — Headers Construction", () => {
  it("includes user headers and sets defaults", () => {
    const headers = buildEffectiveHeaders(
      [{ id: "1", key: "X-Custom-Tenant", value: "tenant-42", enabled: true }],
      "none",
      "",
      "json"
    );

    expect(headers["X-Custom-Tenant"]).toBe("tenant-42");
    expect(headers["Content-Type"]).toBe("application/json");
    expect(headers["Accept"]).toContain("application/json");
  });

  it("adds Bearer authorization header when auth is bearer", () => {
    const headers = buildEffectiveHeaders(
      [],
      "bearer",
      "my-secret-token",
      "none"
    );

    expect(headers["Authorization"]).toBe("Bearer my-secret-token");
  });

  it("does not override explicitly entered user Authorization header", () => {
    const headers = buildEffectiveHeaders(
      [{ id: "1", key: "Authorization", value: "CustomKey 12345", enabled: true }],
      "bearer",
      "bearer-token",
      "none"
    );

    expect(headers["Authorization"]).toBe("CustomKey 12345");
  });
});

describe("API Tester Service — Request Body Validation", () => {
  it("validates valid JSON and encodes to bytes", () => {
    const jsonStr = JSON.stringify({ name: "Alice", role: "admin" });
    const res = validateRequestBody("json", jsonStr);
    expect(res.valid).toBe(true);
    expect(res.bytes).toBeDefined();
    expect(res.bytes?.byteLength).toBeGreaterThan(0);
  });

  it("rejects malformed JSON with descriptive syntax error without executing request", () => {
    const invalidJson = '{"name": "Alice", missing_colon}';
    const res = validateRequestBody("json", invalidJson);
    expect(res.valid).toBe(false);
    expect(res.error).toContain("Invalid JSON syntax");
  });

  it("handles empty body cleanly", () => {
    expect(validateRequestBody("none", "").valid).toBe(true);
    expect(validateRequestBody("json", "").valid).toBe(true);
  });
});

describe("API Tester Service — Request Execution & Response Parsing", () => {
  it("executes GET request through api.request and parses JSON response", async () => {
    const mockApi: any = {
      request: vi.fn().mockResolvedValue({
        httpStatusCode: 200,
        headers: {
          "content-type": ["application/json"]
        },
        bytes: new TextEncoder().encode(JSON.stringify({ message: "API working" })),
        errors: ""
      })
    };

    const config: ApiRequestConfig = {
      method: "GET",
      url: "/api/playground-check",
      params: [],
      headers: [],
      bodyType: "none",
      bodyText: "",
      authType: "none",
      authToken: ""
    };

    const res = await executeApiRequest(mockApi, config, "http://localhost");

    expect(res.status).toBe(200);
    expect(res.statusText).toBe("OK");
    expect(res.isJson).toBe(true);
    expect(res.jsonData).toEqual({ message: "API working" });
    expect(res.durationMs).toBeGreaterThan(0);
    expect(mockApi.request).toHaveBeenCalledTimes(1);
  });

  it("executes POST request with JSON payload through api.request", async () => {
    const mockApi: any = {
      request: vi.fn().mockResolvedValue({
        httpStatusCode: 201,
        headers: {
          "content-type": ["application/json"]
        },
        bytes: new TextEncoder().encode(JSON.stringify({ received: "Gymie" })),
        errors: ""
      })
    };

    const config: ApiRequestConfig = {
      method: "POST",
      url: "/api/playground-check",
      params: [],
      headers: [],
      bodyType: "json",
      bodyText: JSON.stringify({ name: "Gymie" }),
      authType: "none",
      authToken: ""
    };

    const res = await executeApiRequest(mockApi, config, "http://localhost");

    expect(res.status).toBe(201);
    expect(res.statusText).toBe("Created");
    expect(res.jsonData).toEqual({ received: "Gymie" });

    const calledPayload = mockApi.request.mock.calls[0][0];
    expect(calledPayload.method).toBe("POST");
    expect(calledPayload.body).toBeInstanceOf(Uint8Array);
    expect(calledPayload.headers["Content-Type"]).toBe("application/json");
  });

  it("handles HTTP 4xx and 5xx responses as normal HTTP responses rather than runtime crashes", async () => {
    const mockApi: any = {
      request: vi.fn().mockResolvedValue({
        httpStatusCode: 422,
        headers: { "content-type": ["application/json"] },
        bytes: new TextEncoder().encode(
          JSON.stringify({ message: "Validation error", errors: { email: ["The email field is required."] } })
        )
      })
    };

    const config: ApiRequestConfig = {
      method: "POST",
      url: "/api/users",
      params: [],
      headers: [],
      bodyType: "json",
      bodyText: "{}",
      authType: "none",
      authToken: ""
    };

    const res = await executeApiRequest(mockApi, config, "http://localhost");

    expect(res.status).toBe(422);
    expect(res.statusText).toBe("Unprocessable Content");
    expect(res.isJson).toBe(true);
    expect(res.jsonData.message).toBe("Validation error");
  });

  it("throws clear runtime error when underlying api.request throws", async () => {
    const mockApi: any = {
      request: vi.fn().mockRejectedValue(new Error("PHP runtime disconnected"))
    };

    const config: ApiRequestConfig = {
      method: "GET",
      url: "/api/test",
      params: [],
      headers: [],
      bodyType: "none",
      bodyText: "",
      authType: "none",
      authToken: ""
    };

    await expect(executeApiRequest(mockApi, config, "http://localhost")).rejects.toThrow("Runtime error");
  });
});

describe("API Tester Service — Route Discovery Parser", () => {
  const sampleRouteListJson = JSON.stringify([
    {
      domain: null,
      method: "GET|HEAD",
      uri: "api/v1/users",
      name: "api.users.index",
      action: "App\\Http\\Controllers\\UserController@index",
      middleware: ["api", "auth:sanctum"]
    },
    {
      domain: null,
      method: "POST",
      uri: "api/v1/users",
      name: "api.users.store",
      action: "App\\Http\\Controllers\\UserController@store",
      middleware: ["api", "auth:sanctum"]
    },
    {
      domain: null,
      method: "GET|HEAD",
      uri: "dashboard",
      name: "dashboard",
      action: "App\\Http\\Controllers\\DashboardController",
      middleware: ["web", "auth"]
    },
    {
      domain: null,
      method: "GET|HEAD",
      uri: "_ignition/health-check",
      name: "ignition.health",
      action: "Closure",
      middleware: ["web"]
    }
  ]);

  it("parses registered routes, filters internal ignition routes, and prioritizes api routes", () => {
    const routes = parseRegisteredRoutes(sampleRouteListJson);

    expect(routes.length).toBe(3); // excludes _ignition
    expect(routes[0].uri).toBe("/api/v1/users");
    expect(routes[0].method).toBe("GET");
    expect(routes[0].name).toBe("api.users.index");

    expect(routes[1].uri).toBe("/api/v1/users");
    expect(routes[1].method).toBe("POST");

    expect(routes[2].uri).toBe("/dashboard");
  });
});

describe("API Tester Service — Formatting & Redaction Helpers", () => {
  it("formats byte sizes cleanly", () => {
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(1024)).toBe("1.0 KB");
    expect(formatByteSize(2456)).toBe("2.4 KB");
    expect(formatByteSize(1048576)).toBe("1.0 MB");
  });

  it("formats execution durations in milliseconds and seconds", () => {
    expect(formatDuration(45)).toBe("45ms");
    expect(formatDuration(999)).toBe("999ms");
    expect(formatDuration(1240)).toBe("1.24s");
    expect(formatDuration(3500)).toBe("3.50s");
  });

  it("redacts sensitive bearer tokens from messages", () => {
    const rawError = "Failed with Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.xyz in request";
    expect(redactSensitiveData(rawError)).toContain("Bearer [REDACTED]");
    expect(redactSensitiveData(rawError)).not.toContain("eyJhbGci");

    const customToken = "secret_api_token_12345";
    const customMsg = `Unauthorized request with token ${customToken} occurred`;
    const redacted = redactSensitiveData(customMsg, customToken);
    expect(redacted).not.toContain("secret_api_token_12345");
    expect(redacted).toContain("[REDACTED]");
  });
});

