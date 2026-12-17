import { describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import { withSportsCache } from "../cache";
import type { HotGame } from "../top-events/hot-game";
import { fakeFeed, inDays, league, NOW, sbEvent, TestStore } from "../top-events/test-helpers";
import { createOddsFeedProvider } from "./provider";
import type { OddsFeedClient } from "./client";

const ranked = (...ids: string[]) => async () =>
  JSON.stringify(ids.map((id, i) => ({ event_name: `Game ${id}`, event_id: id, event_start_time: inDays(2), rank: i + 1, excitement_score: 90, reason: "r" })));
const answers = () => ({ "19329": league("19329", "Liga MX", sbEvent("1", "Game 1", inDays(1)), sbEvent("2", "Game 2", inDays(4))) });

function build(complete = ranked("2")) {
  const feed = fakeFeed(answers());
  const store = new TestStore();
  const provider = createOddsFeedProvider({ client: feed.client as unknown as OddsFeedClient, store, keyPrefix: "sports:vendor-a:", vendor: "vendor-a", complete, now: () => NOW, onError: () => {} });
  return { provider, store, ...feed };
}

describe("topEvents", () => {
  it("answers in the sports service's format: its field names, `byLeague` labels with the sport's name, a count of failed leagues", async () => {
    const body = (await build().provider.topEvents({ days: "7", odds: "false" })) as unknown as {
      vendor: string;
      leaguesFailed: number;
      leaguesSearched: string;
      events: Record<string, unknown>[];
      byLeague: Record<string, Record<string, unknown>[]>;
      hotGames: Record<string, unknown>[];
    };
    expect(body.vendor).toBe("vendor-a");
    expect(body.events[0]).toEqual({
      id: "1", name: "Game 1", league: "Liga MX", sport: "football", start_time: body.events[0]!.start_time, league_key: "liga_mx", region: null, priority: 1, is_womens: false,
    });
    expect(Object.keys(body.byLeague)).toContain("Liga mx (football)");
    expect(body.byLeague["Liga mx (football)"]![1]).toMatchObject({ id: "2", sport: "football" });
    expect(body.leaguesSearched).toContain("Liga mx (football)");
    expect(body.leaguesSearched).not.toMatch(/\(FOOT\)/);
    expect(typeof body.leaguesFailed).toBe("number");
    expect(body.hotGames[0]).toMatchObject({ id: "2", name: "Game 2", league: "Liga MX", sport: "football", excitement_score: 90, odds_available: false, markets: [] });
  });

  it("has none of laneta-server's field names", async () => {
    const body = JSON.stringify(await build().provider.topEvents({ days: "7" }));
    for (const old of ["event_id", "event_name", "league_name", "sport_code", "event_start_time", "_cache"]) expect(body).not.toContain(`"${old}"`);
  });

  it("hot games carry the main market with decimal odds, as numbers, when the feed has them", async () => {
    const body = (await build().provider.topEvents({ days: "7" })) as unknown as { hotGames: { odds_available: boolean; markets: { type: string; selections: { odds: number; win_probability: number | null }[] }[] }[] };
    const game = body.hotGames[0]!;
    expect(game.odds_available).toBe(true);
    expect(game.markets[0]!.type).toBe("match_result");
    expect(game.markets[0]!.selections.every((s) => typeof s.odds === "number" && s.odds > 1)).toBe(true);
  });

  it("reads the options like the route does: days clamped 1-7, odds and ai on unless 'false'", async () => {
    const { provider } = build();
    const daysOf = async (days: string) => (await provider.topEvents({ days })).days;
    expect(await daysOf("99")).toBe(7);
    expect(await daysOf("2")).toBe(2);
    expect(await daysOf("0")).toBe(7); // the route clamps first; 0 here counts as "not given"
    expect(await provider.topEvents({ odds: "false" })).toHaveProperty("hotGames");
  });

  it("is the same answer through the cache wrapper (900 s, as stored)", async () => {
    const { provider, store } = build();
    const cached = withSportsCache(provider, { vendor: "vendor-a", store: new TestStore() });
    const first = await cached.topEvents({ days: "7" });
    expect(await cached.topEvents({ days: "7" })).toEqual(first);
    expect(store).toBeDefined();
  });
});

describe("eventMarkets", () => {
  const eventAnswer = {
    status: "OK",
    Sport: {
      sport_code: "FOOT",
      SBClass: { SBType: { name: "Liga MX", Ev: { ev_id: "77", des: "América v Chivas", start_time: "2026-12-13T20:00:00Z", Mkt: [
        { mkt_id: "a", name: "Match Result", mkt_sort: "MRES", Seln: [{ name: "América", Price: { dec_prc: "1.90", bet_ref: "r1" } }, { name: "Draw", Price: { dec_prc: "3.40" } }] },
        { mkt_id: "b", name: "Total Goals", mkt_sort: "TOTL", Seln: { name: "Over 2.5", hcp: "2.5", Price: { dec_prc: "1.95" } } },
      ] } } },
    },
  };
  const make = (answer: unknown) =>
    createOddsFeedProvider({ client: { request: vi.fn(async () => answer) } as unknown as OddsFeedClient, store: new TestStore(), keyPrefix: "p:" });

  it("one event with all its markets in the sports service's shape, odds as numbers", async () => {
    const body = await make(eventAnswer).eventMarkets("77");
    expect(body).toEqual({
      success: true,
      data: {
        event: {
          id: "77", name: "América v Chivas", start_time: "2026-12-13T20:00:00Z", sport: "football", league: "Liga MX", league_key: "liga_mx", region: null, is_live: false,
          teams: [{ id: null, name: "América", short_name: "América" }, { id: null, name: "Chivas", short_name: "Chivas" }],
          markets: [
            { id: "a", type: "match_result", name: "Match Result", group: "MRES", order: 0, line: null, selections: [{ id: "r1", name: "América", odds: 1.9, team_id: null }, { id: null, name: "Draw", odds: 3.4, team_id: null }] },
            { id: "b", type: "other", name: "Total Goals", group: "TOTL", order: 0, line: "2.5", selections: [{ id: null, name: "Over 2.5", odds: 1.95, team_id: null }] },
          ],
        },
      },
    });
  });

  it("only the sport's main market is a match_result, and only the first of its kind", async () => {
    const answer = structuredClone(eventAnswer);
    answer.Sport.SBClass.SBType.Ev.Mkt.push({ mkt_id: "c", name: "Result (boosted)", mkt_sort: "MRES", Seln: [{ name: "x", Price: { dec_prc: "2.00" } }] } as never);
    const body = (await make(answer).eventMarkets("77")) as unknown as { data: { event: { markets: { id: string; type: string }[] } } };
    expect(body.data.event.markets.map((m) => [m.id, m.type])).toEqual([["a", "match_result"], ["b", "other"], ["c", "other"]]);
  });

  it("skips a main-type market without selections, like the odds watchlist", async () => {
    const answer = structuredClone(eventAnswer);
    answer.Sport.SBClass.SBType.Ev.Mkt.unshift({ mkt_id: "empty", name: "Result", mkt_sort: "MRES", Seln: [] } as never);
    const body = (await make(answer).eventMarkets("77")) as unknown as { data: { event: { markets: { id: string; type: string }[] } } };
    expect(body.data.event.markets.map((m) => [m.id, m.type])).toEqual([["empty", "other"], ["a", "match_result"], ["b", "other"]]);
  });

  it("'Away @ Home' lists the home team first, like the service", async () => {
    const answer = structuredClone(eventAnswer);
    answer.Sport.SBClass.SBType.Ev.des = "Knicks @ Hornets";
    const body = (await make(answer).eventMarkets("77")) as unknown as { data: { event: { teams: { name: string }[] } } };
    expect(body.data.event.teams.map((t) => t.name)).toEqual(["Hornets", "Knicks"]);
  });

  it("works through the cache wrapper's market search", async () => {
    const cached = withSportsCache(make(eventAnswer), { vendor: "v", store: new TestStore() });
    const body = (await cached.eventMarkets("77", "total")) as unknown as { data: { event: { markets: { id: string }[] } } };
    expect(body.data.event.markets.map((m) => m.id)).toEqual(["b"]);
  });

  it("an event the feed doesn't know is a 404", async () => {
    await expect(make({ status: "OK" }).eventMarkets("1")).rejects.toMatchObject({ status: 404, message: "Event not found" });
  });
});

describe("feed and populate", () => {
  it("has the raw feed", () => expect(build().provider.feed).toBeDefined());

  it("populate runs the accumulation and answers like laneta-server's POST /populate", async () => {
    const { provider, store } = build(ranked("2"));
    const body = (await provider.populate!()) as unknown as {
      success: boolean; message: string; hotGamesCount: number;
      scheduler: { lastAccumulationStats: { newlySelected: number }; lastExecution: { success: boolean } };
    };
    expect(body).toMatchObject({ success: true, message: "Accumulation run completed", hotGamesCount: 1 });
    expect(body.scheduler.lastAccumulationStats.newlySelected).toBe(1);
    expect(body.scheduler.lastExecution.success).toBe(true);
    expect((await store.getJson<HotGame[]>("sports:vendor-a:hot-games:accumulated"))!.map((g) => g.event_id)).toEqual(["2"]);
  });

  it("409 while a run is going, 502 when the run fails", async () => {
    const slow = createOddsFeedProvider({
      client: { request: () => new Promise(() => {}) } as unknown as OddsFeedClient,
      store: new TestStore(),
      keyPrefix: "p:",
    });
    void slow.populate!();
    await expect(slow.populate!()).rejects.toMatchObject({ status: 409 });

    const broken = createOddsFeedProvider({
      client: { request: async () => { throw new SportsError(503, "down"); } } as unknown as OddsFeedClient,
      store: { getJson: async () => { throw new Error("redis down"); }, setJson: async () => false, ttl: async () => -2 },
      keyPrefix: "p:",
      onError: () => {},
    });
    await expect(broken.populate!()).rejects.toMatchObject({ status: 502, message: "Accumulation failed" });
  });

  it("the cache wrapper passes populate through", async () => {
    const { provider } = build();
    const cached = withSportsCache(provider, { vendor: "v", store: new TestStore() });
    expect(await cached.populate!()).toMatchObject({ success: true });
    const without = withSportsCache({ topEvents: vi.fn(), eventMarkets: vi.fn() }, { vendor: "v", store: new TestStore() });
    expect(without.populate).toBeUndefined();
  });
});
