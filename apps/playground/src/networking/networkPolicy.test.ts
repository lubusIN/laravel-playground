import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SlidingWindowRateLimiter,
  evaluateOutboundRequestPolicy,
  getProjectNetworkPermission,
  isBlockedIpAddress,
  resolveEffectiveNetworkPolicy,
  revokeProjectNetworkPermission,
  setDedicatedNetworkRevoked,
  setProjectNetworkPermission,
  toSwNetworkPolicy,
  validateOutboundUrl,
} from "./networkPolicy";
import { handleNetProxyRequest } from "../../../../functions/__net_proxy__.js";
import { handleProxyRequest } from "../../../../functions/__composer_proxy__.js";
import { handlePhpWorkerFetch } from "../php/phpNetworkingBridge";
import type { DeploymentConfig } from "../setup/deploymentConfig";

const STANDARD_DEPLOYMENT: DeploymentConfig = { mode: "standard" };
const DEDICATED_PUBLIC_DEPLOYMENT: DeploymentConfig = {
  mode: "dedicated",
  repository: { owner: "lubusIN", repo: "gymie", fullName: "lubusIN/gymie" },
  ref: "testing/features",
  networking: {
    mode: "public",
    approved: true,
    allowedOrigins: [],
    allowWriteMethods: false,
  },
};

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

describe("Networking V1 Security & SSRF Validation", () => {
  it("blocks private, loopback, link-local, metadata, and obfuscated IPs", () => {
    const blockedHosts = [
      "http://127.0.0.1/",
      "http://127.0.1.1:80/",
      "http://localhost/admin",
      "http://api.localhost/test",
      "http://internal.local/",
      "http://metadata.internal/",
      "http://10.0.0.1/",
      "http://172.16.0.1/",
      "http://172.31.255.255/",
      "http://192.168.1.1/",
      "http://169.254.169.254/latest/meta-data/",
      "http://0.0.0.0/",
      "http://[::1]/",
      "http://[fe80::1]/",
      "http://[fc00::1]/",
      "http://[fd12:3456::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[::ffff:169.254.169.254]/",
      "http://0177.0.0.1/",
      "http://0x7f000001/",
      "http://2130706433/",
    ];

    for (const candidate of blockedHosts) {
      const res = validateOutboundUrl(candidate);
      expect(res.valid, `Expected ${candidate} to be blocked`).toBe(false);
    }

    expect(isBlockedIpAddress("127.0.0.1")).toBe(true);
    expect(isBlockedIpAddress("172.17.0.2")).toBe(true);
    expect(isBlockedIpAddress("172.32.0.1")).toBe(false);
    expect(isBlockedIpAddress("8.8.8.8")).toBe(false);
  });

  it("blocks non-HTTP schemes, embedded credentials, and non-standard ports", () => {
    expect(validateOutboundUrl("file:///etc/passwd").valid).toBe(false);
    expect(validateOutboundUrl("ftp://example.com/file").valid).toBe(false);
    expect(validateOutboundUrl("https://user:pass@example.com/secret").valid).toBe(false);
    expect(validateOutboundUrl("https://example.com:8443/api").valid).toBe(false);
    expect(validateOutboundUrl("https://example.com:443/api").valid).toBe(true);
    expect(validateOutboundUrl("https://ui-avatars.com/api/?name=T+U&format=svg").valid).toBe(true);
  });
});

