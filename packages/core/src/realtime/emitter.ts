import { Emitter } from "@socket.io/redis-emitter";
import { rooms, type ServerEventName, type ServerEventPayloads } from "@laneta/types";
import { Redis } from "ioredis";
import * as presence from "./presence";

/**
 * Publishing side of live events. Callable from anywhere (API route handlers,
 * core services, the worker): it writes to Redis and the worker's Socket.io
 * servers (Redis adapter) deliver to the browsers. Nothing here ever throws:
 * a realtime hiccup must not fail the request that triggered it.
 */

let redis: Redis | undefined;
let emitter: Emitter | undefined;

/** Tests and the worker can inject a connection; otherwise REDIS_URL is used on first emit. */
export function setRealtimeRedis(client: Redis | undefined): void {
  redis = client;
  emitter = undefined;
}

function connection(): Redis | undefined {
  if (redis) return redis;
  const url = process.env.REDIS_URL;
  if (!url) return undefined;
  // Fail fast while Redis is down, same idea as laneta-server's "socket not initialized" no-op.
  redis = new Redis(url, { maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 1_000 });
  redis.on("error", (error) => console.warn("[realtime] redis:", error.message));
  return redis;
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
  emitter ??= new Emitter(safe as unknown as Redis);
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
async function read<T>(fallback: T, fn: (client: Redis) => Promise<T>): Promise<T> {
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
export const getOnlineUserIds = () => read<string[]>([], (c) => presence.getOnlineUserIds(c));
export const getOnlineUsersCount = () => read(0, (c) => presence.getOnlineUsersCount(c));
export const getUserSocketCount = (clerkId: string) => read(0, (c) => presence.getUserSocketCount(c, clerkId));
