import { beforeEach, describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import type { Raw } from "../odds-feed/client";
import type { HotGame } from "./hot-game";
import { ACCUMULATION_CONFIG, createTopEventsPipeline, LEAGUE_CONCURRENCY } from "./pipeline";
import { fakeFeed, inDays, league, NOW, sbEvent, TestStore } from "./test-helpers";

const PREFIX = "sports:vendor-a:";
const ranked = (...ids: string[]) => async () =>
  JSON.stringify(ids.map((id, i) => ({ event_name: `Game ${id}`, event_id: id, event_start_time: "x", rank: i + 1, excitement_score: 90 - i, reason: "r" })));

let store: TestStore;
beforeEach(() => {
  store = new TestStore();
});

/** Liga MX (priority 1) and Premier League (6) with a few games, plus a failing league. */
const leagues = (): Record<string, Raw | SportsError> => ({
  "19329": league("19329", "Liga MX", sbEvent("1", "Game 1", inDays(1)), sbEvent("2", "Game 2", inDays(4))),
  "19157": league("19157", "Premier League", sbEvent("3", "Game 3", inDays(5)), sbEvent("9", "Too far", inDays(20))),
  "19161": new SportsError(503, "down"),
});

function build(feedAnswers = leagues(), options: { noOdds?: string[]; complete?: ReturnType<typeof ranked> | null } = {}) {
  const feed = fakeFeed(feedAnswers, { noOdds: options.noOdds });
  const onError = vi.fn();
  const pipeline = createTopEventsPipeline({
    feed: feed.client,
    store,
    keyPrefix: PREFIX,
    complete: options.complete === null ? undefined : (options.complete ?? ranked("2", "3")),
    now: () => NOW,
    onError,
  });
  return { ...feed, pipeline, onError };
}
const oddsCalls = (calls: { operation: string }[]) => calls.filter((c) => c.operation === "get_all_markets_for_event").length;

describe("fetchTopEvents", () => {
  it("collects the window's events of every league, best priority then soonest, and lists the failed leagues", async () => {
    const { pipeline } = build();
    const out = await pipeline.fetchTopEvents(7, false, false);
    expect(out.events.map((e) => e.event_id)).toEqual(["1", "2", "3"]);
    expect(out.total).toBe(3);
    expect(out.days).toBe(7);
    expect(out.byLeague["Liga mx (FOOT)"]).toHaveLength(2);
    expect(out.byLeague["Champions League (FOOT)"]).toEqual([]);
    expect(out.leaguesFailed).toEqual(["Champions League (FOOT)"]);
    expect(out).not.toHaveProperty("hotGames");
    expect(out._cache).toEqual({ cached: false, ttl: 3600, ttlHours: 1, ttlMinutes: 0 });
  });

  it("the window follows `days`", async () => {
    const out = await build().pipeline.fetchTopEvents(2, false, false);
    expect(out.events.map((e) => e.event_id)).toEqual(["1"]);
  });

  it("de-duplicates an event listed under two leagues", async () => {
    const dup = leagues();
    dup["19157"] = league("19157", "Premier League", sbEvent("1", "Game 1", inDays(1)));
    const out = await build(dup).pipeline.fetchTopEvents(7, false, false);
    expect(out.events.filter((e) => e.event_id === "1")).toHaveLength(1);
  });

  it("with ai, the hot games are the model's picks, with odds when asked", async () => {
    const { pipeline } = build();
    const out = await pipeline.fetchTopEvents(7, true, true);
    expect(out.hotGames!.map((g) => g.event_id)).toEqual(["2", "3"]);
    expect(out.hotGames![0]!.odds).toMatchObject({ available: true });
    const noOdds = await build().pipeline.fetchTopEvents(7, true, false);
    expect(noOdds.hotGames![0]).not.toHaveProperty("odds");
  });

  it("without a model the hot games are the first events by priority", async () => {
    const out = await build(leagues(), { complete: null }).pipeline.fetchTopEvents(7, true, false);
    expect(out.hotGames!.map((g) => [g.event_id, g.excitement_score])).toEqual([["1", 50], ["2", 50], ["3", 50]]);
  });

  it("is stored for an hour without odds, then answered from the store with fresh odds on request", async () => {
    const { pipeline, calls } = build();
    await pipeline.fetchTopEvents(7, true, true);
    await vi.waitFor(() => expect(store.writes.find((w) => w.key === `${PREFIX}top-events:days:7:ai:true:odds:false`)?.ttl).toBe(3600));
    const stored = JSON.parse(store.entries.get(`${PREFIX}top-events:days:7:ai:true:odds:false`)!.json);
    expect(stored.hotGames[0]).not.toHaveProperty("odds");

    const before = oddsCalls(calls);
    store.now += 600_000;
    const hit = await pipeline.fetchTopEvents(7, true, true);
    expect(hit._cache).toMatchObject({ cached: true, ttl: 3000, ttlMinutes: 50 });
    expect(hit.hotGames![0]!.odds).toMatchObject({ available: true });
    expect(oddsCalls(calls)).toBeGreaterThan(before);
  });

  it("ai and no-ai answers are stored apart", async () => {
    const { pipeline } = build();
    await pipeline.fetchTopEvents(7, false, false);
    expect((await pipeline.fetchTopEvents(7, true, false)).hotGames).toBeDefined();
  });

  it("feed answers are kept 180 s: the same league twice is one call", async () => {
    const { pipeline, calls } = build();
    await pipeline.fetchTopEvents(7, false, false);
    await pipeline.fetchTopEvents(2, false, false); // other days: its own top-events key, same league answers
    const first = calls.filter((c) => c.params.sb_type_id === "19329");
    expect(first).toHaveLength(1);
    expect(store.writes.find((w) => w.key.includes("feed:get_events_for_type"))?.ttl).toBe(180);
  });
});

describe("league fetches", () => {
  it("never run more than LEAGUE_CONCURRENCY at once, but still cover every league", async () => {
    const { client } = fakeFeed(leagues());
    let running = 0;
    let peak = 0;
    const slow = {
      async request(operation: string, params: Record<string, string> = {}) {
        running++;
        peak = Math.max(peak, running);
        await new Promise((resolve) => setTimeout(resolve, 5));
        try {
          return await client.request(operation, params);
        } finally {
          running--;
        }
      },
    };
    const pipeline = createTopEventsPipeline({ feed: slow, store, keyPrefix: PREFIX, now: () => NOW, onError: vi.fn() });
    const out = await pipeline.fetchTopEvents(7, false, false);
    expect(Object.keys(out.byLeague).length).toBeGreaterThan(LEAGUE_CONCURRENCY);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(LEAGUE_CONCURRENCY);
    expect(out.events.map((e) => e.event_id)).toEqual(["1", "2", "3"]);
  });
});

describe("refreshEventIds", () => {
  it("takes the id of the fresh event with the same name (ignoring case and punctuation)", async () => {
    const answers = leagues();
    answers["19329"] = league("19329", "Liga MX", sbEvent("777", "GAME 1!", inDays(1)));
    const { pipeline } = build(answers);
    const stale: HotGame = { event_name: "Game 1", event_id: "1", event_start_time: inDays(5), sport_code: "FOOT", rank: 1, excitement_score: 80, reason: "r" };
    const [out] = await pipeline.refreshEventIds([stale]);
    expect(out).toMatchObject({ event_id: "777", event_start_time: inDays(1), _id_refreshed: true });
  });

  it("leaves a game alone when nothing matches or the id is current, and survives a failing league", async () => {
    const { pipeline } = build();
    const same: HotGame = { event_name: "Game 2", event_id: "2", event_start_time: inDays(4), sport_code: "FOOT", rank: 1, excitement_score: 80, reason: "r" };
    const gone: HotGame = { ...same, event_name: "Nothing like it", event_id: "55" };
    expect(await pipeline.refreshEventIds([same, gone])).toEqual([same, gone]);
    expect(await pipeline.refreshEventIds([])).toEqual([]);
  });
});

describe("accumulation", () => {
  const game = (id: string, days: number, extra: Partial<HotGame> = {}): HotGame => ({
    event_name: `Game ${id}`, event_id: id, event_start_time: inDays(days), sport_code: "FOOT", rank: 1, excitement_score: 80, reason: "r", ...extra,
  });
  const seed = (games: HotGame[]) => store.setJson(`${PREFIX}hot-games:accumulated`, games, 100);
  const saved = async () => (await store.getJson<HotGame[]>(`${PREFIX}hot-games:accumulated`)) ?? [];

  it("config: 3-7 days ahead, 10 picks a run", () => expect(ACCUMULATION_CONFIG).toEqual({ minDaysAhead: 3, maxDaysAhead: 7, newSelectionsPerRun: 10 }));

  it("cleanup drops games whose day has passed, but keeps today's", async () => {
    await seed([game("old", -1), game("today", 0), game("later", 3)]);
    const { pipeline } = build();
    expect(await pipeline.cleanupExpiredHotGames()).toEqual({ removed: 1, remaining: 2 });
    expect((await saved()).map((g) => g.event_id)).toEqual(["today", "later"]);
  });

  it("add skips ids already accumulated and reports what was new", async () => {
    await seed([game("1", 4)]);
    const { pipeline } = build();
    expect(await pipeline.addToAccumulatedHotGames([game("1", 4), game("2", 5)])).toMatchObject({ added: 1, total: 2, addedGames: [{ event_id: "2" }] });
    expect(await pipeline.addToAccumulatedHotGames([game("2", 5)])).toEqual({ added: 0, total: 2, addedGames: [] });
    expect(await pipeline.addToAccumulatedHotGames([])).toEqual({ added: 0, total: 2, addedGames: [] });
    expect(store.writes.filter((w) => w.key.endsWith("hot-games:accumulated") && w.ttl === 604_800).length).toBeGreaterThan(0);
  });

  it("a run picks among events 3-7 days out that aren't accumulated yet, with odds and selected_at, and alerts on the new ones", async () => {
    await seed([game("2", 4)]); // already picked
    const { pipeline } = build(leagues(), { complete: ranked("3") });
    const onNewGames = vi.fn(async () => {});
    const stats = await pipeline.runAccumulation(onNewGames);
    // candidates: game 3 (5 days). game 1 is 1 day out (too late), game 2 is accumulated.
    expect(stats).toEqual({ expired: 0, existing: 1, candidates: 1, newlySelected: 1, total: 2 });
    const [added] = (onNewGames.mock.calls[0] as unknown as [HotGame[]])[0];
    expect(added).toMatchObject({ event_id: "3", selected_at: NOW.toISOString(), odds: { available: true } });
    expect((await saved()).map((g) => g.event_id)).toEqual(["2", "3"]);
  });

  it("a run with no candidates changes nothing and sends no alert", async () => {
    await seed([game("2", 4), game("3", 5)]);
    const { pipeline } = build();
    const onNewGames = vi.fn();
    expect(await pipeline.runAccumulation(onNewGames)).toEqual({ expired: 0, existing: 2, candidates: 0, newlySelected: 0, total: 2 });
    expect(onNewGames).not.toHaveBeenCalled();
  });

  it("a failing alert doesn't fail the run", async () => {
    const { pipeline, onError } = build(leagues(), { complete: ranked("3") });
    const stats = await pipeline.runAccumulation(async () => {
      throw new Error("mail down");
    });
    expect(stats.newlySelected).toBe(1);
    expect(onError).toHaveBeenCalledWith("hot-game alert failed", expect.any(Error));
  });

  it("accumulated games that have started are left out; the rest come soonest first, with fresh odds and the latest selected_at", async () => {
    await seed([
      game("late", 5, { selected_at: "2026-12-08T10:00:00Z", event_name: "Game 3", event_id: "3" }),
      game("started", -1),
      game("soon", 4, { selected_at: "2026-12-09T10:00:00Z", event_name: "Game 2", event_id: "2" }),
    ]);
    const { pipeline } = build();
    const out = await pipeline.getAccumulatedHotGames(true);
    expect(out.hotGames.map((g) => g.event_id)).toEqual(["2", "3"]);
    expect(out.hotGames[0]!.odds).toMatchObject({ available: true });
    expect(out.hotGamesCount).toBe(2);
    expect(out._accumulation).toMatchObject({ lastUpdated: "2026-12-09T10:00:00Z", earliestGame: inDays(4), latestGame: inDays(5) });
    const noOdds = await pipeline.getAccumulatedHotGames(false);
    expect(noOdds.hotGames[0]).not.toHaveProperty("odds");
  });

  it("nothing accumulated: an empty answer saying the scheduler will populate it", async () => {
    const out = await build().pipeline.getAccumulatedHotGames(true);
    expect(out).toEqual({ hotGames: [], hotGamesCount: 0, _accumulation: { lastUpdated: null, message: "No accumulated games. Scheduler will populate on next run." } });
  });
});

describe("buildTopEventsResponse", () => {
  const options = { days: 7, odds: true, ai: true };

  it("prefers the accumulated games over an instant pick", async () => {
    await store.setJson(`${PREFIX}hot-games:accumulated`, [{ event_name: "Game 2", event_id: "2", event_start_time: inDays(4), sport_code: "FOOT", rank: 1, excitement_score: 80, reason: "r", selected_at: "2026-12-09T10:00:00Z" }], 100);
    const body = await build(leagues(), { complete: ranked("3") }).pipeline.buildTopEventsResponse(options);
    expect(body).toMatchObject({ success: true, hotGamesCount: 1, fallbackUsed: false, total: 3 });
    expect(body.hotGames[0]).toMatchObject({ event_id: "2", odds: { available: true } });
    expect(body._accumulation).toMatchObject({ lastUpdated: "2026-12-09T10:00:00Z" });
    expect(body.cache).toMatchObject({ cached: false });
  });

  it("with nothing accumulated, falls back to an instant AI pick and says so", async () => {
    const body = await build(leagues(), { complete: ranked("3") }).pipeline.buildTopEventsResponse(options);
    expect(body).toMatchObject({ fallbackUsed: true, hotGamesCount: 1 });
    expect(body.hotGames[0]).toMatchObject({ event_id: "3" });
    expect(body._accumulation).toEqual({ message: "Accumulation unavailable" });
  });

  it("the hot games are kept for an hour and served from there, even once the scheduler's list changes", async () => {
    const { pipeline } = build(leagues(), { complete: ranked("3") });
    await pipeline.buildTopEventsResponse(options);
    await vi.waitFor(() => expect(store.writes.some((w) => w.key === `${PREFIX}hot-games:client-cache` && w.ttl === 3600)).toBe(true));
    await store.setJson(`${PREFIX}hot-games:accumulated`, [], 100);
    const again = await pipeline.buildTopEventsResponse(options);
    expect(again.hotGames.map((g) => g.event_id)).toEqual(["3"]);
    expect(again.fallbackUsed).toBe(false);
  });

  it("still answers when every league fails", async () => {
    const down = { ...leagues(), "19329": new SportsError(503, "x"), "19157": new SportsError(503, "x") };
    const body = await build(down).pipeline.buildTopEventsResponse(options);
    expect(body).toMatchObject({ success: true, hotGames: [], hotGamesCount: 0, total: 0 });
  });
});
