import { invalidParams, requireMarketType, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/event/:eventId/odds?vendor=&marketType= — one event's markets of one type (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const type = requireMarketType(req);
  if ("response" in type) return type.response;
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  return withSportsFeed(req, "event-odds", (feed) => feed.eventOdds(eventId, type.marketType));
}
