import { MemoryCache } from "@laneta/redis";
import { sportsCacheKey } from "@laneta/sports";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET as topEvents } from "@/app/api/top-events/route";
import { GET as eventsForSport } from "@/app/api/sports/[sportCode]/route";
import { GET as eventMarkets } from "@/app/api/sports/event/[eventId]/markets/route";
import { setSportsCache, setSportsRegistry } from "./sports";

// The real wiring (env → registry → withSportsCache → sports-service client), with fetch stubbed.
const SPORTS = { success: true, data: { Sport: [{ sport_code: "FOOT", name: "Football" }, { sport_code: "BCHS", name: "Beach" }] } };
const FOOT = { success: true, data: { Sport: { sport_code: "FOOT", SBClass: [{ sb_class_id: "1" }] } } };

let cache: MemoryCache;
let fetch: ReturnType<typeof vi.fn>;
let answers: Record<string, () => Response>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const req = (path: string) => new Request(`http://localhost${path}`);
const ctx = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const calls = (path: string) => fetch.mock.calls.filter(([url]) => new URL(String(url)).pathname === path);

beforeEach(() => {
  vi.stubEnv("SPORTS_API_URL", "https://sports.example");
  vi.stubEnv("SPORTS_API_KEY", "k");
  vi.stubEnv("SPORTS_VENDORS", "vendor-a,vendor-b");
  vi.stubEnv("SPORTS_DEFAULT_VENDOR", "");
  answers = {
    "/api/sports/list": () => json(SPORTS),
    "/api/sports/FOOT": () => json(FOOT),
    "/api/sports/BCHS": () => json({ success: false, error: { message: "No sport data in response" } }, 400),
    "/api/sports/ZZZZ": () => json({ success: false, error: { message: "No sport data in response" } }, 400),
    "/api/sports/event/1/markets": () => json({ success: true, data: { event: { id: "1", markets: [] } } }),
    "/api/sports/event/9/markets": () => json({ success: false, error: { message: "No event found for id 9" } }, 404),
    "/api/top-events": () => json({ success: true, events: [], hotGames: [] }),
  };
  fetch = vi.fn(async (url: string | URL | Request) => (answers[new URL(String(url)).pathname] ?? (() => json({}, 500)))());
  vi.stubGlobal("fetch", fetch);
  cache = new MemoryCache();
  setSportsCache(cache);
  setSportsRegistry(undefined);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  setSportsRegistry(undefined);
  setSportsCache(undefined);
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sports routes go through the cache", () => {
  it("a repeated call is served from the cache; another vendor is fetched separately", async () => {
    for (const path of ["/x", "/x", "/x?vendor=vendor-b", "/x?vendor=VENDOR-B"]) {
      const res = await eventsForSport(req(path), ctx({ sportCode: "FOOT" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual(FOOT);
    }
    expect(calls("/api/sports/FOOT").map(([url]) => new URL(String(url)).searchParams.get("vendor"))).toEqual(["vendor-a", "vendor-b"]);
  });

  it("feed answers are kept 180 s, top events 900 s", async () => {
    await eventMarkets(req("/x?search=total"), ctx({ eventId: "1" }));
    await topEvents(req("/api/top-events?days=3"));
    expect(await cache.ttl(sportsCacheKey("vendor-a", "eventMarkets", { eventId: "1", search: "total" }))).toBe(180);
    expect(await cache.ttl(sportsCacheKey("vendor-a", "topEvents", { days: "3" }))).toBe(900);
  });

  it("404s stay 404 and aren't cached", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await eventMarkets(req("/x"), ctx({ eventId: "9" }));
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "Event not found" });
    }
    expect(calls("/api/sports/event/9/markets")).toHaveLength(2);

    for (let i = 0; i < 2; i++) {
      expect((await eventsForSport(req("/x"), ctx({ sportCode: "ZZZZ" }))).status).toBe(404);
    }
    expect(calls("/api/sports/ZZZZ")).toHaveLength(2);
  });

  it("a real sport with no events (200, empty) isn't cached", async () => {
    for (let i = 0; i < 2; i++) {
      const res = await eventsForSport(req("/x"), ctx({ sportCode: "BCHS" }));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ data: { Sport: { sport_code: "BCHS", SBClass: [] } } });
    }
    expect(calls("/api/sports/BCHS")).toHaveLength(2);
  });

  it("upstream errors (503) aren't cached", async () => {
    answers["/api/top-events"] = () => json({ success: false, error: "down" }, 503);
    expect((await topEvents(req("/api/top-events"))).status).toBe(503);
    answers["/api/top-events"] = () => json({ success: true, events: [] });
    expect((await topEvents(req("/api/top-events"))).status).toBe(200);
    expect(calls("/api/top-events")).toHaveLength(2);
  });
});
