import { optionalQuery, readVendor, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/top-events?vendor=&days=&timezone=&odds=&ai= — upcoming events for
 * the vendor's priority leagues plus the AI-picked hot games, from the sports
 * service (which validates and clamps the options). Not ported here:
 * POST /api/top-events/populate, an operations tool on the sports service.
 */
export async function GET(req: Request) {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  return withSportsApi("top-events", (api) =>
    api.topEvents(v.vendor, {
      days: optionalQuery(req, "days", 3),
      timezone: optionalQuery(req, "timezone"),
      odds: optionalQuery(req, "odds", 5),
      ai: optionalQuery(req, "ai", 5),
    }),
  );
}
