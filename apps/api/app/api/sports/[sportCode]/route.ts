import { invalidParams, readVendor, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode?vendor= — all events of a sport, soonest first (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string }> }) {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { sportCode } = await params;
  const invalid = invalidParams({ sportCode });
  if (invalid) return invalid;
  return withSportsApi("events-for-sport", (api) => api.eventsForSport(v.vendor, sportCode));
}
