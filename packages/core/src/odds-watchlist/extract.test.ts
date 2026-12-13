import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { extractSelections } from "./extract";

const seln = (name: string, price: string | number) => ({ name, Price: { dec_prc: price } });
const wrap = (mkt: unknown) => ({ Sport: { SBClass: { SBType: { Ev: { Mkt: mkt } } } } });

describe("extractSelections", () => {
  it("reads the sports service's body (data.Sport) and a bare Sport alike", () => {
    const sport = wrap({ Seln: [seln("Home", "1.80"), seln("Away", "2.10")] });
    const expected = [
      { name: "Home", dec_prc: "1.80" },
      { name: "Away", dec_prc: "2.10" },
    ];
    expect(extractSelections({ success: true, data: sport })).toEqual(expected);
    expect(extractSelections(sport)).toEqual(expected);
  });

  it("copes with the feed's one-item-is-an-object habit at every level", () => {
    expect(extractSelections(wrap({ Seln: seln("Only", "3.00") }))).toEqual([{ name: "Only", dec_prc: "3.00" }]);
    const nested = { Sport: { SBClass: [{ SBType: [{ Ev: [{ Mkt: [{ Seln: [seln("A", "1.5")] }] }] }] }] } };
    expect(extractSelections(nested)).toEqual([{ name: "A", dec_prc: "1.5" }]);
  });

  it("takes the first event, and the first market that has selections", () => {
    const sport = { Sport: { SBClass: { SBType: { Ev: [{ Mkt: [{ name: "empty" }, { Seln: [seln("First", "2")] }, { Seln: [seln("Second", "9")] }] }, { Mkt: { Seln: seln("OtherEvent", "7") } }] } } } };
    expect(extractSelections(sport)).toEqual([{ name: "First", dec_prc: "2" }]);
  });

  it("looks in later classes and types when the first has no event", () => {
    const sport = { Sport: { SBClass: [{ name: "no types" }, { SBType: [{ name: "no events" }, { Ev: { Mkt: { Seln: seln("Late", "4") } } }] }] } };
    expect(extractSelections(sport)).toEqual([{ name: "Late", dec_prc: "4" }]);
  });

  it("defaults a missing name to '' and a missing price to '0'; numbers become strings", () => {
    expect(extractSelections(wrap({ Seln: [{ Price: {} }, { name: "N" }, seln("Num", 2.5)] }))).toEqual([
      { name: "", dec_prc: "0" },
      { name: "N", dec_prc: "0" },
      { name: "Num", dec_prc: "2.5" },
    ]);
  });

  it("gives [] for anything unreadable", () => {
    for (const body of [undefined, null, "x", 5, [], {}, { data: {} }, { Sport: {} }, { Sport: { SBClass: null } }, wrap({}), wrap({ Seln: [] }), { Sport: { SBClass: "x" } }]) {
      expect(extractSelections(body)).toEqual([]);
    }
  });
});

// A real answer (2026-12-09, a Liga MX match), trimmed to its first 6 of 293 markets: the sports service
// returns every market of the event whatever market type is asked. See fixtures/event-odds-mres.json.
const sel = (name: string, price: string) => ({ name, Price: { dec_prc: price } });
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const realAnswer = () => fixture("event-odds-mres.json");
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

// Real answers for other sports (2026-12-09): see the `_fixture` note in each file.
describe("extractSelections on real answers of other sports", () => {
  it("basketball: the H2HT Money Line, with a two-way market and the teams as names", () => {
    expect(extractSelections(fixture("event-odds-basketball-h2ht.json"), "H2HT")).toEqual([
      { name: "New York Knicks", dec_prc: "1.47" },
      { name: "Charlotte Hornets", dec_prc: "2.74" },
    ]);
  });

  it("esports: the asked MRES (three-way, with a Draw) is the second market; the first is a different one, H2HT", () => {
    const answer = fixture("event-odds-esports-mres.json");
    expect(extractSelections(answer, "MRES")).toEqual([
      { name: "Boston Celtics (RAY)", dec_prc: "1.285" },
      { name: "Draw", dec_prc: "13.00" },
      { name: "New York Knicks (RIDER)", dec_prc: "3.50" },
    ]);
    // What taking the first market would have tracked: other selections at other prices.
    expect(extractSelections(answer)).toEqual([
      { name: "Boston Celtics (RAY)", dec_prc: "1.222" },
      { name: "New York Knicks (RIDER)", dec_prc: "3.55" },
    ]);
    expect(extractSelections(answer, "H2HT")).toEqual(extractSelections(answer));
  });

  it("a selection the feed lists without a Price object gets '0' (the job ignores unreadable prices)", () => {
    const range = extractSelections(fixture("event-odds-esports-mres.json"), "TPRH");
    expect(range.find((s) => s.name === "Total points are less than 50")?.dec_prc).toBe("2.95");
    expect(range.find((s) => s.name === "Total points are between 100 and 109")?.dec_prc).toBe("0");
  });

  it("a sport that isn't in the table: MRES isn't there, so the first market is used (MMA's Winner)", () => {
    expect(extractSelections(fixture("event-odds-mmaf.json"), "MRES")).toEqual([
      { name: "Roque Conceicao", dec_prc: "1.42" },
      { name: "Nilson Rojas", dec_prc: "2.75" },
    ]);
  });

  it("baseball in the off-season: Mkt is a single object, with no HHTT market; the outright is used", () => {
    const answer = fixture("event-odds-baseball-outright.json");
    expect(Array.isArray(answer.data.Sport.SBClass.SBType.Ev.Mkt)).toBe(false);
    const outright = extractSelections(answer, "HHTT");
    expect(outright).toHaveLength(15);
    expect(outright[0]).toEqual({ name: "NY Yankees", dec_prc: "3.50" });
  });
});
