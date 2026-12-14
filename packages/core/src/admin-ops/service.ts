import { prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { getEmailQueueCounts } from "../email-queue/producer";
import { getRealtimeAdminGateway } from "./gateway";

const ACTIVE = { status: "ACTIVE" } as const;
const DAY = 86_400_000;

/** Watchlist rows count only for active users and events that haven't started. */
const upcoming = () => ({ startTime: { gt: new Date() }, user: ACTIVE });

/**
 * GET /watchlist/stats. Same fields as laneta-server except `scheduler`: the
 * odds watchlist scheduler runs in apps/worker, which doesn't publish its
 * status yet, so it is `{ available: false, status: "unknown" }`.
 */
export async function getWatchlistStats(db: PrismaClient = prisma) {
  const where = upcoming();
  const [totalItems, users, events, mostWatched, snapshotsLast24h] = await Promise.all([
    db.watchlistItem.count({ where }),
    db.watchlistItem.groupBy({ by: ["userId"], where }),
    db.watchlistItem.groupBy({ by: ["eventId"], where }),
    db.watchlistItem.groupBy({
      by: ["eventId", "eventName", "sportCode"],
      where,
      _count: { id: true },
      orderBy: { _count: { id: "desc" } },
      take: 10,
    }),
    db.oddsSnapshot.count({ where: { capturedAt: { gt: new Date(Date.now() - DAY) } } }),
  ]);
  return {
    totalItems,
    uniqueUsers: users.length,
    uniqueEvents: events.length,
    mostWatchedEvents: mostWatched.map((e) => ({
      eventId: e.eventId,
      eventName: e.eventName,
      sportCode: e.sportCode,
      watcherCount: e._count.id,
    })),
    snapshotsLast24h,
    scheduler: UNAVAILABLE_WORKER_PART,
  };
}

/** GET /watchlist/items: upcoming items of active users, newest first; page, limit (1-50, default 20), search, sportCode. */
export async function listWatchlistItems(params: URLSearchParams, db: PrismaClient = prisma) {
  const p = Number.parseInt(params.get("page") ?? "", 10);
  const l = Number.parseInt(params.get("limit") ?? "", 10);
  const page = p >= 1 ? p : 1;
  const limit = l >= 1 ? Math.min(l, 50) : 20;
  const search = params.get("search");
  const sportCode = params.get("sportCode");
  const where = {
    ...upcoming(),
    ...(search && {
      OR: [
        { eventName: { contains: search, mode: "insensitive" as const } },
        { selectionName: { contains: search, mode: "insensitive" as const } },
      ],
    }),
    ...(sportCode && { sportCode }),
  };
  const [items, total] = await Promise.all([
    db.watchlistItem.findMany({
      where,
      include: { user: { select: { email: true, firstName: true, lastName: true, clerkId: true } } },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.watchlistItem.count({ where }),
  ]);
  return { items, pagination: { page, limit, total, pages: Math.ceil(total / limit) } };
}

/** What only the worker knows (its schedulers) and doesn't publish yet. */
export const UNAVAILABLE_WORKER_PART = {
  available: false,
  status: "unknown",
  reason: "The worker doesn't publish its scheduler status yet",
} as const;

/**
 * `scheduler` in laneta-server's shape, which the admin app's System page reads
 * without null checks (`scheduler.topEvents.isActive`, `scheduler.digest.schedule`).
 * The cron jobs run in apps/worker, which doesn't publish their status yet, so
 * nothing is claimed: not active, not running, plus the unknown marker.
 * topEvents is now the worker's hot-game-alerts job; the digest isn't ported.
 */
export const SCHEDULER_STATUS_UNKNOWN = {
  ...UNAVAILABLE_WORKER_PART,
  topEvents: { isActive: false, isRunning: false, schedule: "Mon and Thu 09:00 (hot-game alerts, apps/worker): status not reported" },
  digest: { isActive: false, schedule: "Not ported yet (still in laneta-server)", timezone: "America/Mexico_City" },
} as const;

type EmailQueueHealth =
  | { available: true; waiting: number; active: number; completed: number; failed: number }
  | { available: false; reason?: string; error?: string };

/** laneta-server's emailQueue block: the BullMQ `email` queue's counts, or why there are none. */
async function emailQueueHealth(): Promise<EmailQueueHealth> {
  try {
    const counts = await getEmailQueueCounts();
    return counts ? { available: true, ...counts } : { available: false, reason: "REDIS_URL is not set: emails are sent without a queue" };
  } catch (error) {
    return { available: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export interface RedisHealth {
  connected: boolean;
  version?: string | null;
  connectedClients?: string | null;
  usedMemory?: string | null;
  error?: string;
}

/**
 * GET /system/health. `redis` comes from the caller (the Redis client lives in
 * the API app). `server` and `postgres` as in laneta-server. `emailQueue`: the
 * BullMQ queue's counts. `scheduler`: SCHEDULER_STATUS_UNKNOWN until the worker
 * publishes it. `sockets`: presence in Redis (0 and 0 when Redis is down).
 */
export async function getSystemHealth(redis: RedisHealth, db: PrismaClient = prisma) {
  const mem = process.memoryUsage();
  let postgres: { connected: boolean; error?: string };
  try {
    await db.$queryRaw`SELECT 1`;
    postgres = { connected: true };
  } catch (error) {
    postgres = { connected: false, error: error instanceof Error ? error.message : String(error) };
  }
  const gateway = getRealtimeAdminGateway();
  const [online, totalConnections, emailQueue] = await Promise.all([
    gateway.getOnlineUsers(),
    gateway.getConnectionCount(),
    emailQueueHealth(),
  ]);
  return {
    server: {
      uptime: process.uptime(),
      nodeVersion: process.version,
      env: process.env.NODE_ENV || "development",
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    },
    redis,
    postgres,
    scheduler: SCHEDULER_STATUS_UNKNOWN,
    emailQueue,
    sockets: { onlineUsers: online.length, totalConnections },
  };
}

/** GET /notifications/online-users: `count` of connected users and the active ones among them, with their socket counts. */
export async function getOnlineUsers(db: PrismaClient = prisma) {
  const online = await getRealtimeAdminGateway().getOnlineUsers();
  if (online.length === 0) return { count: 0, users: [] };
  const rows = await db.user.findMany({
    where: { clerkId: { in: online.map((u) => u.clerkId) }, ...ACTIVE },
    select: { id: true, clerkId: true, email: true, firstName: true, lastName: true, imageUrl: true },
  });
  const sockets = new Map(online.map((u) => [u.clerkId, u.socketCount]));
  return { count: online.length, users: rows.map((u) => ({ ...u, socketCount: sockets.get(u.clerkId) ?? 0 })) };
}

/**
 * POST /notifications/broadcast: audited as notification.broadcast (the admin is the
 * audit row's adminId; users get only title, message, type). `recipientCount`: users
 * online when it was sent.
 */
export async function broadcastNotification(
  actor: AdminActor,
  input: { title: string; message: string; type?: string },
  db: PrismaClient = prisma,
) {
  const recipientCount = await getRealtimeAdminGateway().broadcastNotification({
    title: input.title,
    message: input.message,
    type: input.type || "info",
  });
  await recordAdminAction(db, actor, {
    action: "notification.broadcast",
    details: { title: input.title, message: input.message, recipientCount },
  });
  return { recipientCount };
}
