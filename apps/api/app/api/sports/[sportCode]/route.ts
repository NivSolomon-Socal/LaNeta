import { trackView } from "@/lib/analytics";
import { afterView } from "@/lib/viewer";
import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode?vendor= — all events of a sport, soonest first (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  const response = await withSportsFeed(req, "events-for-sport", (feed) => feed.eventsForSport(sportCode));
  // PostHog "sport_tab_viewed": once per user and sport every 10 minutes.
  return afterView(req, response, (user) => trackView(user, "sport_tab_viewed", sportCode, { sport_code: sportCode }));
}
