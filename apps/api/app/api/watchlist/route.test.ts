import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, newClerkId, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

// The real price lookup, unless a test makes it fail.
const latestPricesFailure = vi.fn<() => Error | null>(() => null);
vi.mock("@laneta/core/watchlist", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/watchlist")>();
  return {
    ...actual,
    getLatestPrices: (...args: Parameters<typeof actual.getLatestPrices>) => {
      const error = latestPricesFailure();
      return error ? Promise.reject(error) : actual.getLatestPrices(...args);
    },
  };
});

const { GET, POST } = await import("./route");

const HOUR = 60 * 60 * 1000;
const inHours = (h: number) => new Date(Date.now() + h * HOUR).toISOString();

const validBody = {
  eventId: "evt-1",
  eventName: "América vs Chivas",
  sportCode: "FOOT",
  selectionName: "América",
  currentOdds: 2.1,
  startTime: inHours(2),
};

function request(method: "GET" | "POST", body?: unknown, auth = "Bearer valid"): Request {
  return new Request("http://localhost/api/watchlist", {
    method,
    headers: { authorization: auth, "content-type": "application/json" },
    ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}
const signInAs = (clerkId: string) => verifyToken.mockResolvedValue({ sub: clerkId });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  latestPricesFailure.mockReset().mockReturnValue(null);
});
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("auth (both methods)", () => {
  it.each([["GET"], ["POST"]] as const)("%s: 401 without a token", async (method) => {
    const handler = method === "GET" ? GET : POST;
    const res = await handler(new Request("http://localhost/api/watchlist", { method }), routeCtx);
    expect(res.status).toBe(401);
  });

  it("404 User not found when the signed-in user has no row (laneta-server behaviour)", async () => {
    signInAs(newClerkId());
    for (const res of [await GET(request("GET"), routeCtx), await POST(request("POST", validBody), routeCtx)]) {
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ success: false, error: "User not found" });
    }
  });

  it("403 for a banned user, 401 for a soft-deleted one", async () => {
    const banned = await createTestUser({ isBanned: true });
    signInAs(banned.clerkId);
    expect((await GET(request("GET"), routeCtx)).status).toBe(403);

    const deleted = await createTestUser();
    await testDb.user.update({ where: { id: deleted.id }, data: { status: "DELETED" } });
    signInAs(deleted.clerkId);
    expect((await POST(request("POST", validBody), routeCtx)).status).toBe(401);
  });

  it("403 Onboarding incomplete for a user without a phone number", async () => {
    const user = await createTestUser({ phoneNumber: null });
    signInAs(user.clerkId);

    for (const res of [await GET(request("GET"), routeCtx), await POST(request("POST", {}), routeCtx)]) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ success: false, error: "Onboarding incomplete", missingFields: ["phone"] });
    }
  });

  it("the internal API key is not accepted (a watchlist needs a user)", async () => {
    process.env.INTERNAL_API_KEY = "internal-key";
    const res = await GET(
      new Request("http://localhost/api/watchlist", { headers: { "x-api-key": "internal-key" } }),
      routeCtx,
    );
    // withAuth only accepts the key when allowApiKey is set; without it this is a plain 401.
    expect(res.status).toBe(401);
    delete process.env.INTERNAL_API_KEY;
  });
});

describe("POST /api/watchlist", () => {
  it("201: saves the selection and returns it", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);

    const res = await POST(request("POST", { ...validBody, eventId: 991, targetOdds: 3 }), routeCtx);
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({
      success: true,
      item: {
        userId: user.id,
        eventId: "991",
        eventName: "América vs Chivas",
        sportCode: "FOOT",
        selectionName: "América",
        initialOdds: 2.1,
        targetOdds: 3,
        startTime: validBody.startTime,
      },
    });
  });

  it("400 with laneta-server's error strings", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const cases: [unknown, string][] = [
      [{ ...validBody, eventName: "" }, "Missing required fields"],
      [{ ...validBody, currentOdds: 1 }, "currentOdds must be a number greater than 1"],
      [{ ...validBody, targetOdds: 0.5 }, "targetOdds must be a number greater than 1"],
      [{ ...validBody, startTime: "soon" }, "startTime must be a valid date"],
      [{ ...validBody, startTime: inHours(-1) }, "Event has already started"],
      [{ ...validBody, selectionName: "x".repeat(501) }, "selectionName must be at most 500 characters"],
      [{ ...validBody, eventName: "   " }, "Missing required fields"],
      [{ ...validBody, eventId: 1.5 }, "eventId must be a string or a whole number"],
      [{ ...validBody, startTime: 8.64e15 }, "startTime must be a valid date"],
      ["{not json", "Request body must be JSON"],
    ];
    for (const [body, error] of cases) {
      const res = await POST(request("POST", body), routeCtx);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ success: false, error });
    }
  });

  it("400 Watchlist limit reached (max 10) for an 11th selection, but an update at the limit is fine", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    for (let i = 0; i < 10; i++) {
      expect((await POST(request("POST", { ...validBody, eventId: `evt-${i}` }), routeCtx)).status).toBe(201);
    }

    const full = await POST(request("POST", { ...validBody, eventId: "evt-new" }), routeCtx);
    expect(full.status).toBe(400);
    expect(await full.json()).toEqual({ success: false, error: "Watchlist limit reached (max 10)" });

    const update = await POST(request("POST", { ...validBody, eventId: "evt-3", targetOdds: 5 }), routeCtx);
    expect(update.status).toBe(201);
    expect((await update.json()).item.targetOdds).toBe(5);
  });
});

