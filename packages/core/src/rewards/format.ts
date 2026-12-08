import type { Prisma, RewardStation, UserStation } from "@laneta/db";
import type { getUserTransactions } from "./points";
import type { UserProgress } from "./stations";
import type { TaskForUser } from "./tasks";

/**
 * Points are Decimal(12,2) in the database; the player app reads JSON numbers
 * and does arithmetic on them, so every response converts here.
 */
export function toPoints(value: Prisma.Decimal): number {
  return Number(value.toFixed(2));
}

export function formatTask(task: TaskForUser) {
  return {
    id: task.id,
    type: task.type,
    name: task.name,
    description: task.description,
    rules: task.rules,
    points: toPoints(task.points),
    isActive: task.isActive,
    maxPerUser: task.maxPerUser,
    cooldownHours: task.cooldownHours,
    completedCount: task.completedCount,
    isMaxed: task.isMaxed,
  };
}

/**
 * Only what a history row shows. laneta-server sent every column, including
 * metadata (another user's id for referrals, feedback text) and dedupKey.
 */
export function formatTransactions(totalPoints: Prisma.Decimal, page: Awaited<ReturnType<typeof getUserTransactions>>) {
  return {
    totalPoints: toPoints(totalPoints),
    transactions: page.transactions.map((t) => ({
      id: t.id,
      type: t.type,
      points: toPoints(t.points),
      description: t.description,
      createdAt: t.createdAt,
      task: t.task,
    })),
    total: page.total,
    page: page.page,
    limit: page.limit,
    totalPages: page.totalPages,
  };
}

export function formatProgress(progress: UserProgress) {
  return {
    totalPoints: toPoints(progress.totalPoints),
    stations: progress.stations.map((s) => ({ ...s, pointsRequired: toPoints(s.pointsRequired) })),
    nextStation: progress.nextStation && {
      ...progress.nextStation,
      pointsRequired: toPoints(progress.nextStation.pointsRequired),
      pointsRemaining: toPoints(progress.nextStation.pointsRemaining),
    },
  };
}

export function formatStation(station: RewardStation) {
  return { ...station, pointsRequired: toPoints(station.pointsRequired) };
}

export function formatClaim(userStation: UserStation & { station: RewardStation }) {
  return { ...userStation, station: formatStation(userStation.station) };
}
