import { getConnectionCount, getOnlineUserIds, getOnlineUsersCount, emitToAdmins, emitToAll, emitToRoom, emitToUser, getUserSocketCount, isUserOnline, isUserOnlineOrThrow, setRealtimeRedis } from "@laneta/core/realtime";
import { createRedisClient } from "@laneta/redis";
import { rooms } from "@laneta/types";
import { Redis } from "ioredis";
import type { AddressInfo } from "node:net";
import { io as connect, type Socket } from "socket.io-client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createWorkerServer } from "./server";

/**
 * Full flow against a real Redis: set TEST_REDIS_URL (e.g. redis://127.0.0.1:6390).
 * Without it the suite is skipped.
 */
const url = process.env.TEST_REDIS_URL;
const d = url ? describe : describe.skip;

const roles: Record<string, string> = { user_admin: "admin", user_super: "superadmin", user_plain: "user" };
const onlineStamped: string[] = [];

d("worker + realtime over Redis", () => {
  let redis: Redis;
  let publisher: Redis;
  let worker: ReturnType<typeof createWorkerServer>;
  let base: string;
  const sockets: Socket[] = [];

  beforeAll(async () => {
    redis = new Redis(url as string);
    publisher = new Redis(url as string);
    await redis.del("presence:sockets"); // only this suite's key: other suites share the database
    setRealtimeRedis(publisher); // the "API" side: a separate connection, as in production
    worker = createWorkerServer({
      redis,
      verifyToken: async (t) => (t.startsWith("tok:") ? t.slice(4) : null),
      getRole: async (id) => roles[id] ?? null,
      onUserOnline: async (id) => void onlineStamped.push(id),
      corsOrigin: true,
      heartbeatMs: 100,
      health: () => ({ jobs: [{ name: "probe" }] }),
    });
    await new Promise<void>((r) => worker.httpServer.listen(0, r));
    base = `http://127.0.0.1:${(worker.httpServer.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    for (const s of sockets) s.close();
    await worker.close();
    setRealtimeRedis(undefined);
    publisher.disconnect();
    redis.disconnect();
  });

  async function client(clerkId: string, token = `tok:${clerkId}`): Promise<Socket> {
    const s = connect(base, { auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
    sockets.push(s);
    await new Promise<void>((res, rej) => {
      s.once("connected", () => res());
      s.once("connect_error", rej);
    });
    return s;
  }
  const next = <T = any>(s: Socket, ev: string) => new Promise<T>((r) => s.once(ev, r));
  const silent = (s: Socket, ev: string, ms = 300) =>
    new Promise<boolean>((r) => {
      let got = false;
      s.once(ev, () => (got = true));
      setTimeout(() => r(!got), ms);
    });
  const settle = (ms = 150) => new Promise((r) => setTimeout(r, ms));

  it("rejects a missing or invalid token", async () => {
    for (const auth of [{}, { token: "garbage" }, { clerkId: "user_x" }]) {
      const s = connect(base, { auth, transports: ["websocket"], reconnection: false, forceNew: true });
      sockets.push(s);
      const err = await new Promise<Error>((r) => s.once("connect_error", r));
      expect(err.message).toMatch(/Authentication/);
    }
  });

  it("uses the verified identity, not a clerkId the client claims", async () => {
    const s = connect(base, { auth: { token: "tok:user_a", clerkId: "user_victim" }, transports: ["websocket"], reconnection: false, forceNew: true });
    sockets.push(s);
    await next(s, "connected");
    const victim = await client("user_victim");
    const got = silent(victim, "notification");
    emitToUser("user_victim", "notification", { message: "for victim" });
    const forA = next(s, "notification");
    emitToUser("user_a", "notification", { message: "for a" });
    expect((await forA).message).toBe("for a");
    expect(await got).toBe(false); // victim did get theirs
  });

  it("emitToUser from the API side reaches only that user, and stamps lastSignedIn once per connect", async () => {
    const a = await client("user_1");
    const b = await client("user_2");
    expect(onlineStamped).toContain("user_1");
    const quiet = silent(b, "rewards:points_earned");
    const got = next(a, "rewards:points_earned");
    emitToUser("user_1", "rewards:points_earned", { points: 25 });
    const msg = await got;
    expect(msg.points).toBe(25);
    expect(typeof msg.timestamp).toBe("number");
    expect(await quiet).toBe(true);
  });

  it("comment rooms: join, receive, leave", async () => {
    const a = await client("user_c1");
    const b = await client("user_c2");
    a.emit("join:comments", "evt1");
    b.emit("join:comments", "evt2");
    await settle();
    const gotA = next(a, "comment:new");
    const quietB = silent(b, "comment:new");
    emitToRoom(rooms.comments("evt1"), "comment:new", { comment: { id: "c" }, parentId: null });
    expect((await gotA).comment).toEqual({ id: "c" });
    expect(await quietB).toBe(true);
    a.emit("leave:comments", "evt1");
    await settle();
    const quietA = silent(a, "comment:new");
    emitToRoom(rooms.comments("evt1"), "comment:new", { comment: {}, parentId: null });
    expect(await quietA).toBe(true);
  });

  it("join:admin is role-gated; admins get admin events, plain users do not", async () => {
    const admin = await client("user_admin");
    const sup = await client("user_super");
    const plain = await client("user_plain");
    const joined = next(admin, "admin:joined");
    admin.emit("join:admin");
    sup.emit("join:admin");
    plain.emit("join:admin");
    expect(await joined).toMatchObject({ success: true });
    await settle();
    const a = next(admin, "user:created");
    const s = next(sup, "user:created");
    const quiet = silent(plain, "user:created");
    emitToAdmins("user:created", { email: "x@y.z" });
    expect((await a).email).toBe("x@y.z");
    await s;
    expect(await quiet).toBe(true);
  });

  it("alerts channel subscription", async () => {
    const a = await client("user_al");
    a.emit("subscribe:alerts", { sportsAlerts: true });
    await settle();
    const got = next(a, "notification");
    emitToRoom(rooms.sportsAlerts, "notification", { message: "odds moved" });
    expect((await got).message).toBe("odds moved");
    a.emit("unsubscribe:alerts", { sportsAlerts: true });
    await settle();
    const quiet = silent(a, "notification");
    emitToRoom(rooms.sportsAlerts, "notification", { message: "again" });
    expect(await quiet).toBe(true);
  });

  it("emitToAll reaches everyone; ping gets pong", async () => {
    const a = await client("user_all1");
    const b = await client("user_all2");
    const both = Promise.all([next(a, "system"), next(b, "system")]);
    emitToAll("system", { message: "maintenance" });
    expect((await both).map((m) => m.message)).toEqual(["maintenance", "maintenance"]);
    const pong = next(a, "pong");
    a.emit("ping");
    expect(typeof (await pong).timestamp).toBe("number");
  });

  it("presence is readable from the API side, counts sockets, and clears on disconnect", async () => {
    const one = await client("user_p");
    const two = await client("user_p");
    await settle();
    expect(await isUserOnline("user_p")).toBe(true);
    expect(await getUserSocketCount("user_p")).toBe(2);
    expect(await getOnlineUserIds()).toContain("user_p");
    expect(await getOnlineUsersCount()).toBeGreaterThan(0);
    const total = await getConnectionCount();
    expect(total).toBeGreaterThanOrEqual(2);
    one.close();
    await settle();
    expect(await getUserSocketCount("user_p")).toBe(1);
    expect(await getConnectionCount()).toBe(total - 1);
    two.close();
    await settle();
    expect(await isUserOnline("user_p")).toBe(false);
  });

  it("heartbeat keeps a connected socket online past its TTL window", async () => {
    const s = await client("user_hb");
    const [m] = await redis.zrange("presence:sockets", 0, -1, "WITHSCORES").then((r) => r.filter((_, i) => i % 2 === 0 && r[i]?.startsWith("user_hb|")));
    const before = Number(await redis.zscore("presence:sockets", m as string));
    await settle(350);
    const after = Number(await redis.zscore("presence:sockets", m as string));
    expect(after).toBeGreaterThan(before);
    expect(s.connected).toBe(true);
  });

  it("emitting never throws when Redis is unavailable", async () => {
    const dead = new Redis("redis://127.0.0.1:1", { maxRetriesPerRequest: 1, enableOfflineQueue: false, lazyConnect: true });
    dead.on("error", () => {});
    setRealtimeRedis(dead);
    expect(() => emitToUser("user_1", "notification", { message: "x" })).not.toThrow();
    expect(await isUserOnline("user_1")).toBe(false);
    // The strict read doesn't pass an outage off as "offline".
    await expect(isUserOnlineOrThrow("user_1")).rejects.toThrow();
    expect(await getOnlineUsersCount()).toBe(0);
    expect(await getConnectionCount()).toBe(0);
    dead.disconnect();
    setRealtimeRedis(publisher);
  });

  it("serves /health with Redis status and the jobs' status", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", redis: "ok", jobs: [{ name: "probe" }] });
  });

  it("/health is 503 while Redis is down", async () => {
    const deadRedis = createRedisClient("redis://127.0.0.1:1", { blocking: true });
    const down = createWorkerServer({
      redis: deadRedis,
      verifyToken: async () => null,
      getRole: async () => null,
    });
    await new Promise<void>((r) => down.httpServer.listen(0, r));
    try {
      const res = await fetch(`http://127.0.0.1:${(down.httpServer.address() as AddressInfo).port}/health`);
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ status: "degraded", redis: "down" });
    } finally {
      await down.close();
      deadRedis.disconnect();
    }
  });
});
