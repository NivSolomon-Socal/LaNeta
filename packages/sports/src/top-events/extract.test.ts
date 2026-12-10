import { describe, expect, it } from "vitest";
import { extractUpcomingEvents, isWomensEvent } from "./extract";
import { leaguePriority, mainMarketType, PRIORITY_LEAGUES } from "./leagues";

const now = new Date(2026, 11, 10, 9);
const day = (d: number) => new Date(2026, 11, d, 20).toISOString();

describe("extractUpcomingEvents", () => {
  const data = {
    Sport: {
      SBClass: {
        SBType: [
          { sb_type_id: "19157", name: "Premier League", Ev: [{ ev_id: "1", des: "Arsenal v Chelsea", start_time: day(11) }, { ev_id: "2", des: "Old game", start_time: day(2) }] },
          { sb_type_id: "19329", name: "Liga MX", Ev: { ev_id: "3", des: "América v Chivas", start_time: day(12) } }, // a list of one is an object
        ],
      },
    },
  };

  it("keeps events inside the window, with priority from the league table, best priority first", () => {
    const events = extractUpcomingEvents(data, "FOOT", 7, PRIORITY_LEAGUES, now);
    expect(events.map((e) => [e.event_id, e.priority, e.league_name])).toEqual([
      ["3", 1, "Liga MX"],
      ["1", 6, "Premier League"],
    ]);
    expect(events[0]).toMatchObject({ sport_code: "FOOT", name: "América v Chivas", sb_type_id: "19329", is_womens: false });
  });

  it("a league that isn't a priority league gets 999", () => {
    expect(leaguePriority(PRIORITY_LEAGUES, "FOOT", "nope")).toBe(999);
    expect(leaguePriority(PRIORITY_LEAGUES, "BASK", "19329")).toBe(999); // right id, wrong sport
  });

  it("also reads a flat Sport.Event list, flagging women's games", () => {
    const flat = { Sport: { Event: [{ ev_id: "9", name: "Chelsea Women v Arsenal Women", start_time: day(11), sb_type_id: "19157", league: "WSL" }] } };
    const [event] = extractUpcomingEvents(flat, "FOOT", 7, PRIORITY_LEAGUES, now);
    expect(event).toMatchObject({ event_id: "9", priority: 6, league_name: "WSL", is_womens: true });
  });

  it("no Sport, no events", () => expect(extractUpcomingEvents({}, "FOOT", 7, PRIORITY_LEAGUES, now)).toEqual([]));
});

describe("isWomensEvent", () => {
  it.each([["Barcelona Femenino", ""], ["Real Madrid", "Liga Femenil"], ["Lyon v PSG", "Division 1 Féminine"], ["Seattle", "NWSL"], ["Team (W)", ""]])(
    "%s / %s is women's",
    (name, league) => expect(isWomensEvent(name, league)).toBe(true),
  );
  it.each([["Real Madrid v Barcelona", "La Liga"], ["Lakers v Celtics", "NBA"]])("%s / %s is not", (name, league) => expect(isWomensEvent(name, league)).toBe(false));
});

describe("mainMarketType", () => {
  it("per sport, match result when unknown", () => {
    expect(mainMarketType("BASK")).toBe("H2HT");
    expect(mainMarketType("BASE")).toBe("HHTT");
    expect(mainMarketType("BOXI")).toBe("MREP");
    expect(mainMarketType("???")).toBe("MRES");
    expect(mainMarketType(undefined)).toBe("MRES");
  });
});
