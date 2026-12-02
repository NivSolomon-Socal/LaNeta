import { getMarketTypes } from "@/lib/sports-market-types";

export const dynamic = "force-dynamic";

/** GET /api/sports/market-types/:sportCode — market types ("mkt sorts") for a sport (not cached). */
export const GET = getMarketTypes;
