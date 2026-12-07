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
  /** Expensive endpoints (e.g. regenerating top events, claiming a reward station). */
  strict: { name: "strict", limit: 2, windowSeconds: 60 * 60 },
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
 * The caller's IP. Behind Railway's proxy, X-Real-IP is set by the proxy; the
 * last X-Forwarded-For entry is the one the proxy appended. The first entry is
 * whatever the client sent, so it's never trusted.
 */
export function clientIp(req: Request): string {
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  const forwarded = req.headers.get("x-forwarded-for")?.split(",").map((part) => part.trim()).filter(Boolean);
  return forwarded?.at(-1) ?? "unknown";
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
 * Railway always sets X-Real-IP, so a missing IP means a misconfiguration,
 * and the API must not go unprotected because of it.
 */
function ipKey(req: Request): string | null {
  const ip = clientIp(req);
  if (ip !== "unknown") return `ip:${ip}`;
  const production = process.env.NODE_ENV === "production";
  if (!warnedUnknownIp) {
    warnedUnknownIp = true;
    console.warn(
      production
        ? "[rate-limit] request without X-Real-IP / X-Forwarded-For; all such requests share one limit"
        : "[rate-limit] request without X-Real-IP / X-Forwarded-For; not rate limited outside production",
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

/** The caller as withAuth / withRole pass it (structurally AuthContext from ./auth). */
type Caller = { kind: string; clerkId?: string };
type AuthedHandler<A extends Caller, C> = (req: Request, auth: A, ctx: C) => Promise<Response>;

/**
 * Per-route limit counted per signed-in user (`user:<clerkId>`), falling back
 * to the IP when there is no user (internal API key requests). Goes inside
 * withAuth / withRole, so auth errors (401/403) come first and an over-limit
 * request gets the 429 before the handler does any work:
 *   withAuth(withUserRateLimit(RATE_LIMITS.sensitive, async (req, auth, ctx) => ...))
 */
export function withUserRateLimit<A extends Caller, C>(
  policy: RateLimitPolicy,
  handler: AuthedHandler<A, C>,
): AuthedHandler<A, C> {
  return async (req, auth, ctx) => {
    const key = auth.clerkId ? `user:${auth.clerkId}` : ipKey(req);
    const { blocked, headers } = await checkRateLimit(req, policy, key);
    if (blocked) return blocked;
    return withHeaders(await handler(req, auth, ctx), headers);
  };
}
