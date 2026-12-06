import { topEventsOptions, withSports } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/top-events?vendor=&days=&timezone=&odds=&ai= — upcoming events for
 * the vendor's priority leagues plus the AI-picked hot games. `days` is
 * clamped to 1-7 and `odds` / `ai` are on unless "false", as in laneta-server;
 * an unknown `timezone` is a 400. Not ported here:
 * POST /api/top-events/populate, an operations tool on the sports service.
 */
export async function GET(req: Request) {
  const read = topEventsOptions(req);
  if ("response" in read) return read.response;
  return withSports(req, "top-events", (sports) => sports.topEvents(read.options));
}
