import { getMarketTypes } from "@/lib/sports-market-types";

export const dynamic = "force-dynamic";

/** GET /api/sports/odds-types/:sportCode — old alias of /market-types/:sportCode, kept for existing clients. */
export const GET = getMarketTypes;
