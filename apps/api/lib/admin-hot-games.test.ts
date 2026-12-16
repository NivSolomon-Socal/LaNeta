import { legacySchedulerStatus } from "@laneta/core/admin-ops";
import { describe, expect, it } from "vitest";
import { listHotGames, parseHotGameQuery, withLegacyHotGameFields } from "./admin-hot-games";

const game = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Team ${id} vs Rivals`,
  league: "Liga MX",
  sport: "football",
  start_time: "2026-12-14T20:00:00Z",
  excitement_score: 50,
  ...over,
});
const q = (query = "") => parseHotGameQuery(new URL(`http://x/api/admin/hot-games${query}`));

describe("parseHotGameQuery", () => {
  it("defaults to page 1 of 20 and clamps page and limit like laneta-server", () => {
    expect(q()).toEqual({ search: undefined, sport: undefined, page: 1, limit: 20 });
    expect(q("?page=0&limit=0")).toMatchObject({ page: 1, limit: 20 });
    expect(q("?page=-3&limit=-1")).toMatchObject({ page: 1, limit: 1 });
    expect(q("?page=abc&limit=500")).toMatchObject({ page: 1, limit: 100 });
    expect(q("?page=3&limit=5")).toMatchObject({ page: 3, limit: 5 });
  });

  it("trims search and sport; blank means none", () => {
    expect(q("?search=%20%20lakers%20&sport=%20basketball")).toMatchObject({ search: "lakers", sport: "basketball" });
    expect(q("?search=%20&sport=")).toMatchObject({ search: undefined, sport: undefined });
  });
});

describe("listHotGames", () => {
  const body = {
    hotGames: [
      game("1", { excitement_score: 70, start_time: "2026-12-13T02:00:00Z" }),
      game("2", { name: "Lakers @ Celtics", league: "NBA", sport: "basketball", excitement_score: 91, start_time: "2026-12-15T00:00:00Z" }),
      game("3", { excitement_score: 85, start_time: "not a date" }),
      game("4", { name: "Real Madrid vs Barça", league: "La Liga", excitement_score: null }),
    ],
    _accumulation: { lastUpdated: "2026-12-09T00:00:04Z", message: "4 games" },
  };

  it("sorts by excitement score, highest first (a missing score counts as 0)", () => {
    expect(listHotGames(body, q()).hotGames.map((g) => g.id)).toEqual(["2", "3", "1", "4"]);
  });

  it("filters by name or league, and by sport, case-insensitively", () => {
    expect(listHotGames(body, q("?search=LAKERS")).hotGames.map((g) => g.id)).toEqual(["2"]);
    expect(listHotGames(body, q("?search=liga")).hotGames.map((g) => g.id)).toEqual(["3", "1", "4"]);
    expect(listHotGames(body, q("?sport=Basketball")).hotGames.map((g) => g.id)).toEqual(["2"]);
    expect(listHotGames(body, q("?search=liga&sport=football")).total).toBe(3);
    expect(listHotGames(body, q("?search=liga&sport=basketball")).total).toBe(0);
    expect(listHotGames(body, q("?search=nothing")).total).toBe(0);
  });

  it("pages, and reports total, page, limit and totalPages", () => {
    const first = listHotGames(body, q("?limit=3"));
    expect(first).toMatchObject({ total: 4, page: 1, limit: 3, totalPages: 2 });
    expect(first.hotGames.map((g) => g.id)).toEqual(["2", "3", "1"]);
    expect(listHotGames(body, q("?limit=3&page=2")).hotGames.map((g) => g.id)).toEqual(["4"]);
    expect(listHotGames(body, q("?limit=3&page=9")).hotGames).toEqual([]);
  });

  it("metadata covers the filtered games and skips unreadable start times", () => {
    expect(listHotGames(body, q()).metadata).toEqual({ count: 4, earliestGame: "2026-12-13T02:00:00Z", latestGame: "2026-12-15T00:00:00Z" });
    expect(listHotGames(body, q("?sport=basketball")).metadata).toEqual({ count: 1, earliestGame: "2026-12-15T00:00:00Z", latestGame: "2026-12-15T00:00:00Z" });
    expect(listHotGames(body, q("?search=nothing")).metadata).toEqual({ count: 0, earliestGame: null, latestGame: null });
  });

  it("lists the sports from the unfiltered games, and passes the service's accumulation info", () => {
    const filtered = listHotGames(body, q("?sport=basketball"));
    expect(filtered.sports).toEqual(["football", "basketball"]);
    expect(filtered.scheduler).toMatchObject({ accumulation: body._accumulation, isActive: false, schedule: "Worker status not available" });
    expect(listHotGames({}, q()).scheduler).toMatchObject({ accumulation: null });
    // With the worker's status: laneta-server's getStatus() fields at the top level, where the admin app reads them.
    const running = { ...legacySchedulerStatus(null, "hot-game-alerts"), isActive: true, isRunning: true, schedule: "0 9 * * 1,4 (America/Mexico_City)" };
    expect(listHotGames(body, q(), running).scheduler).toEqual({ ...running, accumulation: body._accumulation });
  });

  it("copes with a body without hotGames or with junk entries", () => {
    expect(listHotGames({}, q())).toMatchObject({ hotGames: [], total: 0, totalPages: 0, sports: [] });
    expect(listHotGames({ hotGames: [null, "x", 3, game("1")] }, q()).total).toBe(1);
  });
});

describe("withLegacyHotGameFields", () => {
  it("adds laneta-server's names (the admin app's Hot Games page reads them) and keeps the service's", () => {
    expect(withLegacyHotGameFields(game("7"))).toEqual({
      ...game("7"),
      event_id: "7",
      league_name: "Liga MX",
      sport_code: "football",
      event_start_time: "2026-12-14T20:00:00Z",
    });
  });

  it("keeps a legacy field the service already sends, and is null when neither name is there", () => {
    expect(withLegacyHotGameFields({ id: "8", event_id: "ev-8" })).toMatchObject({ event_id: "ev-8", league_name: null, sport_code: null, event_start_time: null });
  });

  it("is applied to every listed game", () => {
    const page = listHotGames({ hotGames: [game("1"), game("2")] }, q());
    expect(page.hotGames.map((g) => g.event_id)).toEqual(["1", "2"]);
    expect(page.hotGames.every((g) => g.league_name === "Liga MX" && g.event_start_time === "2026-12-14T20:00:00Z")).toBe(true);
  });
});
