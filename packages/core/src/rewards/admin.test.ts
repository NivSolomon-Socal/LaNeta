import { randomInt, randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  awardBonusPoints,
  createStation,
  deleteStation,
  getRewardsStats,
  listPostSubmissions,
  listRewardsUsers,
  listSocialClaims,
  listStationClaims,
  listStationsWithStats,
  listTasksForAdmin,
  reviewPostSubmission,
  reviewSocialClaim,
  updateStation,
  updateTask,
  type RewardsAudit,
} from "./admin";
import { parseClaimListQuery } from "./admin-validation";
import { cleanupUsers, db, newUser, setTotal } from "./test-utils";

// Test stations need far more points than any test user has, so they never
// unlock for other tests running against the same database.
const createdStations: string[] = [];
async function testStation(overrides: { pointsRequired?: number; isActive?: boolean } = {}) {
  const station = await db.rewardStation.create({
    data: {
      name: "Test station",
      description: "",
      prizeName: "Test prize",
      pointsRequired: overrides.pointsRequired ?? 500_000 + randomInt(400_000),
      isActive: overrides.isActive ?? true,
    },
  });
  createdStations.push(station.id);
  return station;
}

function recordingAudit() {
  const calls: { action: string; targetId?: string; targetType?: string; details?: unknown }[] = [];
  const audit: RewardsAudit = vi.fn(async (_tx, action) => {
    calls.push(action);
  });
  return { audit, calls };
}

afterEach(async () => {
  await db.userStation.deleteMany({ where: { stationId: { in: createdStations } } });
  await db.rewardStation.deleteMany({ where: { id: { in: createdStations.splice(0) } } });
  await cleanupUsers();
});
afterAll(() => db.$disconnect());

describe("tasks", () => {
  it("lists every task, inactive too, in sortOrder, with numeric points and transaction counts", async () => {
    const tasks = await listTasksForAdmin(db);
    expect(tasks.map((t) => t.type)).toEqual(expect.arrayContaining(["referral", "telegram_join", "upload_post"]));
    expect(tasks.map((t) => t.sortOrder)).toEqual([...tasks.map((t) => t.sortOrder)].sort((a, b) => a - b));
    const comment = tasks.find((t) => t.type === "comment")!;
    expect(comment.points).toBe(0.01);
    expect(typeof comment._count.transactions).toBe("number");
  });

  it("updates the fields sent and records the audit entry (same values, so other tests' seeded tasks don't change)", async () => {
    const feedback = await db.rewardTask.findUniqueOrThrow({ where: { type: "feedback" } });
    const { audit, calls } = recordingAudit();
    const result = await updateTask(feedback.id, { description: feedback.description, maxPerUser: feedback.maxPerUser }, audit, db);
    expect(result).toMatchObject({ status: "ok", task: { id: feedback.id, points: 0.1 } });
    expect(calls).toEqual([
      { action: "rewards.task.update", targetId: feedback.id, targetType: "RewardTask", details: { description: feedback.description, maxPerUser: 1 } },
    ]);
  });

  it("not_found for an unknown id, and no audit entry", async () => {
    const { audit, calls } = recordingAudit();
    expect(await updateTask("00000000-0000-0000-0000-000000000000", { sortOrder: 1 }, audit, db)).toEqual({ status: "not_found" });
    expect(calls).toEqual([]);
  });
});

