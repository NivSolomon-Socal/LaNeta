import { describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import type { SportsBody, SportsProvider } from "../provider";
import type { SportsServiceClient } from "./client";
import { createSportsServiceProvider, LOOKUP_TTL_MS } from "./provider";

type Answer = SportsBody | SportsError;
const ok = (data: Record<string, unknown> = {}): SportsBody => ({ success: true, data });
// What the service answers for "nothing for these ids" on its raw-feed endpoints.
const noSportData = () =>
  new SportsError(502, "Sports service rejected the request", { upstreamStatus: 400, upstreamMessage: "No sport data in response", source: "Vendor A feed" });

const SPORTS = ok({ Sport: [{ sport_code: "FOOT", name: "Football" }, { sport_code: "BCHS", name: "Beach Football", has_events: "N" }] });
const FOOT = ok({ Sport: { sport_code: "FOOT", name: "Football", SBClass: [{ sb_class_id: "1" }] } });

/** A client answering by path (without the query); unknown paths answer `{ success: true, data: {} }`. */
function setup(answers: Record<string, Answer | (() => Answer)> = {}, vendor = "vendor-a") {
  let clock = 1_000_000;
  const get = vi.fn<SportsServiceClient["get"]>(async (path) => {
    const answer = answers[path];
    const value = typeof answer === "function" ? answer() : (answer ?? ok());
    if (value instanceof SportsError) throw value;
    return structuredClone(value);
  });
  const post = vi.fn<SportsServiceClient["post"]>(async () => ok({ populated: true }));
  const provider = createSportsServiceProvider({ get, post }, vendor, { now: () => clock });
  return { get, post, provider, tick: (ms: number) => (clock += ms) };
}

async function caught(promise: Promise<unknown>): Promise<SportsError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(SportsError);
    return error as SportsError;
  }
  throw new Error("expected the call to fail");
}

const paths = (get: ReturnType<typeof setup>["get"]) => get.mock.calls.map((c) => c[0]);

describe("createSportsServiceProvider: calls the service endpoints from integration.md with ?vendor=", () => {
  const withData = {
    "/api/sports/FOOT": FOOT,
    "/api/sports/FOOT/19157": FOOT,
    "/api/sports/BASK": FOOT,
    "/api/sports/market-types/BASK": ok({ MktSort: [{ mkt_sort: "H2HT" }] }),
    "/api/sports/match-markets/FOOT": FOOT,
    "/api/sports/event/26301/odds": FOOT,
  };

  it.each<[string, (p: SportsProvider) => Promise<unknown>, string, Record<string, string | undefined>]>([
    ["feed.sports", (p) => p.feed!.sports(), "/api/sports/list", { vendor: "vendor-a" }],
    ["feed.eventsForSport", (p) => p.feed!.eventsForSport("FOOT"), "/api/sports/FOOT", { vendor: "vendor-a" }],
    ["feed.eventsForLeague", (p) => p.feed!.eventsForLeague("FOOT", "19157"), "/api/sports/FOOT/19157", { vendor: "vendor-a" }],
    ["feed.marketTypes", (p) => p.feed!.marketTypes("BASK"), "/api/sports/market-types/BASK", { vendor: "vendor-a" }],
    ["feed.matchMarkets (marketType sent as mktSort)", (p) => p.feed!.matchMarkets("FOOT", "MRES"), "/api/sports/match-markets/FOOT", { vendor: "vendor-a", mktSort: "MRES" }],
    ["feed.eventOdds (marketType sent as mktSort)", (p) => p.feed!.eventOdds("26301", "MRES"), "/api/sports/event/26301/odds", { vendor: "vendor-a", mktSort: "MRES" }],
    ["eventMarkets", (p) => p.eventMarkets("abc-1"), "/api/sports/event/abc-1/markets", { vendor: "vendor-a", search: undefined }],
    ["eventMarkets with search", (p) => p.eventMarkets("1", "total"), "/api/sports/event/1/markets", { vendor: "vendor-a", search: "total" }],
  ])("%s", async (_name, call, path, query) => {
    const { get, provider } = setup(withData);
    await call(provider);
    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(path, query);
  });

  it("returns the service's body unchanged when it has data", async () => {
    const { provider } = setup(withData);
    expect(await provider.feed!.eventsForSport("FOOT")).toEqual(FOOT);
  });

  it("sends the vendor it was built for", async () => {
    const { get, provider } = setup({}, "vendor-b");
    await provider.feed!.sports();
    expect(get).toHaveBeenCalledWith("/api/sports/list", { vendor: "vendor-b" });
  });

  it("topEvents passes its options and allows 60 s", async () => {
    const { get, provider } = setup();
    await provider.topEvents({ days: "3", timezone: "America/Mexico_City", ai: "false" });
    expect(get).toHaveBeenCalledWith(
      "/api/top-events",
      { vendor: "vendor-a", days: "3", timezone: "America/Mexico_City", odds: undefined, ai: "false" },
      { timeoutMs: 60_000 },
    );
  });

  it("escapes path segments", async () => {
    const { get, provider } = setup({ "/api/sports/A%2FB%3Fx": FOOT });
    await provider.feed!.eventsForSport("A/B?x");
    expect(get.mock.calls[0]![0]).toBe("/api/sports/A%2FB%3Fx");
  });
});

