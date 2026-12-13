import type { SportsCacheStore } from "../cache";
import type { Raw } from "../odds-feed/client";
import { SportsError } from "../errors";

/** A JSON store on a fake clock (behaves like MemoryCache from @laneta/redis). */
export class TestStore implements SportsCacheStore {
  now = 0;
  readonly entries = new Map<string, { json: string; expiresAt: number }>();
  readonly writes: { key: string; ttl: number }[] = [];
  async getJson<T>(key: string) {
    const e = this.entries.get(key);
    return e && e.expiresAt > this.now ? (JSON.parse(e.json) as T) : null;
  }
  async setJson(key: string, value: unknown, ttl: number) {
    this.writes.push({ key, ttl });
    this.entries.set(key, { json: JSON.stringify(value), expiresAt: this.now + ttl * 1000 });
    return true;
  }
  async ttl(key: string) {
    const e = this.entries.get(key);
    return e && e.expiresAt > this.now ? Math.ceil((e.expiresAt - this.now) / 1000) : -2;
  }
}

export const NOW = new Date(2026, 11, 10, 9, 0); // 10 Dec 2026, 09:00 local
export const inDays = (days: number, hour = 20) => new Date(2026, 11, 10 + days, hour).toISOString();

const sbEvent = (id: string, des: string, start: string) => ({ ev_id: id, des, start_time: start });
export const league = (leagueId: string, name: string, ...events: ReturnType<typeof sbEvent>[]) => ({
  Sport: { SBClass: { SBType: { sb_type_id: leagueId, name, Ev: events } } },
});
export { sbEvent };

/** Odds answer for an event: a match-result market with three prices. */
export const oddsFor = (marketType = "MRES") => ({
  Sport: { SBClass: { SBType: { Ev: { Mkt: { mkt_id: "m", name: "Result", mkt_sort: marketType, Seln: [{ name: "Home", Price: { dec_prc: "2.00" } }, { name: "Away", Price: { dec_prc: "1.80" } }] } } } } },
});

/**
 * A fake odds feed. `leagues` maps a league id to its answer (or an error); odds
 * come back for every event unless listed in `noOdds`. Calls are recorded.
 */
export function fakeFeed(leagues: Record<string, Raw | SportsError>, { noOdds = [] as string[] } = {}) {
  const calls: { operation: string; params: Record<string, string> }[] = [];
  return {
    calls,
    client: {
      async request(operation: string, params: Record<string, string> = {}) {
        calls.push({ operation, params });
        if (operation === "get_events_for_type") {
          const answer = leagues[params.sb_type_id!];
          if (answer instanceof SportsError) throw answer;
          return { status: "OK", ...(answer ?? {}) };
        }
        if (operation === "get_all_markets_for_event") {
          if (noOdds.includes(params.ev_id!)) throw new SportsError(404, "Not found");
          return { status: "OK", ...oddsFor(params.mkt_sort) };
        }
        throw new Error(`unexpected operation ${operation}`);
      },
    },
  };
}
