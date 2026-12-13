import { RATE_LIMITS, withRateLimit } from "@/lib/rate-limit";
import { topEventsOptions, withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/top-events?vendor=&days=&timezone=&odds=&ai= — upcoming events for
 * the vendor's priority leagues plus the AI-picked hot games. `days` is
 * clamped to 1-7 and `odds` / `ai` are on unless "false", as in laneta-server;
 * an unknown `timezone` is a 400 and any spelling of a zone is read as its
 * canonical one (one cache entry per zone). 20 requests a minute per IP,
 * below the general limit; calls with a valid X-API-Key (the bot) are not
 * counted. The accumulation is started by
 * POST /api/top-events/populate.
 */
const limited = withRateLimit(async (req: Request) => {
  const read = topEventsOptions(req);
  if ("response" in read) return read.response;
  return withSports(req, "top-events", (sports) => sports.topEvents(read.options));
}, RATE_LIMITS.topEvents, { exemptApiKey: true });

export const GET = (req: Request) => limited(req, undefined);
