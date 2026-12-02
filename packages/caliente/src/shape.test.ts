import { describe, expect, it } from "vitest";
import { createCalienteClient } from "./client";
import { ALL_MARKETS, EVENTS_FOR_SPORT, EVENTS_SINGLE_LEAGUE } from "./fixtures/feed-samples";
import { filterMarketsByName, sortEventsByStartTime } from "./shape";

const parse = (xml: string) =>
  createCalienteClient({ baseUrl: "https://f", fetch: async () => new Response(xml) }).request("x") as Promise<{ Sport: any }>;

describe("sortEventsByStartTime", () => {
  it("sorts nested events, soonest first", async () => {
    const { Sport } = await parse(EVENTS_FOR_SPORT);
    sortEventsByStartTime(Sport);
    expect(Sport.SBClass[0].SBType.Ev.map((e: any) => e.ev_id)).toEqual(["1", "2", "3"]);
  });

  it("also sorts when there's a single class and league (laneta-server skipped these)", async () => {
    const { Sport } = await parse(EVENTS_SINGLE_LEAGUE);
    sortEventsByStartTime(Sport);
    expect(Sport.SBClass.SBType.Ev.map((e: any) => e.ev_id)).toEqual(["1", "2"]);
  });

  it("sorts flat Sport.Event lists and puts events without a start time first", () => {
    const sport = { Event: [{ id: "b", start_time: "2026-01-02T00:00:00" }, { id: "none" }, { id: "a", start_time: "2026-01-01T00:00:00" }] };
    sortEventsByStartTime(sport);
    expect(sport.Event.map((e) => e.id)).toEqual(["none", "a", "b"]);
  });

  it("ignores missing data", () => {
    expect(() => sortEventsByStartTime(undefined)).not.toThrow();
    expect(() => sortEventsByStartTime({ SBClass: { SBType: {} } })).not.toThrow();
  });
});

describe("filterMarketsByName", () => {
  const ev = (Sport: any) => Sport.SBClass.SBType.Ev;

  it("keeps matching markets (case-insensitive)", async () => {
    const { Sport } = await parse(ALL_MARKETS);
    filterMarketsByName(Sport, "  TOTAL ");
    expect(ev(Sport).Mkt).toMatchObject({ mkt_sort: "HCTG" }); // one match → a single object
  });

  it("keeps a list when several match, in order", () => {
    const sport = {
      SBClass: { SBType: { Ev: { Mkt: [{ name: "Total Goals" }, { name: "Match Result" }, { name: "Team Total Corners" }] } } },
    };
    filterMarketsByName(sport, "total");
    expect(sport.SBClass.SBType.Ev.Mkt).toEqual([{ name: "Total Goals" }, { name: "Team Total Corners" }]);
  });

  it.each(["", " ", "o", " t "])("ignores searches under 2 characters: %j", async (search) => {
    const { Sport } = await parse(ALL_MARKETS);
    filterMarketsByName(Sport, search);
    expect(ev(Sport).Mkt).toHaveLength(3);
  });

  it("filters every event in every league", () => {
    const sport: any = {
      SBClass: [
        { SBType: { Ev: [{ Mkt: [{ name: "Draw No Bet" }, { name: "Corners" }] }, { Mkt: { name: "Draw No Bet" } }] } },
        { SBType: [{ Ev: { Mkt: [{ name: "Corners" }] } }] },
      ],
    };
    filterMarketsByName(sport, "draw");
    expect(sport.SBClass[0].SBType.Ev).toEqual([{ Mkt: { name: "Draw No Bet" } }, { Mkt: { name: "Draw No Bet" } }]);
    expect(sport.SBClass[1].SBType[0].Ev).toEqual({});
  });

  it("removes Mkt when nothing matches", async () => {
    const { Sport } = await parse(ALL_MARKETS);
    filterMarketsByName(Sport, "corners");
    expect(ev(Sport)).not.toHaveProperty("Mkt");
  });
});
