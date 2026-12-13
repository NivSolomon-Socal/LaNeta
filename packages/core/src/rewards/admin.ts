import { Prisma, prisma, type PrismaClient } from "@laneta/db";
import type { BonusInput, ClaimListQuery, StationInput, StationUpdate, TaskUpdate } from "./admin-validation";
import { toPoints } from "./format";
import { awardPointsInTx, lockUserPoints, type Tx, unlockStations } from "./points";

// Admin rewards (laneta-server routes/adminRewards.js, without the Tremendous
// payout routes, which are on their own branch). Every write runs in one
// transaction with its audit entry.

/**
 * Records one admin action inside the change's transaction. Same shape as
 * admin-core's recordAdminAction (#33); the API passes a no-op until #33 is
 * merged, then wires recordAdminAction(tx, adminActor(req, auth), action).
 */
export type RewardsAudit = (
  tx: Tx,
  action: { action: string; targetId?: string; targetType?: string; details?: Prisma.InputJsonValue },
) => Promise<void>;

export const noopRewardsAudit: RewardsAudit = async () => {};

const USER_SUMMARY = { id: true, email: true, firstName: true, lastName: true, imageUrl: true } as const;

const isNotFound = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025";
const isUniqueViolation = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

const pageInfo = (total: number, page: number, limit: number) => ({ total, page, limit, totalPages: Math.ceil(total / limit) });

// ── Tasks ──

/** Every task, inactive too, in sortOrder, with the number of point transactions it produced. */
export async function listTasksForAdmin(db: PrismaClient = prisma) {
  const tasks = await db.rewardTask.findMany({ orderBy: { sortOrder: "asc" }, include: { _count: { select: { transactions: true } } } });
  return tasks.map((task) => ({ ...task, points: toPoints(task.points) }));
}

export async function updateTask(id: string, data: TaskUpdate, audit: RewardsAudit, db: PrismaClient = prisma) {
  try {
    const task = await db.$transaction(async (tx) => {
      const updated = await tx.rewardTask.update({ where: { id }, data });
      await audit(tx, { action: "rewards.task.update", targetId: id, targetType: "RewardTask", details: data });
      return updated;
    });
    return { status: "ok" as const, task: { ...task, points: toPoints(task.points) } };
  } catch (error) {
    if (isNotFound(error)) return { status: "not_found" as const };
    throw error;
  }
}

// ── Stations ──

const formatStation = <T extends { pointsRequired: Prisma.Decimal }>(station: T) => ({
  ...station,
  pointsRequired: toPoints(station.pointsRequired),
});

/** Every station (inactive too) by points, with unlock and claim counts (one grouped query; laneta-server ran 3 per station). */
export async function listStationsWithStats(db: PrismaClient = prisma) {
  const [stations, counts] = await Promise.all([
    db.rewardStation.findMany({ orderBy: { pointsRequired: "asc" } }),
    db.userStation.groupBy({ by: ["stationId", "status"], _count: { _all: true } }),
  ]);
  return stations.map((station) => {
    const of = (status: string) => counts.find((c) => c.stationId === station.id && c.status === status)?._count._all ?? 0;
    const totalUnlocked = counts.filter((c) => c.stationId === station.id).reduce((sum, c) => sum + c._count._all, 0);
    return {
      ...formatStation(station),
      _count: { userStations: totalUnlocked },
      stats: { totalUnlocked, available: of("available"), claimed: of("claimed"), fulfilled: of("fulfilled") },
    };
  });
}

/** "duplicate" when another station already needs the same points (pointsRequired is unique; laneta-server answered 500). */
export async function createStation(input: StationInput, audit: RewardsAudit, db: PrismaClient = prisma) {
  try {
    const station = await db.$transaction(async (tx) => {
      const created = await tx.rewardStation.create({ data: input });
      await audit(tx, {
        action: "rewards.station.create",
        targetId: created.id,
        targetType: "RewardStation",
        details: { name: input.name, pointsRequired: input.pointsRequired },
      });
      return created;
    });
    return { status: "ok" as const, station: formatStation(station) };
  } catch (error) {
    if (isUniqueViolation(error)) return { status: "duplicate" as const };
    throw error;
  }
}