describe("Networking V1 Policy & Permission Management", () => {
  beforeEach(() => {
    vi.stubGlobal("window", { localStorage: createMemoryStorage() });
    setDedicatedNetworkRevoked(false, true);
  });

  afterEach(() => {
    revokeProjectNetworkPermission("proj-1");
    revokeProjectNetworkPermission("proj-2");
    setDedicatedNetworkRevoked(false, true);
    vi.unstubAllGlobals();
  });

  it("defaults to disabled when neither repo nor deployment configures networking", () => {
    const policy = resolveEffectiveNetworkPolicy({
      deploymentConfig: STANDARD_DEPLOYMENT,
      repoConfig: null,
      projectId: "proj-1",
    });
    expect(policy.effectiveMode).toBe("disabled");
    expect(policy.approved).toBe(false);
    expect(policy.needsPermissionPrompt).toBe(false);

    const check = evaluateOutboundRequestPolicy("https://example.com", "GET", policy);
    expect(check.allowed).toBe(false);
    expect(check.reason).toBe("policy_disabled");
  });

  it("never lets repository config auto-grant networking in standard mode", () => {
    const policy = resolveEffectiveNetworkPolicy({
      deploymentConfig: STANDARD_DEPLOYMENT,
      repoConfig: { mode: "public", allowedOrigins: [], allowWriteMethods: true },
      projectId: "proj-1",
    });
    expect(policy.approved).toBe(false);
    expect(policy.effectiveMode).toBe("disabled");
    expect(policy.writeApproved).toBe(false);
    expect(policy.needsPermissionPrompt).toBe(true);
    expect(policy.source).toBe("repo-awaiting-approval");
  });

  it("isolates remembered and session permissions per project and supports revocation", () => {
    setProjectNetworkPermission({
      projectId: "proj-1",
      mode: "restricted",
      allowedOrigins: ["https://api.example.com", "https://*.cdn.example.org"],
      decision: "granted",
      writeApproved: false,
      remember: true,
    });

    const p1 = resolveEffectiveNetworkPolicy({
      deploymentConfig: STANDARD_DEPLOYMENT,
      projectId: "proj-1",
    });
    const p2 = resolveEffectiveNetworkPolicy({
      deploymentConfig: STANDARD_DEPLOYMENT,
      projectId: "proj-2",
    });

    expect(p1.approved).toBe(true);
    expect(p1.effectiveMode).toBe("restricted");
    expect(p1.source).toBe("project-remembered");
    expect(evaluateOutboundRequestPolicy("https://api.example.com/v1", "GET", p1).allowed).toBe(true);
    expect(evaluateOutboundRequestPolicy("https://img.cdn.example.org/a.png", "GET", p1).allowed).toBe(true);
    expect(evaluateOutboundRequestPolicy("https://evil.com/x", "GET", p1).allowed).toBe(false);
    expect(evaluateOutboundRequestPolicy("https://api.example.com/v1", "POST", p1).reason).toBe("write_approval_required");

    // Project 2 stays isolated & disabled
    expect(p2.approved).toBe(false);
    expect(p2.effectiveMode).toBe("disabled");

    // Revoke project 1
    revokeProjectNetworkPermission("proj-1");
    expect(getProjectNetworkPermission("proj-1")).toBeNull();
    const afterRevoke = resolveEffectiveNetworkPolicy({
      deploymentConfig: STANDARD_DEPLOYMENT,
      projectId: "proj-1",
    });
    expect(afterRevoke.approved).toBe(false);
    expect(afterRevoke.effectiveMode).toBe("disabled");
  });

  it("respects dedicated deployment approval without prompting and supports visitor revocation", () => {
    const dedicated = resolveEffectiveNetworkPolicy({
      deploymentConfig: DEDICATED_PUBLIC_DEPLOYMENT,
      repoConfig: {
        mode: "restricted",
        allowedOrigins: ["https://ui-avatars.com"],
        allowWriteMethods: false,
      },
      projectId: "dedicated-proj",
      targetRepoFullName: "lubusIN/gymie",
    });

    expect(dedicated.approved).toBe(true);
    expect(dedicated.effectiveMode).toBe("restricted");
    expect(dedicated.needsPermissionPrompt).toBe(false);
    expect(dedicated.source).toBe("dedicated-deployment");
    expect(toSwNetworkPolicy(dedicated)).toEqual({
      mode: "restricted",
      approved: true,
      writeApproved: false,
      allowedOrigins: ["https://ui-avatars.com"],
      proxyEnabled: true,
    });

    // Dedicated deployment rejects writes unless explicitly allowed
    expect(evaluateOutboundRequestPolicy("https://ui-avatars.com/api/", "POST", dedicated).reason).toBe(
      "write_approval_required"
    );

    // Visitor revokes dedicated permission
    setDedicatedNetworkRevoked(true, true);
    const revoked = resolveEffectiveNetworkPolicy({
      deploymentConfig: DEDICATED_PUBLIC_DEPLOYMENT,
      projectId: "dedicated-proj",
      targetRepoFullName: "lubusIN/gymie",
    });
    expect(revoked.approved).toBe(false);
    expect(revoked.effectiveMode).toBe("disabled");
    expect(revoked.source).toBe("dedicated-revoked");

    // Stale stored localStorage permission metadata (from older snapshot/session) must not disable
    // or elevate writes over a trusted dedicated deployment.
    setDedicatedNetworkRevoked(false, true);
    setProjectNetworkPermission({
      projectId: "dedicated-proj",
      mode: "disabled",
      allowedOrigins: [],
      decision: "denied",
      writeApproved: true,
      remember: true,
    });
    const resolvedWithStaleStorage = resolveEffectiveNetworkPolicy({
      deploymentConfig: DEDICATED_PUBLIC_DEPLOYMENT,
      repoConfig: { mode: "public" },
      projectId: "dedicated-proj",
      targetRepoFullName: "lubusIN/gymie",
    });
    expect(resolvedWithStaleStorage.approved).toBe(true);
    expect(resolvedWithStaleStorage.effectiveMode).toBe("public");
    expect(resolvedWithStaleStorage.writeApproved).toBe(false);
    revokeProjectNetworkPermission("dedicated-proj");
  });
});

