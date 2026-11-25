/**
 * Shared SSRF, IPv4/IPv6 CIDR, URL validation, origin allowlist matching,
 * and rate-limiting helpers for Playground Networking V1.
 *
 * Used by:
 * - Cloudflare Pages Functions (/functions/__net_proxy__.js)
 * - Vite dev/preview proxy middleware (apps/playground/vite.config.ts)
 * - Client / Service Worker / PHP-WASM network policy enforcement
 */

export const WRITE_HTTP_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export const ALLOWED_HTTP_METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]);

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata.aws.internal",
  "instance-data",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".localhost.localdomain",
  ".local",
  ".internal",
  ".localdomain",
  ".arpa",
  ".lan",
  ".home",
  ".corp",
];

function parseIpv4Part(part) {
  if (!part || !/^[0-9a-fA-FxX]+$/.test(part)) return null;
  if (/^0x[0-9a-fA-F]+$/i.test(part)) {
    const n = Number.parseInt(part, 16);
    return Number.isFinite(n) && n >= 0 && n <= 0xffffffff ? n : null;
  }
  if (part.length > 1 && part.startsWith("0")) {
    if (!/^[0-7]+$/.test(part)) return null;
    const n = Number.parseInt(part, 8);
    return Number.isFinite(n) && n >= 0 && n <= 0xffffffff ? n : null;
  }
  if (!/^\d+$/.test(part)) return null;
  const n = Number.parseInt(part, 10);
  return Number.isFinite(n) && n >= 0 && n <= 0xffffffff ? n : null;
}

/**
 * Attempts to parse canonical dotted-quad, shorthand (e.g. 127.1), hex (0x7f000001),
 * octal (0177.0.0.1), or single integer (2130706433) IPv4 representations into an unsigned 32-bit int.
 */
export function parseIpv4ToUint32(rawHost) {
  const host = String(rawHost || "").trim().replace(/^\[|\]$/g, "");
  if (!host) return null;
  const parts = host.split(".");
  if (parts.length < 1 || parts.length > 4) return null;

  const nums = [];
  for (const p of parts) {
    const val = parseIpv4Part(p);
    if (val === null) return null;
    nums.push(val);
  }

  if (nums.length === 1) {
    return nums[0] >>> 0;
  }
  if (nums.length === 2) {
    if (nums[0] > 0xff || nums[1] > 0xffffff) return null;
    return ((nums[0] << 24) | nums[1]) >>> 0;
  }
  if (nums.length === 3) {
    if (nums[0] > 0xff || nums[1] > 0xff || nums[2] > 0xffff) return null;
    return ((nums[0] << 24) | (nums[1] << 16) | nums[2]) >>> 0;
  }
  if (nums.some((n) => n > 0xff)) return null;
  return (((nums[0] << 24) | (nums[1] << 16) | (nums[2] << 8) | nums[3]) >>> 0);
}

function isBlockedIpv4Uint32(ip) {
  const a = (ip >>> 24) & 0xff;
  const b = (ip >>> 16) & 0xff;
  const c = (ip >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 ("This network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (Loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (Link-local & cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 88 && c === 99) return true; // 192.88.99.0/24 (6to4 relay anycast)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (Benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved
  return false;
}

/**
 * Parses an IPv6 string (optionally bracketed, without zone IDs) into a 16-byte array.
 */
export function parseIpv6ToBytes(rawHost) {
  let host = String(rawHost || "").trim();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  const zoneIdx = host.indexOf("%");
  if (zoneIdx !== -1) {
    host = host.slice(0, zoneIdx);
  }
  if (!host.includes(":")) return null;

  // Handle embedded trailing IPv4 (e.g. ::ffff:127.0.0.1)
  const lastColon = host.lastIndexOf(":");
  const tail = host.slice(lastColon + 1);
  let tailGroups = null;
  if (tail.includes(".")) {
    const v4 = parseIpv4ToUint32(tail);
    if (v4 === null) return null;
    tailGroups = [(v4 >>> 16) & 0xffff, v4 & 0xffff];
    host = host.slice(0, lastColon + 1).replace(/:$/, "");
    if (!host) host = "::";
  }

  const sides = host.split("::");
  if (sides.length > 2) return null;

  const parseGroups = (segStr) => {
    if (!segStr) return [];
    const parts = segStr.split(":");
    const out = [];
    for (const p of parts) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(p)) return null;
      out.push(Number.parseInt(p, 16));
    }
    return out;
  };

  const left = parseGroups(sides[0]);
  const right = sides.length === 2 ? parseGroups(sides[1]) : [];
  if (left === null || right === null) return null;

  const targetGroups = tailGroups ? 6 : 8;
  const totalPresent = left.length + right.length;
  if (sides.length === 1 && totalPresent !== targetGroups) return null;
  if (sides.length === 2 && totalPresent >= targetGroups) return null;

  const zeros = new Array(targetGroups - totalPresent).fill(0);
  const fullGroups = [...left, ...zeros, ...right, ...(tailGroups || [])];
  if (fullGroups.length !== 8) return null;

  const bytes = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    bytes[i * 2] = (fullGroups[i] >>> 8) & 0xff;
    bytes[i * 2 + 1] = fullGroups[i] & 0xff;
  }
  return bytes;
}

