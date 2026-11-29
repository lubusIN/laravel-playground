declare module "*/functions/_net_security.js" {
  export const WRITE_HTTP_METHODS: Set<string>;
  export const ALLOWED_HTTP_METHODS: Set<string>;

  export function parseIpv4ToUint32(rawHost: string): number | null;
  export function parseIpv6ToBytes(rawHost: string): Uint8Array | null;
  export function isBlockedIpAddress(rawIp: string): boolean;
  export function isBlockedHostname(rawHostname: string): boolean;

  export interface OutboundUrlValidationResult {
    valid: boolean;
    url?: URL;
    origin?: string;
    reason?: string;
    error?: string;
  }

  export function validateOutboundUrl(
    rawUrl: string | URL,
    options?: { allowCustomPorts?: boolean }
  ): OutboundUrlValidationResult;

  export function normalizeAllowedOriginPattern(rawOrigin: string): {
    valid: boolean;
    normalized?: string;
    error?: string;
  };

  export function isOriginAllowedByList(
    rawUrlOrOrigin: string | URL,
    allowedOrigins: readonly string[]
  ): boolean;

  export function isWriteHttpMethod(method: string): boolean;

  export class SlidingWindowRateLimiter {
    constructor(options?: { maxRequests?: number; windowMs?: number; maxKeys?: number });
    check(key: string, now?: number): { allowed: boolean; remaining: number; retryAfterSec: number };
    reset(): void;
  }
}

declare module "*/functions/__net_proxy__.js" {
  export function handleNetProxyRequest(
    request: Request,
    env?: Record<string, string | undefined>,
    options?: {
      fetchFn?: typeof fetch;
      resolveAndValidateDns?: (hostname: string) => Promise<{ ok: boolean; error?: string }>;
      rateLimiter?: { check(key: string): { allowed: boolean; retryAfterSec: number } };
      maxResponseBytes?: number;
    },
  ): Promise<Response>;
}

declare module "*/functions/__composer_proxy__.js" {
  export function handleProxyRequest(
    request: Request,
    env?: Record<string, string | undefined>,
    options?: { fetchFn?: typeof fetch },
  ): Promise<Response>;
}

