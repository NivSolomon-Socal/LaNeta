import { prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { getEmailQueueCounts } from "../email-queue/producer";
import { getRealtimeAdminGateway } from "./gateway";
import { legacySchedulerStatus, readWorkerStatus, type WorkerStatusSnapshot } from "./worker-status";

const ACTIVE = { status: "ACTIVE" } as const;
const DAY = 86_400_000;

/** Watchlist rows count only for active users and events that haven't started. */
const upcoming = () => ({ startTime: { gt: new Date() }, user: ACTIVE });

/**
 * GET /watchlist/stats. Same fields as laneta-server. `scheduler` is the worker's
 * odds-watchlist job in laneta-server's getStatus() shape (isActive, isRunning,
 * lastExecution, schedule), from the status the worker publishes; inactive, with
 * the reason in `schedule`, when there is none.
 */
export async function getWatchlistStats(db: PrismaClient = prisma, worker?: WorkerStatusSnapshot | null) {
  const snapshot = worker === undefined ? await readWorkerStatus() : worker;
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
    scheduler: legacySchedulerStatus(snapshot, "odds-watchlist"),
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

/** No worker status in Redis: the worker is down, or the API has no REDIS_URL. */
export const UNAVAILABLE_WORKER_PART = {
  available: false,
  status: "unknown",
  reason: "No status from the worker (not running, or Redis unreachable)",
} as const;

/**
 * `scheduler` in laneta-server's shape, which the admin app's System page reads
 * without null checks (`scheduler.topEvents.isActive`, `scheduler.digest.schedule`,
 * `scheduler.digest.timezone`). topEvents is the worker's hot-game-alerts job and
 * digest its weekly suppression job. With a worker status, `available` is true and
 * `jobs` lists every cron job; without one, nothing is claimed: inactive, plus the
 * unavailable marker.
 */
export function schedulerHealth(snapshot: WorkerStatusSnapshot | null) {
  const topEvents = legacySchedulerStatus(snapshot, "hot-game-alerts");
  const digest = legacySchedulerStatus(snapshot, "digest");
  const legacy = { topEvents, digest: { ...digest, timezone: digest.timezone ?? "America/Mexico_City" } };
  if (!snapshot) return { ...UNAVAILABLE_WORKER_PART, ...legacy };
  return { available: true, publishedAt: snapshot.publishedAt, ...legacy, jobs: snapshot.cron, queues: snapshot.queues };
}

/** schedulerHealth without a worker status. */
export const SCHEDULER_STATUS_UNKNOWN = schedulerHealth(null);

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
 * BullMQ queue's counts. `scheduler`: the worker's job status (schedulerHealth).
 * `sockets`: presence in Redis (0 and 0 when Redis is down).
 */
export async function getSystemHealth(redis: RedisHealth, db: PrismaClient = prisma, worker?: WorkerStatusSnapshot | null) {
  const mem = process.memoryUsage();
  let postgres: { connected: boolean; error?: string };
  try {
    await db.$queryRaw`SELECT 1`;
    postgres = { connected: true };
  } catch (error) {
    postgres = { connected: false, error: error instanceof Error ? error.message : String(error) };
  }
  const gateway = getRealtimeAdminGateway();
  const [online, totalConnections, emailQueue, snapshot] = await Promise.all([
    gateway.getOnlineUsers(),
    gateway.getConnectionCount(),
    emailQueueHealth(),
    worker === undefined ? readWorkerStatus() : worker,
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
    scheduler: schedulerHealth(snapshot),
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
