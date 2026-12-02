import { withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/list — all sports from the Caliente feed (not cached, as before). */
export async function GET() {
  return withSportsFeed("list", async (feed) => Response.json({ success: true, data: await feed.getSports() }));
}
