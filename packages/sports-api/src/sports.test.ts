import { describe, expect, it, vi } from "vitest";
import type { SportsApiClient } from "./client";
import { createSportsApi } from "./sports";

function setup() {
  const get = vi.fn<SportsApiClient["get"]>(async () => ({ success: true }));
  return { get, api: createSportsApi({ get }) };
}

describe("createSportsApi: calls the service endpoints from integration.md", () => {
  it.each<[string, (api: ReturnType<typeof createSportsApi>) => Promise<unknown>, string, Record<string, string | undefined>]>([
    ["list", (a) => a.list("caliente"), "/api/sports/list", { vendor: "caliente" }],
    ["eventsForSport", (a) => a.eventsForSport("caliente", "FOOT"), "/api/sports/FOOT", { vendor: "caliente" }],
    ["eventsForType", (a) => a.eventsForType("caliente", "FOOT", "19157"), "/api/sports/FOOT/19157", { vendor: "caliente" }],
    ["marketTypes", (a) => a.marketTypes("caliente", "BASK"), "/api/sports/market-types/BASK", { vendor: "caliente" }],
    ["matchMarkets", (a) => a.matchMarkets("caliente", "FOOT", "MRES"), "/api/sports/match-markets/FOOT", { vendor: "caliente", mktSort: "MRES" }],
    ["eventOdds", (a) => a.eventOdds("caliente", "26301", "MRES"), "/api/sports/event/26301/odds", { vendor: "caliente", mktSort: "MRES" }],
    ["eventMarkets", (a) => a.eventMarkets("zinx", "abc-1"), "/api/sports/event/abc-1/markets", { vendor: "zinx", search: undefined }],
    ["eventMarkets with search", (a) => a.eventMarkets("caliente", "1", "total"), "/api/sports/event/1/markets", { vendor: "caliente", search: "total" }],
  ])("%s", async (_name, call, path, query) => {
    const { get, api } = setup();
    await call(api);
    expect(get).toHaveBeenCalledWith(path, query);
  });

  it("topEvents passes its options and allows 60 s", async () => {
    const { get, api } = setup();
    await api.topEvents("caliente", { days: "3", timezone: "America/Mexico_City", ai: "false" });
    expect(get).toHaveBeenCalledWith(
      "/api/top-events",
      { vendor: "caliente", days: "3", timezone: "America/Mexico_City", odds: undefined, ai: "false" },
      { timeoutMs: 60_000 },
    );
  });

  it("escapes path segments", async () => {
    const { get, api } = setup();
    await api.eventsForSport("caliente", "A/B?x");
    expect(get.mock.calls[0]![0]).toBe("/api/sports/A%2FB%3Fx");
  });
});
