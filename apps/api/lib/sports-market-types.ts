import { invalidParams, withSportsFeed } from "@/lib/sports";

type Ctx = { params: Promise<{ sportCode: string }> };

/** Shared by /api/sports/market-types/:sportCode and its old alias /odds-types/:sportCode. */
export async function getMarketTypes(_req: Request, { params }: Ctx): Promise<Response> {
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsFeed("market-types", async (feed) =>
    Response.json({ success: true, data: await feed.getMarketTypes(sportCode) }),
  );
}
