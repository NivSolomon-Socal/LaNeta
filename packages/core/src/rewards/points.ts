import { Prisma, prisma, type PointTransaction, type PrismaClient, type RewardTaskType } from "@laneta/db";

export type Tx = Prisma.TransactionClient;

export interface AwardPointsInput {
  /** Who earns the points. */
  userId: string;
  taskType: RewardTaskType;
  /** Globally unique: embed the user or entity id, e.g. "feedback:<userId>" or "comment:<commentId>". */
  dedupKey?: string;
  metadata?: Prisma.InputJsonValue;
  /** Defaults to the task's name. */
  description?: string;
}

export interface UnlockedStation {
  id: string;
  name: string;
  prizeName: string;
  pointsRequired: Prisma.Decimal;
}

export interface AwardPointsResult {
  transaction: PointTransaction;
  totalPoints: Prisma.Decimal;
  unlockedStations: UnlockedStation[];
}

/**
 * Serializes every points write for one user until the transaction ends.
 * laneta-server checked dedup, max-per-user and cooldown outside its
 * transaction with no lock, so two parallel requests could both earn.
 */
export async function lockUserPoints(tx: Tx, userId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`points:${userId}`}, 0))`;
}

/**
 * Creates a UserStation (available) for every active station the user's total
 * now reaches and that isn't unlocked yet. Call with the user's points lock held.
 */
export async function unlockStations(tx: Tx, userId: string, totalPoints: Prisma.Decimal): Promise<UnlockedStation[]> {
  const reached = await tx.rewardStation.findMany({
    where: { isActive: true, pointsRequired: { lte: totalPoints } },
    select: { id: true, name: true, prizeName: true, pointsRequired: true },
    orderBy: { pointsRequired: "asc" },
  });
  if (reached.length === 0) return [];

  const existing = await tx.userStation.findMany({
    where: { userId, stationId: { in: reached.map((s) => s.id) } },
    select: { stationId: true },
  });
  const already = new Set(existing.map((s) => s.stationId));
  const unlocked = reached.filter((s) => !already.has(s.id));
  if (unlocked.length > 0) {
    const unlockedAt = new Date();
    await tx.userStation.createMany({
      data: unlocked.map((s) => ({ userId, stationId: s.id, status: "available" as const, unlockedAt })),
    });
  }
  return unlocked;
}

/**
 * awardPoints inside a caller's transaction (e.g. applyReferral). Returns null,
 * writing nothing, when the user isn't ACTIVE, the task is missing or inactive,
 * the dedup key was used, the per-user maximum is reached, or the task's
 * cooldown hasn't passed (an award exactly cooldownHours ago still blocks,
 * as in laneta-server).
 */
export async function awardPointsInTx(tx: Tx, input: AwardPointsInput): Promise<AwardPointsResult | null> {
  const { userId, taskType, dedupKey } = input;
  await lockUserPoints(tx, userId);

  const user = await tx.user.findFirst({ where: { id: userId, status: "ACTIVE" }, select: { id: true } });
  if (!user) return null;

  const task = await tx.rewardTask.findUnique({ where: { type: taskType } });
  if (!task?.isActive) return null;

  if (dedupKey && (await tx.pointTransaction.findUnique({ where: { dedupKey }, select: { id: true } }))) return null;

  const earned = { userId, taskId: task.id, type: "earned" as const };
  if (task.maxPerUser != null && (await tx.pointTransaction.count({ where: earned })) >= task.maxPerUser) return null;

  if (task.cooldownHours != null) {
    const since = new Date(Date.now() - task.cooldownHours * 3_600_000);
    const recent = await tx.pointTransaction.findFirst({ where: { ...earned, createdAt: { gte: since } }, select: { id: true } });
    if (recent) return null;
  }

  const transaction = await tx.pointTransaction.create({
    data: {
      ...earned,
      points: task.points,
      description: input.description || task.name,
      dedupKey: dedupKey ?? null,
      ...(input.metadata !== undefined && { metadata: input.metadata }),
    },
  });
  const { totalPoints } = await tx.userPoints.upsert({
    where: { userId },
    create: { userId, totalPoints: task.points },
    update: { totalPoints: { increment: task.points } },
    select: { totalPoints: true },
  });
  const unlockedStations = await unlockStations(tx, userId, totalPoints);

  return { transaction, totalPoints, unlockedStations };
}

/**
 * The only writer of earned points. In one transaction, under a per-user lock:
 * checks the task, dedup, max-per-user and cooldown, records the
 * PointTransaction, adds to UserPoints.totalPoints, and unlocks reached stations.
 * Returns null when skipped (see awardPointsInTx).
 *
 * Not ported yet: the rewards:points_earned socket event (worker) and the
 * PostHog reward_points_earned event.
 */
export async function awardPoints(input: AwardPointsInput, db: PrismaClient = prisma): Promise<AwardPointsResult | null> {
  try {
    return await db.$transaction((tx) => awardPointsInTx(tx, input));
  } catch (error) {
    // The same dedup key awarded to another user at the same moment (different
    // locks): the unique index decides, and the loser is a skip, not an error.
    // Any other unique violation is a real error.
    if (isDedupKeyConflict(error)) return null;
    throw error;
  }
}

const DEDUP_KEY_INDEX = "PointTransaction_dedupKey_key";

/**
 * True for a unique violation on PointTransaction.dedupKey only. With Prisma 7's
 * driver adapter the index is in meta.driverAdapterError.cause.constraint;
 * meta.target is checked too in case the client reports it that way.
 */
export function isDedupKeyConflict(error: unknown): boolean {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") return false;
  const meta = error.meta as
    | { target?: unknown; driverAdapterError?: { cause?: { constraint?: { index?: unknown; fields?: unknown } } } }
    | undefined;
  const target = meta?.target;
  if (target === DEDUP_KEY_INDEX || (Array.isArray(target) && target.includes("dedupKey"))) return true;
  const constraint = meta?.driverAdapterError?.cause?.constraint;
  return (
    constraint?.index === DEDUP_KEY_INDEX ||
    (Array.isArray(constraint?.fields) && constraint.fields.some((f) => String(f).replaceAll('"', "") === "dedupKey"))
  );
}

export async function getUserTotalPoints(userId: string, db: PrismaClient = prisma): Promise<Prisma.Decimal> {
  const row = await db.userPoints.findUnique({ where: { userId }, select: { totalPoints: true } });
  return row?.totalPoints ?? new Prisma.Decimal(0);
}

export interface Paging {
  page: number;
  limit: number;
}

/** The user's point history, newest first, with the task's type and name. */
export async function getUserTransactions(userId: string, { page, limit }: Paging, db: PrismaClient = prisma) {
  const where = { userId };
  const [transactions, total] = await Promise.all([
    db.pointTransaction.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: { task: { select: { type: true, name: true } } },
    }),
    db.pointTransaction.count({ where }),
  ]);
  return { transactions, total, page, limit, totalPages: Math.ceil(total / limit) };
}
