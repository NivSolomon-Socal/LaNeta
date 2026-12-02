import { invalidParams, optionalQuery, readVendor, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/sports/event/:eventId/markets?vendor=&search= — one event with all
 * of its markets, in the sports service's neutral format (data.event.markets[]).
 * laneta-server returned Caliente's raw tree here; the deployed service and its
 * clients use the neutral format.
 */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  return withSportsApi("event-markets", (api) => api.eventMarkets(v.vendor, eventId, optionalQuery(req, "search", 100)));
}
