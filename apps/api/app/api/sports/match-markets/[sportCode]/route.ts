import { invalidParams, requireMktSort, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/match-markets/:sportCode?mktSort= — one market type across a sport's matches (cached 3 min). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const sort = requireMktSort(req);
  if ("response" in sort) return sort.response;
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;

  return withSportsFeed("match-markets", async (feed) => {
    const { data, cache } = await feed.getMatchMarkets(sportCode, sort.mktSort);
    return Response.json({ success: true, data, cache });
  });
}