describe("stations", () => {
  it("creates, refuses a duplicate pointsRequired, updates", async () => {
    const pointsRequired = 500_000 + randomInt(400_000);
    const { audit, calls } = recordingAudit();
    const created = await createStation(
      { name: "Gold", description: "", pointsRequired, prizeName: "Prize", sortOrder: 9 },
      audit,
      db,
    );
    if (created.status !== "ok") throw new Error("expected ok");
    createdStations.push(created.station.id);
    expect(created.station).toMatchObject({ name: "Gold", pointsRequired, isActive: true });
    expect(calls[0]).toMatchObject({ action: "rewards.station.create", targetId: created.station.id, details: { name: "Gold", pointsRequired } });

    expect(await createStation({ name: "Dup", description: "", pointsRequired, prizeName: "", sortOrder: 0 }, audit, db)).toEqual({ status: "duplicate" });

    const updated = await updateStation(created.station.id, { prizeName: "Better prize", isActive: false }, audit, db);
    expect(updated).toMatchObject({ status: "ok", station: { prizeName: "Better prize", isActive: false } });
    expect(await updateStation("00000000-0000-0000-0000-000000000000", { name: "x" }, audit, db)).toEqual({ status: "not_found" });
  });

  it("lists stations with unlock and claim counts", async () => {
    const station = await testStation();
    const [a, b, c] = [await newUser(), await newUser(), await newUser()];
    await db.userStation.createMany({
      data: [
        { userId: a.id, stationId: station.id, status: "available" },
        { userId: b.id, stationId: station.id, status: "claimed", claimedAt: new Date() },
        { userId: c.id, stationId: station.id, status: "fulfilled", claimedAt: new Date() },
      ],
    });
    const row = (await listStationsWithStats(db)).find((s) => s.id === station.id)!;
    expect(row.stats).toEqual({ totalUnlocked: 3, available: 1, claimed: 1, fulfilled: 1 });
    expect(row._count.userStations).toBe(3);
    expect(typeof row.pointsRequired).toBe("number");
  });

  it("delete: refused while claimed or fulfilled; otherwise removes the unlock rows and the station", async () => {
    const { audit, calls } = recordingAudit();
    const busy = await testStation();
    const user = await newUser();
    await db.userStation.create({ data: { userId: user.id, stationId: busy.id, status: "claimed", claimedAt: new Date() } });
    expect(await deleteStation(busy.id, audit, db)).toEqual({ status: "has_claims", claims: 1 });

    const free = await testStation();
    await db.userStation.create({ data: { userId: user.id, stationId: free.id, status: "available" } });
    expect(await deleteStation(free.id, audit, db)).toEqual({ status: "ok" });
    expect(await db.rewardStation.findUnique({ where: { id: free.id } })).toBeNull();
    expect(await db.userStation.count({ where: { stationId: free.id } })).toBe(0);
    expect(calls).toEqual([{ action: "rewards.station.delete", targetId: free.id, targetType: "RewardStation" }]);

    expect(await deleteStation(free.id, audit, db)).toEqual({ status: "not_found" });
  });
});

describe("station claims list", () => {
  it("defaults to claimed, oldest claim first; filters by status, station and user", async () => {
    const station = await testStation();
    const [a, b, c] = [await newUser(), await newUser(), await newUser()];
    await db.userStation.createMany({
      data: [
        { userId: a.id, stationId: station.id, status: "claimed", claimedAt: new Date("2026-01-02") },
        { userId: b.id, stationId: station.id, status: "claimed", claimedAt: new Date("2026-01-01") },
        { userId: c.id, stationId: station.id, status: "available" },
      ],
    });
    const query = (q: string) => parseClaimListQuery(new URLSearchParams(`stationId=${station.id}&${q}`));

    const claimed = await listStationClaims(query(""), db);
    expect(claimed.claims.map((x) => x.userId)).toEqual([b.id, a.id]);
    expect(claimed).toMatchObject({ total: 2, page: 1, limit: 20, totalPages: 1 });
    expect(claimed.claims[0]).toMatchObject({ station: { id: station.id }, user: { id: b.id, email: b.email }, tremendousOrder: null });
    expect(typeof claimed.claims[0]!.station.pointsRequired).toBe("number");

    expect((await listStationClaims(query("status=available,claimed"), db)).total).toBe(3);
    expect((await listStationClaims(query(`status=claimed&userId=${a.id}`), db)).claims.map((x) => x.userId)).toEqual([a.id]);
    expect((await listStationClaims(query("sortDir=desc"), db)).claims.map((x) => x.userId)).toEqual([a.id, b.id]);
    expect((await listStationClaims(query("from=2026-01-02"), db)).claims.map((x) => x.userId)).toEqual([a.id]);
  });
});

