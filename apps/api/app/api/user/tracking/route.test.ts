import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

// Delegates to the real function unless a test makes it fail.
let pendingFailures = 0;
vi.mock("@laneta/core/rewards", async (importOriginal) => {
  const original = await importOriginal<typeof import("@laneta/core/rewards")>();
  return {
    ...original,
    creditPendingGeniusConversions: (...args: Parameters<typeof original.creditPendingGeniusConversions>) => {
      if (pendingFailures > 0) {
        pendingFailures--;
        return Promise.reject(new Error("database is busy"));
      }
      return original.creditPendingGeniusConversions(...args);
    },
  };
});

const { PATCH } = await import("./route");

function trackingRequest(body: unknown, raw = false): Request {
  return new Request("http://localhost/api/user/tracking", {
    method: "PATCH",
    headers: { authorization: "Bearer valid", "content-type": "application/json" },
    body: raw ? (body as string) : JSON.stringify(body),
  });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  pendingFailures = 0;
});
afterEach(async () => {
  await cleanupTestUsers();
  await testDb.geniusPendingConversion.deleteMany({ where: { clickId: { startsWith: "click_" } } });
});
afterAll(() => testDb.$disconnect());

describe("PATCH /api/user/tracking", () => {
  it("401 without a token", async () => {
    const res = await PATCH(new Request("http://localhost/api/user/tracking", { method: "PATCH" }), routeCtx);
    expect(res.status).toBe(401);
  });

  it("401 Not authenticated when the user has no row (like laneta-server)", async () => {
    verifyToken.mockResolvedValue({ sub: newClerkId() });
    const res = await PATCH(trackingRequest({ clickId: "c1" }), routeCtx);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ success: false, error: "Not authenticated" });
  });

  it("saves clickId, network and area", async () => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    const res = await PATCH(trackingRequest({ clickId: "c1", network: "n1", area: "a1" }), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({
      clickId: "c1",
      network: "n1",
      referredBy: "a1",
    });
  });

  it("fills clickId and network stored as empty strings (they count as not set)", async () => {
    const user = await createTestUser();
    await testDb.user.update({ where: { id: user.id }, data: { clickId: "", network: "" } });
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    const res = await PATCH(trackingRequest({ clickId: "abc", network: "n1" }), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });

    const row = await testDb.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ clickId: "abc", network: "n1" });
  });

  it("answers 'Tracking already set' and changes nothing once both are set", async () => {
    const user = await createTestUser();
    await testDb.user.update({ where: { id: user.id }, data: { clickId: "old", network: "old" } });
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    const res = await PATCH(trackingRequest({ clickId: "new", network: "new" }), routeCtx);
    expect(await res.json()).toEqual({ success: true, message: "Tracking already set" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).clickId).toBe("old");
  });

  it.each([
    [{ area: "a1" }, "clickId or network required"],
    [{ clickId: 42 }, "clickId must be a string"],
  ])("400 for %j", async (body, error) => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });

    const res = await PATCH(trackingRequest(body), routeCtx);
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe(error);
  });

  it("400 when the body isn't JSON", async () => {
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });
    expect((await PATCH(trackingRequest("nope", true), routeCtx)).status).toBe(400);
  });

  it("credits a Genius postback that arrived before the click id was saved, once", async () => {
    const { creditGeniusConversion } = await import("@laneta/core/rewards");
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });
    const clickId = `click_${newClerkId()}`;
    await creditGeniusConversion(clickId, "caliente_signup", testDb);

    const res = await PATCH(trackingRequest({ clickId, network: "n1" }), routeCtx);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("3");

    await PATCH(trackingRequest({ clickId, network: "n1" }), routeCtx); // "Tracking already set"
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });

  it("retries a failed replay of pending postbacks within the request", async () => {
    const { creditGeniusConversion } = await import("@laneta/core/rewards");
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });
    const clickId = `click_${newClerkId()}`;
    await creditGeniusConversion(clickId, "caliente_fd", testDb);

    pendingFailures = 2; // the third attempt works
    const res = await PATCH(trackingRequest({ clickId, network: "n1" }), routeCtx);
    expect(res.status).toBe(200);
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("5");
  });

  it("500 when the replay keeps failing; the client's retry credits the pending postback", async () => {
    const { creditGeniusConversion } = await import("@laneta/core/rewards");
    const user = await createTestUser();
    verifyToken.mockResolvedValue({ sub: user.clerkId });
    const clickId = `click_${newClerkId()}`;
    await creditGeniusConversion(clickId, "caliente_signup", testDb);

    pendingFailures = 3;
    const failed = await PATCH(trackingRequest({ clickId, network: "n1" }), routeCtx);
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ success: false, error: "Failed to credit pending conversions" });
    // The tracking itself was saved, and the postback is still pending.
    expect(await testDb.user.findUniqueOrThrow({ where: { id: user.id } })).toMatchObject({ clickId, network: "n1" });
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);

    const retry = await PATCH(trackingRequest({ clickId, network: "n1" }), routeCtx);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ success: true, message: "Tracking already set" });
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("3");
  });
});
