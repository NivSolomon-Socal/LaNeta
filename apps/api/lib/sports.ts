import {
  createSportsRegistry,
  createSportsServiceClient,
  createSportsServiceProvider,
  parseVendors,
  SportsConfigError,
  SportsError,
  type SportsFeed,
  type SportsProvider,
  type SportsRegistry,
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
 */

let registry: SportsRegistry | undefined;

function sportsRegistry(): SportsRegistry {
  if (!registry) {
    const baseUrl = process.env.SPORTS_API_URL?.trim();
    const apiKey = process.env.SPORTS_API_KEY?.trim();
    const vendors = parseVendors(process.env.SPORTS_VENDORS);
    if (!baseUrl || !apiKey) throw new SportsConfigError("SPORTS_API_URL or SPORTS_API_KEY is not set");
    if (vendors.length === 0) throw new SportsConfigError("SPORTS_VENDORS is not set");
    const client = createSportsServiceClient({ baseUrl, apiKey });
    registry = createSportsRegistry({
      vendors,
      defaultVendor: process.env.SPORTS_DEFAULT_VENDOR,
      providerFor: (vendor) => createSportsServiceProvider(client, vendor),
    });
  }
  return registry;
}

/** Replaces the registry (tests). Pass undefined to rebuild it from env. */
export function setSportsRegistry(next: SportsRegistry | undefined): void {
  registry = next;
}

function error(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ success: false, error: message, ...extra }, { status });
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

const vendorOf = (req: Request) => new URL(req.url).searchParams.get("vendor");

/**
 * Runs `run` and returns its body as JSON. Errors become
 * `{ success: false, error: "<message>" }` (plus `source` when an upstream
 * feed failed); upstream details are never passed on.
 */
async function respond(name: string, run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (err) {
    if (err instanceof SportsConfigError) {
      console.error(`[sports] not configured: ${err.message}`);
      return error(503, "Sports service is not configured");
    }
    if (err instanceof SportsError) {
      const log = err.status >= 500 ? console.error : console.warn;
      log(`[sports] ${name}: ${err.message}`, { status: err.status, upstreamStatus: err.upstreamStatus });
      return error(err.status, err.message, err.source ? { source: err.source } : {});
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
