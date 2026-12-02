import { invalidParams, readVendor, withSportsApi } from "@/lib/sports";

export const dynamic = "force-dynamic";

/** GET /api/sports/:sportCode/:sbTypeId?vendor= — events of one league / tournament (raw feed format). */
export async function GET(req: Request, { params }: { params: Promise<{ sportCode: string; sbTypeId: string }> }) {
  const v = readVendor(req);
  if ("response" in v) return v.response;
  const { sportCode, sbTypeId } = await params;
  const invalid = invalidParams({ sportCode, sbTypeId });
  if (invalid) return invalid;
  return withSportsApi("events-for-type", (api) => api.eventsForType(v.vendor, sportCode, sbTypeId));
}
