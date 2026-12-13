import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { eventMarketsProblems, topEventsProblems } from "../neutral";
import { fakeFeed, inDays, league, NOW, sbEvent, TestStore } from "../top-events/test-helpers";
import type { OddsFeedClient } from "./client";
import { leagueKey, relabel, sportName } from "./neutral";
import { createOddsFeedProvider } from "./provider";

/** Real responses of the sports service (trimmed; vendor name replaced), the definition of the format. */
const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8")) as Record<string, unknown>;

describe("the neutral format, as the sports service answers it", () => {
  it.each(["top-events-plain.json", "top-events-ai.json"])("%s has no problems", (name) => {
    expect(topEventsProblems(fixture(name))).toEqual([]);
  });
  it.each(["event-markets-football.json", "event-markets-basketball.json"])("%s has no problems", (name) => {
    expect(eventMarketsProblems(fixture(name))).toEqual([]);
  });

  it("the checks do catch the old direct-provider shapes", () => {
    const old = fixture("event-markets-football.json") as { data: { event: { markets: { selections: Record<string, unknown>[] }[] } } };
    const sel = old.data.event.markets[0]!.selections[0]!;
    delete sel.odds;
    sel.price = 2.2;
    expect(eventMarketsProblems(old).join()).toContain("selections[0].odds");

    const top = fixture("top-events-ai.json") as { events: Record<string, unknown>[]; leaguesFailed: unknown };
    delete top.events[0]!.id;
    top.events[0]!.event_id = "1";
    top.leaguesFailed = ["Liga mx (FOOT)"];
    const problems = topEventsProblems(top).join();
    expect(problems).toContain("events[0].id");
    expect(problems).toContain("leaguesFailed");
  });

  it("the feed's real sports: type of the main market, groups and line", () => {
    const fb = fixture("event-markets-football.json") as unknown as { data: { event: { markets: { type: string; group: string; line: string | null }[] } } };
    expect(fb.data.event.markets[0]).toMatchObject({ type: "match_result", group: "MRES", line: null });
    expect(fb.data.event.markets.some((m) => m.type === "other" && m.line?.startsWith("+"))).toBe(true);
    const bk = fixture("event-markets-basketball.json") as unknown as { data: { event: { markets: { type: string; group: string }[] } } };
    expect(bk.data.event.markets[0]).toMatchObject({ type: "match_result", group: "H2HT" });
  });
});

describe("the direct provider answers in that format", () => {
  const feed = fakeFeed({ "19329": league("19329", "Liga MX", sbEvent("1", "Game 1", inDays(1)), sbEvent("2", "Game 2", inDays(4))) });
  const provider = createOddsFeedProvider({
    client: feed.client as unknown as OddsFeedClient,
    store: new TestStore(),
    keyPrefix: "p:",
    vendor: "vendor-a",
    complete: async () => JSON.stringify([{ event_name: "Game 2", event_id: "2", event_start_time: inDays(4), rank: 1, excitement_score: 88, reason: "Derby" }]),
    now: () => NOW,
    onError: () => {},
  });

  it("topEvents, with and without hot games and odds", async () => {
    for (const options of [{ days: "7", ai: "false", odds: "false" }, { days: "7", odds: "false" }, { days: "7" }]) {
      expect(topEventsProblems(await provider.topEvents(options))).toEqual([]);
    }
  });

  it("eventMarkets", async () => {
    const answer = {
      status: "OK",
      Sport: { sport_code: "FOOT", SBClass: { SBType: { name: "Liga MX", Ev: { ev_id: "77", des: "América v Chivas", start_time: "2026-12-13T20:00:00Z", Mkt: [
        { mkt_id: "a", name: "Match Result", mkt_sort: "MRES", disporder: "10", Seln: [{ name: "América", Price: { dec_prc: "1.90", bet_ref: "r1" } }, { name: "Draw", Price: { dec_prc: "3.40", bet_ref: "r2" } }] },
      ] } } } },
    };
    const p = createOddsFeedProvider({ client: { request: async () => answer } as unknown as OddsFeedClient, store: new TestStore(), keyPrefix: "p:" });
    expect(eventMarketsProblems(await p.eventMarkets("77"))).toEqual([]);
  });
});

describe("names", () => {
  it("sport names are the service's (american_football with an underscore)", () => {
    expect([sportName("FOOT"), sportName("AMFO"), sportName("BASK"), sportName("XXXX"), sportName(undefined)]).toEqual(["football", "american_football", "basketball", "xxxx", "unknown"]);
  });
  it("league keys are slugs", () => {
    expect([leagueKey("Liga mx"), leagueKey("England - Premier League"), leagueKey(undefined)]).toEqual(["liga_mx", "england_premier_league", "unknown"]);
  });
  it("labels get the sport's name instead of its code", () => {
    expect(relabel("Liga mx (FOOT), NFL (AMFO)")).toBe("Liga mx (football), NFL (american_football)");
  });
});