function isBlockedIpv6Bytes(bytes) {
  const isZeroPrefix = bytes.slice(0, 15).every((b) => b === 0);
  // :: (unspecified) and ::1 (loopback)
  if (isZeroPrefix && (bytes[15] === 0 || bytes[15] === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  const isV4Mapped =
    bytes.slice(0, 10).every((b) => b === 0) &&
    bytes[10] === 0xff &&
    bytes[11] === 0xff;
  if (isV4Mapped) {
    const v4 = ((bytes[12] << 24) | (bytes[13] << 16) | (bytes[14] << 8) | bytes[15]) >>> 0;
    return isBlockedIpv4Uint32(v4);
  }

  // ::/96 (IPv4-compatible legacy)
  const isV4Compat = bytes.slice(0, 12).every((b) => b === 0);
  if (isV4Compat) {
    const v4 = ((bytes[12] << 24) | (bytes[13] << 16) | (bytes[14] << 8) | bytes[15]) >>> 0;
    return isBlockedIpv4Uint32(v4);
  }

  // 64:ff9b::/96 (NAT64)
  if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b && bytes.slice(4, 12).every((b) => b === 0)) {
    const v4 = ((bytes[12] << 24) | (bytes[13] << 16) | (bytes[14] << 8) | bytes[15]) >>> 0;
    return isBlockedIpv4Uint32(v4);
  }

  // fc00::/7 (Unique Local Addresses - fc00::/8 & fd00::/8)
  if ((bytes[0] & 0xfe) === 0xfc) return true;

  // fe80::/10 (Link-Local)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;

  // fec0::/10 (Deprecated Site-Local)
  if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0xc0) return true;

  // ff00::/8 (Multicast)
  if (bytes[0] === 0xff) return true;

  // 100::/64 (Discard-Only)
  if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) return true;

  // 2001:db8::/32 (Documentation)
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x0d && bytes[3] === 0xb8) return true;

  return false;
}

/**
 * Returns true if the given IPv4/IPv6 address belongs to a private, loopback,
 * link-local, carrier-grade NAT, metadata, multicast, or reserved block.
 */
export function isBlockedIpAddress(rawIp) {
  const host = String(rawIp || "").trim();
  if (!host) return true;

  const v4 = parseIpv4ToUint32(host);
  if (v4 !== null) {
    return isBlockedIpv4Uint32(v4);
  }

  const v6 = parseIpv6ToBytes(host);
  if (v6 !== null) {
    return isBlockedIpv6Bytes(v6);
  }

  return false;
}

/**
 * Returns true if a hostname targets localhost, internal services, single-label names,
 * or blocked/private IP literals.
 */
export function isBlockedHostname(rawHostname) {
  const host = String(rawHostname || "")
    .trim()
    .toLowerCase()
    .replace(/\.+$/, "");
  if (!host) return true;

  if (BLOCKED_HOSTNAMES.has(host)) return true;
  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }

  const unwrapped = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
  if (unwrapped.includes("%")) return true;

  if (parseIpv4ToUint32(unwrapped) !== null || parseIpv6ToBytes(unwrapped) !== null) {
    return isBlockedIpAddress(unwrapped);
  }

  // Reject single-label hostnames (e.g. "redis", "postgres", "metadata", "web")
  if (!unwrapped.includes(".")) return true;

  return false;
}

/**
 * Validates that a URL targets a public HTTP(S) internet host on standard ports
 * without embedded credentials or SSRF vectors.
 */
