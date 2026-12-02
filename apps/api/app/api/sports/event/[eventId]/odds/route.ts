import { invalidParams, requireMktSort, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/event/:eventId/odds?mktSort= — one market type for an event (cached 3 min). */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const sort = requireMktSort(req);
  if ("response" in sort) return sort.response;
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;

  return withSportsFeed("event-odds", async (feed) => {
    const { data, cache } = await feed.getEventOdds(eventId, sort.mktSort);
    return Response.json({ success: true, data, cache });
  });
}
