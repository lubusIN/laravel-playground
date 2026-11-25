import { describe, expect, it, vi } from "vitest";
import { handlePhpWorkerFetch } from "./phpNetworkingBridge";
import { SlidingWindowRateLimiter, type EffectiveNetworkPolicy } from "../networking/networkPolicy";

const PUBLIC_READ_POLICY: EffectiveNetworkPolicy = {
  mode: "public",
  effectiveMode: "public",
  approved: true,
  writeApproved: false,
  allowedOrigins: [],
  source: "project-session",
  needsPermissionPrompt: false,
  requestedMode: "public",
  requestedOrigins: [],
};

const DISABLED_POLICY: EffectiveNetworkPolicy = {
  mode: "disabled",
  effectiveMode: "disabled",
  approved: false,
  writeApproved: false,
  allowedOrigins: [],
  source: "default-disabled",
  needsPermissionPrompt: false,
  requestedMode: "disabled",
  requestedOrigins: [],
};

const RESTRICTED_POLICY: EffectiveNetworkPolicy = {
  mode: "restricted",
  effectiveMode: "restricted",
  approved: true,
  writeApproved: true,
  allowedOrigins: ["https://api.approved.example"],
  source: "project-remembered",
  needsPermissionPrompt: false,
  requestedMode: "restricted",
  requestedOrigins: ["https://api.approved.example"],
};

describe("PHP Worker Outbound Networking Bridge", () => {
  const selfOrigin = "https://playground.local";

  it("blocks PHP outbound requests when policy is disabled", async () => {
    const rawFetch = vi.fn();
    const events: any[] = [];
    const res = await handlePhpWorkerFetch(
      "https://api.github.com/zen",
      { method: "GET" },
      rawFetch as any,
      selfOrigin,
      { policy: DISABLED_POLICY, emitEvent: (e) => events.push(e) }
    );

    expect(res.status).toBe(403);
    expect(rawFetch).not.toHaveBeenCalled();
    expect(events[0]?.blocked).toBe(true);
    expect(events[0]?.reason).toBe("policy_disabled");
  });

  it("blocks private IPs and localhost even in public mode", async () => {
    const rawFetch = vi.fn();
    const res = await handlePhpWorkerFetch(
      "http://127.0.0.1:8000/secret",
      { method: "GET" },
      rawFetch as any,
      selfOrigin,
      { policy: PUBLIC_READ_POLICY, emitEvent: vi.fn() }
    );
    expect(res.status).toBe(403);
    expect(rawFetch).not.toHaveBeenCalled();
  });

  it("requires separate write approval for POST/PUT/PATCH/DELETE", async () => {
    const rawFetch = vi.fn();
    const events: any[] = [];
    const res = await handlePhpWorkerFetch(
      "https://httpbin.org/post",
      { method: "POST", body: "{}" },
      rawFetch as any,
      selfOrigin,
      { policy: PUBLIC_READ_POLICY, emitEvent: (e) => events.push(e) }
    );
    expect(res.status).toBe(403);
    expect(events[0]?.reason).toBe("write_approval_required");
  });

  it("enforces restricted allowedOrigins and unwraps /__playground_php_net__ targets", async () => {
    const rawFetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));

    const blockedRes = await handlePhpWorkerFetch(
      `${selfOrigin}/__playground_php_net__?url=https://disallowed.example/data`,
      { method: "GET" },
      rawFetch as any,
      selfOrigin,
      { policy: RESTRICTED_POLICY, emitEvent: vi.fn() }
    );
    expect(blockedRes.status).toBe(403);
    expect(rawFetch).not.toHaveBeenCalled();

    const allowedRes = await handlePhpWorkerFetch(
      `${selfOrigin}/__playground_php_net__?url=https://api.approved.example/items?page=2&limit=10`,
      { method: "GET" },
      rawFetch as any,
      selfOrigin,
      { policy: RESTRICTED_POLICY, emitEvent: vi.fn() }
    );
    expect(allowedRes.status).toBe(200);
    expect(rawFetch).toHaveBeenCalledTimes(1);
    const calledUrl = String((rawFetch.mock.calls as any[])[0][0]);
    expect(calledUrl).toContain("/__net_proxy__?url=");
    expect(decodeURIComponent(calledUrl.split("?url=")[1])).toBe(
      "https://api.approved.example/items?page=2&limit=10"
    );
  });

  it("tries native CORS fetch first, strips Cookie/Content-Encoding, and falls back to /__net_proxy__ on CORS failure", async () => {
    const calls: Array<{ url: string; headers: Headers }> = [];
    const rawFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: new Headers(init?.headers) });
      if (!url.includes("/__net_proxy__")) {
        throw new TypeError("Failed to fetch due to CORS");
      }
      return new Response("hello-proxy", {
        status: 200,
        headers: {
          "Content-Type": "text/plain",
          "Content-Encoding": "gzip",
          "Set-Cookie": "bad=cookie",
        },
      });
    });

    const res = await handlePhpWorkerFetch(
      "https://no-cors.example/feed.json",
      {
        method: "GET",
        headers: {
          Cookie: "playground_cookie=secret",
          Accept: "application/json",
        },
      },
      rawFetch as any,
      selfOrigin,
      {
        policy: PUBLIC_READ_POLICY,
        rateLimiter: new SlidingWindowRateLimiter({ maxRequests: 10, windowMs: 10_000 }),
        emitEvent: vi.fn(),
      }
    );

    expect(calls.length).toBe(2);
    expect(calls[0].url).toBe("https://no-cors.example/feed.json");
    expect(calls[0].headers.has("cookie")).toBe(false);
    expect(calls[1].url).toContain("/__net_proxy__?url=");
    expect(calls[1].headers.get("X-Playground-Net-Request")).toBe("1");
    expect(res.headers.has("content-encoding")).toBe(false);
    expect(res.headers.has("set-cookie")).toBe(false);
    expect(await res.text()).toBe("hello-proxy");
  });

  it("blocks direct fetches that redirect to private IP destinations", async () => {
    const rawFetch = vi.fn(async () => {
      const r = new Response("secret", { status: 200 });
      Object.defineProperty(r, "url", { value: "http://10.0.0.5/internal" });
      return r;
    });

    const res = await handlePhpWorkerFetch(
      "https://public.example/open-redirect",
      { method: "GET" },
      rawFetch as any,
      selfOrigin,
      { policy: PUBLIC_READ_POLICY, emitEvent: vi.fn() }
    );
    expect(res.status).toBe(403);
  });
});
