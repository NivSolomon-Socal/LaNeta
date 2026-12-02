import { createSportsApi, createSportsApiClient, SportsApiError, VENDORS, type SportsApi, type Vendor } from "@laneta/sports-api";

/**
 * Wiring and shared handling for /api/sports/* and /api/top-events. The data
 * comes from the La Neta sports service (SPORTS_API_URL, authenticated with
 * SPORTS_API_KEY), which reads the vendors' feeds and caches them. This file
 * builds the client from env, validates input and turns errors into responses.
 */

let api: SportsApi | undefined;

class NotConfiguredError extends Error {}

function sportsApi(): SportsApi {
  if (!api) {
    const baseUrl = process.env.SPORTS_API_URL?.trim();
    const apiKey = process.env.SPORTS_API_KEY?.trim();
    if (!baseUrl || !apiKey) throw new NotConfiguredError();
    api = createSportsApi(createSportsApiClient({ baseUrl, apiKey }));
  }
  return api;
}

/** Replaces the sports API (tests). Pass undefined to rebuild it from env. */
export function setSportsApi(next: SportsApi | undefined): void {
  api = next;
}

function error(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ success: false, error: message, ...extra }, { status });
}

/**
 * `?vendor=` (caliente or zinx). Optional here, unlike on the sports service:
 * existing frontends call without it, so it defaults to caliente.
 */
export function readVendor(req: Request): { vendor: Vendor } | { response: Response } {
  const value = new URL(req.url).searchParams.get("vendor")?.trim().toLowerCase() || "caliente";
  if ((VENDORS as readonly string[]).includes(value)) return { vendor: value as Vendor };
  return { response: error(400, `Unknown vendor "${value.slice(0, 20)}". Allowed values: ${VENDORS.join(", ")}`) };
}

// Values go into the sports service's URLs, so only accept what they can be.
const PARAM_RULES = {
  sportCode: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  mktSort: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  sbTypeId: { pattern: /^\d{1,15}$/, hint: "a number" },
  // Caliente ids are numbers; other vendors' ids may not be.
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

/** laneta-server's 400 for a missing ?mktSort=. */
export function requireMktSort(req: Request): { mktSort: string } | { response: Response } {
  const mktSort = new URL(req.url).searchParams.get("mktSort");
  if (!mktSort) return { response: error(400, "mktSort query parameter is required") };
  const invalid = invalidParams({ mktSort });
  return invalid ? { response: invalid } : { mktSort };
}

/** Optional query values passed on to the sports service, capped in length. */
export function optionalQuery(req: Request, name: string, maxLength = 64): string | undefined {
  const value = new URL(req.url).searchParams.get(name);
  return value ? value.slice(0, maxLength) : undefined;
}

/**
 * Runs a handler with the sports API and returns its body as JSON. Errors
 * become `{ success: false, error: "<message>" }` (plus `source` when a vendor
 * feed failed); the service's `details` are never passed on.
 */
export async function withSportsApi(name: string, run: (api: SportsApi) => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run(sportsApi()));
  } catch (err) {
    if (err instanceof NotConfiguredError) {
      console.error("[sports] SPORTS_API_URL or SPORTS_API_KEY is not set");
      return error(503, "Sports service is not configured");
    }
    if (err instanceof SportsApiError) {
      const log = err.status >= 500 ? console.error : console.warn;
      log(`[sports] ${name}: ${err.message}`, { status: err.status, upstreamStatus: err.upstreamStatus });
      return error(err.status, err.message, err.source ? { source: err.source } : {});
    }
    console.error(`[sports] ${name} failed:`, err);
    return error(500, "Internal server error");
  }
}
