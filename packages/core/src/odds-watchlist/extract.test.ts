import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MARKET_TYPE, extractSelections, marketTypeFor } from "./extract";

const sel = (name: string, price: string) => ({ name, Price: { dec_prc: price } });
const wrap = (market: unknown) => ({ success: true, data: { Sport: { SBClass: [{ SBType: [{ Ev: [{ Mkt: market }] }] }] } } });

describe("extractSelections", () => {
  it("reads the first market's selections from the sports service's answer (under data)", () => {
    const body = wrap([{ Seln: [sel("Home", "2.10"), sel("Draw", "3.4"), sel("Away", "3.25")] }]);
    expect(extractSelections(body)).toEqual([
      { name: "Home", dec_prc: "2.10" },
      { name: "Draw", dec_prc: "3.4" },
      { name: "Away", dec_prc: "3.25" },
    ]);
  });

  it("takes a single child as well as an array, at every level", () => {
    const body = { success: true, data: { Sport: { SBClass: { SBType: { Ev: { Mkt: { Seln: sel("Home", "1.5") } } } } } } };
    expect(extractSelections(body)).toEqual([{ name: "Home", dec_prc: "1.5" }]);
  });

  it("reads an answer without the data wrapper too", () => {
    expect(extractSelections({ Sport: { SBClass: [{ SBType: [{ Ev: [{ Mkt: [{ Seln: [sel("Home", "1.8")] }] }] }] }] } })).toEqual([{ name: "Home", dec_prc: "1.8" }]);
  });

  it("uses the first market that has selections, and the first event of a type", () => {
    const body = {
      data: {
        Sport: {
          SBClass: [
            { SBType: [{ Ev: [{ Mkt: [{ name: "no prices" }, { Seln: [sel("Over", "1.9")] }, { Seln: [sel("Other", "5")] }] }, { Mkt: [{ Seln: [sel("Second event", "9")] }] }] }] },
          ],
        },
      },
    };
    expect(extractSelections(body)).toEqual([{ name: "Over", dec_prc: "1.9" }]);
  });

  it("looks in later league classes and types when the first has nothing", () => {
    const body = { data: { Sport: { SBClass: [{ SBType: [{ Ev: [{}] }] }, { SBType: [{ Ev: [{ Mkt: [{ Seln: [sel("B", "2")] }] }] }] }] } } };
    expect(extractSelections(body)).toEqual([{ name: "B", dec_prc: "2" }]);
  });

  it("a selection without a name or price gets '' and '0'", () => {
    expect(extractSelections(wrap([{ Seln: [{ Price: {} }, { name: "X" }, { name: 7, Price: { dec_prc: "" } }] }]))).toEqual([
      { name: "", dec_prc: "0" },
      { name: "X", dec_prc: "0" },
      { name: "", dec_prc: "0" },
    ]);
  });

  it("a numeric price becomes text", () => {
    expect(extractSelections(wrap([{ Seln: [{ name: "A", Price: { dec_prc: 2.5 } }] }]))).toEqual([{ name: "A", dec_prc: "2.5" }]);
  });

  it.each([
    ["null", null],
    ["a string", "odds"],
    ["an array", []],
    ["an empty object", {}],
    ["an unknown event (no Sport)", { success: true, data: { request: "get_all_markets_for_event" } }],
    ["Sport without classes", { data: { Sport: { sport_code: "FOOT" } } }],
    ["Sport of the wrong type", { data: { Sport: "FOOT" } }],
    ["a type without events", { data: { Sport: { SBClass: [{ SBType: [{}] }] } } }],
    ["markets without selections", wrap([{ name: "Match" }])],
    ["markets of the wrong type", wrap("none")],
  ])("gives [] for %s", (_label, body) => {
    expect(extractSelections(body)).toEqual([]);
  });
});

