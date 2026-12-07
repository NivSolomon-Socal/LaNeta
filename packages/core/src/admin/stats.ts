import { prisma, type PrismaClient } from "@laneta/db";

const ACTIVE = { status: "ACTIVE" } as const;
const DAY = 86_400_000;

/**
 * GET /api/admin/stats: the same metrics as laneta-server, over active users.
 * Not ported yet: onlineUsers is 0 until Socket.io runs in the worker.
 */
export async function getAdminStats(db: PrismaClient = prisma) {
  const now = Date.now();
  const [total, last7, last30, onboarded, alertsEnabled, roles, subscriptions, recentUsers] = await Promise.all([
    db.user.count({ where: ACTIVE }),
    db.user.count({ where: { ...ACTIVE, createdAt: { gte: new Date(now - 7 * DAY) } } }),
    db.user.count({ where: { ...ACTIVE, createdAt: { gte: new Date(now - 30 * DAY) } } }),
    db.user.count({ where: { ...ACTIVE, onboardingCompleted: true } }),
    db.userPreferences.count({ where: { alerts: true, user: ACTIVE } }),
    db.user.groupBy({ by: ["role"], where: ACTIVE, _count: { _all: true } }),
    db.subscription.findMany({ select: { type: true, _count: { select: { users: { where: ACTIVE } } } } }),
    db.user.findMany({
      where: ACTIVE,
      orderBy: { createdAt: "desc" },
      take: 10,
      select: { id: true, email: true, firstName: true, lastName: true, imageUrl: true, role: true, createdAt: true },
    }),
  ]);

  const usersByRole = Object.fromEntries(roles.map((r) => [r.role, r._count._all]));
  const usersBySubscription: Record<string, number> = Object.fromEntries(subscriptions.map((s) => [s.type, s._count.users]));
  const assigned = Object.values(usersBySubscription).reduce((sum, n) => sum + n, 0);
  if (assigned < total) usersBySubscription.none = total - assigned;

  return {
    totalUsers: total,
    newUsersLast7Days: last7,
    newUsersLast30Days: last30,
    onlineUsers: 0,
    onboardingCompleted: onboarded,
    alertsEnabled,
    usersByRole,
    usersBySubscription,
    recentUsers,
  };
}

/**
 * GET /api/admin/stats/trends?days=7..365 (default 30): DailyStats snapshots, oldest first.
 * Empty until the daily snapshot job moves to the worker.
 */
export async function getStatsTrends(daysParam: string | null, db: PrismaClient = prisma) {
  const days = Math.min(365, Math.max(7, Number.parseInt(daysParam ?? "", 10) || 30));
  const snapshots = await db.dailyStats.findMany({
    where: { date: { gte: new Date(Date.now() - days * DAY) } },
    orderBy: { date: "asc" },
  });
  return { days, snapshots };
}
