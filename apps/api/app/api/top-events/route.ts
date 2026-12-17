import { trackView } from "@/lib/analytics";
import { afterView, eventIdsIn } from "@/lib/viewer";
import { RATE_LIMITS, withRateLimit } from "@/lib/rate-limit";
import { topEventsOptions, withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/top-events?vendor=&days=&timezone=&odds=&ai= — upcoming events for
 * the vendor's priority leagues plus the AI-picked hot games. `days` is
 * clamped to 1-7 and `odds` / `ai` are on unless "false", as in laneta-server;
 * an unknown `timezone` is a 400 and any spelling of a zone is read as its
 * canonical one (one cache entry per zone). 20 requests a minute per IP,
 * below the general limit. The accumulation is started by
 * POST /api/top-events/populate.
 */
const limited = withRateLimit(async (req: Request) => {
  const read = topEventsOptions(req);
  if ("response" in read) return read.response;
  const response = await withSports(req, "top-events", (sports) => sports.topEvents(read.options));
  // PostHog "top_events_viewed": once per user every 10 minutes (the dashboard polls it).
  return afterView(req, response, (user, body) => {
    const ids = eventIdsIn(body);
    trackView(user, "top_events_viewed", "all", { event_ids: ids, count: ids.length, days: read.options.days === undefined ? null : Number(read.options.days) });
  });
}, RATE_LIMITS.topEvents);

export const GET = (req: Request) => limited(req, undefined);
