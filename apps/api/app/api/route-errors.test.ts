import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, testDb } from "@/test/helpers";

// Real routes, with core made to fail: the auth wrappers must answer the generic JSON 500.

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const findAuthUser = vi.fn();
vi.mock("@laneta/core/users", async (importOriginal) => {
  const real = await importOriginal<typeof import("@laneta/core/users")>();
  findAuthUser.mockImplementation(real.findAuthUserByClerkId);
  return { ...real, findAuthUserByClerkId: (...args: Parameters<typeof real.findAuthUserByClerkId>) => findAuthUser(...args) };
});

const getAdminStats = vi.fn();
vi.mock("@laneta/core/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@laneta/core/admin")>()),
  getAdminStats: (...args: unknown[]) => getAdminStats(...args),
}));

vi.mock("@sentry/nextjs", () => ({
  withScope: (callback: (scope: { setTag: () => void; setUser: () => void }) => void) =>
    callback({ setTag: () => {}, setUser: () => {} }),
}));

const { setErrorReporter } = await import("@laneta/core/errors");
const stats = await import("./admin/stats/route");
const watchlist = await import("./watchlist/route");

const GENERIC = { success: false, error: "Internal server error" };
const reporter = vi.fn();
const ctx = { params: Promise.resolve({}) };
const req = (path: string) =>
  new Request(`http://localhost/api${path}`, { headers: { authorization: "Bearer valid" } });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  setErrorReporter(reporter);
});
afterEach(async () => {
  setErrorReporter(null);
  reporter.mockReset();
  getAdminStats.mockReset();
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("routes behind the auth wrappers", () => {
  it("an admin route and a user route answer the generic JSON 500 when core throws while loading the user", async () => {
    verifyToken.mockResolvedValue({ sub: "user_x" });
    const down = new Error("connection refused at 10.0.0.5");
    findAuthUser.mockRejectedValueOnce(down).mockRejectedValueOnce(down);

    for (const [route, where] of [
      [stats.GET, "/api/admin/stats"],
      [watchlist.GET, "/api/watchlist"],
    ] as const) {
      const res = await route(req(where.slice("/api".length)), ctx);
      expect(res.status).toBe(500);
      expect(res.headers.get("content-type")).toContain("application/json");
      expect(await res.json()).toEqual(GENERIC);
      expect(reporter).toHaveBeenLastCalledWith(down, { where });
    }
    expect(reporter).toHaveBeenCalledTimes(2);
  });

  it("a route that catches its own error keeps its own 500, and the wrapper reports nothing", async () => {
    const admin = await createTestUser({ role: "admin" });
    verifyToken.mockResolvedValue({ sub: admin.clerkId });
    getAdminStats.mockRejectedValue(new Error("stats query failed"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await stats.GET(req("/admin/stats"), ctx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Failed to get stats" });
    expect(reporter).not.toHaveBeenCalled();
    logged.mockRestore();
  });
});
