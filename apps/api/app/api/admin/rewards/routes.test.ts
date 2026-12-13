import { randomInt } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const tasks = await import("./tasks/route");
const task = await import("./tasks/[id]/route");
const stations = await import("./stations/route");
const station = await import("./stations/[id]/route");
const claims = await import("./claims/route");
const socialClaims = await import("./social-claims/route");
const socialClaim = await import("./social-claims/[id]/route");
const posts = await import("./post-submissions/route");
const post = await import("./post-submissions/[id]/route");
const bonus = await import("./bonus/route");
const stats = await import("./stats/route");
const users = await import("./users/route");

const AUTH = { authorization: "Bearer valid" };
const url = (path: string) => `http://localhost/api/admin/rewards${path}`;
const get = (path: string) => new Request(url(path), { headers: AUTH });
const send = (method: string, path: string, body?: unknown) =>
  new Request(url(path), { method, headers: { ...AUTH, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

async function signedIn(role: "user" | "admin" | "superadmin" = "admin") {
  const user = await createTestUser({ role });
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return user;
}

const createdStations: string[] = [];
beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
});
afterEach(async () => {
  await testDb.auditLog.deleteMany({ where: { action: { startsWith: "rewards." } } });
  await testDb.userStation.deleteMany({ where: { stationId: { in: createdStations } } });
  await testDb.rewardStation.deleteMany({ where: { id: { in: createdStations.splice(0) } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

describe("access", () => {
  it("401 without a token, 403 for a player; admins and superadmins get in", async () => {
    expect((await tasks.GET(new Request(url("/tasks")), routeCtx)).status).toBe(401);
    await signedIn("user");
    const forbidden = await stats.GET(get("/stats"), routeCtx);
    expect(forbidden.status).toBe(403);
    expect(await forbidden.json()).toEqual({ success: false, error: "Forbidden - insufficient role" });
    await signedIn("superadmin");
    expect((await stats.GET(get("/stats"), routeCtx)).status).toBe(200);
  });

  it("the internal API key isn't accepted (laneta-server answered 401 there too)", async () => {
    process.env.INTERNAL_API_KEY = "internal-key";
    const res = await tasks.GET(new Request(url("/tasks"), { headers: { "x-api-key": "internal-key" } }), routeCtx);
    expect(res.status).toBe(401);
    delete process.env.INTERNAL_API_KEY;
  });
});

describe("tasks", () => {
  it("GET lists tasks; PATCH validates, 404s and updates", async () => {
    await signedIn();
    const list = await (await tasks.GET(get("/tasks"), routeCtx)).json();
    const feedback = list.data.find((t: { type: string }) => t.type === "feedback");
    expect(feedback).toMatchObject({ points: 0.1, _count: { transactions: expect.any(Number) } });

    const bad = await task.PATCH(send("PATCH", `/tasks/${feedback.id}`, { points: "lots" }), withId(feedback.id));
    expect(bad.status).toBe(400);
    expect((await task.PATCH(send("PATCH", "/tasks/x", { sortOrder: 1 }), withId("00000000-0000-0000-0000-000000000000"))).status).toBe(404);
    // Same value, so the shared seeded task doesn't change for other tests.
    const ok = await task.PATCH(send("PATCH", `/tasks/${feedback.id}`, { description: feedback.description }), withId(feedback.id));
    expect(await ok.json()).toMatchObject({ success: true, data: { id: feedback.id, points: 0.1 } });
  });
});

describe("stations", () => {
  it("POST 201, duplicate 409, PATCH, DELETE with and without claims", async () => {
    const admin = await signedIn();
    const pointsRequired = 500_000 + randomInt(400_000);
    expect((await stations.POST(send("POST", "/stations", { pointsRequired }), routeCtx)).status).toBe(400);

    const created = await stations.POST(send("POST", "/stations", { name: "Gold", pointsRequired, prizeName: "Prize" }), routeCtx);
    expect(created.status).toBe(201);
    const { data } = await created.json();
    createdStations.push(data.id);
    expect(data).toMatchObject({ name: "Gold", pointsRequired, prizeName: "Prize" });

    const dup = await stations.POST(send("POST", "/stations", { name: "Dup", pointsRequired }), routeCtx);
    expect(dup.status).toBe(409);

    const listed = (await (await stations.GET(get("/stations"), routeCtx)).json()).data.find((s: { id: string }) => s.id === data.id);
    expect(listed.stats).toEqual({ totalUnlocked: 0, available: 0, claimed: 0, fulfilled: 0 });

    const patched = await station.PATCH(send("PATCH", `/stations/${data.id}`, { isActive: false }), withId(data.id));
    expect((await patched.json()).data.isActive).toBe(false);

    await testDb.userStation.create({ data: { userId: admin.id, stationId: data.id, status: "fulfilled", claimedAt: new Date() } });
    const refused = await station.DELETE(send("DELETE", `/stations/${data.id}`), withId(data.id));
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ success: false, error: "Cannot delete station with 1 existing claims" });

    await testDb.userStation.deleteMany({ where: { stationId: data.id } });
    expect(await (await station.DELETE(send("DELETE", `/stations/${data.id}`), withId(data.id))).json()).toEqual({ success: true });
    expect((await station.DELETE(send("DELETE", `/stations/${data.id}`), withId(data.id))).status).toBe(404);
  });
});

describe("claims list", () => {
  it("defaults to claimed and pages", async () => {
    const admin = await signedIn();
    const s = await testDb.rewardStation.create({ data: { name: "T", description: "", prizeName: "", pointsRequired: 500_000 + randomInt(400_000) } });
    createdStations.push(s.id);
    await testDb.userStation.create({ data: { userId: admin.id, stationId: s.id, status: "claimed", claimedAt: new Date() } });
    const body = await (await claims.GET(get(`/claims?stationId=${s.id}`), routeCtx)).json();
    expect(body.data).toMatchObject({ total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(body.data.claims[0]).toMatchObject({ status: "claimed", user: { id: admin.id }, station: { id: s.id }, tremendousOrder: null });
  });
});

describe("social claims and post submissions", () => {
  it("social: list pending, verify awards points, bad status 400, unknown id 404", async () => {
    await signedIn();
    const player = await createTestUser();
    const claim = await testDb.socialFollowClaim.create({ data: { userId: player.id, platform: "youtube", username: "@fan" } });

    const list = await (await socialClaims.GET(get("/social-claims?limit=200"), routeCtx)).json();
    expect(list.data.claims.some((c: { id: string }) => c.id === claim.id)).toBe(true);

    expect((await socialClaim.PATCH(send("PATCH", `/social-claims/${claim.id}`, { status: "maybe" }), withId(claim.id))).status).toBe(400);
    const ok = await socialClaim.PATCH(send("PATCH", `/social-claims/${claim.id}`, { status: "verified" }), withId(claim.id));
    expect(await ok.json()).toMatchObject({ success: true, data: { status: "verified", user: { id: player.id } } });
    expect(await testDb.pointTransaction.count({ where: { userId: player.id } })).toBe(1);
    const missing = "00000000-0000-0000-0000-000000000000";
    expect((await socialClaim.PATCH(send("PATCH", "/social-claims/x", { status: "verified" }), withId(missing))).status).toBe(404);
  });

  it("posts: approve once, then 409 Submission already approved", async () => {
    await signedIn();
    const player = await createTestUser();
    const sub = await testDb.userPostSubmission.create({ data: { userId: player.id, instagramUrl: "https://instagram.com/p/1" } });

    const list = await (await posts.GET(get("/post-submissions?status=pending&limit=200"), routeCtx)).json();
    expect(list.data.submissions.some((s: { id: string }) => s.id === sub.id)).toBe(true);

    const ok = await post.PATCH(send("PATCH", `/post-submissions/${sub.id}`, { status: "approved", adminNotes: "great" }), withId(sub.id));
    expect(await ok.json()).toMatchObject({ success: true, data: { status: "approved", adminNotes: "great" } });
    const again = await post.PATCH(send("PATCH", `/post-submissions/${sub.id}`, { status: "rejected" }), withId(sub.id));
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ success: false, error: "Submission already approved" });
    expect((await testDb.userPoints.findUniqueOrThrow({ where: { userId: player.id } })).totalPoints.toString()).toBe("50");
  });
});

describe("bonus, stats, users", () => {
  it("bonus: 400, 404, then numbers in the answer", async () => {
    await signedIn();
    const player = await createTestUser();
    expect(await (await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 0, description: "x" }), routeCtx)).json()).toEqual({
      success: false,
      error: "userId and positive points are required",
    });
    expect((await bonus.POST(send("POST", "/bonus", { userId: "00000000-0000-0000-0000-000000000000", points: 5, description: "x" }), routeCtx)).status).toBe(404);
    const ok = await (await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 12.5, description: "Outage" }), routeCtx)).json();
    expect(ok).toMatchObject({ success: true, data: { totalPoints: 12.5, transaction: { type: "bonus", points: 12.5, description: "Outage" } } });
  });

  it("bonus: the reason is required and one bonus is at most 10,000 points", async () => {
    await signedIn();
    const player = await createTestUser();
    const noReason = await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 5 }), routeCtx);
    expect(noReason.status).toBe(400);
    expect(await noReason.json()).toEqual({ success: false, error: "description is required" });
    const tooMuch = await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 10_001, description: "x" }), routeCtx);
    expect(tooMuch.status).toBe(400);
    expect(await tooMuch.json()).toEqual({ success: false, error: "points must be at most 10000 per bonus" });
    expect(await testDb.pointTransaction.count({ where: { userId: player.id } })).toBe(0);
  });

  it("bonus with an Idempotency-Key: a repeat answers 200 with the first one and adds nothing; other values with the key are 409", async () => {
    await signedIn();
    const player = await createTestUser();
    const withKey = (body: object, key = "gift-1") => {
      const req = send("POST", "/bonus", body);
      req.headers.set("idempotency-key", key);
      return req;
    };
    const body = { userId: player.id, points: 20, description: "Contest" };

    const first = await bonus.POST(withKey(body), routeCtx);
    expect(first.status).toBe(200);
    expect(first.headers.get("idempotent-replayed")).toBeNull();
    const firstJson = await first.json();

    const again = await bonus.POST(withKey(body), routeCtx);
    expect(again.status).toBe(200);
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(await again.json()).toMatchObject({ success: true, data: { transaction: { id: firstJson.data.transaction.id }, totalPoints: 20 } });

    const conflict = await bonus.POST(withKey({ ...body, points: 21 }), routeCtx);
    expect(conflict.status).toBe(409);
    expect(await conflict.json()).toEqual({ success: false, error: "Idempotency key was already used with different points or description" });
    expect((await bonus.POST(withKey(body, "bad key!"), routeCtx)).status).toBe(400);
    expect(await testDb.pointTransaction.count({ where: { userId: player.id } })).toBe(1);
  });

  it("an admin write leaves an AuditLog row with the admin and the request IP", async () => {
    const admin = await signedIn();
    const player = await createTestUser();
    const req = send("POST", "/bonus", { userId: player.id, points: 4, description: "Audit me" });
    req.headers.set("x-real-ip", "203.0.113.9");
    expect((await bonus.POST(req, routeCtx)).status).toBe(200);

    const rows = await testDb.auditLog.findMany({ where: { adminId: admin.id } });
    expect(rows).toEqual([
      expect.objectContaining({ action: "rewards.bonus", targetId: player.id, targetType: "User", ipAddress: "203.0.113.9", details: { points: 4, description: "Audit me" } }),
    ]);
    await testDb.auditLog.deleteMany({ where: { adminId: admin.id } });
  });

  it("stats and users answer with numeric points", async () => {
    await signedIn();
    const player = await createTestUser();
    await testDb.userPoints.create({ data: { userId: player.id, totalPoints: "7.25" } });
    const s = await (await stats.GET(get("/stats"), routeCtx)).json();
    expect(typeof s.data.totalPointsDistributed).toBe("number");
    const u = await (await users.GET(get(`/users?search=${encodeURIComponent(player.email)}`), routeCtx)).json();
    expect(u.data.users).toEqual([expect.objectContaining({ userId: player.id, totalPoints: 7.25 })]);
  });
});

