import { describe, expect, it } from "vitest";
import { SportsError } from "../errors";
import type { SportsBody } from "../provider";
import type { SportsServiceClient } from "./client";
import { createSportsServiceProvider } from "./provider";
import { sortEventsByStartTime } from "./sort-events";

const ev = (id: string, start_time?: string) => (start_time === undefined ? { id } : { id, start_time });
const ids = (events: { id: string }[]) => events.map((e) => e.id);

describe("sortEventsByStartTime (laneta-server utils/sortEvents.js)", () => {
  it("sorts Sport.Event soonest first", () => {
    const sport = { Event: [ev("c", "2026-12-10T20:00:00Z"), ev("a", "2026-12-09T18:00:00Z"), ev("b", "2026-12-09T19:00:00Z")] };
    sortEventsByStartTime(sport);
    expect(ids(sport.Event)).toEqual(["a", "b", "c"]);
  });

  it("sorts every Sport.SBClass[].SBType[].Ev list", () => {
    const sport = {
      SBClass: [
        { SBType: [{ Ev: [ev("2", "2026-12-11"), ev("1", "2026-12-10")] }, { Ev: [ev("y", "2026-12-12"), ev("x", "2026-12-01")] }] },
        { SBType: [{ Ev: [ev("q", "2027-01-02"), ev("p", "2027-01-01")] }] },
      ],
    };
    sortEventsByStartTime(sport);
    expect(sport.SBClass.flatMap((c) => c.SBType.map((t) => ids(t.Ev)))).toEqual([["1", "2"], ["x", "y"], ["p", "q"]]);
  });

  it("an event without start_time comes first (counts as 1970)", () => {
    const sport = { Event: [ev("late", "2026-12-10"), ev("none")] };
    sortEventsByStartTime(sport);
    expect(ids(sport.Event)).toEqual(["none", "late"]);
  });

  it("leaves single objects (a list of one in the XML feed) and missing parts alone", () => {
    const sport = { SBClass: { SBType: { Ev: { id: "only" } } }, Event: { id: "one" } };
    const before = structuredClone(sport);
    sortEventsByStartTime(sport);
    expect(sport).toEqual(before);
    for (const value of [undefined, null, "x", { SBClass: [{}, { SBType: [{}, null] }] }]) {
      expect(() => sortEventsByStartTime(value)).not.toThrow();
    }
  });
});

describe("the sports-service provider sorts sport and league events", () => {
  const unsorted = (): SportsBody => ({
    success: true,
    data: { Sport: { sport_code: "FOOT", SBClass: [{ SBType: [{ Ev: [ev("b", "2026-12-10"), ev("a", "2026-12-09")] }] }] } },
  });
  const provider = createSportsServiceProvider(
    {
      get: async (path) => {
        if (path.includes("/match-markets/") || path.includes("/odds")) return unsorted();
        if (path === "/api/sports/FOOT" || path === "/api/sports/FOOT/19157") return unsorted();
        throw new SportsError(404, "Not found");
      },
      post: async () => {
        throw new SportsError(404, "Not found");
      },
    } satisfies SportsServiceClient,
    "vendor-a",
  );
  const firstIds = (body: SportsBody) =>
    ids((body.data as { Sport: { SBClass: { SBType: { Ev: { id: string }[] }[] }[] } }).Sport.SBClass[0]!.SBType[0]!.Ev);

  it("events for a sport", async () => {
    expect(firstIds(await provider.feed!.eventsForSport("FOOT"))).toEqual(["a", "b"]);
  });

  it("events for a league", async () => {
    expect(firstIds(await provider.feed!.eventsForLeague("FOOT", "19157"))).toEqual(["a", "b"]);
  });

  it("other feed answers are passed on as they came (laneta-server sorted only these two)", async () => {
    expect(firstIds(await provider.feed!.matchMarkets("FOOT", "MRES"))).toEqual(["b", "a"]);
    expect(firstIds(await provider.feed!.eventOdds("1", "MRES"))).toEqual(["b", "a"]);
  });
});
