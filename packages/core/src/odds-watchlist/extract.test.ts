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
