import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode/:leagueId?vendor= — events of one league / tournament (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string; leagueId: string }> }) {
  const { sportCode, leagueId } = await params;
  const invalid = invalidParams({ sportCode, leagueId });
  if (invalid) return invalid;
  return withSportsFeed(req, "events-for-league", (feed) => feed.eventsForLeague(sportCode, leagueId));
}