describe("the limit counts upcoming events only", () => {
  it("finished items don't block a new selection", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    for (let i = 0; i < 4; i++) {
      await testDb.watchlistItem.create({
        data: { userId: user.id, eventId: `done-${i}`, eventName: "Done", sportCode: "FOOT", selectionName: "Home", initialOdds: 2, startTime: inHours(-(i + 1)) },
      });
    }
    for (let i = 0; i < 10; i++) {
      expect((await POST(request("POST", { ...validBody, eventId: `evt-${i}` }), routeCtx)).status).toBe(201);
    }
    expect((await POST(request("POST", { ...validBody, eventId: "evt-new" }), routeCtx)).status).toBe(400);
  });
});

describe("GET /api/watchlist", () => {
  it("returns upcoming items and recently finished ones, and deletes expired ones", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const add = (eventId: string, startTime: string) =>
      testDb.watchlistItem.create({
        data: { userId: user.id, eventId, eventName: eventId, sportCode: "FOOT", selectionName: "Home", initialOdds: 2, startTime },
      });
    await add("later", inHours(5));
    await add("soon", inHours(1));
    await add("recent", inHours(-3));
    await add("old", inHours(-30));

    const res = await GET(request("GET"), routeCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.items.map((i: { eventId: string }) => i.eventId)).toEqual(["soon", "later"]);
    expect(body.finished.map((i: { eventId: string }) => i.eventId)).toEqual(["recent"]);

    // The cleanup runs in the background; give it a moment.
    await vi.waitFor(async () => {
      expect(await testDb.watchlistItem.count({ where: { userId: user.id, eventId: "old" } })).toBe(0);
    });
  });

  it("an empty watchlist", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    expect(await (await GET(request("GET"), routeCtx)).json()).toEqual({
      success: true,
      items: [],
      finished: [],
      limit: 10,
      alertThreshold: 0.15,
    });
  });

  it("each upcoming item carries the newest snapshot price of its selection", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    const eventId = `evt-${crypto.randomUUID()}`;
    const capturedAt = new Date();
    await testDb.watchlistItem.createMany({
      data: ["Home", "Away"].map((selectionName) => ({
        userId: user.id, eventId, eventName: "A vs B", sportCode: "FOOT", selectionName, initialOdds: 2, startTime: inHours(2),
        createdAt: inHours(-1), // followed before the snapshot below
      })),
    });
    await testDb.oddsSnapshot.create({
      data: { eventId, marketType: "MRES", capturedAt, selections: [{ name: "Home", dec_prc: "2.35" }] },
    });
    try {
      const body = await (await GET(request("GET"), routeCtx)).json();
      const byName = Object.fromEntries(body.items.map((i: { selectionName: string }) => [i.selectionName, i]));
      expect(byName.Home).toMatchObject({ initialOdds: 2, currentOdds: 2.35, snapshotAt: capturedAt.toISOString() });
      // Not in the snapshot: no price, but the snapshot time still says the job has run.
      expect(byName.Away).toMatchObject({ currentOdds: null, snapshotAt: capturedAt.toISOString() });
    } finally {
      await testDb.oddsSnapshot.deleteMany({ where: { eventId } });
    }
  });

  it("a failed price lookup still returns the list, without prices", async () => {
    const user = await createTestUser();
    signInAs(user.clerkId);
    await testDb.watchlistItem.create({
      data: {
        userId: user.id, eventId: `evt-${crypto.randomUUID()}`, eventName: "A vs B", sportCode: "FOOT",
        selectionName: "Home", initialOdds: 2, startTime: inHours(2),
      },
    });
    latestPricesFailure.mockReturnValue(new Error("bad snapshot"));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const res = await GET(request("GET"), routeCtx);
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.items).toHaveLength(1);
      expect(body.items[0]).toMatchObject({ selectionName: "Home", currentOdds: null, snapshotAt: null });
    } finally {
      errorLog.mockRestore();
    }
  });
});
