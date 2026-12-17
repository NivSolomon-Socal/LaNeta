import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRateLimiter } from "@laneta/redis";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";
import { setRateLimiter } from "@/lib/rate-limit";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

// Clerk's sign-up time for apply-referral: null (no Clerk user) unless a test sets it.
const currentClerkUser = vi.fn();
vi.mock("@/lib/clerk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/clerk")>()),
  currentClerkUser: (...args: unknown[]) => currentClerkUser(...args),
}));

const tasks = await import("./tasks/route");
const myPoints = await import("./my-points/route");
const progress = await import("./progress/route");
const referral = await import("./referral/route");
const applyReferral = await import("./apply-referral/route");
const feedback = await import("./feedback/route");
const claim = await import("./stations/[id]/claim/route");
const socialFollow = await import("./social-follow/route");
const uploadPost = await import("./upload-post/route");
const telegramJoin = await import("./telegram-join/route");

const AUTH = { authorization: "Bearer valid" };
const get = (path: string) => new Request(`http://localhost/api/rewards${path}`, { headers: AUTH });
const post = (path: string, body?: unknown) =>
  new Request(`http://localhost/api/rewards${path}`, {
    method: "POST",
    headers: { ...AUTH, "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const withId = (id: string) => ({ params: Promise.resolve({ id }) });

async function signedInUser(overrides: Parameters<typeof createTestUser>[0] = {}) {
  const user = await createTestUser(overrides);
  verifyToken.mockResolvedValue({ sub: user.clerkId });
  return user;
}
async function stationAt(pointsRequired: number) {
  return testDb.rewardStation.findUniqueOrThrow({ where: { pointsRequired } });
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  delete process.env.RATE_LIMIT_ENABLED;
  verifyToken.mockReset();
  currentClerkUser.mockReset();
  currentClerkUser.mockResolvedValue(null);
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(() => setRateLimiter(undefined));
afterEach(cleanupTestUsers);
afterAll(() => testDb.$disconnect());

describe("auth", () => {
  it("401 without a token", async () => {
    const res = await tasks.GET(new Request("http://localhost/api/rewards/tasks"), routeCtx);
    expect(res.status).toBe(401);
  });

  it("403 for a banned user", async () => {
    await signedInUser({ isBanned: true });
    const res = await progress.GET(get("/progress"), routeCtx);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ success: false, error: "Your account has been suspended" });
  });
});

describe("GET /api/rewards/tasks", () => {
  it("lists tasks with numeric points and the user's counts", async () => {
    await signedInUser();
    const res = await tasks.GET(get("/tasks"), routeCtx);

    expect(res.status).toBe(200);
    const { success, data } = await res.json();
    expect(success).toBe(true);
    expect(data.find((t: { type: string }) => t.type === "comment")).toMatchObject({
      points: 0.01,
      isActive: true,
      maxPerUser: null,
      cooldownHours: 1,
      completedCount: 0,
      isMaxed: false,
    });
  });
});

describe("POST /api/rewards/feedback", () => {
  it("awards 0.1 once, then answers pointsAwarded false", async () => {
    const user = await signedInUser();

    const first = await feedback.POST(post("/feedback", { text: "Me encanta la app", rating: 5 }), routeCtx);
    expect(await first.json()).toEqual({ success: true, data: { pointsAwarded: true, points: 0.1, totalPoints: 0.1 } });

    const second = await feedback.POST(post("/feedback", { text: "Otra opinión más larga" }), routeCtx);
    expect(await second.json()).toEqual({ success: true, data: { pointsAwarded: false, points: 0 } });

    const stored = await testDb.pointTransaction.findFirstOrThrow({ where: { userId: user.id } });
    expect(stored.metadata).toEqual({ text: "Me encanta la app", rating: 5 });
  });

  it.each([
    [{ text: "short" }, "Feedback must be at least 10 characters"],
    [{ text: "x".repeat(2001) }, "Feedback must be at most 2000 characters"],
    [{ text: "Me encanta la app", rating: 9 }, "Rating must be a whole number from 1 to 5"],
    ["not json", "Feedback must be at least 10 characters"],
  ])("400 for %j", async (body, error) => {
    await signedInUser();
    const res = await feedback.POST(post("/feedback", body), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });
});

describe("GET /api/rewards/my-points", () => {
  it("returns numeric totals and pages the history", async () => {
    const user = await signedInUser();
    await feedback.POST(post("/feedback", { text: "Me encanta la app" }), routeCtx);

    const res = await myPoints.GET(get("/my-points?page=abc&limit=0"), routeCtx);
    const { data } = await res.json();
    expect(data).toMatchObject({ totalPoints: 0.1, total: 1, page: 1, limit: 20, totalPages: 1 });
    expect(Object.keys(data.transactions[0]).sort()).toEqual(["createdAt", "description", "id", "points", "task", "type"]);
    expect(data.transactions[0]).toMatchObject({ type: "earned", points: 0.1, description: "Submitted feedback", task: { type: "feedback", name: "Enviar feedback" } });
    // metadata (here the feedback text), dedupKey and ids aren't sent.
    expect(JSON.stringify(data)).not.toContain("Me encanta");
    expect(JSON.stringify(data)).not.toContain(user.id);
  });
});

describe("GET /api/rewards/progress and POST /api/rewards/stations/:id/claim", () => {
  it("claims an unlocked station once", async () => {
    const user = await signedInUser();
    await testDb.userPoints.create({ data: { userId: user.id, totalPoints: "150" } });
    const station = await stationAt(100);
    await testDb.userStation.create({ data: { userId: user.id, stationId: station.id, status: "available", unlockedAt: new Date() } });

    const before = await (await progress.GET(get("/progress"), routeCtx)).json();
    expect(before.data.totalPoints).toBe(150);
    expect(before.data.stations[0]).toMatchObject({ id: station.id, pointsRequired: 100, status: "available", unlocked: true });
    expect(before.data.nextStation).toMatchObject({ pointsRequired: 300, pointsRemaining: 150 });

    const res = await claim.POST(post(`/stations/${station.id}/claim`), withId(station.id));
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toMatchObject({ status: "claimed", stationId: station.id, station: { pointsRequired: 100 } });

    const again = await claim.POST(post(`/stations/${station.id}/claim`), withId(station.id));
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ success: false, error: "Station already claimed" });
  });

  it("400 for a station that isn't unlocked", async () => {
    await signedInUser();
    const station = await stationAt(300);
    const res = await claim.POST(post(`/stations/${station.id}/claim`), withId(station.id));
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Station not unlocked yet" });
  });
});

describe("POST /api/rewards/stations/:id/claim rate limit", () => {
  it("allows 2 attempts per hour per user, then 429 with Retry-After", async () => {
    await signedInUser();
    const station = await stationAt(300);
    const attempt = () => claim.POST(post(`/stations/${station.id}/claim`), withId(station.id));

    const first = await attempt();
    expect(first.status).toBe(400);
    expect(first.headers.get("X-RateLimit-Limit")).toBe("2");
    expect(first.headers.get("X-RateLimit-Remaining")).toBe("1");
    expect((await attempt()).status).toBe(400);

    const third = await attempt();
    expect(third.status).toBe(429);
    expect(Number(third.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(await third.json()).toMatchObject({ success: false, error: "Too many requests, please try again later" });
  });

  it("counts per user, not per IP", async () => {
    const station = await stationAt(300);
    const attempt = () => {
      const req = post(`/stations/${station.id}/claim`);
      req.headers.set("x-real-ip", "203.0.113.7");
      return claim.POST(req, withId(station.id));
    };
    await signedInUser();
    await attempt();
    await attempt();
    expect((await attempt()).status).toBe(429);

    await signedInUser();
    expect((await attempt()).status).toBe(400);
  });
});

describe("referrals", () => {
  it("GET /referral creates the code; apply-referral records it once", async () => {
    await signedInUser();
    const res = await referral.GET(get("/referral"), routeCtx);
    const { data } = await res.json();
    expect(data).toEqual({ code: expect.stringMatching(/^[0-9A-F]{8}$/), signupCount: 0, pointsEarned: 0 });

    const newcomer = await signedInUser();
    const applied = await applyReferral.POST(post("/apply-referral", { code: data.code.toLowerCase() }), routeCtx);
    expect(await applied.json()).toEqual({ success: true, data: { processed: true } });

    const again = await applyReferral.POST(post("/apply-referral", { code: data.code }), routeCtx);
    expect(await again.json()).toEqual({ success: true, data: { alreadyProcessed: true } });

    expect((await testDb.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referredBy).toBe(data.code);
  });

  it("400 when the code differs from another user's code stored at signup", async () => {
    const referrer = await signedInUser();
    const { data } = await (await referral.GET(get("/referral"), routeCtx)).json();
    const other = await signedInUser();
    const otherCode = (await (await referral.GET(get("/referral"), routeCtx)).json()).data.code;
    expect(referrer.id).not.toBe(other.id);

    const newcomer = await signedInUser();
    await testDb.user.update({ where: { id: newcomer.id }, data: { referredBy: data.code } });
    const res = await applyReferral.POST(post("/apply-referral", { code: otherCode }), routeCtx);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Referral code does not match the one used at signup" });
  });

  const DAY = 24 * 3600_000;
  async function codeAndNewcomer() {
    await signedInUser();
    const { data } = await (await referral.GET(get("/referral"), routeCtx)).json();
    const newcomer = await signedInUser();
    return { code: data.code as string, newcomer };
  }

  it("accepts a code within 7 days of the Clerk sign-up", async () => {
    const { code, newcomer } = await codeAndNewcomer();
    currentClerkUser.mockResolvedValue({ createdAt: Date.now() - 6 * DAY });
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: { processed: true } });
    expect(currentClerkUser).toHaveBeenCalledWith(newcomer.clerkId);
  });

  it("400 for an account signed up in Clerk more than 7 days ago, even with a new database row", async () => {
    const { code, newcomer } = await codeAndNewcomer();
    currentClerkUser.mockResolvedValue({ createdAt: Date.now() - 8 * DAY });
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error: "Referral code can only be applied by a new account" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referralAppliedAt).toBeNull();
  });

  it("uses Clerk's sign-up time over an older database row (a row re-linked to a new sign-up)", async () => {
    const { code, newcomer } = await codeAndNewcomer();
    await testDb.user.update({ where: { id: newcomer.id }, data: { createdAt: new Date(Date.now() - 400 * DAY) } });
    currentClerkUser.mockResolvedValue({ createdAt: Date.now() - DAY });
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);
    expect(res.status).toBe(200);
  });

  it("falls back to the database row's createdAt when Clerk no longer has the user", async () => {
    const { code, newcomer } = await codeAndNewcomer();
    await testDb.user.update({ where: { id: newcomer.id }, data: { createdAt: new Date(Date.now() - 8 * DAY) } });
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);
    expect(res.status).toBe(400);
  });

  it("503 when Clerk can't be reached, recording nothing", async () => {
    const { code, newcomer } = await codeAndNewcomer();
    currentClerkUser.mockRejectedValue(new Error("Clerk down"));
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);

    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ success: false, error: "Could not check the account; try again later" });
    expect((await testDb.user.findUniqueOrThrow({ where: { id: newcomer.id } })).referralAppliedAt).toBeNull();
  });

  it("a code already applied answers alreadyProcessed after the 7 days", async () => {
    const { code } = await codeAndNewcomer();
    await applyReferral.POST(post("/apply-referral", { code }), routeCtx);
    currentClerkUser.mockResolvedValue({ createdAt: Date.now() - 30 * DAY });
    const res = await applyReferral.POST(post("/apply-referral", { code }), routeCtx);
    expect(await res.json()).toEqual({ success: true, data: { alreadyProcessed: true } });
  });

  it.each([
    [{}, "Referral code is required"],
    [{ code: "NOPE0000" }, "Invalid or self-referral code"],
  ])("400 for %j", async (body, error) => {
    await signedInUser();
    const res = await applyReferral.POST(post("/apply-referral", body), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });
});

