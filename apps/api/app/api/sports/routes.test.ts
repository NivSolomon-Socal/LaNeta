import { createSportsRegistry, SportsError, type SportsFeed, type SportsProvider } from "@laneta/sports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryCache, MemoryRateLimiter } from "@laneta/redis";
import { setRateLimiter } from "@/lib/rate-limit";
import { setSportsCacheStore, setSportsRegistry } from "@/lib/sports";
import { GET as topEvents } from "../top-events/route";
import { GET as eventsForLeague } from "./[sportCode]/[leagueId]/route";
import { GET as eventsForSport } from "./[sportCode]/route";
import { GET as eventMarkets } from "./event/[eventId]/markets/route";
import { GET as eventOdds } from "./event/[eventId]/odds/route";
import { GET as list } from "./list/route";
import { GET as marketTypes } from "./market-types/[sportCode]/route";
import { GET as matchMarkets } from "./match-markets/[sportCode]/route";
import { GET as oddsTypes } from "./odds-types/[sportCode]/route";

type Mocked<T> = { [K in keyof T]-?: ReturnType<typeof vi.fn> };
type Stub = Mocked<Omit<SportsProvider, "feed" | "populate">> & { feed?: Mocked<SportsFeed> };

const BODY = { success: true, data: { Sport: { sport_code: "FOOT" } }, cache: { cached: true, ttl: 95, ttlMinutes: 1, ttlSeconds: 35 } };

// Made-up vendors: nothing in the routes may depend on real vendor names.
// vendor-a (the default) has a raw feed; vendor-b only the neutral operations.
let stubs: Record<"vendor-a" | "vendor-b", Stub>;
let api: Stub & { feed: Mocked<SportsFeed> };
beforeEach(() => {
  setRateLimiter(new MemoryRateLimiter()); // /api/top-events is rate limited: every test starts at zero
  const ok = () => vi.fn(async () => structuredClone(BODY));
  const feed = () => ({ sports: ok(), eventsForSport: ok(), eventsForLeague: ok(), marketTypes: ok(), matchMarkets: ok(), eventOdds: ok() });
  api = { topEvents: ok(), eventMarkets: ok(), feed: feed() };
  stubs = { "vendor-a": api, "vendor-b": { topEvents: ok(), eventMarkets: ok() } };
  setSportsRegistry(
    createSportsRegistry({
      vendors: ["vendor-a", "vendor-b"],
      providerFor: (vendor) => stubs[vendor as keyof typeof stubs] as unknown as SportsProvider,
    }),
  );
});
afterEach(() => {
  setSportsRegistry(undefined);
  setRateLimiter(undefined);
});

const allMocks = () => Object.values(stubs).flatMap((s) => [s.topEvents, s.eventMarkets, ...Object.values(s.feed ?? {})]);

const req = (path: string) => new Request(`http://localhost${path}`);
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const quiet = () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
};

type Call = () => Promise<Response>;

