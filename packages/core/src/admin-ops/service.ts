import { prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { getRealtimeAdminGateway } from "./gateway";

const ACTIVE = { status: "ACTIVE" } as const;
const DAY = 86_400_000;

/** Watchlist rows count only for active users and events that haven't started. */
const upcoming = () => ({ startTime: { gt: new Date() }, user: ACTIVE });

/**
 * GET /watchlist/stats. Same fields as laneta-server except `scheduler`: the
 * odds watchlist scheduler lives in the worker (not merged), so it is
 * `{ available: false, status: "unknown" }` until then.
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

/** What the worker would report (schedulers, queues) and this app can't know yet. */
export const UNAVAILABLE_WORKER_PART = {
  available: false,
  status: "unknown",
  reason: "Reported by the worker, which is not connected to the API yet",
} as const;

export interface RedisHealth {
  connected: boolean;
  version?: string | null;
  connectedClients?: string | null;
  usedMemory?: string | null;
  error?: string;
}

/**
 * GET /system/health. `redis` comes from the caller (the Redis client lives in
 * the API app). `server` and `postgres` as in laneta-server. `scheduler` and
 * `emailQueue` (BullMQ, schedulers) belong to the worker: each is
 * UNAVAILABLE_WORKER_PART, never made-up numbers. `sockets` come from the
 * realtime gateway (0 and 0 with the no-op default).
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
  const [online, totalConnections] = await Promise.all([gateway.getOnlineUsers(), gateway.getConnectionCount()]);
  return {
    server: {
      uptime: process.uptime(),
      nodeVersion: process.version,
      env: process.env.NODE_ENV || "development",
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
    },
    redis,
    postgres,
    scheduler: UNAVAILABLE_WORKER_PART,
    emailQueue: UNAVAILABLE_WORKER_PART,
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

/** POST /notifications/broadcast: audited as notification.broadcast. `recipientCount` is whoever is connected (0 with the no-op gateway). */
export async function broadcastNotification(
  actor: AdminActor,
  input: { title: string; message: string; type?: string },
  sentBy: string | null,
  db: PrismaClient = prisma,
) {
  const recipientCount = await getRealtimeAdminGateway().broadcastNotification({
    title: input.title,
    message: input.message,
    type: input.type || "info",
    sentBy,
  });
  await recordAdminAction(db, actor, {
    action: "notification.broadcast",
    details: { title: input.title, message: input.message, recipientCount },
  });
  return { recipientCount };
}
