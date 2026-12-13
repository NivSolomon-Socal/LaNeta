import { afterAll, afterEach, describe, expect, it } from "vitest";
import { awardBonusPoints, createStation, deleteStation, reviewPostSubmission, reviewSocialClaim, updateStation, updateTask } from "./admin";
import { auditLogWriter } from "./audit";
import { cleanupUsers, db, newUser } from "./test-utils";

const createdStations: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await db.auditLog.deleteMany({ where: { OR: [{ adminId: { in: userIds } }, { targetId: { in: [...userIds, ...createdStations] } }] } });
  await db.userStation.deleteMany({ where: { stationId: { in: createdStations } } });
  await db.rewardStation.deleteMany({ where: { id: { in: createdStations.splice(0) } } });
  userIds.length = 0;
  await cleanupUsers();
});
afterAll(() => db.$disconnect());

async function actor() {
  const admin = await newUser();
  userIds.push(admin.id);
  return { admin, audit: auditLogWriter({ adminId: admin.id, ipAddress: "203.0.113.7" }) };
}
const rowsBy = (adminId: string) => db.auditLog.findMany({ where: { adminId }, orderBy: { createdAt: "asc" } });

describe("auditLogWriter", () => {
  it("every admin rewards write leaves an AuditLog row with the admin, the IP, the target and the details", async () => {
    const { admin, audit } = await actor();
    const player = await newUser();
    userIds.push(player.id);

    await awardBonusPoints({ userId: player.id, points: 3, description: "Prize", idempotencyKey: null }, admin.id, audit, db);
    const created = await createStation({ name: "Audit station", description: "d", pointsRequired: 987654, prizeName: "p", sortOrder: 99 }, audit, db);
    if (created.status !== "ok") throw new Error("expected ok");
    createdStations.push(created.station.id);
    userIds.push(created.station.id);
    await updateStation(created.station.id, { name: "Renamed" }, audit, db);
    await deleteStation(created.station.id, audit, db);

    const rows = await rowsBy(admin.id);
    expect(rows.map((r) => r.action)).toEqual(["rewards.bonus", "rewards.station.create", "rewards.station.update", "rewards.station.delete"]);
    expect(rows.every((r) => r.ipAddress === "203.0.113.7")).toBe(true);
    expect(rows[0]).toMatchObject({ targetId: player.id, targetType: "User", details: { points: 3, description: "Prize" } });
  });

  it("task update, social-claim and post-submission reviews are audited too", async () => {
    const { admin, audit } = await actor();
    const player = await newUser();
    userIds.push(player.id);
    const task = await db.rewardTask.findUniqueOrThrow({ where: { type: "comment" } });
    await updateTask(task.id, { points: Number(task.points) }, audit, db);
    const claim = await db.socialFollowClaim.create({ data: { userId: player.id, platform: "twitter", username: "u" } });
    await reviewSocialClaim(claim.id, "rejected", admin.id, audit, db);
    const post = await db.userPostSubmission.create({ data: { userId: player.id, instagramUrl: "https://example.com/p" } });
    await reviewPostSubmission(post.id, { status: "rejected", adminNotes: null }, admin.id, audit, db);

    expect((await rowsBy(admin.id)).map((r) => r.action)).toEqual(["rewards.task.update", "rewards.social_claim.rejected", "rewards.post_submission.rejected"]);
  });

  it("the audit row commits with the change: when the change fails, no row is left, and when the audit fails, the change is rolled back", async () => {
    const { admin, audit } = await actor();
    const player = await newUser();
    userIds.push(player.id);
    const failing = async () => {
      throw new Error("audit table unavailable");
    };

    await expect(awardBonusPoints({ userId: player.id, points: 3, description: "x", idempotencyKey: null }, admin.id, failing, db)).rejects.toThrow("audit table unavailable");
    expect(await db.pointTransaction.count({ where: { userId: player.id } })).toBe(0);
    expect(await db.userPoints.count({ where: { userId: player.id } })).toBe(0);

    await awardBonusPoints({ userId: "00000000-0000-0000-0000-000000000000", points: 3, description: "x", idempotencyKey: null }, admin.id, audit, db);
    expect(await rowsBy(admin.id)).toEqual([]);
  });
});