describe("forwards to the default vendor's provider and returns its body unchanged", () => {
  it.each<[string, Call, () => ReturnType<typeof vi.fn>, unknown[]]>([
    ["GET /api/sports/list", () => list(req("/api/sports/list")), () => api.feed.sports, []],
    ["GET /api/sports/market-types/:sportCode", () => marketTypes(req("/x"), ctx({ sportCode: "FOOT" })), () => api.feed.marketTypes, ["FOOT"]],
    ["GET /api/sports/odds-types/:sportCode (old alias)", () => oddsTypes(req("/x"), ctx({ sportCode: "BASK" })), () => api.feed.marketTypes, ["BASK"]],
    ["GET /api/sports/:sportCode", () => eventsForSport(req("/x"), ctx({ sportCode: "FOOT" })), () => api.feed.eventsForSport, ["FOOT"]],
    ["GET /api/sports/:sportCode/:leagueId", () => eventsForLeague(req("/x"), ctx({ sportCode: "FOOT", leagueId: "19157" })), () => api.feed.eventsForLeague, ["FOOT", "19157"]],
    ["…/:leagueId as a slug", () => eventsForLeague(req("/x"), ctx({ sportCode: "FOOT", leagueId: "liga-mx" })), () => api.feed.eventsForLeague, ["FOOT", "liga-mx"]],
    ["GET /api/sports/event/:eventId/markets", () => eventMarkets(req("/x"), ctx({ eventId: "26301" })), () => api.eventMarkets, ["26301", undefined]],
    ["…/markets?search=", () => eventMarkets(req("/x?search=total"), ctx({ eventId: "26301" })), () => api.eventMarkets, ["26301", "total"]],
    ["GET /api/sports/event/:eventId/odds?marketType=", () => eventOdds(req("/x?marketType=MRES"), ctx({ eventId: "26301" })), () => api.feed.eventOdds, ["26301", "MRES"]],
    ["…/odds?mktSort= (old name)", () => eventOdds(req("/x?mktSort=MRES"), ctx({ eventId: "26301" })), () => api.feed.eventOdds, ["26301", "MRES"]],
    ["…/odds with both (marketType wins)", () => eventOdds(req("/x?mktSort=OLD&marketType=NEW"), ctx({ eventId: "1" })), () => api.feed.eventOdds, ["1", "NEW"]],
    ["GET /api/sports/match-markets/:sportCode?marketType=", () => matchMarkets(req("/x?marketType=H2HT"), ctx({ sportCode: "BASK" })), () => api.feed.matchMarkets, ["BASK", "H2HT"]],
    ["…/match-markets?mktSort= (old name)", () => matchMarkets(req("/x?mktSort=H2HT"), ctx({ sportCode: "BASK" })), () => api.feed.matchMarkets, ["BASK", "H2HT"]],
  ])("%s", async (_name, call, method, args) => {
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(BODY);
    expect(method()).toHaveBeenCalledWith(...args);
  });

  it("GET /api/top-events passes its options through (ai=0 is on, as in laneta-server)", async () => {
    const res = await topEvents(req("/api/top-events?days=3&timezone=Europe/Bucharest&odds=false&ai=0"));
    expect(res.status).toBe(200);
    expect(api.topEvents).toHaveBeenCalledWith({ days: "3", timezone: "Europe/Bucharest", odds: "false", ai: "true" });
  });

  it("GET /api/top-events without options", async () => {
    await topEvents(req("/api/top-events"));
    expect(api.topEvents).toHaveBeenCalledWith({});
  });
});

describe("vendor", () => {
  it("picks the requested vendor's provider, in any case; blank means the default", async () => {
    await topEvents(req("/api/top-events?vendor=VENDOR-B"));
    await topEvents(req("/api/top-events?vendor="));
    expect(stubs["vendor-b"].topEvents).toHaveBeenCalledTimes(1);
    expect(api.topEvents).toHaveBeenCalledTimes(1);
  });

  it("400 for an unknown vendor, listing the configured ones (nothing called)", async () => {
    quiet();
    const res = await eventMarkets(req("/x?vendor=other"), ctx({ eventId: "1" }));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Unknown vendor "other". Allowed values: vendor-a, vendor-b' });
    for (const fn of allMocks()) expect(fn).not.toHaveBeenCalled();
  });

  it.each<[string, Call]>([
    ["list", () => list(req("/x?vendor=vendor-b"))],
    ["sport events", () => eventsForSport(req("/x?vendor=vendor-b"), ctx({ sportCode: "FOOT" }))],
    ["league events", () => eventsForLeague(req("/x?vendor=vendor-b"), ctx({ sportCode: "FOOT", leagueId: "1" }))],
    ["market types", () => marketTypes(req("/x?vendor=vendor-b"), ctx({ sportCode: "FOOT" }))],
    ["match markets", () => matchMarkets(req("/x?vendor=vendor-b&marketType=MRES"), ctx({ sportCode: "FOOT" }))],
    ["event odds", () => eventOdds(req("/x?vendor=vendor-b&marketType=MRES"), ctx({ eventId: "1" }))],
  ])("501 on %s for a vendor without a raw feed", async (_name, call) => {
    quiet();
    const res = await call();
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({ success: false, error: 'This endpoint is not available for vendor "vendor-b"' });
  });

  it("the neutral routes still work for a vendor without a raw feed", async () => {
    const res = await eventMarkets(req("/x?vendor=vendor-b"), ctx({ eventId: "1" }));
    expect(res.status).toBe(200);
    expect(stubs["vendor-b"].eventMarkets).toHaveBeenCalledWith("1", undefined);
  });
});

