import { prisma, type PrismaClient } from "@laneta/db";

/**
 * Every task (inactive ones too, as in laneta-server), ordered by sortOrder,
 * with how many times this user earned it and whether the per-user maximum
 * is reached.
 */
export async function getTasksForUser(userId: string, db: PrismaClient = prisma) {
  const [tasks, counts] = await Promise.all([
    db.rewardTask.findMany({ orderBy: { sortOrder: "asc" } }),
    db.pointTransaction.groupBy({
      by: ["taskId"],
      where: { userId, type: "earned", taskId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const completed = new Map(counts.map((c) => [c.taskId, c._count._all]));
  return tasks.map((task) => {
    const completedCount = completed.get(task.id) ?? 0;
    return {
      ...task,
      completedCount,
      isMaxed: task.maxPerUser != null && completedCount >= task.maxPerUser,
    };
  });
}

export type TaskForUser = Awaited<ReturnType<typeof getTasksForUser>>[number];
