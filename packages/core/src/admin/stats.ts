import { prisma, type PrismaClient } from "@laneta/db";
import { getRealtimeAdminGateway } from "../admin-ops/gateway";

const ACTIVE = { status: "ACTIVE" } as const;
const DAY = 86_400_000;

/**
 * GET /api/admin/stats: the same metrics as laneta-server, over active users.
 * onlineUsers: users with a live Socket.io connection (presence in Redis, 0 when it is down).
 */
export async function getAdminStats(db: PrismaClient = prisma) {
  const now = Date.now();
  const [online, total, last7, last30, onboarded, alertsEnabled, roles, subscriptions, recentUsers] = await Promise.all([
    getRealtimeAdminGateway().getOnlineUsers(),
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
    onlineUsers: online.length,
    onboardingCompleted: onboarded,
    alertsEnabled,
    usersByRole,
    usersBySubscription,
    recentUsers,
  };
}