describe("rejected input (400, nothing called)", () => {
  it.each<[string, Call, string]>([
    ["odds without marketType", () => eventOdds(req("/x"), ctx({ eventId: "1" })), "marketType query parameter is required"],
    ["match-markets without marketType", () => matchMarkets(req("/x"), ctx({ sportCode: "FOOT" })), "marketType query parameter is required"],
    ["marketType with symbols", () => eventOdds(req("/x?marketType=MRES%26vendor%3Dvendor-b"), ctx({ eventId: "1" })), "Invalid marketType: must be letters, digits or _ (max 20)"],
    ["old mktSort with symbols", () => eventOdds(req("/x?mktSort=MRES%26x"), ctx({ eventId: "1" })), "Invalid marketType: must be letters, digits or _ (max 20)"],
    ["eventId with a slash", () => eventMarkets(req("/x"), ctx({ eventId: "1/../list" })), "Invalid eventId: must be letters, digits, _ or - (max 40)"],
    ["leagueId with a dot", () => eventsForLeague(req("/x"), ctx({ sportCode: "FOOT", leagueId: "a.b" })), "Invalid leagueId: must be letters, digits, _ or - (max 40)"],
    ["sportCode with a space", () => eventsForSport(req("/x"), ctx({ sportCode: "FO OT" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
  ])("%s", async (_name, call, message) => {
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: message });
    for (const fn of allMocks()) expect(fn).not.toHaveBeenCalled();
  });
});

describe("provider errors", () => {
  it("answer with our status and message only: no upstream message or source", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    api.feed.eventsForSport.mockRejectedValue(
      new SportsError(502, "Sports service rejected the request", { source: "Vendor A feed", upstreamStatus: 400, upstreamMessage: "No Vendor A data" }),
    );
    const res = await eventsForSport(req("/x"), ctx({ sportCode: "ZZZZ" }));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body).toEqual({ success: false, error: "Sports service rejected the request" });
    expect(JSON.stringify(body)).not.toMatch(/Vendor A/);
    // The details are logged for us.
    expect(error).toHaveBeenCalledWith(
      "[sports] events-for-sport: Sports service rejected the request",
      expect.objectContaining({ source: "Vendor A feed", upstreamStatus: 400, upstreamMessage: "No Vendor A data" }),
    );
  });

  it.each([
    [new SportsError(404, "Not found", { upstreamStatus: 404 }), 404],
    [new SportsError(501, "This endpoint is not available for this vendor", { upstreamStatus: 501 }), 501],
    [new SportsError(502, "Sports service rejected the API key", { upstreamStatus: 401 }), 502],
    [new SportsError(503, "Sports service is not responding"), 503],
  ])("%s", async (err, status) => {
    quiet();
    api.feed.sports.mockRejectedValue(err);
    const res = await list(req("/api/sports/list"));
    expect(res.status).toBe(status);
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await res.json()).toEqual({ success: false, error: err.message });
  });

  it("503 with Retry-After when the sports service is busy", async () => {
    quiet();
    api.topEvents.mockRejectedValue(new SportsError(503, "Sports service is busy, try again shortly", { upstreamStatus: 429, retryAfter: 12 }));
    const res = await topEvents(req("/api/top-events"));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("12");
    expect(await res.json()).toEqual({ success: false, error: "Sports service is busy, try again shortly", retryAfter: 12 });
  });

  it("500 for unexpected errors, without internals", async () => {
    quiet();
    api.topEvents.mockRejectedValue(new Error("boom at /secret/path"));
    const res = await topEvents(req("/api/top-events"));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
  });
});

