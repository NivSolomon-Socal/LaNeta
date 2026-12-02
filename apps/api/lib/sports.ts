import { CalienteError, createCalienteClient, createSportsFeed, noCache, type SportsFeed } from "@laneta/caliente";

/**
 * Wiring and shared handling for the /api/sports routes (laneta-server's
 * routes/sports.js). The feed logic lives in @laneta/caliente; this file only
 * builds it from env, validates path params and turns errors into responses.
 */

let feed: SportsFeed | undefined;

class FeedNotConfiguredError extends Error {}

function sportsFeed(): SportsFeed {
  if (!feed) {
    const baseUrl = process.env.CALIENTE_BASE_URL?.trim();
    if (!baseUrl) throw new FeedNotConfiguredError();
    // Not cached yet: the Redis cache (@laneta/redis) is plugged in here once it's on main.
    feed = createSportsFeed({ client: createCalienteClient({ baseUrl }), cache: noCache });
  }
  return feed;
}

/** Replaces the feed (tests). Pass undefined to rebuild it from env. */
export function setSportsFeed(next: SportsFeed | undefined): void {
  feed = next;
}

function error(status: number, message: string, extra: Record<string, unknown> = {}): Response {
  return Response.json({ success: false, error: message, ...extra }, { status });
}

// Path params go into the feed's query string, so only accept what Caliente uses:
// codes like FOOT / MRES / H2HT, and numeric ids.
const PARAM_RULES = {
  sportCode: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  mktSort: { pattern: /^[A-Za-z0-9_]{1,20}$/, hint: "letters, digits or _ (max 20)" },
  sbTypeId: { pattern: /^\d{1,15}$/, hint: "a number" },
  eventId: { pattern: /^\d{1,15}$/, hint: "a number" },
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

/**
 * Runs a sports handler with the feed, turning failures into JSON errors.
 * laneta-server answered `error: { message, source, calienteStatus, details }`;
 * the frontends show `data.error` directly, so `error` is now the message
 * string. Details (including the query sent to Caliente) are only logged.
 */
export async function withSportsFeed(name: string, run: (feed: SportsFeed) => Promise<Response>): Promise<Response> {
  try {
    return await run(sportsFeed());
  } catch (err) {
    if (err instanceof FeedNotConfiguredError) {
      console.error("[sports] CALIENTE_BASE_URL is not set");
      return error(503, "Sports feed is not configured");
    }
    if (err instanceof CalienteError) {
      console.error(`[sports] ${name}: ${err.message}`, { status: err.status, calienteStatus: err.calienteStatus, details: err.details });
      return error(err.status, err.message, { source: err.source });
    }
    console.error(`[sports] ${name} failed:`, err);
    return error(500, "Internal server error");
  }
}