const RESTRICTED_PROXY_ENV = {
  VITE_PLAYGROUND_MODE: "standard",
  VITE_PLAYGROUND_NETWORK_MODE: "restricted",
  VITE_PLAYGROUND_NETWORK_ALLOWED_ORIGINS:
    "https://public.example,https://rebind.attacker.example,https://ui-avatars.com",
};

describe("Composer source proxy containment", () => {
  const sha = "1111111111111111111111111111111111111111";
  const archive = `https://api.github.com/repos/fixture/laravel/zipball/${sha}`;
  const archiveRequest = new Request(`https://playground.example/__composer_proxy__?url=${encodeURIComponent(archive)}`);
  const dedicated = { VITE_PLAYGROUND_MODE: "dedicated", VITE_PLAYGROUND_REPOSITORY: "fixture/laravel" };

  it("keeps pinned GitHub archive redirects within the source policy", async () => {
    const fetchSource = vi.fn(async () => new Response("unexpected"))
      .mockResolvedValueOnce(new Response(null, {
        status: 302,
        headers: { Location: `https://codeload.github.com/fixture/laravel/legacy.zip/${sha}` },
      }))
      .mockResolvedValueOnce(new Response("fixture", {
        headers: {
          "Content-Type": "application/zip",
          "Content-Encoding": "gzip",
          "Content-Length": "23",
        },
      }));
    const response = await handleProxyRequest(archiveRequest, dedicated, { fetchFn: fetchSource });
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("fixture");
    expect(response.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(response.headers.has("Content-Length")).toBe(false);
    expect(fetchSource).toHaveBeenCalledTimes(2);
  });

  it("refuses an upstream redirect outside the source allowlist", async () => {
    const fetchSource = vi.fn(async () => new Response(null, {
      status: 302,
      headers: { Location: "https://unapproved.example/archive.zip" },
    }));
    const response = await handleProxyRequest(archiveRequest, dedicated, { fetchFn: fetchSource });
    expect(response.status).toBe(403);
    expect(fetchSource).toHaveBeenCalledTimes(1);
  });

  const renamedPackage = `https://api.github.com/repos/old/package/zipball/${sha}`;
  const numericArchive = `https://api.github.com/repositories/12345/zipball/${sha}`;
  const canonicalDownload = `https://codeload.github.com/new/package/legacy.zip/${sha}`;
  const sourceRequest = (url: string) => new Request(`https://playground.example/__composer_proxy__?url=${encodeURIComponent(url)}`);
  const redirect = (location: string) => new Response(null, { status: 301, headers: { Location: location } });

  it("follows GitHub's pinned archive redirect for a renamed Composer package", async () => {
    const fetchSource = vi.fn(async (_url: unknown) => new Response("archive"))
      .mockResolvedValueOnce(redirect(numericArchive))
      .mockResolvedValueOnce(redirect(canonicalDownload));
    const response = await handleProxyRequest(sourceRequest(renamedPackage), dedicated, { fetchFn: fetchSource });
    expect(response.status).toBe(200);
    expect(fetchSource.mock.calls.map(args => args[0])).toEqual([renamedPackage, numericArchive, canonicalDownload]);
  });

  it("rejects direct numeric archive requests and changed commits on either redirect", async () => {
    const differentSha = "2".repeat(40);
    const fetchSource = vi.fn(async (_url: unknown) => new Response("unexpected"));
    const options = { fetchFn: fetchSource };
    expect((await handleProxyRequest(sourceRequest(numericArchive), dedicated, options)).status).toBe(403);
    expect(fetchSource).not.toHaveBeenCalled();

    fetchSource.mockResolvedValueOnce(redirect(numericArchive.replace(sha, differentSha)));
    expect((await handleProxyRequest(sourceRequest(renamedPackage), dedicated, options)).status).toBe(403);
    expect(fetchSource).toHaveBeenCalledTimes(1);

    fetchSource.mockClear();
    fetchSource.mockResolvedValueOnce(redirect(numericArchive))
      .mockResolvedValueOnce(redirect(canonicalDownload.replace(sha, differentSha)));
    expect((await handleProxyRequest(sourceRequest(renamedPackage), dedicated, options)).status).toBe(403);
    expect(fetchSource).toHaveBeenCalledTimes(2);
  });
});

describe("Hardened Cloudflare /__net_proxy__ Security Boundaries", () => {
  it("honors a disabled alias when the canonical proxy setting is blank", async () => {
    const upstream = vi.fn();
    const response = await handleNetProxyRequest(new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/data", {
      headers: { "X-Playground-Net-Request": "1" },
    }), {
      ...RESTRICTED_PROXY_ENV,
      VITE_PLAYGROUND_MODE: "dedicated",
      VITE_PLAYGROUND_NETWORK_APPROVED: " ",
      VITE_PLAYGROUND_NETWORKING_APPROVED: "false",
    }, { fetchFn: upstream });

    expect(response.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("does not resend a PHP write after a direct redirect failure", async () => {
    const upstream = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => {
      throw new TypeError("Redirect not allowed");
    });
    const policy = resolveEffectiveNetworkPolicy({
      deploymentConfig: {
        ...DEDICATED_PUBLIC_DEPLOYMENT,
        networking: { mode: "public", approved: true, allowedOrigins: [], allowWriteMethods: true },
      },
      projectId: "write-once",
    });
    const response = await handlePhpWorkerFetch("https://public.example/action", { method: "POST", body: "test" },
      upstream, "https://demo.pages.dev", { policy, emitEvent: () => {} });

    expect(response.status).toBe(502);
    expect(upstream).toHaveBeenCalledTimes(1);
    expect(upstream.mock.calls[0]?.[0]).toBe("https://public.example/action");
  });
  it("blocks direct browser calls missing X-Playground-Net-Request and cross-origin callers", async () => {
    const directNavReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://example.com", {
      method: "GET",
    });
    const res1 = await handleNetProxyRequest(directNavReq, {});
    expect(res1.status).toBe(403);

    const crossOriginReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://example.com", {
      method: "GET",
      headers: {
        "X-Playground-Net-Request": "1",
        Origin: "https://attacker.evil",
      },
    });
    const res2 = await handleNetProxyRequest(crossOriginReq, {});
    expect(res2.status).toBe(403);
  });

  it("blocks SSRF private targets and DNS rebinding results", async () => {
    const privateReq = new Request("https://demo.pages.dev/__net_proxy__?url=http://169.254.169.254/latest", {
      method: "GET",
      headers: { "X-Playground-Net-Request": "1" },
    });
    const resPrivate = await handleNetProxyRequest(privateReq, RESTRICTED_PROXY_ENV);
    expect(resPrivate.status).toBe(403);

    const rebindingReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://rebind.attacker.example/data", {
      method: "GET",
      headers: { "X-Playground-Net-Request": "1" },
    });
    const resRebind = await handleNetProxyRequest(
      rebindingReq,
      RESTRICTED_PROXY_ENV,
      {
        resolveAndValidateDns: async () => ({
          ok: false,
          error: "DNS resolution for 'rebind.attacker.example' returned a blocked private/internal IP (10.0.0.8).",
        }),
      }
    );
    expect(resRebind.status).toBe(403);
  });

  it("validates redirect hops and blocks redirects into private IPs", async () => {
    const mockFetch = vi.fn(async () => {
      return new Response(null, {
        status: 302,
        headers: { Location: "http://127.0.0.1/internal-admin" },
      });
    });

    const req = new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/redirect", {
      method: "GET",
      headers: { "X-Playground-Net-Request": "1" },
    });
    const res = await handleNetProxyRequest(
      req,
      RESTRICTED_PROXY_ENV,
      {
        fetchFn: mockFetch,
        resolveAndValidateDns: async () => ({ ok: true }),
      }
    );
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.code).toBe("blocked_private_destination");
  });

  it("denies public proxy writes, blocks HTML subresources, strips cookies, and caps rate and size", async () => {
    const upstream = vi.fn(async () => new Response("unexpected"));
    const writeReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/items", {
      method: "POST",
      headers: { "X-Playground-Net-Request": "1", "X-Playground-Write-Approved": "1" },
      body: JSON.stringify({ ok: true }),
    });
    const writeRes = await handleNetProxyRequest(writeReq, RESTRICTED_PROXY_ENV, { fetchFn: upstream });
    expect(writeRes.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();

    const uncappedReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/items", {
      headers: { "X-Playground-Net-Request": "1" },
    });
    const defaultRes = await handleNetProxyRequest(uncappedReq, { VITE_PLAYGROUND_MODE: "standard" }, { fetchFn: upstream });
    expect(defaultRes.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();

    // 2. HTML subresource blocked when X-Playground-Net-Purpose: resource
    const htmlFetch = vi.fn(async () => {
      return new Response("<html><script>alert(1)</script></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    });
    const resourceReq = new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/fake.png", {
      method: "GET",
      headers: {
        "X-Playground-Net-Request": "1",
        "X-Playground-Net-Purpose": "resource",
      },
    });
    const htmlRes = await handleNetProxyRequest(
      resourceReq,
      RESTRICTED_PROXY_ENV,
      { fetchFn: htmlFetch, resolveAndValidateDns: async () => ({ ok: true }) }
    );
    expect(htmlRes.status).toBe(403);

    // 3. Strips incoming Cookie and upstream Set-Cookie while allowing clean SVG asset
    let capturedUpstreamHeaders = new Headers();
    const svgFetch = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      capturedUpstreamHeaders = new Headers(init?.headers);
      return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml",
          "Set-Cookie": "upstream_sess=abc; HttpOnly",
        },
      });
    });
    const svgReq = new Request(
      "https://demo.pages.dev/__net_proxy__?url=https%3A%2F%2Fui-avatars.com%2Fapi%2F%3Fname%3DT%2BU",
      {
        method: "GET",
        headers: {
          "X-Playground-Net-Request": "1",
          "X-Playground-Net-Purpose": "resource",
          Cookie: "playground_session=secret123",
        },
      }
    );
    const svgRes = await handleNetProxyRequest(
      svgReq,
      RESTRICTED_PROXY_ENV,
      { fetchFn: svgFetch, resolveAndValidateDns: async () => ({ ok: true }) }
    );
    expect(svgRes.status).toBe(200);
    expect(capturedUpstreamHeaders?.has("cookie")).toBe(false);
    expect(svgRes.headers.has("set-cookie")).toBe(false);
    expect(svgRes.headers.get("X-Playground-Cors-Proxy")).toBe("1");
    expect(svgRes.headers.get("Cross-Origin-Resource-Policy")).toBe("cross-origin");

    // 4. Enforces response size limit
    const largeRes = await handleNetProxyRequest(
      new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/huge.bin", {
        method: "GET",
        headers: { "X-Playground-Net-Request": "1" },
      }),
      RESTRICTED_PROXY_ENV,
      {
        fetchFn: (async () => new Response("0123456789ABCDEF", { status: 200 })),
        resolveAndValidateDns: async () => ({ ok: true }),
        maxResponseBytes: 8,
      }
    );
    expect(largeRes.status).toBe(413);

    // 5. Enforces rate limiter
    const tightLimiter = new SlidingWindowRateLimiter({ maxRequests: 1, windowMs: 60_000 });
    await handleNetProxyRequest(
      new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/a", {
        headers: { "X-Playground-Net-Request": "1" },
      }),
      RESTRICTED_PROXY_ENV,
      {
        fetchFn: (async () => new Response("ok", { status: 200 })),
        resolveAndValidateDns: async () => ({ ok: true }),
        rateLimiter: tightLimiter,
      }
    );
    const rateLimited = await handleNetProxyRequest(
      new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/b", {
        headers: { "X-Playground-Net-Request": "1" },
      }),
      RESTRICTED_PROXY_ENV,
      {
        fetchFn: (async () => new Response("ok", { status: 200 })),
        resolveAndValidateDns: async () => ({ ok: true }),
        rateLimiter: tightLimiter,
      }
    );
    expect(rateLimited.status).toBe(429);

    // 6. Respects a dedicated allowlist from Function bindings.
    const dedicatedAllowed = await handleNetProxyRequest(
      new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/ok", {
        headers: { "X-Playground-Net-Request": "1" },
      }),
      { ...RESTRICTED_PROXY_ENV, VITE_PLAYGROUND_MODE: "dedicated" },
      {
        fetchFn: (async () => new Response("ok", { status: 200 })),
        resolveAndValidateDns: async () => ({ ok: true }),
      }
    );
    expect(dedicatedAllowed.status).toBe(200);

    const dedicatedBlocked = await handleNetProxyRequest(
      new Request("https://demo.pages.dev/__net_proxy__?url=https://public.example/no", {
        headers: { "X-Playground-Net-Request": "1" },
      }),
      { VITE_PLAYGROUND_MODE: "dedicated", VITE_PLAYGROUND_NETWORK_MODE: "disabled" },
      {
        fetchFn: (async () => new Response("ok", { status: 200 })),
        resolveAndValidateDns: async () => ({ ok: true }),
      }
    );
    expect(dedicatedBlocked.status).toBe(403);
  });
});