describe("GET /api/top-events options (read like laneta-server)", () => {
  it.each<[string, string, Record<string, string>]>([
    ["none", "", {}],
    ["all valid", "?days=3&timezone=America/Mexico_City&odds=false&ai=false", { days: "3", timezone: "America/Mexico_City", odds: "false", ai: "false" }],
    ["days above 7 clamped", "?days=30", { days: "7" }],
    ["days below 1 clamped", "?days=0", { days: "1" }],
    ["days not a number ignored", "?days=abc", {}],
    ["odds / ai on unless \"false\"", "?odds=1&ai=yes", { odds: "true", ai: "true" }],
    ["UTC", "?timezone=UTC", { timezone: "UTC" }],
    ["time zone in lower case, read as its canonical spelling", "?timezone=america/mexico_city", { timezone: "America/Mexico_City" }],
    ["time zone in upper case", "?timezone=EUROPE/MADRID", { timezone: "Europe/Madrid" }],
    ["utc in lower case", "?timezone=utc", { timezone: "UTC" }],
  ])("%s", async (_name, query, options) => {
    const res = await topEvents(req(`/api/top-events${query}`));
    expect(res.status).toBe(200);
    expect(api.topEvents).toHaveBeenCalledWith(options);
  });

  it.each([["unknown zone", "Mars/Olympus"], ["not a zone", "../../etc"], ["too long", `America/${"x".repeat(70)}`]])(
    "400 for an invalid timezone (%s), nothing called",
    async (_name, timezone) => {
      const res = await topEvents(req(`/api/top-events?timezone=${encodeURIComponent(timezone)}`));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ success: false, error: "Invalid timezone: must be an IANA time zone, e.g. America/Mexico_City" });
      expect(api.topEvents).not.toHaveBeenCalled();
    },
  );
});

describe("configuration from env", () => {
  const NAMES = ["SPORTS_API_URL", "SPORTS_API_KEY", "SPORTS_VENDORS", "SPORTS_DEFAULT_VENDOR"] as const;
  let saved: Record<string, string | undefined>;
  beforeEach(() => {
    saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    setSportsRegistry(undefined);
    process.env.SPORTS_API_URL = "https://sports.example";
    process.env.SPORTS_API_KEY = "k";
    process.env.SPORTS_VENDORS = "vendor-a,vendor-b";
    delete process.env.SPORTS_DEFAULT_VENDOR;
  });
  afterEach(() => {
    for (const n of NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });

  it.each<[string, () => void]>([
    ["SPORTS_API_URL is missing", () => delete process.env.SPORTS_API_URL],
    ["SPORTS_API_KEY is missing", () => delete process.env.SPORTS_API_KEY],
    ["SPORTS_VENDORS is missing", () => delete process.env.SPORTS_VENDORS],
    ["SPORTS_VENDORS is blank", () => (process.env.SPORTS_VENDORS = " , ")],
    ["SPORTS_VENDORS has an invalid id", () => (process.env.SPORTS_VENDORS = "vendor a")],
    ["SPORTS_DEFAULT_VENDOR isn't listed", () => (process.env.SPORTS_DEFAULT_VENDOR = "vendor-z")],
  ])("503 when %s", async (_name, change) => {
    quiet();
    change();
    const res = await list(req("/api/sports/list"));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: "Sports service is not configured" });
  });

  it("logs a configuration error once, not on every request", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    error.mockClear();
    delete process.env.SPORTS_API_KEY;
    for (let i = 0; i < 3; i++) expect((await list(req("/api/sports/list"))).status).toBe(503);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledWith("[sports] not configured: SPORTS_API_URL or SPORTS_API_KEY is not set");
  });

  it("calls the configured service with the configured default vendor and our key", async () => {
    process.env.SPORTS_DEFAULT_VENDOR = "vendor-b";
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ success: true }));
    try {
      const res = await list(req("/api/sports/list"));
      expect(res.status).toBe(200);
      const [url, init] = fetch.mock.calls[0]!;
      expect(String(url)).toBe("https://sports.example/api/sports/list?vendor=vendor-b");
      expect(new Headers(init?.headers).get("x-api-key")).toBe("k");
    } finally {
      fetch.mockRestore();
    }
  });
});

