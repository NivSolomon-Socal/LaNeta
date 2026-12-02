import { filterMarketsByName } from "@laneta/caliente";
import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/sports/event/:eventId/markets?search= — every market with odds for
 * an event (cached 3 min). `search` (2+ characters) keeps only markets whose
 * name contains it.
 */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  const search = new URL(req.url).searchParams.get("search") ?? "";

  return withSportsFeed("event-markets", async (feed) => {
    const { data, cache } = await feed.getEventMarkets(eventId);
    filterMarketsByName(data.Sport, search);
    return Response.json({ success: true, data, cache });
  });
}
