import { describe, expect, it, vi } from "vitest";
import { enrichHotGamesWithOdds, extractMainMarkets, extractSelections, ODDS_CONCURRENCY } from "./enrich";

const seln = (name: string, dec: string, extra = {}) => ({ name, Price: { dec_prc: dec, bet_ref: `ref-${name}` }, ...extra });
const odds = (...markets: object[]) => ({ Sport: { SBClass: { SBType: { Ev: { Mkt: markets } } } } });
const mres = { mkt_id: "m1", name: "Match Result", mkt_sort: "MRES", mkt_sort_name: "Result", Seln: [seln("Home", "2.00"), seln("Draw", "3.40"), seln("Away", "4.00")] };

describe("extractSelections", () => {
  it("prices to 2 decimals, win probability as 1 / odds, bet reference, handicap and line", () => {
    const out = extractSelections({ Seln: [seln("Home", "2", { hcp: "-1.5" }), seln("Over", "1.8", { line: "2.5" })] });
    expect(out[0]).toEqual({ name: "Home", dec_prc: "2.00", win_probability: 50, bet_ref: "ref-Home", handicap: "-1.5" });
    expect(out[1]).toMatchObject({ dec_prc: "1.80", win_probability: 55.56, line: "2.5" });
  });
  it("a single selection is an object; selections without a valid price are dropped", () => {
    expect(extractSelections({ Seln: seln("Only", "1.5") })).toHaveLength(1);
    expect(extractSelections({ Seln: [seln("Zero", "0"), { name: "Missing" }, seln("Ok", "2")] }).map((s) => s.name)).toEqual(["Ok"]);
  });
  it("reads the older `Sel` field and `odds` / `price` values", () => {
    expect(extractSelections({ Sel: { des: "Old", odds: "2.5" } })).toMatchObject([{ name: "Old", dec_prc: "2.50", bet_ref: null }]);
  });
});

describe("extractMainMarkets", () => {
  it("returns only the first market of the wanted type that has prices", () => {
    const out = extractMainMarkets(odds({ mkt_sort: "OTHER", Seln: seln("x", "2") }, { mkt_sort: "MRES", Seln: [] }, mres), "MRES");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ market_id: "m1", name: "Match Result", type: "MRES", mkt_sort_name: "Result" });
    expect(out[0]!.selections).toHaveLength(3);
  });
  it("nothing when the type or the sport is missing", () => {
    expect(extractMainMarkets(odds(mres), "H2HT")).toEqual([]);
    expect(extractMainMarkets({}, "MRES")).toEqual([]);
  });
});

describe("enrichHotGamesWithOdds", () => {
  const games = ["1", "2", "3", "4", "5"].map((id, i) => ({ event_id: id, sport_code: i === 1 ? "BASK" : "FOOT" }));

  it("fetches each game's sport market type and attaches the main market, keeping the order", async () => {
    const fetchOdds = vi.fn(async (id: string, type: string) => ({ ...odds({ ...mres, mkt_sort: type }), _cache: { cached: id === "1" } }));
    const out = await enrichHotGamesWithOdds(games, fetchOdds);
    expect(out.map((g) => g.event_id)).toEqual(["1", "2", "3", "4", "5"]);
    expect(fetchOdds).toHaveBeenCalledWith("2", "H2HT");
    expect(fetchOdds).toHaveBeenCalledWith("1", "MRES");
    expect(out[0]!.odds).toMatchObject({ available: true, cached: true, full_data_available: true });
    expect(out[1]!.odds).toMatchObject({ available: true, cached: false });
  });

  it("a failing game stays in the list, marked unavailable", async () => {
    const onError = vi.fn();
    const out = await enrichHotGamesWithOdds(games.slice(0, 2), async (id) => {
      if (id === "2") throw new Error("boom");
      return odds(mres);
    }, onError);
    expect(out[1]!.odds).toEqual({ available: false, error: "boom", markets: [] });
    expect(out[0]!.odds.available).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it(`never has more than ${ODDS_CONCURRENCY} calls in flight`, async () => {
    let inFlight = 0;
    let peak = 0;
    await enrichHotGamesWithOdds(Array.from({ length: 10 }, (_, i) => ({ event_id: String(i), sport_code: "FOOT" })), async () => {
      peak = Math.max(peak, ++inFlight);
      await new Promise((r) => setTimeout(r, 2));
      inFlight--;
      return odds(mres);
    });
    expect(peak).toBe(ODDS_CONCURRENCY);
  });

  it("no games, no calls", async () => {
    const fetchOdds = vi.fn();
    expect(await enrichHotGamesWithOdds([], fetchOdds)).toEqual([]);
    expect(fetchOdds).not.toHaveBeenCalled();
  });
});