describe("social follow claims", () => {
  it("verified awards social_follow once per platform; the list filters by status", async () => {
    const user = await newUser();
    const admin = await newUser();
    // Explicit times: createdAt has millisecond precision, so two rows created back to back can tie.
    const insta = await db.socialFollowClaim.create({ data: { userId: user.id, platform: "instagram", username: "@fan", createdAt: new Date("2026-01-01T00:00:00Z") } });
    const tiktok = await db.socialFollowClaim.create({ data: { userId: user.id, platform: "tiktok", username: "@fan", createdAt: new Date("2026-01-01T00:00:01Z") } });

    const pending = await listSocialClaims("pending", 1, 200, db);
    expect(pending.claims.filter((c) => c.userId === user.id).map((c) => c.platform)).toEqual(["instagram", "tiktok"]);

    const { audit, calls } = recordingAudit();
    const verified = await reviewSocialClaim(insta.id, "verified", admin.id, audit, db);
    expect(verified).toMatchObject({ status: "ok", pointsAwarded: true, claim: { status: "verified", reviewedBy: admin.id } });
    // Again (e.g. an admin clicks twice): the claim stays verified, no second award.
    expect(await reviewSocialClaim(insta.id, "verified", admin.id, audit, db)).toMatchObject({ pointsAwarded: false });
    expect(await reviewSocialClaim(tiktok.id, "rejected", admin.id, audit, db)).toMatchObject({ pointsAwarded: false, claim: { status: "rejected" } });

    const txs = await db.pointTransaction.findMany({ where: { userId: user.id } });
    expect(txs.map((t) => [t.dedupKey, t.description, t.points.toString()])).toEqual([
      [`social_follow:${user.id}:instagram`, "Followed on instagram", "0.1"],
    ]);
    expect(calls.map((c) => c.action)).toEqual(["rewards.social_claim.verified", "rewards.social_claim.verified", "rewards.social_claim.rejected"]);
    expect(await reviewSocialClaim("00000000-0000-0000-0000-000000000000", "verified", admin.id, audit, db)).toEqual({ status: "not_found" });
  });
});

