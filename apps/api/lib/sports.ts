import { getSharedRedisClient, MemoryCache, RedisCache, type Cache } from "@laneta/redis";
import {
  createSportsRegistry,
  createSportsServiceClient,
  createSportsServiceProvider,
  parseVendors,
  SportsConfigError,
  SportsError,
  sportsServiceCacheable,
  withSportsCache,
  type SportsFeed,
  type SportsProvider,
  type SportsRegistry,
  type TopEventsOptions,
} from "@laneta/sports";

/**
 * Wiring and shared handling for /api/sports/* and /api/top-events.
 *
 * Vendors are configuration, not code:
 *   SPORTS_VENDORS          comma-separated vendor ids this deployment offers
 *   SPORTS_DEFAULT_VENDOR   used when a request has no ?vendor= (default: the first)
 * Every vendor is served by the La Neta sports service (SPORTS_API_URL,
 * authenticated with SPORTS_API_KEY). To serve a vendor from another source,
 * implement SportsProvider and return it from providerFor() for that vendor.
 *
 * Every provider is wrapped in withSportsCache (keys `sports:<vendor>:...` and
 * `top-events:<vendor>:...`, TTLs from laneta-server): in Redis when REDIS_URL
 * is set (shared by all instances; while Redis is down calls just go to the
 * provider), otherwise in process memory, per instance.
 */

let cache: Cache | undefined;

function sportsCache(): Cache {
  if (!cache) {
    const redis = getSharedRedisClient();
    if (redis) {
      cache = new RedisCache(redis);
    } else {
      console.warn("[sports] REDIS_URL is not set; caching sports answers per instance only");
      cache = new MemoryCache();
    }
  }
  return cache;
}

/** Replaces the sports cache (tests). Pass undefined to go back to the default. */
export function setSportsCache(next: Cache | undefined): void {
  cache = next;
}

let registry: SportsRegistry | undefined;
// A configuration error is kept (env only changes with a restart) and logged once,
// not rebuilt and logged on every request.
let configError: SportsConfigError | undefined;
let configErrorLogged = false;

function sportsRegistry(): SportsRegistry {
  if (registry) return registry;
  if (configError) throw configError;
  try {
    const baseUrl = process.env.SPORTS_API_URL?.trim();
    const apiKey = process.env.SPORTS_API_KEY?.trim();
    const vendors = parseVendors(process.env.SPORTS_VENDORS);
    if (!baseUrl || !apiKey) throw new SportsConfigError("SPORTS_API_URL or SPORTS_API_KEY is not set");
    if (vendors.length === 0) throw new SportsConfigError("SPORTS_VENDORS is not set");
    const client = createSportsServiceClient({ baseUrl, apiKey });
    registry = createSportsRegistry({
      vendors,
      defaultVendor: process.env.SPORTS_DEFAULT_VENDOR,
      providerFor: (vendor) =>
        withSportsCache(createSportsServiceProvider(client, vendor), {
          vendor,
          cache: sportsCache(),
          cacheable: sportsServiceCacheable,
        }),
    });
    return registry;
  } catch (err) {
    if (err instanceof SportsConfigError) configError = err;
    throw err;
  }
}

/** Replaces the registry (tests). Pass undefined to rebuild it from env. */
export function setSportsRegistry(next: SportsRegistry | undefined): void {
  registry = next;
  configError = undefined;
  configErrorLogged = false;
}

function error(status: number, message: string, retryAfter?: number | null): Response {
  if (!retryAfter) return Response.json({ success: false, error: message }, { status });
  return Response.json(
    { success: false, error: message, retryAfter },
    { status, headers: { "Retry-After": String(retryAfter) } },
  );
}

// Values go into upstream URLs, so only accept what they can be.
const PARAM_RULES = {
  sportCode: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  marketType: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  // Id formats differ by vendor (numbers, slugs), so these allow both.
  leagueId: { pattern: /^[A-Za-z0-9_-]{1,40}$/, hint: "letters, digits, _ or - (max 40)" },
  eventId: { pattern: /^[A-Za-z0-9_-]{1,40}$/, hint: "letters, digits, _ or - (max 40)" },
} as const;

