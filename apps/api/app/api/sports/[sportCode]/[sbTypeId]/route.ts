import { sortEventsByStartTime } from "@laneta/caliente";
import { invalidParams, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/**
 * GET /api/sports/:sportCode/:sbTypeId — events of one league / tournament,
 * soonest first (cached 3 min). The feed only needs sbTypeId; sportCode is
 * part of the path for the frontends, as before.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ sportCode: string; sbTypeId: string }> }) {
  const { sportCode, sbTypeId } = await params;
  const invalid = invalidParams({ sportCode, sbTypeId });
  if (invalid) return invalid;

  return withSportsFeed("events-for-type", async (feed) => {
    const { data, cache } = await feed.getEventsForType(sbTypeId);
    sortEventsByStartTime(data.Sport);
    return Response.json({ success: true, data, cache });
  });
}
