import { afterEach, describe, expect, it, vi } from "vitest";
import { createHttpSportsGateway } from "../../src/lib/sports";
import { fetchEventOdds, getHotEvents, getSportEvents, resolveEvent } from "../../src/services/events";
import { setSports } from "../../src/lib/sports";
import { fakeSports, hotGame, topEvent } from "../helpers";

afterEach(() => setSports(undefined));

describe("createHttpSportsGateway", () => {
  const ok = (body: unknown) => vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response(JSON.stringify(body)));

  it("asks the top-events route with the API key", async () => {
    const fetchImpl = ok({ events: [] });
    await createHttpSportsGateway({ baseUrl: "http://api.example/", apiKey: "k", fetchImpl }).topEvents({ days: 5, odds: false, ai: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://api.example/api/top-events?days=5&odds=false&ai=true");
    expect((init!.headers as Record<string, string>)["X-API-Key"]).toBe("k");
  });

  it("asks the event-markets route, encoding the id, and sends no key when there is none", async () => {
    const fetchImpl = ok({});
    await createHttpSportsGateway({ baseUrl: "http://api.example", fetchImpl }).eventMarkets("a/b");
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://api.example/api/sports/event/a%2Fb/markets");
    expect(init!.headers).not.toHaveProperty("X-API-Key");
  });

  it("fails when the API answers an error", async () => {
    const fetchImpl = vi.fn(async () => new Response("{}", { status: 503 }));
    await expect(createHttpSportsGateway({ baseUrl: "http://api.example", fetchImpl }).topEvents({ days: 1, odds: true, ai: true })).rejects.toThrow("503");
  });
});

describe("events", () => {
  it("lists a sport's events: only that sport, no duplicates, soonest first", async () => {
    const { gateway, calls } = fakeSports({
      top: {
        events: [
          topEvent(3),
          topEvent(1),
          topEvent(1),
          topEvent(2, { sport: "basketball" }),
          topEvent(4, { start_time: "bad" }),
        ],
      },
    });
    setSports(gateway);
    const events = await getSportEvents("futbol");
    expect(events.map((e) => e.id)).toEqual(["e1", "e3"]);
    expect(calls).toEqual(["top:5:false:false"]);
    expect((await getSportEvents("basketball")).map((e) => e.id)).toEqual(["e2"]);
    expect(await getSportEvents("tennis")).toEqual([]);
  });

  it("lists the hot games with their odds, as ranked", async () => {
    const { gateway, calls } = fakeSports({ top: { hotGames: [hotGame(2), hotGame(1, null)] } });
    setSports(gateway);
    const hot = await getHotEvents();
    expect(hot.map((e) => e.id)).toEqual(["e2", "e1"]);
    expect(hot[0]).toMatchObject({ home: 2.1, draw: 3.4, away: 3.2 });
    expect(hot[1]).toMatchObject({ home: null });
    expect(calls).toEqual(["top:7:true:true"]);
  });

  it("reads an event's odds, and gives nulls when the API fails", async () => {
    const markets = { data: { event: { id: "e1", markets: hotGame(1).markets! } } };
    setSports(fakeSports({ markets }).gateway);
    expect(await fetchEventOdds("e1")).toEqual({ home: 2.1, draw: 3.4, away: 3.2 });
    setSports(fakeSports({ fail: true }).gateway);
    expect(await fetchEventOdds("e1")).toEqual({ home: null, draw: null, away: null });
  });

  it("resolves an event by scope", async () => {
    setSports(fakeSports({ top: { events: [topEvent(1)], hotGames: [hotGame(2)] } }).gateway);
    expect((await resolveEvent("futbol", "e1"))?.name).toBe("Game 1");
    expect((await resolveEvent("hot", "e2"))?.name).toBe("Game 2");
    expect(await resolveEvent("hot", "e1")).toBeNull();
    expect(await resolveEvent("futbol", "missing")).toBeNull();
  });
});
