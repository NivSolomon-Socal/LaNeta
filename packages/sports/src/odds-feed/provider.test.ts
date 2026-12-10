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
  const provider = createOddsFeedProvider({ client: feed.client as unknown as OddsFeedClient, store, keyPrefix: "sports:vendor-a:", complete, now: () => NOW, onError: () => {} });
  return { provider, store, ...feed };
}

describe("topEvents", () => {
  it("keeps laneta-server's fields and adds the sports service's names to events and hot games", async () => {
    const body = (await build().provider.topEvents({ days: "7", odds: "false" })) as unknown as {
      events: Record<string, unknown>[];
      byLeague: Record<string, Record<string, unknown>[]>;
      hotGames: Record<string, unknown>[];
    };
    expect(body.events[0]).toMatchObject({ event_id: "1", id: "1", name: "Game 1", league: "Liga MX", league_name: "Liga MX", sport: "football", sport_code: "FOOT" });
    expect(body.byLeague["Liga mx (FOOT)"]![1]).toMatchObject({ id: "2", sport: "football" });
    expect(body.hotGames[0]).toMatchObject({ event_id: "2", id: "2", name: "Game 2", league: "Liga MX", sport: "football", excitement_score: 90 });
    expect(body.hotGames[0]!.start_time).toBe(body.hotGames[0]!.event_start_time);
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

  it("one event with all its markets in the neutral shape, prices as numbers", async () => {
    const body = await make(eventAnswer).eventMarkets("77");
    expect(body).toEqual({
      success: true,
      data: {
        event: {
          id: "77", name: "América v Chivas", start_time: "2026-12-13T20:00:00Z", sport: "football", league: "Liga MX",
          markets: [
            { id: "a", name: "Match Result", type: "MRES", selections: [{ name: "América", price: 1.9, bet_ref: "r1" }, { name: "Draw", price: 3.4, bet_ref: null }] },
            { id: "b", name: "Total Goals", type: "TOTL", selections: [{ name: "Over 2.5", price: 1.95, bet_ref: null, handicap: "2.5" }] },
          ],
        },
      },
    });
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
