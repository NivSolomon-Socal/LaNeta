/**
 * Selections of one event's odds, from laneta-server oddsWatchlistScheduler.extractSelections.
 * The feed is XML turned into JSON, so a list of one comes back as a single object;
 * `Sport.SBClass[].SBType[].Ev[0].Mkt[].Seln[]` is walked. Accepts the sports service's body
 * (`{ data: { Sport } }`) or the bare `{ Sport }`. Anything unreadable gives [].
 *
 * Which market: the first one with selections whose `mkt_sort` is `marketType`. The sports
 * service returns every market of the event whatever type is asked (293 for a football match,
 * checked 2026-12-09), where laneta-server asked the feed for one type and could take the first
 * market it got. Without `marketType`, or when no market has that type, the first market with
 * selections is used, as in laneta-server.
 */
export interface OddsSelection {
  name: string;
  /** Decimal price, as the feed sends it (a string). */
  dec_prc: string;
}

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

type Node = Record<string, unknown>;
const asNode = (value: unknown): Node | undefined => (value && typeof value === "object" ? (value as Node) : undefined);

function toSelections(selections: unknown[]): OddsSelection[] {
  return selections.map((seln) => {
    const node = asNode(seln);
    return { name: String(node?.name ?? ""), dec_prc: String(asNode(node?.Price)?.dec_prc ?? "0") };
  });
}

export function extractSelections(body: unknown, marketType?: string): OddsSelection[] {
  try {
    let firstWithSelections: unknown[] | null = null;
    const root = asNode(body);
    const sport = asNode(asNode(root?.data)?.Sport ?? root?.Sport);
    for (const sbClass of arr(sport?.SBClass as unknown)) {
      for (const sbType of arr(asNode(sbClass)?.SBType as unknown)) {
        const ev = arr(asNode(sbType)?.Ev as unknown)[0];
        for (const market of arr(asNode(ev)?.Mkt as unknown)) {
          const selections = arr(asNode(market)?.Seln as unknown);
          if (selections.length === 0) continue;
          if (marketType === undefined || asNode(market)?.mkt_sort === marketType) return toSelections(selections);
          firstWithSelections ??= selections;
        }
      }
    }
    return firstWithSelections ? toSelections(firstWithSelections) : [];
  } catch {
    return [];
  }
}