export async function updateStation(id: string, data: StationUpdate, audit: RewardsAudit, db: PrismaClient = prisma) {
  try {
    const station = await db.$transaction(async (tx) => {
      const updated = await tx.rewardStation.update({ where: { id }, data });
      await audit(tx, { action: "rewards.station.update", targetId: id, targetType: "RewardStation", details: data as Prisma.InputJsonValue });
      return updated;
    });
    return { status: "ok" as const, station: formatStation(station) };
  } catch (error) {
    if (isNotFound(error)) return { status: "not_found" as const };
    if (isUniqueViolation(error)) return { status: "duplicate" as const };
    throw error;
  }
}

/**
 * Deletes a station nobody has claimed: its "available" (and rejected) unlock
 * rows go with it. Refused while any claim is claimed or fulfilled, as in
 * laneta-server. Changed: the check and the delete are one transaction with
 * the station row locked, so a claim can't land in between.
 */
export async function deleteStation(id: string, audit: RewardsAudit, db: PrismaClient = prisma) {
  return db.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "RewardStation" WHERE id = ${id} FOR UPDATE`;
    if (locked.length === 0) return { status: "not_found" as const };
    const claims = await tx.userStation.count({ where: { stationId: id, status: { in: ["claimed", "fulfilled"] } } });
    if (claims > 0) return { status: "has_claims" as const, claims };
    await tx.userStation.deleteMany({ where: { stationId: id } });
    await tx.rewardStation.delete({ where: { id } });
    await audit(tx, { action: "rewards.station.delete", targetId: id, targetType: "RewardStation" });
    return { status: "ok" as const };
  });
}

// ── Station claims (list only; approving and paying out is on the Tremendous branch) ──

/** Claims by status (default claimed), station, user and claimedAt range, with station, user and the raw Tremendous order. */
export async function listStationClaims(query: ClaimListQuery, db: PrismaClient = prisma) {
  const where: Prisma.UserStationWhereInput = {
    status: query.statuses.length === 1 ? query.statuses[0] : { in: query.statuses },
    ...(query.stationId && { stationId: query.stationId }),
    ...(query.userId && { userId: query.userId }),
    ...(query.claimedAt && { claimedAt: query.claimedAt }),
  };
  const [rows, total] = await Promise.all([
    db.userStation.findMany({
      where,
      orderBy: [{ [query.sortBy]: query.sortDir }, { id: "asc" }],
      skip: (query.page - 1) * query.limit,
      take: query.limit,
      include: { station: true, user: { select: USER_SUMMARY }, tremendousOrder: true },
    }),
    db.userStation.count({ where }),
  ]);
  const claims = rows.map((row) => ({ ...row, station: formatStation(row.station) }));
  return { claims, ...pageInfo(total, query.page, query.limit) };
}

// ── Social follow claims ──

export async function listSocialClaims(status: "pending" | "verified" | "rejected", page: number, limit: number, db: PrismaClient = prisma) {
  const where = { status };
  const [claims, total] = await Promise.all([
    db.socialFollowClaim.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: USER_SUMMARY } },
    }),
    db.socialFollowClaim.count({ where }),
  ]);
  return { claims, ...pageInfo(total, page, limit) };
}

/**
 * Verifies or rejects a follow claim. "verified" awards social_follow through
 * the points writer, once per user and platform (dedup
 * social_follow:<userId>:<platform>), as laneta-server; a later reject keeps
 * the points it gave, as before. Changed: status, award and audit are one
 * transaction (laneta-server could save "verified" and then fail to award).
 */
export async function reviewSocialClaim(
  id: string,
  status: "verified" | "rejected",
  reviewerId: string,
  audit: RewardsAudit,
  db: PrismaClient = prisma,
) {
  try {
    return await db.$transaction(async (tx) => {
      const claim = await tx.socialFollowClaim.update({
        where: { id },
        data: { status, reviewedBy: reviewerId, reviewedAt: new Date() },
        include: { user: { select: { id: true, email: true } } },
      });
      let pointsAwarded = false;
      if (status === "verified") {
        const award = await awardPointsInTx(tx, {
          userId: claim.userId,
          taskType: "social_follow",
          dedupKey: `social_follow:${claim.userId}:${claim.platform}`,
          metadata: { platform: claim.platform, username: claim.username },
          description: `Followed on ${claim.platform}`,
        });
        pointsAwarded = award !== null;
      }
      await audit(tx, {
        action: `rewards.social_claim.${status}`,
        targetId: id,
        targetType: "SocialFollowClaim",
        details: { platform: claim.platform, username: claim.username },
      });
      return { status: "ok" as const, claim, pointsAwarded };
    });
  } catch (error) {
    if (isNotFound(error)) return { status: "not_found" as const };
    throw error;
  }
}

// ── Post submissions ──

export async function listPostSubmissions(status: "pending" | "approved" | "rejected" | "all", page: number, limit: number, db: PrismaClient = prisma) {
  const where = status === "all" ? {} : { status };
  const [submissions, total] = await Promise.all([
    db.userPostSubmission.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: USER_SUMMARY } },
    }),
    db.userPostSubmission.count({ where }),
  ]);
  return { submissions, ...pageInfo(total, page, limit) };
}

/**
 * Approves or rejects a pending submission. "approved" awards upload_post once
 * per user (dedup upload_post:<userId>, the post URLs in the metadata).
 * Changed: only a still-pending row is changed (a conditional update in the
 * transaction), so two admins reviewing at once can't both succeed; laneta-
 * server checked first and updated after.
 *
 * Not ported yet: the rewards:post_submission_reviewed socket event to the
 * user (worker); the API passes it in `onReviewed` once the worker is wired.
 */
export async function reviewPostSubmission(
  id: string,
  review: { status: "approved" | "rejected"; adminNotes: string | null },
  reviewerId: string,
  audit: RewardsAudit,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const current = await tx.userPostSubmission.findUnique({ where: { id }, select: { status: true } });
    if (!current) return { status: "not_found" as const };
    const { count } = await tx.userPostSubmission.updateMany({
      where: { id, status: "pending" },
      data: { status: review.status, adminNotes: review.adminNotes, reviewedBy: reviewerId, reviewedAt: new Date() },
    });
    if (count === 0) {
      const now = await tx.userPostSubmission.findUniqueOrThrow({ where: { id }, select: { status: true } });
      return { status: "already_reviewed" as const, current: now.status };
    }
    const submission = await tx.userPostSubmission.findUniqueOrThrow({
      where: { id },
      include: { user: { select: { id: true, clerkId: true, email: true } } },
    });
    let pointsAwarded = false;
    if (review.status === "approved") {
      const award = await awardPointsInTx(tx, {
        userId: submission.userId,
        taskType: "upload_post",
        dedupKey: `upload_post:${submission.userId}`,
        metadata: {
          submissionId: submission.id,
          instagramUrl: submission.instagramUrl,
          facebookUrl: submission.facebookUrl,
          tiktokUrl: submission.tiktokUrl,
          twitterUrl: submission.twitterUrl,
          youtubeUrl: submission.youtubeUrl,
        },
        description: "Post about Laneta approved",
      });
      pointsAwarded = award !== null;
    }
    await audit(tx, {
      action: `rewards.post_submission.${review.status}`,
      targetId: id,
      targetType: "UserPostSubmission",
      details: { userId: submission.userId, adminNotes: submission.adminNotes },
    });
    return { status: "ok" as const, submission, pointsAwarded };
  });
}

// ── Bonus ──

/**
 * Admin bonus: a "bonus" PointTransaction (no task, no limits) with the admin
 * in metadata.awardedBy, the total, and station unlocks, as laneta-server.
 * Changed: under the user's points lock like every award, and only for an
 * existing ACTIVE user ("not_found"; laneta-server answered 500 or credited a
 * deleted account). With an idempotency key, a repeat of the same bonus returns the
 * earlier one ("replayed", nothing added); the same key with other points or another
 * reason is "key_conflict".
 */
export async function awardBonusPoints(input: BonusInput, adminId: string, audit: RewardsAudit, db: PrismaClient = prisma) {
  return db.$transaction(async (tx) => {
    await lockUserPoints(tx, input.userId);
    const user = await tx.user.findFirst({ where: { id: input.userId, status: "ACTIVE" }, select: { id: true } });
    if (!user) return { status: "not_found" as const };

    const points = new Prisma.Decimal(input.points.toFixed(2));
    // Idempotency: the key is scoped to the user (dedupKey is unique), and checked under the points lock.
    const dedupKey = input.idempotencyKey ? `bonus:${input.userId}:${input.idempotencyKey}` : null;
    if (dedupKey) {
      const earlier = await tx.pointTransaction.findUnique({ where: { dedupKey } });
      if (earlier) {
        if (!earlier.points.equals(points) || earlier.description !== input.description) return { status: "key_conflict" as const };
        const current = await tx.userPoints.findUnique({ where: { userId: input.userId }, select: { totalPoints: true } });
        return {
          status: "replayed" as const,
          transaction: { ...earlier, points: toPoints(earlier.points) },
          totalPoints: toPoints(current?.totalPoints ?? new Prisma.Decimal(0)),
          unlockedStations: [],
        };
      }
    }

    const transaction = await tx.pointTransaction.create({
      data: { userId: input.userId, type: "bonus", points, description: input.description, dedupKey, metadata: { awardedBy: adminId } },
    });
    const { totalPoints } = await tx.userPoints.upsert({
      where: { userId: input.userId },
      create: { userId: input.userId, totalPoints: points },
      update: { totalPoints: { increment: points } },
      select: { totalPoints: true },
    });
    const unlockedStations = await unlockStations(tx, input.userId, totalPoints);
    await audit(tx, {
      action: "rewards.bonus",
      targetId: input.userId,
      targetType: "User",
      details: { points: input.points, description: input.description, ...(input.idempotencyKey && { idempotencyKey: input.idempotencyKey }) },
    });
    return {
      status: "ok" as const,
      transaction: { ...transaction, points: toPoints(transaction.points) },
      totalPoints: toPoints(totalPoints),
      unlockedStations: unlockedStations.map(formatStation),
    };
  });
}

// ── Stats and users ──

export async function getRewardsStats(db: PrismaClient = prisma) {
  const [distributed, usersWithPoints, pendingStationClaims, pendingSocialClaims, pendingPostSubmissions, topEarners, byType] = await Promise.all([
    db.pointTransaction.aggregate({ where: { type: { in: ["earned", "bonus"] } }, _sum: { points: true } }),
    db.userPoints.count({ where: { totalPoints: { gt: 0 } } }),
    db.userStation.count({ where: { status: "claimed" } }),
    db.socialFollowClaim.count({ where: { status: "pending" } }),
    db.userPostSubmission.count({ where: { status: "pending" } }),
    db.userPoints.findMany({ orderBy: [{ totalPoints: "desc" }, { userId: "asc" }], take: 10, include: { user: { select: USER_SUMMARY } } }),
    db.pointTransaction.groupBy({ by: ["type"], _sum: { points: true }, _count: { id: true } }),
  ]);
  return {
    totalPointsDistributed: toPoints(distributed._sum.points ?? new Prisma.Decimal(0)),
    usersWithPoints,
    pendingStationClaims,
    pendingSocialClaims,
    pendingPostSubmissions,
    topEarners: topEarners.map((e) => ({ userId: e.userId, totalPoints: toPoints(e.totalPoints), user: e.user })),
    transactionsByType: byType.map((t) => ({ type: t.type, totalPoints: toPoints(t._sum.points ?? new Prisma.Decimal(0)), count: t._count.id })),
  };
}

/** Users with points, most first, searchable by email or name, with their station progress. */
export async function listRewardsUsers(search: string | null, page: number, limit: number, db: PrismaClient = prisma) {
  const term = search?.trim();
  const where: Prisma.UserPointsWhereInput = {
    totalPoints: { gt: 0 },
    ...(term && {
      user: {
        OR: [
          { email: { contains: term, mode: "insensitive" } },
          { firstName: { contains: term, mode: "insensitive" } },
          { lastName: { contains: term, mode: "insensitive" } },
        ],
      },
    }),
  };
  const [rows, total] = await Promise.all([
    db.userPoints.findMany({
      where,
      orderBy: [{ totalPoints: "desc" }, { userId: "asc" }],
      skip: (page - 1) * limit,
      take: limit,
      include: {
        user: {
          select: { ...USER_SUMMARY, userStations: { include: { station: { select: { name: true, pointsRequired: true } } } } },
        },
      },
    }),
    db.userPoints.count({ where }),
  ]);
  const users = rows.map((row) => ({
    userId: row.userId,
    totalPoints: toPoints(row.totalPoints),
    user: {
      ...row.user,
      userStations: row.user.userStations.map((us) => ({ ...us, station: { ...us.station, pointsRequired: toPoints(us.station.pointsRequired) } })),
    },
  }));
  return { users, ...pageInfo(total, page, limit) };
}
