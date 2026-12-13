import { withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/list?vendor= — available sports (the vendor's raw feed format). */
export async function GET(req: Request) {
  return withSportsFeed(req, "sports", (feed) => feed.sports());
}
