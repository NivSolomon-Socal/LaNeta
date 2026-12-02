import { CalienteError, type CachedFeed, type SportsFeed } from "@laneta/caliente";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSportsFeed } from "@/lib/sports";
import { GET as eventsForType } from "./[sportCode]/[sbTypeId]/route";
import { GET as eventsForSport } from "./[sportCode]/route";
import { GET as eventMarkets } from "./event/[eventId]/markets/route";
import { GET as eventOdds } from "./event/[eventId]/odds/route";
import { GET as list } from "./list/route";
import { GET as marketTypes } from "./market-types/[sportCode]/route";
import { GET as matchMarkets } from "./match-markets/[sportCode]/route";
import { GET as oddsTypes } from "./odds-types/[sportCode]/route";

const CACHE = { cached: true, ttl: 95, ttlMinutes: 1, ttlSeconds: 35 };
const cached = (data: Record<string, unknown>): CachedFeed => ({ data: { status: "OK", ...data }, cache: CACHE });

function stubFeed(): { [K in keyof SportsFeed]: ReturnType<typeof vi.fn> } {
  return {
    getSports: vi.fn(async () => ({ status: "OK", Sport: [{ sport_code: "FOOT" }] })),
    getMarketTypes: vi.fn(async () => ({ status: "OK", MktSort: [{ mkt_sort: "MRES" }] })),
    getEventsForSport: vi.fn(async () =>
      cached({ Sport: { SBClass: { SBType: { Ev: [{ ev_id: "2", start_time: "2026-12-04T00:00:00" }, { ev_id: "1", start_time: "2026-12-03T00:00:00" }] } } } }),
    ),
    getEventsForType: vi.fn(async () => cached({ Sport: { SBClass: { SBType: { Ev: [{ ev_id: "9" }] } } } })),
    getMatchMarkets: vi.fn(async () => cached({ Sport: { sport_code: "FOOT" } })),
    getEventOdds: vi.fn(async () => cached({ Sport: { sport_code: "FOOT" } })),
    getEventMarkets: vi.fn(async () =>
      cached({ Sport: { SBClass: { SBType: { Ev: { Mkt: [{ name: "Match Result" }, { name: "Total Goals" }, { name: "Team Total" }] } } } } }),
    ),
  };
}

let feed: ReturnType<typeof stubFeed>;
beforeEach(() => {
  feed = stubFeed();
  setSportsFeed(feed as unknown as SportsFeed);
});
afterEach(() => setSportsFeed(undefined));

const req = (path: string) => new Request(`http://localhost/api/sports${path}`);
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });

describe("successful responses (laneta-server shape)", () => {
  it("GET /list", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { status: "OK", Sport: [{ sport_code: "FOOT" }] } });
  });

  it.each([
    ["market-types", marketTypes],
    ["odds-types (old alias)", oddsTypes],
  ])("GET /%s/:sportCode", async (_name, handler) => {
    const res = await handler(req("/market-types/FOOT"), ctx({ sportCode: "FOOT" }));
    expect(await res.json()).toEqual({ success: true, data: { status: "OK", MktSort: [{ mkt_sort: "MRES" }] } });
    expect(feed.getMarketTypes).toHaveBeenCalledWith("FOOT");
  });

  it("GET /:sportCode sorts events and includes cache info", async () => {
    const body = await (await eventsForSport(req("/FOOT"), ctx({ sportCode: "FOOT" }))).json();
    expect(body.success).toBe(true);
    expect(body.cache).toEqual(CACHE);
    expect(body.data.Sport.SBClass.SBType.Ev.map((e: { ev_id: string }) => e.ev_id)).toEqual(["1", "2"]);
  });

  it("GET /:sportCode/:sbTypeId asks the feed for the league", async () => {
    const res = await eventsForType(req("/FOOT/19157"), ctx({ sportCode: "FOOT", sbTypeId: "19157" }));
    expect(res.status).toBe(200);
    expect(feed.getEventsForType).toHaveBeenCalledWith("19157");
    expect((await res.json()).cache).toEqual(CACHE);
  });

  it("GET /event/:eventId/markets without search returns every market", async () => {
    const body = await (await eventMarkets(req("/event/26301/markets"), ctx({ eventId: "26301" }))).json();
    expect(body.data.Sport.SBClass.SBType.Ev.Mkt).toHaveLength(3);
  });

  it("GET /event/:eventId/markets?search= filters by market name", async () => {
    const body = await (await eventMarkets(req("/event/26301/markets?search=Total"), ctx({ eventId: "26301" }))).json();
    expect(body.data.Sport.SBClass.SBType.Ev.Mkt).toEqual([{ name: "Total Goals" }, { name: "Team Total" }]);
  });

  it("GET /event/:eventId/odds?mktSort=", async () => {
    const res = await eventOdds(req("/event/26301/odds?mktSort=MRES"), ctx({ eventId: "26301" }));
    expect(res.status).toBe(200);
    expect(feed.getEventOdds).toHaveBeenCalledWith("26301", "MRES");
  });

  it("GET /match-markets/:sportCode?mktSort=", async () => {
    const res = await matchMarkets(req("/match-markets/FOOT?mktSort=H2HT"), ctx({ sportCode: "FOOT" }));
    expect(res.status).toBe(200);
    expect(feed.getMatchMarkets).toHaveBeenCalledWith("FOOT", "H2HT");
  });
});

