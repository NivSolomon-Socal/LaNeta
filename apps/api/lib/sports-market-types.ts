import { invalidParams, readVendor, withSportsApi } from "@/lib/sports";

type Ctx = { params: Promise<{ sportCode: string }> };

/** Shared by /api/sports/market-types/:sportCode and its old alias /odds-types/:sportCode. */
export async function getMarketTypes(req: Request, { params }: Ctx): Promise<Response> {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsApi("market-types", (api) => api.marketTypes(v.vendor, sportCode));
}
