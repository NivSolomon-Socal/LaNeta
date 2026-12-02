import { sortEventsByStartTime } from "@laneta/caliente";
import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode — all events of a sport, soonest first (cached 3 min). */
export async function GET(_req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;

  return withSportsFeed("events-for-sport", async (feed) => {
    const { data, cache } = await feed.getEventsForSport(sportCode);
    sortEventsByStartTime(data.Sport);
    return Response.json({ success: true, data, cache });
  });
}
