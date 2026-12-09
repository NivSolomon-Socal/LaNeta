/**
 * Selections of one event's odds, from laneta-server oddsWatchlistScheduler.extractSelections.
 * The feed is XML turned into JSON, so a list of one comes back as a single object;
 * `Sport.SBClass[].SBType[].Ev[0].Mkt[].Seln[]` is walked and the selections of the first
 * market that has any are returned. Accepts the sports service's body (`{ data: { Sport } }`)
 * or the bare `{ Sport }`. Anything unreadable gives [].
 */
export interface OddsSelection {
  name: string;
  /** Decimal price, as the feed sends it (a string). */
  dec_prc: string;
}

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

type Node = Record<string, unknown>;
const asNode = (value: unknown): Node | undefined => (value && typeof value === "object" ? (value as Node) : undefined);

export function extractSelections(body: unknown): OddsSelection[] {
  try {
    const root = asNode(body);
    const sport = asNode(asNode(root?.data)?.Sport ?? root?.Sport);
    for (const sbClass of arr(sport?.SBClass as unknown)) {
      for (const sbType of arr(asNode(sbClass)?.SBType as unknown)) {
        const ev = arr(asNode(sbType)?.Ev as unknown)[0];
        for (const market of arr(asNode(ev)?.Mkt as unknown)) {
          const selections = arr(asNode(market)?.Seln as unknown);
          if (selections.length === 0) continue;
          return selections.map((seln) => {
            const node = asNode(seln);
            return { name: String(node?.name ?? ""), dec_prc: String(asNode(node?.Price)?.dec_prc ?? "0") };
          });
        }
      }
    }
    return [];
  } catch {
    return [];
  }
}
