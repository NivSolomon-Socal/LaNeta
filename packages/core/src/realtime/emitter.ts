import { Emitter } from "@socket.io/redis-emitter";
import { getSharedRedisClient, type RedisClient } from "@laneta/redis";
import { rooms, type ServerEventName, type ServerEventPayloads } from "@laneta/types";
import * as presence from "./presence";

/**
 * Publishing side of live events. Callable from anywhere (API route handlers,
 * core services, the worker): it writes to Redis and the worker's Socket.io
 * servers (Redis adapter) deliver to the browsers. Nothing here ever throws:
 * a realtime hiccup must not fail the request that triggered it.
 */

let injected: RedisClient | undefined;
let emitter: Emitter | undefined;
let emitterFor: RedisClient | undefined;

/** Tests can inject a connection; otherwise the shared `@laneta/redis` client for REDIS_URL is used. */
export function setRealtimeRedis(client: RedisClient | undefined): void {
  injected = client;
  emitter = undefined;
  emitterFor = undefined;
}

// The shared client fails fast while Redis is down, the same idea as
// laneta-server's "socket not initialized" no-op.
function connection(): RedisClient | undefined {
  return injected ?? getSharedRedisClient() ?? undefined;
}

function io(): Emitter | undefined {
  const client = connection();
  if (!client) return undefined;
  // The emitter fires publish() and drops the promise, so a Redis outage would surface as an
  // unhandled rejection. Wrap publish so the failure is logged and swallowed instead.
  const safe = {
    publish: (channel: string, message: string | Buffer) =>
      client.publish(channel, message).catch((e: Error) => {
        console.warn("[realtime] publish failed:", e.message);
        return 0;
      }),
  };
  if (!emitter || emitterFor !== client) {
    emitter = new Emitter(safe as unknown as RedisClient);
    emitterFor = client;
  }
  return emitter;
}

type Payload<E extends ServerEventName> = ServerEventPayloads[E];

function publish<E extends ServerEventName>(room: string | undefined, event: E, data: Payload<E>): void {
  try {
    const target = io();
    if (!target) return;
    const body = { ...data, timestamp: Date.now() };
    (room ? target.to(room) : target).emit(event, body);
  } catch (error) {
    console.warn(`[realtime] could not publish ${event}:`, (error as Error).message);
  }
}

export function emitToUser<E extends ServerEventName>(clerkId: string, event: E, data: Payload<E>): void {
  publish(rooms.user(clerkId), event, data);
}

export function emitToRoom<E extends ServerEventName>(room: string, event: E, data: Payload<E>): void {
  publish(room, event, data);
}

export function emitToAdmins<E extends ServerEventName>(event: E, data: Payload<E>): void {
  publish(rooms.admin, event, data);
}

export function emitToAll<E extends ServerEventName>(event: E, data: Payload<E>): void {
  publish(undefined, event, data);
}

/** Presence reads. Return empty/false when Redis is unavailable. */
async function read<T>(fallback: T, fn: (client: RedisClient) => Promise<T>): Promise<T> {
  const client = connection();
  if (!client) return fallback;
  try {
    return await fn(client);
  } catch (error) {
    console.warn("[realtime] presence read failed:", (error as Error).message);
    return fallback;
  }
}

export const isUserOnline = (clerkId: string) => read(false, (c) => presence.isUserOnline(c, clerkId));
/**
 * Like isUserOnline, but a Redis error or timeout is thrown instead of read as "offline", for
 * callers that act on "offline" (an email) and would rather skip than act on a guess.
 * Without a Redis connection at all it is false: nobody can be online.
 */
export async function isUserOnlineOrThrow(clerkId: string): Promise<boolean> {
  const client = connection();
  if (!client) return false;
  return presence.isUserOnline(client, clerkId);
}
export const getOnlineUserIds = () => read<string[]>([], (c) => presence.getOnlineUserIds(c));
export const getOnlineUsersCount = () => read(0, (c) => presence.getOnlineUsersCount(c));
/** Live sockets per Clerk id ({} when Redis is unavailable). */
export const getSocketCountsByUser = () => read<Record<string, number>>({}, (c) => presence.getSocketCountsByUser(c));
export const getUserSocketCount = (clerkId: string) => read(0, (c) => presence.getUserSocketCount(c, clerkId));
/** All open sockets across every worker (laneta-server's `io.engine.clientsCount`, `totalConnections` in admin stats). */
export const getConnectionCount = () => read(0, (c) => presence.getConnectionCount(c));