describe("post submissions", () => {
  it("approve awards 50 once; a reviewed submission answers already_reviewed; the list defaults to pending", async () => {
    const user = await newUser();
    const admin = await newUser();
    const submission = await db.userPostSubmission.create({ data: { userId: user.id, tiktokUrl: "https://tiktok.com/v/1" } });

    expect((await listPostSubmissions("pending", 1, 200, db)).submissions.some((s) => s.id === submission.id)).toBe(true);

    const { audit, calls } = recordingAudit();
    const approved = await reviewPostSubmission(submission.id, { status: "approved", adminNotes: "nice" }, admin.id, audit, db);
    expect(approved).toMatchObject({ status: "ok", pointsAwarded: true, submission: { status: "approved", adminNotes: "nice", reviewedBy: admin.id } });
    expect(await reviewPostSubmission(submission.id, { status: "rejected", adminNotes: null }, admin.id, audit, db)).toEqual({
      status: "already_reviewed",
      current: "approved",
    });

    const tx = await db.pointTransaction.findFirstOrThrow({ where: { userId: user.id } });
    expect(tx).toMatchObject({ dedupKey: `upload_post:${user.id}`, description: "Post about Laneta approved" });
    expect(tx.points.toString()).toBe("50");
    expect(tx.metadata).toMatchObject({ submissionId: submission.id, tiktokUrl: "https://tiktok.com/v/1", instagramUrl: null });
    expect(calls).toEqual([
      { action: "rewards.post_submission.approved", targetId: submission.id, targetType: "UserPostSubmission", details: { userId: user.id, adminNotes: "nice" } },
    ]);
    expect((await listPostSubmissions("all", 1, 200, db)).submissions.some((s) => s.id === submission.id)).toBe(true);
    expect(await reviewPostSubmission("00000000-0000-0000-0000-000000000000", { status: "approved", adminNotes: null }, admin.id, audit, db)).toEqual({
      status: "not_found",
    });
  });

  it("two reviews at the same moment: one succeeds, the other is already_reviewed, one award", async () => {
    const user = await newUser();
    const admin = await newUser();
    const submission = await db.userPostSubmission.create({ data: { userId: user.id, youtubeUrl: "https://youtube.com/v/1" } });
    const { audit } = recordingAudit();
    const results = await Promise.all([
      reviewPostSubmission(submission.id, { status: "approved", adminNotes: null }, admin.id, audit, db),
      reviewPostSubmission(submission.id, { status: "approved", adminNotes: null }, admin.id, audit, db),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["already_reviewed", "ok"]);
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
  });
});

describe("bonus", () => {
  it("adds a bonus transaction with the admin, raises the total and unlocks reached stations", async () => {
    const user = await newUser();
    const admin = await newUser();
    await setTotal(user.id, "60");
    const { audit, calls } = recordingAudit();

    const result = await awardBonusPoints({ userId: user.id, points: 40.5, description: "Sorry for the outage", idempotencyKey: null }, admin.id, audit, db);
    if (result.status !== "ok") throw new Error("expected ok");
    expect(result.totalPoints).toBe(100.5);
    expect(result.transaction).toMatchObject({ type: "bonus", points: 40.5, description: "Sorry for the outage", metadata: { awardedBy: admin.id } });
    expect(result.unlockedStations.map((s) => s.pointsRequired)).toEqual([100]);
    expect(calls).toEqual([{ action: "rewards.bonus", targetId: user.id, targetType: "User", details: { points: 40.5, description: "Sorry for the outage" } }]);
  });

  it("with an idempotency key a repeat returns the first bonus and adds nothing, also in parallel", async () => {
    const user = await newUser();
    const admin = await newUser();
    const { audit, calls } = recordingAudit();
    const input = { userId: user.id, points: 7, description: "Contest prize", idempotencyKey: `k-${randomUUID()}` };

    const results = await Promise.all(Array.from({ length: 5 }, () => awardBonusPoints(input, admin.id, audit, db)));
    expect(results.map((r) => r.status).sort()).toEqual(["ok", "replayed", "replayed", "replayed", "replayed"]);
    const first = results.find((r) => r.status === "ok")!;
    for (const r of results.filter((x) => x.status === "replayed")) {
      expect(r).toMatchObject({ transaction: { id: (first as { transaction: { id: string } }).transaction.id, points: 7 }, totalPoints: 7, unlockedStations: [] });
    }
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(1);
    expect((await db.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("7");
    expect(calls).toHaveLength(1); // only the real award is audited
    expect(calls[0]!.details).toMatchObject({ idempotencyKey: input.idempotencyKey });
  });

  it("the same key with other points or another reason is a conflict; a new key awards again; no key never dedups", async () => {
    const user = await newUser();
    const admin = await newUser();
    const { audit } = recordingAudit();
    const key = `k-${randomUUID()}`;
    await awardBonusPoints({ userId: user.id, points: 7, description: "Prize", idempotencyKey: key }, admin.id, audit, db);

    expect(await awardBonusPoints({ userId: user.id, points: 8, description: "Prize", idempotencyKey: key }, admin.id, audit, db)).toEqual({ status: "key_conflict" });
    expect(await awardBonusPoints({ userId: user.id, points: 7, description: "Other", idempotencyKey: key }, admin.id, audit, db)).toEqual({ status: "key_conflict" });
    expect((await awardBonusPoints({ userId: user.id, points: 7, description: "Prize", idempotencyKey: `${key}-2` }, admin.id, audit, db)).status).toBe("ok");
    expect((await awardBonusPoints({ userId: user.id, points: 1, description: "A", idempotencyKey: null }, admin.id, audit, db)).status).toBe("ok");
    expect((await awardBonusPoints({ userId: user.id, points: 1, description: "A", idempotencyKey: null }, admin.id, audit, db)).status).toBe("ok");
    expect((await db.userPoints.findUniqueOrThrow({ where: { userId: user.id } })).totalPoints.toString()).toBe("16");
  });

  it("not_found for an unknown or deleted user, and nothing written", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED" } });
    const { audit } = recordingAudit();
    expect(await awardBonusPoints({ userId: user.id, points: 5, description: "x", idempotencyKey: null }, user.id, audit, db)).toEqual({ status: "not_found" });
    expect(await awardBonusPoints({ userId: "00000000-0000-0000-0000-000000000000", points: 5, description: "x", idempotencyKey: null }, user.id, audit, db)).toEqual({
      status: "not_found",
    });
    expect(await db.pointTransaction.count({ where: { userId: user.id } })).toBe(0);
  });
});

describe("stats and users", () => {
  it("stats: numeric totals, pending counts, top earners and per-type sums", async () => {
    const stats = await getRewardsStats(db);
    expect(typeof stats.totalPointsDistributed).toBe("number");
    for (const key of ["usersWithPoints", "pendingStationClaims", "pendingSocialClaims", "pendingPostSubmissions"] as const) {
      expect(Number.isInteger(stats[key])).toBe(true);
    }
    expect(stats.topEarners.length).toBeLessThanOrEqual(10);
    for (const t of stats.transactionsByType) expect(typeof t.totalPoints).toBe("number");
  });

  it("users: only users with points, searchable, with station progress", async () => {
    const user = await newUser();
    const none = await newUser();
    await setTotal(user.id, "120");
    await setTotal(none.id, "0");
    const station = await db.rewardStation.findUniqueOrThrow({ where: { pointsRequired: 100 } });
    await db.userStation.create({ data: { userId: user.id, stationId: station.id, status: "available" } });

    const found = await listRewardsUsers(user.email, 1, 20, db);
    expect(found.users).toHaveLength(1);
    expect(found.users[0]).toMatchObject({ userId: user.id, totalPoints: 120, user: { email: user.email } });
    expect(found.users[0]!.user.userStations[0]!.station).toEqual({ name: station.name, pointsRequired: 100 });
    expect((await listRewardsUsers(none.email, 1, 20, db)).users).toHaveLength(0);
  });
});