type ParamName = keyof typeof PARAM_RULES;

/** 400 response for the first invalid value, or null when all are valid. */
export function invalidParams(values: Partial<Record<ParamName, string>>): Response | null {
  for (const [name, value] of Object.entries(values) as [ParamName, string][]) {
    if (!PARAM_RULES[name].pattern.test(value)) return error(400, `Invalid ${name}: must be ${PARAM_RULES[name].hint}`);
  }
  return null;
}

/** `?marketType=` (required). `?mktSort=` is its old name, still accepted for existing frontends. */
export function requireMarketType(req: Request): { marketType: string } | { response: Response } {
  const query = new URL(req.url).searchParams;
  const marketType = query.get("marketType") || query.get("mktSort");
  if (!marketType) return { response: error(400, "marketType query parameter is required") };
  const invalid = invalidParams({ marketType });
  return invalid ? { response: invalid } : { marketType };
}

/** Optional query values passed on upstream, capped in length. */
export function optionalQuery(req: Request, name: string, maxLength = 64): string | undefined {
  const value = new URL(req.url).searchParams.get(name);
  return value ? value.slice(0, maxLength) : undefined;
}

function validTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Options for /api/top-events, read like laneta-server did: `days` is clamped
 * to 1-7 (ignored when not a number), and `odds` / `ai` are on unless "false".
 * Only an unknown `timezone` is rejected (400). Checked here so that a 400 from
 * the sports service always means our request was wrong, never the caller's.
 */
export function topEventsOptions(req: Request): { options: TopEventsOptions } | { response: Response } {
  const query = new URL(req.url).searchParams;
  const options: TopEventsOptions = {};

  const days = Number.parseInt(query.get("days") ?? "", 10);
  if (Number.isFinite(days)) options.days = String(Math.min(7, Math.max(1, days)));

  const timezone = query.get("timezone")?.trim();
  if (timezone) {
    if (timezone.length > 64 || !validTimeZone(timezone)) {
      return { response: error(400, "Invalid timezone: must be an IANA time zone, e.g. America/Mexico_City") };
    }
    options.timezone = timezone;
  }

  for (const name of ["odds", "ai"] as const) {
    const value = query.get(name);
    if (value !== null) options[name] = value === "false" ? "false" : "true";
  }
  return { options };
}

const vendorOf = (req: Request) => new URL(req.url).searchParams.get("vendor");

/**
 * Runs `run` and returns its body as JSON. Errors become
 * `{ success: false, error: "<message>" }` with our own message; the
 * upstream's message and source are logged, never passed on.
 */
async function respond(name: string, run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (err) {
    if (err instanceof SportsConfigError) {
      if (!configErrorLogged) {
        configErrorLogged = true;
        console.error(`[sports] not configured: ${err.message}`);
      }
      return error(503, "Sports service is not configured");
    }
    if (err instanceof SportsError) {
      const log = err.status >= 500 ? console.error : console.warn;
      log(`[sports] ${name}: ${err.message}`, {
        status: err.status,
        upstreamStatus: err.upstreamStatus,
        upstreamMessage: err.upstreamMessage,
        source: err.source,
      });
      return error(err.status, err.message, err.retryAfter);
    }
    console.error(`[sports] ${name} failed:`, err);
    return error(500, "Internal server error");
  }
}

/** Runs a handler with the provider of the request's `?vendor=` (or the default vendor). */
export function withSports(req: Request, name: string, run: (provider: SportsProvider) => Promise<unknown>): Promise<Response> {
  return respond(name, () => run(sportsRegistry().provider(vendorOf(req))));
}

/** Like withSports, for the raw-feed routes: 501 when the vendor's provider has no feed. */
export function withSportsFeed(req: Request, name: string, run: (feed: SportsFeed) => Promise<unknown>): Promise<Response> {
  return respond(name, () => run(sportsRegistry().feed(vendorOf(req))));
}
