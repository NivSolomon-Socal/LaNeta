import { optionalQuery, withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/top-events?vendor=&days=&timezone=&odds=&ai= — upcoming events for
 * the vendor's priority leagues plus the AI-picked hot games (the provider
 * validates and clamps the options). Not ported here:
 * POST /api/top-events/populate, an operations tool on the sports service.
 */
export async function GET(req: Request) {
  return withSports(req, "top-events", (sports) =>
    sports.topEvents({
      days: optionalQuery(req, "days", 3),
      timezone: optionalQuery(req, "timezone"),
      odds: optionalQuery(req, "odds", 5),
      ai: optionalQuery(req, "ai", 5),
    }),
  );
}
