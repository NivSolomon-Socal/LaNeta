import type { RedisClient as Redis } from "@laneta/redis";

/**
 * Who is online, shared by every worker replica and readable from the API.
 * One sorted set: member "<clerkId>|<socketId>", score = when it expires (ms).
 * The worker refreshes live sockets on a heartbeat, so a crashed worker's
 * sockets fall out within PRESENCE_TTL_MS instead of staying "online" forever.
 */
const KEY = "presence:sockets";
export const PRESENCE_TTL_MS = 60_000;

const member = (clerkId: string, socketId: string) => `${clerkId}|${socketId}`;

export async function touchPresence(redis: Redis, clerkId: string, socketId: string, now = Date.now()): Promise<void> {
  await redis.zadd(KEY, now + PRESENCE_TTL_MS, member(clerkId, socketId));
}

export async function removePresence(redis: Redis, clerkId: string, socketId: string): Promise<void> {
  await redis.zrem(KEY, member(clerkId, socketId));
}

async function liveMembers(redis: Redis, now: number): Promise<string[]> {
  // Prune expired entries as a side effect so the set can't grow without bound.
  await redis.zremrangebyscore(KEY, "-inf", now);
  return redis.zrangebyscore(KEY, `(${now}`, "+inf");
}

const clerkIdOf = (m: string) => m.slice(0, m.indexOf("|"));

export async function getOnlineUserIds(redis: Redis, now = Date.now()): Promise<string[]> {
  return [...new Set((await liveMembers(redis, now)).map(clerkIdOf))];
}

export async function getOnlineUsersCount(redis: Redis, now = Date.now()): Promise<number> {
  return (await getOnlineUserIds(redis, now)).length;
}

export async function getConnectionCount(redis: Redis, now = Date.now()): Promise<number> {
  return (await liveMembers(redis, now)).length;
}

/** Live sockets per Clerk id, from one read (admin "online users" with their tab counts). */
export async function getSocketCountsByUser(redis: Redis, now = Date.now()): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const m of await liveMembers(redis, now)) {
    const id = clerkIdOf(m);
    counts[id] = (counts[id] ?? 0) + 1;
  }
  return counts;
}

export async function getUserSocketCount(redis: Redis, clerkId: string, now = Date.now()): Promise<number> {
  return (await liveMembers(redis, now)).filter((m) => clerkIdOf(m) === clerkId).length;
}

export async function isUserOnline(redis: Redis, clerkId: string, now = Date.now()): Promise<boolean> {
  return (await getUserSocketCount(redis, clerkId, now)) > 0;
}
