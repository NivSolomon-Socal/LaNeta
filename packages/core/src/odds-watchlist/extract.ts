// Reading prices out of the sports service's odds answer, ported from
// OddsWatchlistScheduler.extractSelections and MKT_SORT_MAP in laneta-server
// services/scheduler/oddsWatchlistScheduler.js.

/** One selection of a market, as the vendor feed lists it. `dec_prc` is the decimal price as text. */
export type OddsSelection = { name: string; dec_prc: string };

/** Market type asked for when a sport has none of its own (laneta-server's default). */
export const DEFAULT_MARKET_TYPE = "MRES";

/**
 * The market type whose prices are tracked, by the sport code stored on the watchlist
 * item (what the player app sends: the vendor's sport codes). Same table as laneta-server.
 */
export const MARKET_TYPE_BY_SPORT: Readonly<Record<string, string>> = {
  FOOT: "MRES",
  BASK: "H2HT",
  BASE: "HHTT",
  TENN: "HTOH",
  AMFO: "H2HT",
  POLI: "MRES",
  ESPS: "MRES",
  BOXI: "MREP",
};

export function marketTypeFor(sportCode: string): string {
  return Object.hasOwn(MARKET_TYPE_BY_SPORT, sportCode) ? MARKET_TYPE_BY_SPORT[sportCode]! : DEFAULT_MARKET_TYPE;
}

const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

// The vendor feed gives one child as an object and several as an array.
const list = (value: unknown): unknown[] => (value == null ? [] : Array.isArray(value) ? value : [value]);

/**
 * The selections of the first market that has any (first league class → type → event),
 * from GET /api/sports/event/:id/odds. The sports service puts the vendor's answer under
 * `data` (`{ success, data: { Sport: { SBClass … } } }`); an answer without that wrapper
 * is read too. Anything unexpected gives [] (the event is skipped), never an error.
 */
export function extractSelections(body: unknown): OddsSelection[] {
  const root = record(body);
  if (!root) return [];
  const sport = record((record(root.data) ?? root).Sport);
  if (!sport) return [];

  for (const sbClass of list(sport.SBClass)) {
    for (const sbType of list(record(sbClass)?.SBType)) {
      const event = record(list(record(sbType)?.Ev)[0]);
      if (!event) continue;
      for (const market of list(event.Mkt)) {
        const selections = record(market)?.Seln;
        if (selections == null) continue;
        return list(selections).map((selection) => {
          const sel = record(selection);
          const price = record(sel?.Price)?.dec_prc;
          return { name: typeof sel?.name === "string" ? sel.name : "", dec_prc: price ? String(price) : "0" };
        });
      }
    }
  }
  return [];
}
