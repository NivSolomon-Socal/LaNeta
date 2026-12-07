import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { POST } = await import("./route");

const toggleRequest = () =>
  new Request("http://localhost/api/user/alerts/toggle", { method: "POST", headers: { authorization: "Bearer valid" } });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("POST /api/user/alerts/toggle", () => {
  it("401 without a token", async () => {
    expect((await POST(new Request("http://localhost/api/user/alerts/toggle", { method: "POST" }), routeCtx)).status).toBe(401);
  });

  it("404 when the user has no row yet", async () => {
    verifyToken.mockResolvedValue({ sub: newClerkId() });
    const res = await POST(toggleRequest(), routeCtx);
    expect(res.status).toBe(404);
  });

  it("turns alerts off, then on again", async () => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    expect(await (await POST(toggleRequest(), routeCtx)).json()).toEqual({
      success: true,
      alerts: false,
      message: "Alerts disabled",
    });
    expect(await (await POST(toggleRequest(), routeCtx)).json()).toEqual({
      success: true,
      alerts: true,
      message: "Alerts enabled",
    });
  });

  it("counts every one of several simultaneous taps", async () => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    const responses = await Promise.all(Array.from({ length: 6 }, () => POST(toggleRequest(), routeCtx)));
    expect(responses.every((r) => r.status === 200)).toBe(true);
    const prefs = await testDb.userPreferences.findUniqueOrThrow({ where: { userId: user.id } });
    expect(prefs.alerts).toBe(true); // 6 flips from on
  });
});
