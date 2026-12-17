import { trackView } from "@/lib/analytics";
import { afterView, neutralEventDetails } from "@/lib/viewer";
import { invalidParams, optionalQuery, withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/sports/event/:eventId/markets?vendor=&search= — one event with all
 * of its markets, in the neutral format (data.event.markets[]), the same for
 * every vendor.
 */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  const search = optionalQuery(req, "search", 100) ?? null;
  const response = await withSports(req, "event-markets", (sports) => sports.eventMarkets(eventId, search ?? undefined));
  // PostHog "event_markets_viewed": once per user and event every 10 minutes.
  return afterView(req, response, (user, body) =>
    trackView(user, "event_markets_viewed", eventId, { event_id: eventId, ...neutralEventDetails(body), search }),
  );
}