describe("POST /api/rewards/social-follow", () => {
  it("saves a pending claim once per platform, then 409 with its status", async () => {
    const user = await signedInUser();

    const first = await socialFollow.POST(post("/social-follow", { platform: "instagram", username: "  @fan " }), routeCtx);
    expect(first.status).toBe(200);
    const { success, data } = await first.json();
    expect(success).toBe(true);
    expect(data).toMatchObject({ userId: user.id, platform: "instagram", username: "@fan", status: "pending" });

    const again = await socialFollow.POST(post("/social-follow", { platform: "instagram", username: "@fan" }), routeCtx);
    expect(again.status).toBe(409);
    expect(await again.json()).toEqual({ success: false, error: "Already claimed for this platform", data: { status: "pending" } });

    // No points until an admin verifies it.
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it.each([
    [{ platform: "myspace", username: "x" }, "Invalid platform"],
    [{ platform: "tiktok" }, "Username is required"],
    [{ platform: "tiktok", username: "a".repeat(101) }, "Username must be at most 100 characters"],
    ["not json", "Invalid platform"],
  ])("400 for %j", async (body, error) => {
    await signedInUser();
    const res = await socialFollow.POST(post("/social-follow", body), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });
});

describe("GET and POST /api/rewards/upload-post", () => {
  it("null at first, then the submission; a second POST is 409 while pending", async () => {
    const user = await signedInUser();

    const empty = await uploadPost.GET(get("/upload-post"), routeCtx);
    expect(await empty.json()).toEqual({ success: true, data: null });

    const created = await uploadPost.POST(post("/upload-post", { tiktokUrl: " https://tiktok.com/@fan/video/1 ", instagramUrl: "" }), routeCtx);
    expect(created.status).toBe(200);
    const { data } = await created.json();
    expect(data).toMatchObject({ userId: user.id, tiktokUrl: "https://tiktok.com/@fan/video/1", instagramUrl: null, status: "pending" });

    const latest = await uploadPost.GET(get("/upload-post"), routeCtx);
    expect((await latest.json()).data.id).toBe(data.id);

    const again = await uploadPost.POST(post("/upload-post", { twitterUrl: "https://x.com/fan/status/1" }), routeCtx);
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ success: false, error: "Submission pending review", data: { id: data.id } });

    await testDb.userPostSubmission.update({ where: { id: data.id }, data: { status: "approved" } });
    const approved = await uploadPost.POST(post("/upload-post", { twitterUrl: "https://x.com/fan/status/1" }), routeCtx);
    expect(approved.status).toBe(409);
    expect((await approved.json()).error).toBe("Already approved");
  });

  it.each([
    [{}, "At least one social network URL is required"],
    ["not json", "At least one social network URL is required"],
    [{ youtubeUrl: "youtube" }, "Invalid URL for youtubeUrl"],
    [{ facebookUrl: `https://facebook.com/${"a".repeat(2048)}` }, "URL for facebookUrl must be at most 2048 characters"],
  ])("400 for %j", async (body, error) => {
    await signedInUser();
    const res = await uploadPost.POST(post("/upload-post", body), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });
});

describe("POST /api/rewards/telegram-join", () => {
  // The seeded telegram_join task is inactive (as in laneta-server), and tests
  // never change seeded tasks, so only the refusal is tested here; awardPoints
  // itself is covered in @laneta/core.
  it("409 while the task is inactive, writing nothing", async () => {
    const user = await signedInUser();
    const res = await telegramJoin.POST(post("/telegram-join", { username: "@fan" }), routeCtx);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ success: false, error: "Already claimed or task inactive" });
    expect(await testDb.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });

  it.each([
    [{ username: 5 }, "Username must be a string"],
    [{ username: "a".repeat(101) }, "Username must be at most 100 characters"],
  ])("400 for %j", async (body, error) => {
    await signedInUser();
    const res = await telegramJoin.POST(post("/telegram-join", body), routeCtx);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ success: false, error });
  });
});
