import { timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getSharedRedisClient, MemoryRateLimiter, RedisRateLimiter, type RateLimiter } from "@laneta/redis";

/**
 * Rate limiting for apps/api (replaces laneta-server's middleware/rateLimiter.js).
 * This file is the only place in the API that knows about the limiter: routes
 * use `withRateLimit` or `checkRateLimit` with one of the policies below.
 */

export interface RateLimitPolicy {
  name: string;
  limit: number;
  windowSeconds: number;
}

// Same limits as laneta-server.
export const RATE_LIMITS = {
  /** Every /api route except webhooks and health (applied in proxy.ts). */
  general: { name: "general", limit: 100, windowSeconds: 60 },
  /** Profile changes and admin actions. */
  sensitive: { name: "sensitive", limit: 10, windowSeconds: 60 },
  /**
   * GET /api/top-events: a cold answer takes ~30 s and every option combination
   * is its own cache entry, so it counts below the general limit.
   */
  topEvents: { name: "top-events", limit: 20, windowSeconds: 60 },
  /** Expensive endpoints (e.g. regenerating top events). */
  strict: { name: "strict", limit: 2, windowSeconds: 60 * 60 },
  /** Posting comments and replies, counted per user. */
  comment: { name: "comment", limit: 10, windowSeconds: 60 * 60 },
} as const satisfies Record<string, RateLimitPolicy>;

export const TOO_MANY_REQUESTS = "Too many requests, please try again later";

let limiter: RateLimiter | undefined;

/**
 * Redis-backed (shared by all instances) when REDIS_URL is set; otherwise an
 * in-process limiter, which only counts per instance. While Redis is down the
 * Redis limiter also counts in process, so limits never switch off.
 */
function rateLimiter(): RateLimiter {
  if (!limiter) {
    const redis = getSharedRedisClient();
    if (redis) {
      limiter = new RedisRateLimiter(redis, { keyPrefix: "rl:" });
    } else {
      console.warn("[rate-limit] REDIS_URL is not set; counting per instance only");
      limiter = new MemoryRateLimiter();
    }
  }
  return limiter;
}

/** Replaces the limiter (tests). Pass undefined to go back to the default. */
export function setRateLimiter(next: RateLimiter | undefined): void {
  limiter = next;
}

/** On unless RATE_LIMIT_ENABLED=false (used for edge-case test runs). */
export function rateLimitEnabled(): boolean {
  return process.env.RATE_LIMIT_ENABLED?.trim().toLowerCase() !== "false";
}

/**
 * Header in which apps/client's server routes pass on the player's IP. They call the
 * API from the client's server, so X-Real-IP is the client server's address, the
 * same for every player; without this all players would share one limit.
 */
export const CLIENT_IP_HEADER = "x-client-ip";
/** Proves a request comes from apps/client's server: CLIENT_PROXY_SECRET. */
export const CLIENT_PROXY_KEY_HEADER = "x-client-proxy-key";

/**
 * Timing-safe check of X-Client-Proxy-Key against CLIENT_PROXY_SECRET. A separate
 * secret from INTERNAL_API_KEY on purpose: a valid X-API-Key skips the rate limit
 * and passes as internal on allowApiKey routes; this one only vouches for the IP.
 */
export function hasValidClientProxyKey(req: Request): boolean {
  const given = req.headers.get(CLIENT_PROXY_KEY_HEADER);
  const expected = process.env.CLIENT_PROXY_SECRET;
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * The caller's IP, normalised: a valid IPv4 address, an IPv6 /64 prefix
 * ("2001:db8:1:2::/64"), or "unknown".
 *
 * A request from apps/client's server (valid X-Client-Proxy-Key) counts by the
 * player's IP in X-Client-IP. Without the key that header is ignored, so players
 * can't pick their own rate-limit key.
 *
 * Otherwise, in production only X-Real-IP is used. Railway's edge sets it to the client's
 * address; X-Forwarded-For can carry entries the client wrote itself, so it's
 * ignored there. Outside production (local runs, other proxies) the last
 * X-Forwarded-For entry is accepted as a fallback.
 *
 * Values that aren't a plain IP address (junk, lists, ports, very long
 * strings) count as "unknown", so they can't become rate-limit keys.
 */
export function clientIp(req: Request): string {
  if (hasValidClientProxyKey(req)) {
    const forwardedIp = normalizeIp(req.headers.get(CLIENT_IP_HEADER));
    if (forwardedIp) return forwardedIp;
  }
  const realIp = normalizeIp(req.headers.get("x-real-ip"));
  if (realIp) return realIp;
  if (process.env.NODE_ENV === "production") return "unknown";
  const forwarded = req.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return normalizeIp(forwarded?.at(-1)) ?? "unknown";
}

const MAX_IP_LENGTH = 64;

