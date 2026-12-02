import { SportsApiError, type SportsApi } from "@laneta/sports-api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSportsApi } from "@/lib/sports";
import { GET as topEvents } from "../top-events/route";
import { GET as eventsForType } from "./[sportCode]/[sbTypeId]/route";
import { GET as eventsForSport } from "./[sportCode]/route";
import { GET as eventMarkets } from "./event/[eventId]/markets/route";
import { GET as eventOdds } from "./event/[eventId]/odds/route";
import { GET as list } from "./list/route";
import { GET as marketTypes } from "./market-types/[sportCode]/route";
import { GET as matchMarkets } from "./match-markets/[sportCode]/route";
import { GET as oddsTypes } from "./odds-types/[sportCode]/route";

type Stub = { [K in keyof SportsApi]: ReturnType<typeof vi.fn> };

const BODY = { success: true, data: { Sport: { sport_code: "FOOT" } }, cache: { cached: true, ttl: 95, ttlMinutes: 1, ttlSeconds: 35 } };

let api: Stub;
beforeEach(() => {
  const ok = () => vi.fn(async () => structuredClone(BODY));
  api = {
    topEvents: ok(), eventMarkets: ok(), list: ok(), eventsForSport: ok(), eventsForType: ok(),
    marketTypes: ok(), matchMarkets: ok(), eventOdds: ok(),
  };
  setSportsApi(api as unknown as SportsApi);
});
afterEach(() => setSportsApi(undefined));

const req = (path: string) => new Request(`http://localhost${path}`);
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
};

describe("forwards to the sports service and returns its body unchanged", () => {
  it.each<[string, () => Promise<Response>, keyof SportsApi, unknown[]]>([
    ["GET /api/sports/list", () => list(req("/api/sports/list")), "list", ["caliente"]],
    ["GET /api/sports/market-types/:sportCode", () => marketTypes(req("/x"), ctx({ sportCode: "FOOT" })), "marketTypes", ["caliente", "FOOT"]],
    ["GET /api/sports/odds-types/:sportCode (old alias)", () => oddsTypes(req("/x"), ctx({ sportCode: "BASK" })), "marketTypes", ["caliente", "BASK"]],
    ["GET /api/sports/:sportCode", () => eventsForSport(req("/x"), ctx({ sportCode: "FOOT" })), "eventsForSport", ["caliente", "FOOT"]],
    ["GET /api/sports/:sportCode/:sbTypeId", () => eventsForType(req("/x"), ctx({ sportCode: "FOOT", sbTypeId: "19157" })), "eventsForType", ["caliente", "FOOT", "19157"]],
    ["GET /api/sports/event/:eventId/markets", () => eventMarkets(req("/x"), ctx({ eventId: "26301" })), "eventMarkets", ["caliente", "26301", undefined]],
    ["…/markets?search=", () => eventMarkets(req("/x?search=total"), ctx({ eventId: "26301" })), "eventMarkets", ["caliente", "26301", "total"]],
    ["GET /api/sports/event/:eventId/odds", () => eventOdds(req("/x?mktSort=MRES"), ctx({ eventId: "26301" })), "eventOdds", ["caliente", "26301", "MRES"]],
    ["GET /api/sports/match-markets/:sportCode", () => matchMarkets(req("/x?mktSort=H2HT"), ctx({ sportCode: "BASK" })), "matchMarkets", ["caliente", "BASK", "H2HT"]],
  ])("%s", async (_name, call, method, args) => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(BODY);
    expect(api[method]).toHaveBeenCalledWith(...args);
  });

  it("GET /api/top-events passes its options through", async () => {
    const res = await topEvents(req("/api/top-events?vendor=zinx&days=3&timezone=Europe/Bucharest&odds=false&ai=0"));
    expect(res.status).toBe(200);
    expect(api.topEvents).toHaveBeenCalledWith("zinx", { days: "3", timezone: "Europe/Bucharest", odds: "false", ai: "0" });
  });

  it("GET /api/top-events without options", async () => {
    await topEvents(req("/api/top-events"));
    expect(api.topEvents).toHaveBeenCalledWith("caliente", { days: undefined, timezone: undefined, odds: undefined, ai: undefined });
  });
});

describe("vendor", () => {
  it("defaults to caliente, accepts zinx in any case", async () => {
    await list(req("/api/sports/list?vendor=ZINX"));
    await list(req("/api/sports/list?vendor="));
    expect(api.list.mock.calls).toEqual([["zinx"], ["caliente"]]);
  });

  it("400 for an unknown vendor (feed not called)", async () => {
    const res = await eventMarkets(req("/x?vendor=bet365"), ctx({ eventId: "1" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Unknown vendor "bet365". Allowed values: caliente, zinx' });
    expect(api.eventMarkets).not.toHaveBeenCalled();
  });
});

describe("rejected input (400, service not called)", () => {
  it.each([
    ["odds without mktSort", () => eventOdds(req("/x"), ctx({ eventId: "1" })), "mktSort query parameter is required"],
    ["match-markets without mktSort", () => matchMarkets(req("/x"), ctx({ sportCode: "FOOT" })), "mktSort query parameter is required"],
    ["mktSort with symbols", () => eventOdds(req("/x?mktSort=MRES%26vendor%3Dzinx"), ctx({ eventId: "1" })), "Invalid mktSort: must be letters, digits or _ (max 20)"],
    ["eventId with a slash", () => eventMarkets(req("/x"), ctx({ eventId: "1/../list" })), "Invalid eventId: must be letters, digits, _ or - (max 40)"],
    ["sbTypeId not a number", () => eventsForType(req("/x"), ctx({ sportCode: "FOOT", sbTypeId: "x" })), "Invalid sbTypeId: must be a number"],
    ["sportCode with a space", () => eventsForSport(req("/x"), ctx({ sportCode: "FO OT" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
  ])("%s", async (_name, call, message) => {
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: message });
    for (const fn of Object.values(api)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("service errors", () => {
  it("pass status, message and source (as a string error)", async () => {
    quiet();
    api.eventsForSport.mockRejectedValue(new SportsApiError(400, "No sport data in response", "Caliente API", 400));
    const res = await eventsForSport(req("/x"), ctx({ sportCode: "ZZZZ" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "No sport data in response", source: "Caliente API" });
  });

  it.each([
    [new SportsApiError(404, "No event found for id 9", null, 404), 404],
    [new SportsApiError(501, 'This endpoint is not available for vendor "zinx"', null, 501), 501],
    [new SportsApiError(502, "Sports service rejected the API key", null, 401), 502],
    [new SportsApiError(503, "Sports service is not responding"), 503],
  ])("%s", async (err, status) => {
    quiet();
    api.list.mockRejectedValue(err);
    const res = await list(req("/api/sports/list"));
    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({ success: false, error: err.message });
  });

  it("500 for unexpected errors, without internals", async () => {
    quiet();
    api.topEvents.mockRejectedValue(new Error("boom at /secret/path"));
    const res = await topEvents(req("/api/top-events"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
  });

  it.each(["SPORTS_API_URL", "SPORTS_API_KEY"])("503 when %s isn't set", async (name) => {
    quiet();
    setSportsApi(undefined);
    const saved = { url: process.env.SPORTS_API_URL, key: process.env.SPORTS_API_KEY };
    process.env.SPORTS_API_URL = "https://sports.example";
    process.env.SPORTS_API_KEY = "k";
    delete process.env[name];
    try {
      const res = await list(req("/api/sports/list"));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ success: false, error: "Sports service is not configured" });
    } finally {
      for (const [k, v] of [["SPORTS_API_URL", saved.url], ["SPORTS_API_KEY", saved.key]] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
