import { MemoryRateLimiter } from "@laneta/redis";
import { createSportsRegistry, SportsError, type SportsProvider } from "@laneta/sports";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { setSportsRegistry } from "@/lib/sports";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { POST } = await import("./route");

const API_KEY = "test-internal-key-0123456789";
const BODY = { success: true, message: "Accumulation run completed", hotGamesCount: 2 };
const request = (path = "", headers: Record<string, string> = {}) =>
  new Request(`http://localhost/api/top-events/populate${path}`, { method: "POST", headers: { "x-real-ip": "203.0.113.8", ...headers } });
const signInAs = async (role: "user" | "admin" | "superadmin") => {
  const user = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return { authorization: "Bearer valid" };
};

// vendor-a can run the accumulation; vendor-b can't.
let populate: ReturnType<typeof vi.fn>;
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = API_KEY;
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
  populate = vi.fn(async () => structuredClone(BODY));
  const providers: Record<string, unknown> = {
    "vendor-a": { topEvents: vi.fn(), eventMarkets: vi.fn(), populate },
    "vendor-b": { topEvents: vi.fn(), eventMarkets: vi.fn() },
  };
  setSportsRegistry(createSportsRegistry({ vendors: ["vendor-a", "vendor-b"], providerFor: (v) => providers[v] as SportsProvider }));
});
afterEach(async () => {
  setSportsRegistry(undefined);
  setRateLimiter(undefined);
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("POST /api/top-events/populate", () => {
  it("401 without a token and 403 for a plain user; nothing runs", async () => {
    expect((await POST(request(), routeCtx)).status).toBe(401);
    expect((await POST(request("", await signInAs("user")), routeCtx)).status).toBe(403);
    expect(populate).not.toHaveBeenCalled();
  });

  it("runs the accumulation for an admin and answers with the provider's body", async () => {
    const res = await POST(request("", await signInAs("admin")), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(BODY);
    expect(populate).toHaveBeenCalledTimes(1);
  });

  it("the internal API key works too", async () => {
    expect((await POST(request("", { "x-api-key": API_KEY }), routeCtx)).status).toBe(200);
  });

  it("?vendor= picks the provider; one that can't populate answers 501", async () => {
    const res = await POST(request("?vendor=vendor-b", { "x-api-key": API_KEY }), routeCtx);
    expect(res.status).toBe(501);
    expect(await res.json()).toEqual({ success: false, error: "This endpoint is not available for this vendor" });
    expect((await POST(request("?vendor=nope", { "x-api-key": API_KEY }), routeCtx)).status).toBe(400);
  });

  it("provider errors keep their status: 409 while a run is going, with our own message", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    populate.mockRejectedValue(new SportsError(409, "Accumulation is already running"));
    const res = await POST(request("", { "x-api-key": API_KEY }), routeCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "Accumulation is already running" });
  });

  it("10 requests a minute (the sensitive limit)", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) statuses.push((await POST(request("", { "x-api-key": API_KEY }), routeCtx)).status);
    expect(statuses.slice(0, 10).every((s) => s === 200)).toBe(true);
    expect(statuses[10]).toBe(429);
  });
});
