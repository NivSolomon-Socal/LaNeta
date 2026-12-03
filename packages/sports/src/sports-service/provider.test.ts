import { describe, expect, it, vi } from "vitest";
import type { SportsProvider } from "../provider";
import type { SportsServiceClient } from "./client";
import { createSportsServiceProvider } from "./provider";

function setup(vendor = "vendor-a") {
  const get = vi.fn<SportsServiceClient["get"]>(async () => ({ success: true }));
  return { get, provider: createSportsServiceProvider({ get }, vendor) };
}

describe("createSportsServiceProvider: calls the service endpoints from integration.md with ?vendor=", () => {
  it.each<[string, (p: SportsProvider) => Promise<unknown>, string, Record<string, string | undefined>]>([
    ["feed.sports", (p) => p.feed!.sports(), "/api/sports/list", { vendor: "vendor-a" }],
    ["feed.eventsForSport", (p) => p.feed!.eventsForSport("FOOT"), "/api/sports/FOOT", { vendor: "vendor-a" }],
    ["feed.eventsForLeague", (p) => p.feed!.eventsForLeague("FOOT", "19157"), "/api/sports/FOOT/19157", { vendor: "vendor-a" }],
    ["feed.marketTypes", (p) => p.feed!.marketTypes("BASK"), "/api/sports/market-types/BASK", { vendor: "vendor-a" }],
    ["feed.matchMarkets (marketType sent as mktSort)", (p) => p.feed!.matchMarkets("FOOT", "MRES"), "/api/sports/match-markets/FOOT", { vendor: "vendor-a", mktSort: "MRES" }],
    ["feed.eventOdds (marketType sent as mktSort)", (p) => p.feed!.eventOdds("26301", "MRES"), "/api/sports/event/26301/odds", { vendor: "vendor-a", mktSort: "MRES" }],
    ["eventMarkets", (p) => p.eventMarkets("abc-1"), "/api/sports/event/abc-1/markets", { vendor: "vendor-a", search: undefined }],
    ["eventMarkets with search", (p) => p.eventMarkets("1", "total"), "/api/sports/event/1/markets", { vendor: "vendor-a", search: "total" }],
  ])("%s", async (_name, call, path, query) => {
    const { get, provider } = setup();
    await call(provider);
    expect(get).toHaveBeenCalledWith(path, query);
  });

  it("sends the vendor it was built for", async () => {
    const { get, provider } = setup("vendor-b");
    await provider.feed!.sports();
    expect(get).toHaveBeenCalledWith("/api/sports/list", { vendor: "vendor-b" });
  });

  it("topEvents passes its options and allows 60 s", async () => {
    const { get, provider } = setup();
    await provider.topEvents({ days: "3", timezone: "America/Mexico_City", ai: "false" });
    expect(get).toHaveBeenCalledWith(
      "/api/top-events",
      { vendor: "vendor-a", days: "3", timezone: "America/Mexico_City", odds: undefined, ai: "false" },
      { timeoutMs: 60_000 },
    );
  });

  it("escapes path segments", async () => {
    const { get, provider } = setup();
    await provider.feed!.eventsForSport("A/B?x");
    expect(get.mock.calls[0]![0]).toBe("/api/sports/A%2FB%3Fx");
  });
});
