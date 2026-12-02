import { readVendor, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/list?vendor= — available sports (Caliente's raw feed format). */
export async function GET(req: Request) {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  return withSportsApi("list", (api) => api.list(v.vendor));
}
