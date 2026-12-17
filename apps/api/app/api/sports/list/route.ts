import { trackView } from "@/lib/analytics";
import { afterView, itemCount } from "@/lib/viewer";
import { withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/list?vendor= — available sports (the vendor's raw feed format). */
export async function GET(req: Request) {
  const response = await withSportsFeed(req, "sports", (feed) => feed.sports());
  // PostHog "sports_list_viewed": once per user every 10 minutes.
  return afterView(req, response, (user, body) => trackView(user, "sports_list_viewed", "all", { count: itemCount(body) }));
}
