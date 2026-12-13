import { describe, expect, it, vi } from "vitest";
import { SportsError } from "../errors";
import type { OddsFeedClient, Raw } from "./client";
import { createOddsFeed } from "./feed";

const ev = (id: string, start: string) => ({ ev_id: id, start_time: start });
const sports = { Sport: [{ sport_code: "FOOT", name: "Fútbol" }, { sport_code: "TENN", name: "Tenis" }] };

/** A fake feed: `answers` maps an operation to its ContentAPI, or to an error to throw. */
function fake(answers: Record<string, Raw | SportsError>) {
  const request = vi.fn(async (operation: string, params: Record<string, string> = {}, options: { requireSport?: boolean } = {}) => {
    const answer = answers[operation];
    if (answer instanceof SportsError) throw answer;
    const data = { status: "OK", ...(answer ?? {}) };
    if (options.requireSport && !data.Sport) throw new SportsError(404, "Not found");
    return data;
  });
  return { request, feed: createOddsFeed({ request } as OddsFeedClient) };
}

describe("raw feed", () => {
  it("wraps the feed's answer as { success, data } without its status", async () => {
    const { feed } = fake({ get_sports: sports });
    const body = await feed.sports();
    expect(body).toEqual({ success: true, data: sports });
  });

  it("events for a sport come back soonest first", async () => {
    const { feed } = fake({
      get_events_for_sport: { Sport: { sport_code: "FOOT", SBClass: [{ SBType: [{ Ev: [ev("b", "2026-12-10"), ev("a", "2026-12-09")] }] }] } },
    });
    const body = await feed.eventsForSport("FOOT");
    const events = (body.data as Raw).Sport.SBClass[0].SBType[0].Ev;
    expect(events.map((e: Raw) => e.ev_id)).toEqual(["a", "b"]);
  });

  it("a real sport with no events is the sport with an empty list; an unknown sport is a 404", async () => {
    const { feed, request } = fake({ get_events_for_sport: {}, get_sports: sports });
    expect(await feed.eventsForSport("TENN")).toEqual({ success: true, data: { Sport: { sport_code: "TENN", name: "Tenis", SBClass: [] } } });
    await expect(feed.eventsForSport("NOPE")).rejects.toMatchObject({ status: 404, message: "Sport not found" });
    expect(request).toHaveBeenCalledWith("get_events_for_sport", { sport_code: "NOPE" }, { requireSport: true });
  });

  it("keeps the feed's error when the sports list can't be read to tell", async () => {
    const { feed } = fake({ get_events_for_sport: {}, get_sports: new SportsError(503, "down") });
    await expect(feed.eventsForSport("FOOT")).rejects.toMatchObject({ status: 404, message: "Not found" });
  });

  it("an unknown league is a 404 naming the league, or the sport when that is unknown", async () => {
    const { feed } = fake({ get_events_for_type: {}, get_sports: sports });
    await expect(feed.eventsForLeague("FOOT", "1")).rejects.toMatchObject({ status: 404, message: "League not found" });
    await expect(feed.eventsForLeague("NOPE", "1")).rejects.toMatchObject({ status: 404, message: "Sport not found" });
  });

  it("market types: an unknown sport is a 404, a real sport without any keeps its empty answer", async () => {
    const { feed } = fake({ get_active_mkt_sorts_for_sport: {}, get_sports: sports });
    await expect(feed.marketTypes("NOPE")).rejects.toMatchObject({ status: 404 });
    expect((await feed.marketTypes("FOOT")).data).toEqual({});
  });

  it("match markets pass the market type as mkt_sort", async () => {
    const { feed, request } = fake({ get_match_markets_for_sport: { Sport: { sport_code: "FOOT" } } });
    await feed.matchMarkets("FOOT", "MRES");
    expect(request).toHaveBeenCalledWith("get_match_markets_for_sport", { lang: "en", sport_code: "FOOT", mkt_sort: "MRES" });
  });

  it("event odds: a 404 when the answer has no sport", async () => {
    const { feed, request } = fake({ get_all_markets_for_event: {} });
    await expect(feed.eventOdds("9", "MRES")).rejects.toMatchObject({ status: 404, message: "Event not found" });
    expect(request).toHaveBeenCalledWith("get_all_markets_for_event", { lang: "en", ev_id: "9", mkt_sort: "MRES" });
  });
});
