import { createSportsRegistry, SportsError, type SportsProvider } from "@laneta/sports";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSportsRegistry } from "@/lib/sports";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { GET } = await import("./route");

const API_KEY = "test-internal-key-0123456789";
const hotGames = [
  { id: "1", name: "América vs Chivas", league: "Liga MX", sport: "football", start_time: "2026-12-14T20:00:00Z", excitement_score: 70 },
  { id: "2", name: "Lakers @ Celtics", league: "NBA", sport: "basketball", start_time: "2026-12-15T00:00:00Z", excitement_score: 91 },
];
const BODY = { success: true, vendor: "vendor-a", events: [], hotGames, _accumulation: { message: "2 games" } };

let topEvents: ReturnType<typeof vi.fn>;
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = API_KEY;
  verifyToken.mockReset();
  topEvents = vi.fn(async () => structuredClone(BODY));
  const provider = { topEvents, eventMarkets: vi.fn() } as unknown as SportsProvider;
  setSportsRegistry(createSportsRegistry({ vendors: ["vendor-a", "vendor-b"], providerFor: () => provider }));
});
afterEach(async () => {
  setSportsRegistry(undefined);
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

const request = (query = "", headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/admin/hot-games${query}`, { headers });
const signInAs = async (role: "user" | "admin" | "superadmin") => {
  const user = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return { authorization: "Bearer valid" };
};

describe("GET /api/admin/hot-games", () => {
  it("401 without a token, 403 for a plain user, and the sports service is never called", async () => {
    expect((await GET(request(), routeCtx)).status).toBe(401);
    expect((await GET(request("", await signInAs("user")), routeCtx)).status).toBe(403);
    expect(topEvents).not.toHaveBeenCalled();
  });

  it("an admin and a superadmin get the list; the service is asked for 7 days without odds", async () => {
    for (const role of ["admin", "superadmin"] as const) {
      const res = await GET(request("", await signInAs(role)), routeCtx);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.hotGames.map((g: { id: string }) => g.id)).toEqual(["2", "1"]);
      expect(json).toMatchObject({ total: 2, page: 1, limit: 20, totalPages: 1, sports: ["football", "basketball"], scheduler: { accumulation: { message: "2 games" } } });
      // The worker's hot-game-alerts status, in laneta-server's getStatus() shape; no worker in tests.
      expect(json.scheduler).toMatchObject({ isActive: false, isRunning: false, lastExecution: null, schedule: "Worker status not available" });
      expect(json.metadata).toEqual({ count: 2, earliestGame: "2026-12-14T20:00:00Z", latestGame: "2026-12-15T00:00:00Z" });
    }
    expect(topEvents).toHaveBeenCalledWith({ days: "7", odds: "false" });
  });

  it("the internal API key is accepted, as in laneta-server", async () => {
    const res = await GET(request("", { "x-api-key": API_KEY }), routeCtx);
    expect(res.status).toBe(200);
  });

  it("applies search, sport and paging from the query", async () => {
    const headers = await signInAs("admin");
    expect((await (await GET(request("?search=lakers", headers), routeCtx)).json()).hotGames.map((g: { id: string }) => g.id)).toEqual(["2"]);
    expect((await (await GET(request("?sport=football", headers), routeCtx)).json()).total).toBe(1);
    const paged = await (await GET(request("?limit=1&page=2", headers), routeCtx)).json();
    expect(paged).toMatchObject({ page: 2, limit: 1, totalPages: 2 });
    expect(paged.hotGames.map((g: { id: string }) => g.id)).toEqual(["1"]);
  });

  it("an unknown ?vendor= is a 400 and a sports service error keeps its mapped status", async () => {
    const headers = await signInAs("admin");
    expect((await GET(request("?vendor=nope", headers), routeCtx)).status).toBe(400);
    topEvents.mockRejectedValueOnce(new SportsError(503, "Sports service unavailable"));
    const res = await GET(request("", headers), routeCtx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: "Sports service unavailable" });
  });
});