describe("not found: the service's misses become 404s for what doesn't exist", () => {
  it("unknown sport (service 400) → 404 Sport not found; the upstream details stay for logs", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/ZZZZ": noSportData });
    const error = await caught(provider.feed!.eventsForSport("ZZZZ"));
    expect(error).toMatchObject({ status: 404, message: "Sport not found", upstreamStatus: 400, upstreamMessage: "No sport data in response", source: "Vendor A feed" });
  });

  it("sport codes are matched exactly (foot is not FOOT)", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/foot": noSportData });
    expect(await caught(provider.feed!.eventsForSport("foot"))).toMatchObject({ status: 404, message: "Sport not found" });
  });

  it("a real sport with no events (service 400) → 200 with the sport and no events", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/BCHS": noSportData });
    expect(await provider.feed!.eventsForSport("BCHS")).toEqual({
      success: true,
      data: { Sport: { sport_code: "BCHS", name: "Beach Football", SBClass: [] } },
    });
  });

  it("a 200 without Sport is checked the same way", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/BCHS": ok(), "/api/sports/ZZZZ": ok() });
    expect(await provider.feed!.eventsForSport("BCHS")).toMatchObject({ data: { Sport: { sport_code: "BCHS", SBClass: [] } } });
    expect(await caught(provider.feed!.eventsForSport("ZZZZ"))).toMatchObject({ status: 404, message: "Sport not found" });
  });

  it.each([
    ["a real sport → League not found", "FOOT", "League not found"],
    ["an unknown sport → Sport not found", "ZZZZ", "Sport not found"],
  ])("unknown league in %s", async (_name, sportCode, message) => {
    const { provider } = setup({ "/api/sports/list": SPORTS, [`/api/sports/${sportCode}/999`]: noSportData });
    expect(await caught(provider.feed!.eventsForLeague(sportCode, "999"))).toMatchObject({ status: 404, message });
  });

  it("market types: an unknown sport (service 200 with none) → 404; a real sport with none stays 200", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/market-types/ZZZZ": ok(), "/api/sports/market-types/BCHS": ok() });
    expect(await caught(provider.feed!.marketTypes("ZZZZ"))).toMatchObject({ status: 404, message: "Sport not found" });
    expect(await provider.feed!.marketTypes("BCHS")).toEqual(ok());
  });

  it("match markets: an unknown sport (service 200 without Sport) → 404; a real sport with no matches stays 200", async () => {
    const { provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/match-markets/ZZZZ": ok(), "/api/sports/match-markets/BCHS": ok() });
    expect(await caught(provider.feed!.matchMarkets("ZZZZ", "MRES"))).toMatchObject({ status: 404, message: "Sport not found" });
    expect(await provider.feed!.matchMarkets("BCHS", "MRES")).toEqual(ok());
  });

  it("match markets: a market type the sport doesn't have (service 400) → 404 Market type not found", async () => {
    const { provider } = setup({
      "/api/sports/list": SPORTS,
      "/api/sports/market-types/FOOT": ok({ MktSort: [{ mkt_sort: "MRES" }, { mkt_sort: "HCTG" }] }),
      "/api/sports/match-markets/FOOT": noSportData,
    });
    expect(await caught(provider.feed!.matchMarkets("FOOT", "ZZZZ"))).toMatchObject({ status: 404, message: "Market type not found", upstreamStatus: 400 });
  });

  it("match markets: a 400 for a market type the sport has keeps the 502", async () => {
    const { provider } = setup({
      "/api/sports/list": SPORTS,
      "/api/sports/market-types/FOOT": ok({ MktSort: { mkt_sort: "MRES" } }),
      "/api/sports/match-markets/FOOT": noSportData,
    });
    expect(await caught(provider.feed!.matchMarkets("FOOT", "MRES"))).toMatchObject({ status: 502, message: "Sports service rejected the request" });
  });

  it("event odds: an unknown event (service 200 without Sport) → 404 Event not found", async () => {
    const { provider } = setup({ "/api/sports/event/999/odds": ok({ request: "get_all_markets_for_event" }) });
    expect(await caught(provider.feed!.eventOdds("999", "MRES"))).toMatchObject({ status: 404, message: "Event not found" });
  });

  it("event odds: a real event without markets of that type stays 200 (the event comes back)", async () => {
    const { provider } = setup({ "/api/sports/event/1/odds": FOOT });
    expect(await provider.feed!.eventOdds("1", "ZZZZ")).toEqual(FOOT);
  });

  it("event markets: the service's 404 → 404 Event not found, details kept", async () => {
    const { provider } = setup({
      "/api/sports/event/999/markets": new SportsError(404, "Not found", { upstreamStatus: 404, upstreamMessage: "No event found for id 999" }),
    });
    expect(await caught(provider.eventMarkets("999"))).toMatchObject({ status: 404, message: "Event not found", upstreamMessage: "No event found for id 999" });
  });

  it("other errors pass through untouched (no lookup)", async () => {
    const busy = new SportsError(503, "Sports service is busy, try again shortly", { upstreamStatus: 429, retryAfter: 9 });
    const { get, provider } = setup({ "/api/sports/FOOT": busy, "/api/sports/event/1/markets": busy });
    expect(await caught(provider.feed!.eventsForSport("FOOT"))).toBe(busy);
    expect(await caught(provider.eventMarkets("1"))).toBe(busy);
    expect(paths(get)).not.toContain("/api/sports/list");
  });
});

