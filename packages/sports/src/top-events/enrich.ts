import type { Raw } from "../odds-feed/client";
import type { GameOdds, HotGame, MainMarket, Selection } from "./hot-game";
import { mainMarketType } from "./leagues";

/** Fetches one event's odds for a market type: the feed's `ContentAPI` (see odds-feed). */
export type FetchOdds = (eventId: string, marketType: string) => Promise<Raw>;

const arr = <T>(value: T | T[] | null | undefined): T[] => (Array.isArray(value) ? value : value == null ? [] : [value]);

/** Selections with a valid price, with win probability (1 / odds) and the handicap or line. */
export function extractSelections(market: Raw): Selection[] {
  return arr<Raw>(market.Seln || market.Sel)
    .map((sel): Selection | null => {
      const price = sel.Price || {};
      const decimal = Number.parseFloat(price.dec_prc || sel.odds || sel.price || 0);
      if (!(decimal > 0)) return null;
      const probability = Number(((1 / decimal) * 100).toFixed(2));
      return {
        name: sel.name || sel.des || "Unknown",
        dec_prc: decimal.toFixed(2),
        win_probability: probability > 0 ? probability : null,
        bet_ref: price.bet_ref || null,
        ...(sel.hcp && { handicap: sel.hcp }),
        ...(sel.line && { line: sel.line }),
      };
    })
    .filter((s): s is Selection => s !== null);
}

/** The first market of the requested type that has priced selections (laneta-server extractMainMarkets). */
export function extractMainMarkets(odds: Raw, marketType: string): MainMarket[] {
  for (const sbClass of arr<Raw>(odds?.Sport?.SBClass)) {
    for (const sbType of arr<Raw>(sbClass.SBType)) {
      const event = arr<Raw>(sbType.Ev)[0]; // an event query holds one event
      if (!event?.Mkt) continue;
      for (const market of arr<Raw>(event.Mkt)) {
        if ((market.mkt_sort || "") !== marketType) continue;
        const selections = extractSelections(market);
        if (selections.length === 0) continue;
        return [
          {
            market_id: market.mkt_id || market.id,
            name: market.name || market.des || "",
            type: market.mkt_sort || "standard",
            mkt_sort: market.mkt_sort,
            mkt_sort_name: market.mkt_sort_name,
            selections,
          },
        ];
      }
    }
  }
  return [];
}

/** Runs `task` over `items`, `limit` at a time, keeping the order. */
export async function mapLimited<T, R>(items: readonly T[], limit: number, task: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await task(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Odds fetched at once; laneta-server used p-limit(3) so as not to flood the feed. */
export const ODDS_CONCURRENCY = 3;

/**
 * Adds the main market's odds to each game (laneta-server enrichHotGamesWithOdds).
 * A game whose odds can't be fetched stays in the list with `odds.available: false`.
 */
export async function enrichHotGamesWithOdds<G extends Pick<HotGame, "event_id" | "sport_code">>(
  games: readonly G[],
  fetchOdds: FetchOdds,
  onError: (message: string, error: unknown) => void = console.error,
): Promise<(G & { odds: GameOdds })[]> {
  return mapLimited(games, ODDS_CONCURRENCY, async (game) => {
    const marketType = mainMarketType(game.sport_code);
    try {
      const data = await fetchOdds(game.event_id, marketType);
      const odds: GameOdds = {
        available: true,
        markets: extractMainMarkets(data, marketType),
        cached: data?._cache?.cached === true,
        full_data_available: true,
      };
      return { ...game, odds };
    } catch (error) {
      onError(`Failed to fetch odds for event ${game.event_id}`, error);
      return { ...game, odds: { available: false, error: error instanceof Error ? error.message : "Unknown error", markets: [] } };
    }
  });
}