describe("rejected input (400, feed not called)", () => {
  it.each([
    ["odds", () => eventOdds(req("/event/1/odds"), ctx({ eventId: "1" }))],
    ["match-markets", () => matchMarkets(req("/match-markets/FOOT"), ctx({ sportCode: "FOOT" }))],
    ["odds with an empty mktSort", () => eventOdds(req("/event/1/odds?mktSort="), ctx({ eventId: "1" }))],
  ])("missing mktSort on %s (laneta-server's message)", async (_name, call) => {
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "mktSort query parameter is required" });
  });

  it.each([
    ["eventId not a number", () => eventMarkets(req("/event/abc/markets"), ctx({ eventId: "abc" })), "Invalid eventId: must be a number"],
    ["sbTypeId not a number", () => eventsForType(req("/FOOT/x"), ctx({ sportCode: "FOOT", sbTypeId: "x" })), "Invalid sbTypeId: must be a number"],
    ["sportCode with a space", () => eventsForSport(req("/FO%20OT"), ctx({ sportCode: "FO OT" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
    ["sportCode too long", () => marketTypes(req("/x"), ctx({ sportCode: "A".repeat(21) })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
    ["mktSort with symbols", () => eventOdds(req("/event/1/odds?mktSort=MRES%26key%3Dx"), ctx({ eventId: "1" })), "Invalid mktSort: must be letters, digits or _ (max 20)"],
  ])("%s", async (_name, call, message) => {
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: message });
    for (const fn of Object.values(feed)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("feed failures", () => {
  it("passes Caliente's status and message, without the query details", async () => {
    feed.getEventMarkets.mockRejectedValue(
      new CalienteError(400, "Invalid ev_id", "ERROR", { request: "get_all_markets_for_event", params: { ev_id: "1" } }),
    );
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await eventMarkets(req("/event/1/markets"), ctx({ eventId: "1" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid ev_id", source: "Caliente API" });
    expect(error).toHaveBeenCalledWith(expect.stringContaining("Invalid ev_id"), expect.objectContaining({ calienteStatus: "ERROR" }));
    error.mockRestore();
  });

  it("503 when the feed doesn't answer", async () => {
    feed.getSports.mockRejectedValue(new CalienteError(503, "Caliente API is not responding"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await list();
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("Caliente API is not responding");
  });

  it("500 for unexpected errors, without internals", async () => {
    feed.getEventOdds.mockRejectedValue(new Error("boom at /secret/path"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await eventOdds(req("/event/1/odds?mktSort=MRES"), ctx({ eventId: "1" }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
  });

  it("503 when CALIENTE_BASE_URL isn't set", async () => {
    setSportsFeed(undefined);
    const saved = process.env.CALIENTE_BASE_URL;
    delete process.env.CALIENTE_BASE_URL;
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await list();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ success: false, error: "Sports feed is not configured" });
    } finally {
      if (saved !== undefined) process.env.CALIENTE_BASE_URL = saved;
    }
  });
});
