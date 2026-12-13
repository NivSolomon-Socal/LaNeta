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
  return withSports(req, "event-markets", (sports) => sports.eventMarkets(eventId, optionalQuery(req, "search", 100)));
}
