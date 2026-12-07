import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { GET } = await import("./route");

const subscriptionRequest = () =>
  new Request("http://localhost/api/user/subscription", { headers: { authorization: "Bearer valid" } });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("GET /api/user/subscription", () => {
  it("401 without a token", async () => {
    expect((await GET(new Request("http://localhost/api/user/subscription"), routeCtx)).status).toBe(401);
  });

  it("404 when the user has no row yet", async () => {
    verifyToken.mockResolvedValue({ sub: newClerkId() });
    expect((await GET(subscriptionRequest(), routeCtx)).status).toBe(404);
  });

  it("returns null for a user without a plan", async () => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });
    expect(await (await GET(subscriptionRequest(), routeCtx)).json()).toEqual({ success: true, subscription: null });
  });

  it("returns the user's plan", async () => {
    const user = await createTestUser();
    const premium = await testDb.subscription.findUniqueOrThrow({ where: { type: "premium" } });
    await testDb.user.update({ where: { id: user.id }, data: { subscriptionId: premium.id } });
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    expect(await (await GET(subscriptionRequest(), routeCtx)).json()).toEqual({
      success: true,
      subscription: { name: premium.name, type: "premium" },
    });
  });
});