describe("rate limit on writes", () => {
  it("10 writes a minute per admin, then 429 with Retry-After; reads are not counted; another admin is unaffected", async () => {
    const admin = await signedIn();
    const player = await createTestUser();
    const write = () => bonus.POST(send("POST", "/bonus", { userId: player.id, points: 1, description: "x" }), routeCtx);

    for (let i = 0; i < 10; i++) expect((await write()).status).toBe(200);
    const blocked = await write();
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("retry-after")).not.toBeNull();
    expect(await blocked.json()).toMatchObject({ success: false, error: "Too many requests, please try again later" });
    expect(await testDb.pointTransaction.count({ where: { userId: player.id } })).toBe(10);

    expect((await stats.GET(get("/stats"), routeCtx)).status).toBe(200); // reads are not limited here
    await testDb.auditLog.deleteMany({ where: { adminId: admin.id } });

    await signedIn(); // another admin
    expect((await write()).status).toBe(200);
  });

  it("a 429 does not run the handler: nothing is audited or written", async () => {
    const admin = await signedIn();
    const player = await createTestUser();
    for (let i = 0; i < 10; i++) await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 1, description: "x" }), routeCtx);
    await bonus.POST(send("POST", "/bonus", { userId: player.id, points: 1, description: "blocked" }), routeCtx);
    expect(await testDb.auditLog.count({ where: { adminId: admin.id } })).toBe(10);
    await testDb.auditLog.deleteMany({ where: { adminId: admin.id } });
  });
});
