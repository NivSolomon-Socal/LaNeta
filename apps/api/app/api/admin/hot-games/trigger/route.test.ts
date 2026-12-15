import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setHotGameAlertTrigger } from "@/lib/hot-game-alert-trigger";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { POST } = await import("./route");

const API_KEY = "test-internal-key-0123456789";
const request = (headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/admin/hot-games/trigger", { method: "POST", headers: { "x-real-ip": "203.0.113.7", ...headers } });
const signInAs = async (role: "user" | "admin" | "superadmin") => {
  const user = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return { user, headers: { authorization: "Bearer valid" } };
};
const auditRows = (action = "hot_games.trigger") => testDb.auditLog.findMany({ where: { action }, orderBy: { createdAt: "desc" } });

beforeEach(async () => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = API_KEY;
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
  await testDb.auditLog.deleteMany({ where: { action: "hot_games.trigger" } });
});
afterEach(async () => {
  setHotGameAlertTrigger(undefined);
  setRateLimiter(undefined);
  await cleanupTestUsers();
  await testDb.auditLog.deleteMany({ where: { action: "hot_games.trigger" } });
});
afterAll(() => testDb.$disconnect());

describe("POST /api/admin/hot-games/trigger", () => {
  it("401 without a token and 403 for a plain user; nothing is triggered", async () => {
    const run = vi.fn(async () => "started" as const);
    setHotGameAlertTrigger({ run });
    expect((await POST(request(), routeCtx)).status).toBe(401);
    expect((await POST(request((await signInAs("user")).headers), routeCtx)).status).toBe(403);
    expect(run).not.toHaveBeenCalled();
    expect(await auditRows()).toEqual([]);
  });

  it("503 when no worker can take the run, and no audit entry", async () => {
    setHotGameAlertTrigger({ run: async () => "unavailable" });
    const { headers } = await signInAs("admin");
    const res = await POST(request(headers), routeCtx);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: "The worker is not available to run the scheduler" });
    expect(await auditRows()).toEqual([]);
  });

  it("the default trigger asks the worker over Redis: without REDIS_URL there is none, so 503", async () => {
    vi.stubEnv("REDIS_URL", "");
    try {
      const { headers } = await signInAs("admin");
      expect((await POST(request(headers), routeCtx)).status).toBe(503);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("starts a run, answers at once, and writes the audit entry with the admin and their IP", async () => {
    const run = vi.fn(async () => "started" as const);
    setHotGameAlertTrigger({ run });
    const { user, headers } = await signInAs("admin");
    const res = await POST(request(headers), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, message: "Scheduler triggered" });
    expect(run).toHaveBeenCalledTimes(1);
    await vi.waitFor(async () => expect(await auditRows()).toHaveLength(1));
    expect((await auditRows())[0]).toMatchObject({ adminId: user.id, action: "hot_games.trigger", targetType: "hot_games", ipAddress: "203.0.113.7" });
  });

  it("409 while a run is going, and no audit entry", async () => {
    setHotGameAlertTrigger({ run: async () => "already_running" });
    const { headers } = await signInAs("superadmin");
    const res = await POST(request(headers), routeCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "Scheduler is already running" });
    expect(await auditRows()).toEqual([]);
  });

  it("500 when the trigger throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setHotGameAlertTrigger({ run: async () => Promise.reject(new Error("Redis is unreachable")) });
    const { headers } = await signInAs("admin");
    const res = await POST(request(headers), routeCtx);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ success: false, error: "Failed to trigger scheduler" });
  });

  it("the internal API key works and the audit entry has no admin", async () => {
    setHotGameAlertTrigger({ run: async () => "started" });
    const res = await POST(request({ "x-api-key": API_KEY }), routeCtx);
    expect(res.status).toBe(200);
    await vi.waitFor(async () => expect(await auditRows()).toHaveLength(1));
    expect((await auditRows())[0]?.adminId).toBeNull();
  });

  it("a failing audit write doesn't fail the request", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    setHotGameAlertTrigger({ run: async () => "started" });
    const { headers } = await signInAs("admin");
    const spy = vi.spyOn((await import("@laneta/db")).prisma.auditLog, "create").mockRejectedValue(new Error("db down"));
    expect((await POST(request(headers), routeCtx)).status).toBe(200);
    await vi.waitFor(() => expect(spy).toHaveBeenCalled());
  });

  it("is limited to 10 requests a minute per IP (laneta-server's sensitive limit)", async () => {
    setHotGameAlertTrigger({ run: async () => "started" });
    const { headers } = await signInAs("admin");
    for (let i = 0; i < 10; i += 1) expect((await POST(request(headers), routeCtx)).status).toBe(200);
    const blocked = await POST(request(headers), routeCtx);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).toBeTruthy();
  });
});