describe("not found: the lookups", () => {
  it("a failed sports-list lookup keeps the original answer", async () => {
    const original = noSportData();
    const { provider } = setup({
      "/api/sports/list": new SportsError(503, "Sports service is not responding"),
      "/api/sports/ZZZZ": original,
      "/api/sports/market-types/ZZZZ": ok(),
    });
    expect(await caught(provider.feed!.eventsForSport("ZZZZ"))).toBe(original);
    expect(await provider.feed!.marketTypes("ZZZZ")).toEqual(ok());
  });

  it("a failed market-types lookup keeps the 502", async () => {
    const { provider } = setup({
      "/api/sports/list": SPORTS,
      "/api/sports/market-types/FOOT": new SportsError(503, "Sports service is not responding"),
      "/api/sports/match-markets/FOOT": noSportData,
    });
    expect(await caught(provider.feed!.matchMarkets("FOOT", "ZZZZ"))).toMatchObject({ status: 502 });
  });

  it("happy calls make no lookup", async () => {
    const { get, provider } = setup({ "/api/sports/FOOT": FOOT, "/api/sports/event/1/odds": FOOT });
    await provider.feed!.eventsForSport("FOOT");
    await provider.feed!.eventOdds("1", "MRES");
    expect(paths(get)).toEqual(["/api/sports/FOOT", "/api/sports/event/1/odds"]);
  });

  it("the sports list is fetched once for several misses, and again after the TTL", async () => {
    const { get, provider, tick } = setup({ "/api/sports/list": SPORTS, "/api/sports/ZZZZ": noSportData, "/api/sports/YYYY": noSportData });
    await caught(provider.feed!.eventsForSport("ZZZZ"));
    await caught(provider.feed!.eventsForSport("YYYY"));
    await Promise.all([caught(provider.feed!.eventsForSport("ZZZZ")), caught(provider.feed!.eventsForSport("YYYY"))]);
    expect(paths(get).filter((p) => p === "/api/sports/list")).toHaveLength(1);
    tick(LOOKUP_TTL_MS);
    await caught(provider.feed!.eventsForSport("ZZZZ"));
    expect(paths(get).filter((p) => p === "/api/sports/list")).toHaveLength(2);
  });

  it("a failed lookup isn't cached", async () => {
    let fail = true;
    const { provider } = setup({
      "/api/sports/list": () => (fail ? new SportsError(503, "Sports service is not responding") : SPORTS),
      "/api/sports/ZZZZ": noSportData,
    });
    expect(await caught(provider.feed!.eventsForSport("ZZZZ"))).toMatchObject({ status: 502 });
    fail = false;
    expect(await caught(provider.feed!.eventsForSport("ZZZZ"))).toMatchObject({ status: 404, message: "Sport not found" });
  });

  it("GET /list refreshes the cached sports list", async () => {
    const { get, provider } = setup({ "/api/sports/list": SPORTS, "/api/sports/ZZZZ": noSportData });
    await provider.feed!.sports();
    await caught(provider.feed!.eventsForSport("ZZZZ"));
    expect(paths(get).filter((p) => p === "/api/sports/list")).toHaveLength(1);
  });

  it("each vendor has its own lists", async () => {
    const a = setup({ "/api/sports/list": SPORTS, "/api/sports/BCHS": noSportData }, "vendor-a");
    const b = setup({ "/api/sports/list": ok({ Sport: { sport_code: "FOOT", name: "Fotbal" } }), "/api/sports/BCHS": noSportData }, "vendor-b");
    expect(await a.provider.feed!.eventsForSport("BCHS")).toMatchObject({ data: { Sport: { sport_code: "BCHS" } } });
    expect(await caught(b.provider.feed!.eventsForSport("BCHS"))).toMatchObject({ status: 404, message: "Sport not found" });
    expect(b.get).toHaveBeenCalledWith("/api/sports/list", { vendor: "vendor-b" });
  });
});

describe("populate", () => {
  it("POSTs the service's populate endpoint for the vendor, with the long timeout of top events", async () => {
    const { post, provider } = setup({}, "vendor-b");
    expect(await provider.populate!()).toEqual(ok({ populated: true }));
    expect(post).toHaveBeenCalledWith("/api/top-events/populate", { vendor: "vendor-b" }, { timeoutMs: 60_000 });
  });
});