describe("input limits", () => {
  const x = (n: number) => "a".repeat(n);

  it.each<[string, Call, () => ReturnType<typeof vi.fn>]>([
    ["sportCode of 20 characters", () => eventsForSport(req("/x"), ctx({ sportCode: x(20) })), () => api.feed.eventsForSport],
    ["leagueId of 40 characters", () => eventsForLeague(req("/x"), ctx({ sportCode: "FOOT", leagueId: x(40) })), () => api.feed.eventsForLeague],
    ["eventId of 40 characters", () => eventMarkets(req("/x"), ctx({ eventId: x(40) })), () => api.eventMarkets],
    ["marketType of 20 characters", () => eventOdds(req(`/x?marketType=${x(20)}`), ctx({ eventId: "1" })), () => api.feed.eventOdds],
    ["ids with _ and -", () => eventsForLeague(req("/x"), ctx({ sportCode: "E_SPORT", leagueId: "lec_2026-spring" })), () => api.feed.eventsForLeague],
  ])("accepts a %s", async (_name, call, method) => {
    expect((await call()).status).toBe(200);
    expect(method()).toHaveBeenCalledTimes(1);
  });

  it.each<[string, Call, string]>([
    ["sportCode of 21 characters", () => eventsForSport(req("/x"), ctx({ sportCode: x(21) })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
    ["sportCode with -", () => marketTypes(req("/x"), ctx({ sportCode: "FO-OT" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
    ["leagueId of 41 characters", () => eventsForLeague(req("/x"), ctx({ sportCode: "FOOT", leagueId: x(41) })), "Invalid leagueId: must be letters, digits, _ or - (max 40)"],
    ["eventId of 41 characters", () => eventOdds(req("/x?marketType=MRES"), ctx({ eventId: x(41) })), "Invalid eventId: must be letters, digits, _ or - (max 40)"],
    ["marketType of 21 characters", () => matchMarkets(req(`/x?marketType=${x(21)}`), ctx({ sportCode: "FOOT" })), "Invalid marketType: must be letters, digits or _ (max 20)"],
    ["empty marketType", () => eventOdds(req("/x?marketType="), ctx({ eventId: "1" })), "marketType query parameter is required"],
    ["sportCode on the old odds-types alias", () => oddsTypes(req("/x"), ctx({ sportCode: "FOOT;" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
    ["a bad id is reported before an unknown vendor", () => eventsForSport(req("/x?vendor=nope"), ctx({ sportCode: "FO OT" })), "Invalid sportCode: must be letters, digits or _ (max 20)"],
  ])("400 for a %s, nothing called", async (_name, call, message) => {
    const res = await call();
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: message });
    for (const fn of allMocks()) expect(fn).not.toHaveBeenCalled();
  });

  it("an empty marketType falls back to the old mktSort", async () => {
    await eventOdds(req("/x?marketType=&mktSort=MRES"), ctx({ eventId: "1" }));
    expect(api.feed.eventOdds).toHaveBeenCalledWith("1", "MRES");
  });

  it("search is capped at 100 characters; an empty one is not sent", async () => {
    await eventMarkets(req(`/x?search=${"s".repeat(150)}`), ctx({ eventId: "1" }));
    await eventMarkets(req("/x?search="), ctx({ eventId: "2" }));
    expect(api.eventMarkets).toHaveBeenNthCalledWith(1, "1", "s".repeat(100));
    expect(api.eventMarkets).toHaveBeenNthCalledWith(2, "2", undefined);
  });

  it("an unknown vendor on a raw-feed route is a 400, not a 501", async () => {
    quiet();
    const res = await list(req("/x?vendor=other"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: 'Unknown vendor "other". Allowed values: vendor-a, vendor-b' });
  });
});

describe("more GET /api/top-events options", () => {
  it.each<[string, string, Record<string, string>]>([
    ["days with a fraction", "?days=2.9", { days: "2" }],
    ["negative days", "?days=-3", { days: "1" }],
    ["days 7 kept", "?days=7", { days: "7" }],
    ["empty days ignored", "?days=", {}],
    ["timezone trimmed", "?timezone=%20UTC%20", { timezone: "UTC" }],
    ["blank timezone ignored", "?timezone=%20", {}],
    ["empty odds / ai are on", "?odds=&ai=", { odds: "true", ai: "true" }],
  ])("%s", async (_name, query, options) => {
    expect((await topEvents(req(`/api/top-events${query}`))).status).toBe(200);
    expect(api.topEvents).toHaveBeenCalledWith(options);
  });

  it("an invalid timezone is a 400 even for an unknown vendor (checked first)", async () => {
    const res = await topEvents(req("/api/top-events?timezone=Nowhere/City&vendor=nope"));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Invalid timezone: must be an IANA time zone, e.g. America/Mexico_City" });
  });
});

describe("errors on every kind of route", () => {
  it.each<[string, () => ReturnType<typeof vi.fn>, Call]>([
    ["a raw-feed route", () => api.feed.matchMarkets, () => matchMarkets(req("/x?marketType=MRES"), ctx({ sportCode: "FOOT" }))],
    ["event markets", () => api.eventMarkets, () => eventMarkets(req("/x"), ctx({ eventId: "1" }))],
  ])("500 without internals for an unexpected error on %s", async (_name, method, call) => {
    quiet();
    method().mockRejectedValue(new Error("db password=hunter2"));
    const res = await call();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Internal server error" });
  });

  it("404 from the provider passes through with our message", async () => {
    quiet();
    api.eventMarkets.mockRejectedValue(new SportsError(404, "Not found", { upstreamStatus: 404, upstreamMessage: "No event 999 at Vendor A" }));
    const res = await eventMarkets(req("/x"), ctx({ eventId: "999" }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ success: false, error: "Not found" });
  });

  it("a 503 without retryAfter sends no Retry-After header", async () => {
    quiet();
    api.feed.marketTypes.mockRejectedValue(new SportsError(503, "Sports service is not responding"));
    const res = await marketTypes(req("/x"), ctx({ sportCode: "FOOT" }));
    expect(res.headers.get("retry-after")).toBeNull();
    expect(await res.json()).toEqual({ success: false, error: "Sports service is not responding" });
  });

  it("503 when not configured, on the neutral routes too", async () => {
    quiet();
    const saved = process.env.SPORTS_API_KEY;
    setSportsRegistry(undefined);
    delete process.env.SPORTS_API_KEY;
    try {
      for (const res of [await topEvents(req("/api/top-events")), await eventMarkets(req("/x"), ctx({ eventId: "1" }))]) {
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({ success: false, error: "Sports service is not configured" });
      }
    } finally {
      if (saved === undefined) delete process.env.SPORTS_API_KEY;
      else process.env.SPORTS_API_KEY = saved;
    }
  });
});

describe("cache wiring (laneta-server's cache rules, through the env-built registry)", () => {
  const NAMES = ["SPORTS_API_URL", "SPORTS_API_KEY", "SPORTS_VENDORS", "SPORTS_DEFAULT_VENDOR"] as const;
  let saved: Record<string, string | undefined>;
  let fetch: ReturnType<typeof vi.spyOn>;
  const upstream = () =>
    Response.json({ success: true, data: { Sport: { sport_code: "FOOT", SBClass: [] } }, cache: { cached: true, ttl: 7 } });

  beforeEach(() => {
    saved = Object.fromEntries(NAMES.map((n) => [n, process.env[n]]));
    process.env.SPORTS_API_URL = "https://sports.example";
    process.env.SPORTS_API_KEY = "k";
    process.env.SPORTS_VENDORS = "vendor-a,vendor-b";
    delete process.env.SPORTS_DEFAULT_VENDOR;
    setSportsRegistry(undefined);
    fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => upstream());
  });
  afterEach(() => {
    fetch.mockRestore();
    setSportsCacheStore(undefined);
    setSportsRegistry(undefined);
    for (const n of NAMES) {
      if (saved[n] === undefined) delete process.env[n];
      else process.env[n] = saved[n];
    }
  });
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it("with a store: the second identical request is a cache hit, without an upstream call", async () => {
    setSportsCacheStore(new MemoryCache());
    const first = await (await eventsForSport(req("/x"), ctx({ sportCode: "FOOT" }))).json();
    await flush();
    const second = await (await eventsForSport(req("/x"), ctx({ sportCode: "FOOT" }))).json();
    expect(first.cache).toEqual({ cached: false, ttl: 180, ttlMinutes: 3, ttlSeconds: 0 });
    expect(second.cache).toMatchObject({ cached: true });
    expect(second.data).toEqual(first.data);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("with a store: each vendor has its own entries", async () => {
    setSportsCacheStore(new MemoryCache());
    await eventsForSport(req("/x?vendor=vendor-a"), ctx({ sportCode: "FOOT" }));
    await flush();
    await eventsForSport(req("/x?vendor=vendor-b"), ctx({ sportCode: "FOOT" }));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("with a store: the sports list is still not cached", async () => {
    setSportsCacheStore(new MemoryCache());
    await list(req("/api/sports/list"));
    await flush();
    await list(req("/api/sports/list"));
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("without a store (no REDIS_URL): every request reaches the service, its body unchanged", async () => {
    setSportsCacheStore(null);
    const first = await (await eventsForSport(req("/x"), ctx({ sportCode: "FOOT" }))).json();
    await flush();
    await eventsForSport(req("/x"), ctx({ sportCode: "FOOT" }));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(first.cache).toEqual({ cached: true, ttl: 7 });
  });

  it("with a store: market search is applied to the cached answer, one upstream call without search", async () => {
    setSportsCacheStore(new MemoryCache());
    fetch.mockImplementation(async () =>
      Response.json({ success: true, data: { event: { id: "1", markets: [{ name: "Match Result" }, { name: "Total Goals" }] } } }),
    );
    const total = await (await eventMarkets(req("/x?search=total"), ctx({ eventId: "1" }))).json();
    await flush();
    const result = await (await eventMarkets(req("/x?search=result"), ctx({ eventId: "1" }))).json();
    expect(total.data.event.markets).toEqual([{ name: "Total Goals" }]);
    expect(result.data.event.markets).toEqual([{ name: "Match Result" }]);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]![0])).toBe("https://sports.example/api/sports/event/1/markets?vendor=vendor-a");
  });
});

describe("GET /api/top-events: rate limit and time zone spellings", () => {
  const from = (ip: string, query = "") => new Request(`http://localhost/api/top-events${query}`, { headers: { "x-real-ip": ip } });

  it("every spelling of a zone reaches the provider as one value, so the cache sees one key", async () => {
    for (const zone of ["America/Mexico_City", "america/mexico_city", "AMERICA/MEXICO_CITY"]) await topEvents(from("203.0.113.1", `?timezone=${zone}`));
    expect(api.topEvents.mock.calls.map((c) => (c[0] as { timezone: string }).timezone)).toEqual(Array(3).fill("America/Mexico_City"));
  });

  it("20 requests a minute per IP, then 429 with Retry-After; other IPs are not affected", async () => {
    for (let i = 0; i < 20; i++) expect((await topEvents(from("203.0.113.2"))).status).toBe(200);
    const blocked = await topEvents(from("203.0.113.2"));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
    expect(api.topEvents).toHaveBeenCalledTimes(20);
    expect((await topEvents(from("203.0.113.3"))).status).toBe(200);
  });

  it("calls with the internal API key (the bot) are not counted", async () => {
    vi.stubEnv("INTERNAL_API_KEY", "bot-key");
    const keyed = () => new Request("http://localhost/api/top-events", { headers: { "x-real-ip": "203.0.113.5", "x-api-key": "bot-key" } });
    for (let i = 0; i < 25; i++) expect((await topEvents(keyed())).status).toBe(200);
    expect((await topEvents(from("203.0.113.5"))).status).toBe(200); // the key's calls left the IP's budget untouched
    vi.unstubAllEnvs();
  });

  it("a blocked request doesn't reach the provider, whatever time zone it asks for", async () => {
    for (let i = 0; i < 20; i++) await topEvents(from("203.0.113.4"));
    api.topEvents.mockClear();
    expect((await topEvents(from("203.0.113.4", "?timezone=Asia/Tokyo"))).status).toBe(429);
    expect(api.topEvents).not.toHaveBeenCalled();
  });
});
