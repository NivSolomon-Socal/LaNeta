import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const { PATCH, DELETE } = await import("./route");

// Next.js hands route handlers path segments already decoded once.
const ctx = (eventId: string, selectionName: string) => ({ params: Promise.resolve({ eventId, selectionName }) });

function request(method: "PATCH" | "DELETE", body?: unknown, auth = "Bearer valid"): Request {
  return new Request("http://localhost/api/watchlist/x/y", {
    method,
    headers: { authorization: auth, "content-type": "application/json" },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

async function watch(userId: string, eventId: string, selectionName: string, targetOdds: number | null = null) {
  return testDb.watchlistItem.create({
    data: {
      userId,
      eventId,
      eventName: "Match",
      sportCode: "FOOT",
      selectionName,
      initialOdds: 2,
      targetOdds,
      startTime: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("auth", () => {
  it("401 without a token, 404 when the user has no row, 403 when banned", async () => {
    const noToken = new Request("http://localhost/api/watchlist/x/y", { method: "DELETE" });
    expect((await DELETE(noToken, ctx("x", "y"))).status).toBe(401);

    signInAs(newClerkId());
    const missing = await PATCH(request("PATCH", { targetOdds: 2 }), ctx("x", "y"));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ success: false, error: "User not found" });

    const banned = await createTestUser({ isBanned: true });
    signInAs(banned.clerkId);
    expect((await DELETE(request("DELETE"), ctx("x", "y"))).status).toBe(403);
  });
});

describe("PATCH /api/watchlist/:eventId/:selectionName", () => {
  it("sets and clears target odds", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const item = await watch(user.id, "evt-1", "Over 2.5");

    const set = await PATCH(request("PATCH", { targetOdds: 3.2 }), ctx("evt-1", "Over 2.5"));
    expect(set.status).toBe(200);
    expect(await set.json()).toEqual({ success: true, updated: 1 });
    expect((await testDb.watchlistItem.findUniqueOrThrow({ where: { id: item.id } })).targetOdds).toBe(3.2);

    const cleared = await PATCH(request("PATCH", { targetOdds: null }), ctx("evt-1", "Over 2.5"));
    expect(await cleared.json()).toEqual({ success: true, updated: 1 });
    expect((await testDb.watchlistItem.findUniqueOrThrow({ where: { id: item.id } })).targetOdds).toBeNull();
  });

  it("200 updated: 0 when the selection isn't watched (laneta-server behaviour)", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const res = await PATCH(request("PATCH", { targetOdds: 2 }), ctx("evt-1", "Nope"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updated: 0 });
  });

  it("400 for invalid target odds or a non-JSON body", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    for (const body of [{}, { targetOdds: 1 }, { targetOdds: "3" }]) {
      const res = await PATCH(request("PATCH", body), ctx("evt-1", "Home"));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        success: false,
        error: "targetOdds must be a number greater than 1 or null",
      });
    }
    const notJson = await PATCH(request("PATCH", "{oops"), ctx("evt-1", "Home"));
    expect(await notJson.json()).toEqual({ success: false, error: "Request body must be JSON" });
  });

  it("doesn't touch another user's item", async () => {
    const [owner, other] = [await createTestUser(), await createTestUser()];
    const item = await watch(owner.id, "evt-1", "Home", 4);
    signInAs(other.clerkId);

    expect(await (await PATCH(request("PATCH", { targetOdds: 9 }), ctx("evt-1", "Home"))).json()).toEqual({
      success: true,
      updated: 0,
    });
    expect((await testDb.watchlistItem.findUniqueOrThrow({ where: { id: item.id } })).targetOdds).toBe(4);
  });
});

describe("DELETE /api/watchlist/:eventId/:selectionName", () => {
  it("removes the selection; a name with spaces and % is matched as-is (decoded once)", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    await watch(user.id, "evt-1", "Más de 50% posesión");
    await watch(user.id, "evt-1", "Home");

    const res = await DELETE(request("DELETE"), ctx("evt-1", "Más de 50% posesión"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    const left = await testDb.watchlistItem.findMany({ where: { userId: user.id } });
    expect(left.map((i) => i.selectionName)).toEqual(["Home"]);
  });

  it("200 also when the selection isn't watched; other users' items stay", async () => {
    const [owner, other] = [await createTestUser(), await createTestUser()];
    await watch(owner.id, "evt-1", "Home");
    signInAs(other.clerkId);

    const res = await DELETE(request("DELETE"), ctx("evt-1", "Home"));
    expect(await res.json()).toEqual({ success: true });
    expect(await testDb.watchlistItem.count({ where: { userId: owner.id } })).toBe(1);
  });
});
