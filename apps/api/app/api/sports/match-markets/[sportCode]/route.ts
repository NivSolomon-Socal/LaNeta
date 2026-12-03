import { invalidParams, requireMarketType, withSportsFeed } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/match-markets/:sportCode?vendor=&marketType= — one market type across a sport's matches (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const type = requireMarketType(req);
  if ("response" in type) return type.response;
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsFeed(req, "match-markets", (feed) => feed.matchMarkets(sportCode, type.marketType));
}
