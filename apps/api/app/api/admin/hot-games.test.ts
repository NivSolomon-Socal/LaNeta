import { type HotGamesAdminGateway, type HotGame, setHotGamesAdminGateway } from "@laneta/core/admin-ops";
import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser as createUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const hotGames = await import("./hot-games/route");
const trigger = await import("./hot-games/trigger/route");

const req = (path: string, method = "GET") =>
  new Request(`http://localhost/api${path}`, { method, headers: { authorization: "Bearer valid" } });

const userIds: string[] = [];
async function signIn(role: "user" | "admin") {
  const u = await createUser({ role });
  userIds.push(u.id);
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}

const GAMES: HotGame[] = [
  { name: "Lakers vs Celtics", league_name: "NBA", sport_code: "basketball", excitement_score: 9, event_start_time: "2026-12-12T01:00:00Z" },
  { name: "Chiefs vs Bills", league_name: "NFL", sport_code: "football", excitement_score: 7, event_start_time: "2026-12-11T18:00:00Z" },
  { name: "Heat vs Knicks", league_name: "NBA", sport_code: "basketball", excitement_score: 5, event_start_time: "2026-12-13T00:00:00Z" },
];
function gateway(over: Partial<HotGamesAdminGateway> = {}): HotGamesAdminGateway {
  return {
    available: true,
    listAccumulated: async () => GAMES,
    getSchedulerStatus: async () => ({ isRunning: false }),
    isRunning: async () => false,
    triggerNow: async () => {},
    ...over,
  };
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(async () => {
  setRateLimiter(undefined);
  setHotGamesAdminGateway();
  const ids = userIds.splice(0);
  await testDb.auditLog.deleteMany({ where: { adminId: { in: ids } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("GET /admin/hot-games", () => {
  it("is for admins", async () => {
    await signIn("user");
    expect((await hotGames.GET(req("/admin/hot-games"), routeCtx)).status).toBe(403);
  });

  it("without the worker: empty list, scheduler unknown", async () => {
    await signIn("admin");
    const body = await (await hotGames.GET(req("/admin/hot-games"), routeCtx)).json();
    expect(body).toMatchObject({
      hotGames: [],
      total: 0,
      totalPages: 0,
      sports: [],
      metadata: { count: 0, earliestGame: null, latestGame: null },
      scheduler: { available: false, status: "unknown" },
    });
  });

  it("sorts by excitement, filters, paginates and keeps every sport in `sports`", async () => {
    setHotGamesAdminGateway(gateway());
    await signIn("admin");
    const all = await (await hotGames.GET(req("/admin/hot-games"), routeCtx)).json();
    expect(all.hotGames.map((g: HotGame) => g.excitement_score)).toEqual([9, 7, 5]);
    expect(all).toMatchObject({ total: 3, page: 1, limit: 20, totalPages: 1, scheduler: { isRunning: false } });
    expect(all.metadata).toEqual({ count: 3, earliestGame: "2026-12-11T18:00:00Z", latestGame: "2026-12-13T00:00:00Z" });

    const nba = await (await hotGames.GET(req("/admin/hot-games?sport=basketball&limit=1&page=2"), routeCtx)).json();
    expect(nba.hotGames.map((g: HotGame) => g.name)).toEqual(["Heat vs Knicks"]);
    expect(nba).toMatchObject({ total: 2, totalPages: 2, page: 2, limit: 1 });
    expect(nba.sports.sort()).toEqual(["basketball", "football"]);

    const search = await (await hotGames.GET(req("/admin/hot-games?search=nfl"), routeCtx)).json();
    expect(search.hotGames.map((g: HotGame) => g.name)).toEqual(["Chiefs vs Bills"]);
  });
});

describe("POST /admin/hot-games/trigger", () => {
  it("503 and no audit row without a scheduler", async () => {
    const admin = await signIn("admin");
    const res = await trigger.POST(req("/admin/hot-games/trigger", "POST"), routeCtx);
    expect(res.status).toBe(503);
    expect(await testDb.auditLog.count({ where: { adminId: admin.id } })).toBe(0);
  });

  it("409 when it is already running", async () => {
    const triggerNow = vi.fn();
    setHotGamesAdminGateway(gateway({ isRunning: async () => true, triggerNow }));
    await signIn("admin");
    const res = await trigger.POST(req("/admin/hot-games/trigger", "POST"), routeCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "Scheduler is already running" });
    expect(triggerNow).not.toHaveBeenCalled();
  });

  it("starts it without waiting and writes hot_games.trigger", async () => {
    const triggerNow = vi.fn(() => new Promise<void>(() => {})); // never finishes: the route must not wait
    setHotGamesAdminGateway(gateway({ triggerNow }));
    const admin = await signIn("admin");
    const res = await trigger.POST(req("/admin/hot-games/trigger", "POST"), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message: "Scheduler triggered" });
    expect(triggerNow).toHaveBeenCalledOnce();
    expect(await testDb.auditLog.count({ where: { adminId: admin.id, action: "hot_games.trigger" } })).toBe(1);
  });

  it("a failing run does not fail the request", async () => {
    setHotGamesAdminGateway(gateway({ triggerNow: async () => { throw new Error("boom"); } }));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await signIn("admin");
    expect((await trigger.POST(req("/admin/hot-games/trigger", "POST"), routeCtx)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 0));
    spy.mockRestore();
  });
});
