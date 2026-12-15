import { trackView } from "@/lib/analytics";
import { afterView, feedEventDetails } from "@/lib/viewer";
import { invalidParams, requireMarketType, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/event/:eventId/odds?vendor=&marketType= — one event's markets of one type (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const type = requireMarketType(req);
  if ("response" in type) return type.response;
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  const response = await withSportsFeed(req, "event-odds", (feed) => feed.eventOdds(eventId, type.marketType));
  // PostHog "event_odds_viewed": once per user, event and market type every 10 minutes.
  return afterView(req, response, (user, body) =>
    trackView(user, "event_odds_viewed", `${eventId}:${type.marketType}`, {
      event_id: eventId,
      ...feedEventDetails(body),
      market_type: type.marketType,
    }),
  );
}
