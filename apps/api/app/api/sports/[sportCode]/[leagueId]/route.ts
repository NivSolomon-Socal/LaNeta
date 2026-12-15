import { trackView } from "@/lib/analytics";
import { afterView } from "@/lib/viewer";
import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode/:leagueId?vendor= — events of one league / tournament (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string; leagueId: string }> }) {
  const { sportCode, leagueId } = await params;
  const invalid = invalidParams({ sportCode, leagueId });
  if (invalid) return invalid;
  const response = await withSportsFeed(req, "events-for-league", (feed) => feed.eventsForLeague(sportCode, leagueId));
  // PostHog "league_viewed": once per user and league every 10 minutes.
  return afterView(req, response, (user) =>
    trackView(user, "league_viewed", `${sportCode}:${leagueId}`, { sport_code: sportCode, league_id: leagueId }),
  );
}
