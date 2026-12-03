import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode?vendor= — all events of a sport, soonest first (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsFeed(req, "events-for-sport", (feed) => feed.eventsForSport(sportCode));
}
