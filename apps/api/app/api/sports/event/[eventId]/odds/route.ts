import { invalidParams, readVendor, requireMktSort, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/event/:eventId/odds?vendor=&mktSort= — one event's markets of one type (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const sort = requireMktSort(req);
  if ("response" in sort) return sort.response;
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { eventId } = await params;
  const invalid = invalidParams({ eventId });
  if (invalid) return invalid;
  return withSportsApi("event-odds", (api) => api.eventOdds(v.vendor, eventId, sort.mktSort));
}