/**
 * A rate-limit key for one address, or null if `value` isn't an IP.
 * IPv4-mapped IPv6 (::ffff:1.2.3.4) counts as the IPv4 address. Other IPv6
 * addresses count by /64: one subscriber usually gets a whole /64, so
 * counting single addresses would let them rotate past the limit.
 */
export function normalizeIp(value: string | null | undefined): string | null {
  const raw = value?.trim().toLowerCase();
  if (!raw || raw.length > MAX_IP_LENGTH) return null;
  const version = isIP(raw);
  if (version === 4) return raw;
  if (version !== 6 || raw.includes("%")) return null;

  const groups = expandIpv6(raw);
  const mapped = groups.slice(0, 6).join(":") === "0:0:0:0:0:ffff";
  if (mapped) {
    const [hi, lo] = [parseInt(groups[6] ?? "0", 16), parseInt(groups[7] ?? "0", 16)];
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** The 8 groups of a valid IPv6 address, without leading zeros. */
function expandIpv6(address: string): string[] {
  let text = address;
  // A dotted IPv4 tail (::ffff:1.2.3.4) becomes two hex groups.
  const tail = text.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (tail) {
    const [a = 0, b = 0, c = 0, d = 0] = tail.slice(1).map(Number);
    text = text.slice(0, tail.index) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head, rest] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = rest === undefined ? [] : rest ? rest.split(":") : [];
  const zeros = rest === undefined ? [] : Array(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16).toString(16));
}

export type RateLimitCheck =
  /** Over the limit: send this 429 instead of handling the request. */
  | { blocked: Response; headers: Record<string, string> }
  /** Allowed: add these headers to the response. */
  | { blocked: null; headers: Record<string, string> };

let warnedUnknownIp = false;

/**
 * Key for a request limited by IP, or null to skip counting it.
 * Without X-Real-IP / X-Forwarded-For every such request would share one
 * "ip:unknown" bucket and block each other. Outside production (local runs,
 * scripts) they aren't counted. In production they still share the bucket:
 * Railway always sets X-Real-IP, so a missing or invalid one means a
 * misconfiguration (or a request that didn't come through the edge), and the
 * API must not go unprotected because of it.
 */
function ipKey(req: Request): string | null {
  const ip = clientIp(req);
  if (ip !== "unknown") return `ip:${ip}`;
  const production = process.env.NODE_ENV === "production";
  if (!warnedUnknownIp) {
    warnedUnknownIp = true;
    console.warn(
      production
        ? "[rate-limit] request without a valid X-Real-IP; all such requests share one limit"
        : "[rate-limit] request without a valid X-Real-IP / X-Forwarded-For; not rate limited outside production",
    );
  }
  return production ? "ip:unknown" : null;
}

/**
 * Counts one request against `policy` for `key` (default: the caller's IP).
 * Signed-in routes pass `user:<id>`, so people sharing an IP (mobile carriers)
 * don't use up each other's limit.
 */
export async function checkRateLimit(
  req: Request,
  policy: RateLimitPolicy,
  key: string | null = ipKey(req),
): Promise<RateLimitCheck> {
  if (!rateLimitEnabled() || key === null) return { blocked: null, headers: {} };

  const result = await rateLimiter().hit(`${policy.name}:${key}`, policy.limit, policy.windowSeconds);
  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
  };
  if (result.allowed) return { blocked: null, headers };

  // laneta-server sent error: { message, retryAfter }; the frontends show
  // data.error directly (e.g. toast.error(data.error)), so it's a string now.
  const blocked = Response.json(
    { success: false, error: TOO_MANY_REQUESTS, retryAfter: result.retryAfter },
    { status: 429, headers: { ...headers, "Retry-After": String(result.retryAfter) } },
  );
  return { blocked, headers };
}

/** Adds headers to a response, copying it first if its headers are read-only. */
export function withHeaders(res: Response, headers: Record<string, string>): Response {
  const entries = Object.entries(headers);
  if (entries.length === 0) return res;
  try {
    for (const [key, value] of entries) res.headers.set(key, value);
    return res;
  } catch {
    const copy = new Response(res.body, res);
    for (const [key, value] of entries) copy.headers.set(key, value);
    return copy;
  }
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;

/**
 * Per-route limit, counted by the caller's IP (or `options.key`). Wraps any
 * route handler, including one already wrapped with withAuth.
 */
export function withRateLimit<C>(
  handler: Handler<C>,
  policy: RateLimitPolicy,
  options: { key?: (req: Request) => string } = {},
): Handler<C> {
  return async (req, ctx) => {
    const { blocked, headers } = await checkRateLimit(req, policy, options.key ? options.key(req) : ipKey(req));
    if (blocked) return blocked;
    return withHeaders(await handler(req, ctx), headers);
  };
}