// A real answer (2026-12-09, a Liga MX match), trimmed to its first 6 of 293 markets: the sports service
// returns every market of the event whatever market type is asked. See fixtures/event-odds-mres.json.
const realAnswer = () => JSON.parse(readFileSync(new URL("./fixtures/event-odds-mres.json", import.meta.url), "utf8"));
const MRES = [
  { name: "Cruz Azul", dec_prc: "2.22" },
  { name: "Draw", dec_prc: "3.30" },
  { name: "Guadalajara Chivas", dec_prc: "3.25" },
];
const BOOSTED = [
  { name: "Cruz Azul", dec_prc: "2.26" },
  { name: "Draw", dec_prc: "3.40" },
  { name: "Guadalajara Chivas", dec_prc: "3.35" },
];
const DOUBLE_CHANCE = [
  { name: "Cruz Azul/Draw", dec_prc: "1.333" },
  { name: "Cruz Azul/Guadalajara Chivas", dec_prc: "1.285" },
  { name: "Guadalajara Chivas/Draw", dec_prc: "1.615" },
];

describe("extractSelections on a real answer", () => {
  it("reads the Full Time Result market, with the team names as selection names and the prices as text", () => {
    expect(extractSelections(realAnswer(), "MRES")).toEqual(MRES);
    expect(extractSelections(realAnswer())).toEqual(MRES); // no type: the first market with prices, which here is MRES
  });

  it("takes the market of the asked type even when it isn't the first one", () => {
    const answer = realAnswer();
    const markets = answer.data.Sport.SBClass.SBType.Ev.Mkt;
    answer.data.Sport.SBClass.SBType.Ev.Mkt = [...markets.slice(1), markets[0]]; // MRES last
    expect(extractSelections(answer, "MRES")).toEqual(MRES);
    expect(extractSelections(answer, "DBLC")).toEqual(DOUBLE_CHANCE);
    // The boosted-odds variant of the same result (MR12) isn't mistaken for it.
    expect(extractSelections(answer, "MR12")).toEqual(BOOSTED);
    // Without a type it's the first market, as in laneta-server.
    expect(extractSelections(answer)).toEqual(BOOSTED);
  });

  it("falls back to the first market with prices when no market has the asked type", () => {
    expect(extractSelections(realAnswer(), "H2HT")).toEqual(MRES);
    expect(extractSelections(realAnswer(), "")).toEqual(MRES);
  });

  it("finds the asked type in a later league class, and skips a market of that type that has no prices", () => {
    const body = {
      data: {
        Sport: {
          SBClass: [
            { SBType: [{ Ev: [{ Mkt: [{ mkt_sort: "AAAA", Seln: sel("Other", "9") }, { mkt_sort: "MRES" }] }] }] },
            { SBType: [{ Ev: [{ Mkt: [{ mkt_sort: "MRES", Seln: [sel("Home", "2")] }] }] }] },
          ],
        },
      },
    };
    expect(extractSelections(body, "MRES")).toEqual([{ name: "Home", dec_prc: "2" }]);
    expect(extractSelections(body, "ZZZZ")).toEqual([{ name: "Other", dec_prc: "9" }]);
    expect(extractSelections(body)).toEqual([{ name: "Other", dec_prc: "9" }]);
  });
});

describe("marketTypeFor", () => {
  it.each([
    ["FOOT", "MRES"],
    ["BASK", "H2HT"],
    ["BASE", "HHTT"],
    ["TENN", "HTOH"],
    ["AMFO", "H2HT"],
    ["POLI", "MRES"],
    ["ESPS", "MRES"],
    ["BOXI", "MREP"],
  ])("%s → %s (laneta-server's table)", (sportCode, marketType) => {
    expect(marketTypeFor(sportCode)).toBe(marketType);
  });

  it("an unknown sport gets MRES, including names that exist on every object", () => {
    for (const code of ["", "ZZZZ", "football", "constructor", "toString", "__proto__"]) expect(marketTypeFor(code)).toBe(DEFAULT_MARKET_TYPE);
  });
});
