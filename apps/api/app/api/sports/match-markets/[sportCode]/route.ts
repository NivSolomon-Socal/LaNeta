import { invalidParams, readVendor, requireMktSort, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/match-markets/:sportCode?vendor=&mktSort= — one market type across a sport's matches (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const sort = requireMktSort(req);
  if ("response" in sort) return sort.response;
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsApi("match-markets", (api) => api.matchMarkets(v.vendor, sportCode, sort.mktSort));
}