export function validateOutboundUrl(rawUrl, options = {}) {
  let parsed;
  try {
    parsed = rawUrl instanceof URL ? rawUrl : new URL(String(rawUrl || "").trim());
  } catch {
    return { valid: false, reason: "invalid_url", error: "Invalid outbound URL format." };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      reason: "invalid_protocol",
      error: `Protocol '${parsed.protocol}' is not permitted for outbound requests.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      reason: "credentials_in_url",
      error: "Embedded URL credentials are not permitted in outbound requests.",
    };
  }

  const port = parsed.port;
  if (port && !options.allowCustomPorts) {
    const isDefaultPort =
      (parsed.protocol === "https:" && port === "443") ||
      (parsed.protocol === "http:" && port === "80");
    if (!isDefaultPort) {
      return {
        valid: false,
        reason: "disallowed_port",
        error: `Non-standard port ':${port}' is blocked by Playground networking policy.`,
      };
    }
  }

  if (isBlockedHostname(parsed.hostname)) {
    return {
      valid: false,
      reason: "blocked_private_destination",
      error: `Access to private, loopback, or internal host '${parsed.hostname}' is blocked.`,
    };
  }

  return {
    valid: true,
    url: parsed,
    origin: parsed.origin,
  };
}

/**
 * Normalizes and validates an origin allowlist pattern ("https://api.example.com" or "https://*.example.com").
 */
export function normalizeAllowedOriginPattern(rawOrigin) {
  if (typeof rawOrigin !== "string") {
    return { valid: false, error: "Allowed origin must be a string." };
  }
  const trimmed = rawOrigin.trim();
  if (!trimmed) {
    return { valid: false, error: "Allowed origin cannot be empty." };
  }
  if (trimmed === "*" || trimmed === "*://*" || trimmed.includes("*://*")) {
    return { valid: false, error: "Wildcard origin '*' is not allowed; use 'public' mode or specify domains." };
  }

  const wildcardMatch = trimmed.match(/^(https?):\/\/\*\.([^/?#:]+)(?::(\d+))?$/i);
  if (wildcardMatch) {
    const protocol = wildcardMatch[1].toLowerCase();
    const baseDomain = wildcardMatch[2].toLowerCase().replace(/\.+$/, "");
    const port = wildcardMatch[3] || "";
    if (!baseDomain || !baseDomain.includes(".") || baseDomain.includes("*") || isBlockedHostname(baseDomain)) {
      return { valid: false, error: `Invalid or unsafe wildcard origin '${trimmed}'.` };
    }
    const defaultPort = (protocol === "https" && port === "443") || (protocol === "http" && port === "80");
    const portSuffix = port && !defaultPort ? `:${port}` : "";
    return { valid: true, normalized: `${protocol}://*.${baseDomain}${portSuffix}` };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, error: `Invalid origin URL '${trimmed}'.` };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { valid: false, error: `Allowed origin '${trimmed}' must use http or https.` };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, error: `Allowed origin '${trimmed}' cannot contain credentials.` };
  }
  if (parsed.pathname !== "/" || parsed.search || parsed.hash) {
    return { valid: false, error: `Allowed origin '${trimmed}' must be an origin without paths, queries, or fragments.` };
  }
  if (isBlockedHostname(parsed.hostname)) {
    return { valid: false, error: `Allowed origin '${trimmed}' cannot reference private or local hosts.` };
  }

  return { valid: true, normalized: parsed.origin };
}

/**
 * Checks whether a target URL's origin matches any normalized entry in allowedOrigins.
 */
export function isOriginAllowedByList(rawUrlOrOrigin, allowedOrigins) {
  if (!Array.isArray(allowedOrigins) || allowedOrigins.length === 0) return false;
  let parsed;
  try {
    parsed = rawUrlOrOrigin instanceof URL ? rawUrlOrOrigin : new URL(String(rawUrlOrOrigin));
  } catch {
    return false;
  }

  const targetOrigin = parsed.origin.toLowerCase();
  const targetProto = parsed.protocol.toLowerCase();
  const targetHost = parsed.hostname.toLowerCase();
  const targetPort = parsed.port || (targetProto === "https:" ? "443" : "80");

  for (const entry of allowedOrigins) {
    const pattern = String(entry || "").trim().toLowerCase();
    if (!pattern) continue;

    if (pattern.includes("://*.")) {
      const m = pattern.match(/^(https?):\/\/\*\.([^/:]+)(?::(\d+))?$/);
      if (!m) continue;
      const pProto = `${m[1]}:`;
      const pDomain = m[2];
      const pPort = m[3] || (pProto === "https:" ? "443" : "80");
      if (targetProto !== pProto || targetPort !== pPort) continue;
      if (targetHost.endsWith(`.${pDomain}`) && targetHost.length > pDomain.length + 1) {
        return true;
      }
      continue;
    }

    if (targetOrigin === pattern) {
      return true;
    }
  }

  return false;
}

export function isWriteHttpMethod(method) {
  return WRITE_HTTP_METHODS.has(String(method || "GET").trim().toUpperCase());
}

/**
 * Simple in-memory sliding-window rate limiter keyed by client/origin/worker bucket.
 */
export class SlidingWindowRateLimiter {
  constructor({ maxRequests = 60, windowMs = 10_000, maxKeys = 500 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.maxKeys = maxKeys;
    this.buckets = new Map();
  }

  check(key, now = Date.now()) {
    const k = String(key || "default");
    const cutoff = now - this.windowMs;
    let timestamps = this.buckets.get(k);
    if (!timestamps) {
      if (this.buckets.size >= this.maxKeys) {
        const firstKey = this.buckets.keys().next().value;
        if (firstKey !== undefined) this.buckets.delete(firstKey);
      }
      timestamps = [];
    } else {
      timestamps = timestamps.filter((t) => t > cutoff);
    }

    if (timestamps.length >= this.maxRequests) {
      this.buckets.set(k, timestamps);
      const oldest = timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      return { allowed: false, remaining: 0, retryAfterSec };
    }

    timestamps.push(now);
    this.buckets.set(k, timestamps);
    return { allowed: true, remaining: Math.max(0, this.maxRequests - timestamps.length), retryAfterSec: 0 };
  }

  reset() {
    this.buckets.clear();
  }
}

