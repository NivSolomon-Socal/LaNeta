import { randomUUID } from "node:crypto";
import { loadBannedWords } from "@laneta/core/comments-admin";
import { noopRealtimeGateway, type RealtimeAdminGateway, setRealtimeAdminGateway } from "@laneta/core/admin-ops";
import { type EmailQueueLike, setEmailQueue } from "@laneta/core/email-queue";
import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser as createUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));

const commentsAll = await import("./comments/all/route");
const commentsReports = await import("./comments/reports/route");
const commentsFlagged = await import("./comments/flagged/route");
const commentsStats = await import("./comments/stats/route");
const commentStatus = await import("./comments/[id]/status/route");
const commentBan = await import("./comments/ban/route");
const commentUnban = await import("./comments/ban/[userId]/route");
const bannedWords = await import("./banned-words/route");
const bannedWord = await import("./banned-words/[id]/route");
const watchlistStats = await import("./watchlist/stats/route");
const watchlistItems = await import("./watchlist/items/route");
const health = await import("./system/health/route");
const onlineUsers = await import("./notifications/online-users/route");
const broadcast = await import("./notifications/broadcast/route");
const stats = await import("./stats/route");

type Who = "user" | "admin" | "superadmin";
function req(path: string, init: { method?: string; body?: unknown } = {}) {
  return new Request(`http://localhost/api${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: "Bearer valid", "content-type": "application/json" },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
}
const params = (p: Record<string, string>) => ({ params: Promise.resolve(p) });

const userIds: string[] = [];
const wordIds: string[] = [];
async function makeUser(overrides: Parameters<typeof createUser>[0] = {}) {
  const u = await createUser(overrides);
  userIds.push(u.id);
  return u;
}
async function signIn(who: Who) {
  const u = await makeUser({ role: who });
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}
const token = () => `tok${randomUUID().replaceAll("-", "")}`;
const makeComment = (userId: string, content: string, extra: { parentId?: string; status?: "active" | "flagged" | "removed"; createdAt?: Date } = {}) =>
  testDb.comment.create({ data: { userId, eventId: `ev_${token()}`, content, ...extra } });

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  verifyToken.mockReset();
  setRateLimiter(new MemoryRateLimiter());
});
afterEach(async () => {
  setRateLimiter(undefined);
  setRealtimeAdminGateway();
  const ids = userIds.splice(0);
  await testDb.auditLog.deleteMany({ where: { OR: [{ targetId: { in: [...ids, ...wordIds] } }, { adminId: { in: ids } }] } });
  await testDb.bannedWord.deleteMany({ where: { id: { in: wordIds.splice(0) } } });
  await cleanupTestUsers(); // comments, reports, bans and watchlist items cascade
});
afterAll(() => testDb.$disconnect());

describe("access", () => {
  it("plain users get 403; system health is superadmin only", async () => {
    await signIn("user");
    expect((await commentsStats.GET(req("/admin/comments/stats"), routeCtx)).status).toBe(403);
    expect((await watchlistItems.GET(req("/admin/watchlist/items"), routeCtx)).status).toBe(403);

    await signIn("admin");
    expect((await health.GET(req("/admin/system/health"), routeCtx)).status).toBe(403);
    expect((await commentsStats.GET(req("/admin/comments/stats"), routeCtx)).status).toBe(200);
  });
});

describe("comment moderation", () => {
  it("lists top-level comments with replies, filtered by search and status", async () => {
    await signIn("admin");
    const author = await makeUser();
    const t = token();
    const parent = await makeComment(author.id, `hello ${t}`);
    await makeComment(author.id, "a reply", { parentId: parent.id });
    await makeComment(author.id, `other ${t}`, { status: "flagged" });

    const res = await commentsAll.GET(req(`/admin/comments/all?search=${t}&status=active`), routeCtx);
    const { data } = await res.json();
    expect(data.hasMore).toBe(false);
    expect(data.comments.map((c: { id: string }) => c.id)).toEqual([parent.id]);
    expect(data.comments[0].replies).toHaveLength(1);
    expect(data.comments[0].user.email).toBe(author.email);

    const bad = await commentsAll.GET(req("/admin/comments/all?status=nope"), routeCtx);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ success: false, error: "Invalid status" });
  });

  it("pages with cursor and limit, also when rows share a timestamp", async () => {
    await signIn("admin");
    const author = await makeUser();
    const t = token();
    // Same createdAt: the id tie-breaker keeps the order stable, so the cursor neither skips nor repeats a row.
    const createdAt = new Date();
    await makeComment(author.id, `a ${t}`, { createdAt });
    await makeComment(author.id, `b ${t}`, { createdAt });
    const first = (await (await commentsAll.GET(req(`/admin/comments/all?search=${t}&limit=1`), routeCtx)).json()).data;
    expect(first.hasMore).toBe(true);
    expect(first.comments).toHaveLength(1);
    const second = (await (await commentsAll.GET(req(`/admin/comments/all?search=${t}&limit=1&cursor=${first.comments[0].id}`), routeCtx)).json()).data;
    expect(second.hasMore).toBe(false);
    expect(second.comments).toHaveLength(1);
    expect(second.comments[0].id).not.toBe(first.comments[0].id);
  });

  it("lists reports (reason filter) and flagged comments", async () => {
    await signIn("admin");
    const author = await makeUser();
    const reporter = await makeUser();
    const c = await makeComment(author.id, "flag me", { status: "flagged" });
    const report = await testDb.commentReport.create({ data: { commentId: c.id, userId: reporter.id, reason: "spam" } });

    const reports = (await (await commentsReports.GET(req("/admin/comments/reports?reason=spam&limit=50"), routeCtx)).json()).data;
    expect(reports.reports.some((r: { id: string }) => r.id === report.id)).toBe(true);
    const other = (await (await commentsReports.GET(req("/admin/comments/reports?reason=hate_speech&limit=50"), routeCtx)).json()).data;
    expect(other.reports.some((r: { id: string }) => r.id === report.id)).toBe(false);
    expect((await commentsReports.GET(req("/admin/comments/reports?reason=x"), routeCtx)).status).toBe(400);

    const flagged = (await (await commentsFlagged.GET(req("/admin/comments/flagged?limit=50"), routeCtx)).json()).data;
    const found = flagged.comments.find((x: { id: string }) => x.id === c.id);
    expect(found._count.reports).toBe(1);
  });

  it("stats count by status", async () => {
    await signIn("admin");
    const author = await makeUser();
    await makeComment(author.id, "x", { status: "flagged" });
    const { data } = await (await commentsStats.GET(req("/admin/comments/stats"), routeCtx)).json();
    expect(Object.keys(data).sort()).toEqual(["bans", "flagged", "removed", "reportsToday", "total"]);
    expect(data.flagged).toBeGreaterThanOrEqual(1);
  });

  it("removing a comment keeps its replies, notes the admin and writes an audit row; approving clears the note", async () => {
    const admin = await signIn("admin");
    const author = await makeUser();
    const parent = await makeComment(author.id, "parent");
    const reply = await makeComment((await makeUser()).id, "reply", { parentId: parent.id });

    const res = await commentStatus.PATCH(req("/x", { method: "PATCH", body: { status: "removed" } }), params({ id: parent.id }));
    expect(await res.json()).toEqual({ success: true });
    const removed = await testDb.comment.findUniqueOrThrow({ where: { id: parent.id } });
    expect(removed).toMatchObject({ status: "removed", moderationNote: `Removed by admin ${admin.email}` });
    expect((await testDb.comment.findUniqueOrThrow({ where: { id: reply.id } })).status).toBe("active");
    expect(await testDb.auditLog.findMany({ where: { targetId: parent.id } })).toMatchObject([
      { action: "comment.removed", targetType: "comment", adminId: admin.id },
    ]);

    await commentStatus.PATCH(req("/x", { method: "PATCH", body: { status: "active" } }), params({ id: parent.id }));
    expect(await testDb.comment.findUniqueOrThrow({ where: { id: parent.id } })).toMatchObject({ status: "active", moderationNote: null });
  });

  it("keeps the parent's reply count right when a reply is removed, restored or approved", async () => {
    await signIn("admin");
    const author = await makeUser();
    const parent = await testDb.comment.create({ data: { userId: author.id, eventId: `ev_${token()}`, content: "parent", repliesCount: 2 } });
    const reply = await makeComment(author.id, "reply", { parentId: parent.id });
    const flagged = await makeComment(author.id, "flagged reply", { parentId: parent.id, status: "flagged" });
    const count = async () => (await testDb.comment.findUniqueOrThrow({ where: { id: parent.id } })).repliesCount;
    const patch = (id: string, status: string) => commentStatus.PATCH(req("/x", { method: "PATCH", body: { status } }), params({ id }));

    await patch(reply.id, "removed");
    expect(await count()).toBe(1);
    await patch(reply.id, "removed");
    expect(await count()).toBe(1);
    await patch(reply.id, "active");
    expect(await count()).toBe(2);
    await patch(reply.id, "active");
    expect(await count()).toBe(2);
    await patch(flagged.id, "active");
    expect(await count()).toBe(2);
    await patch(flagged.id, "removed");
    expect(await count()).toBe(1);
    expect((await testDb.comment.findUniqueOrThrow({ where: { id: reply.id } })).moderationNote).toBeNull();
  });

  it("rejects an invalid status (400) and an unknown comment (404)", async () => {
    await signIn("admin");
    const bad = await commentStatus.PATCH(req("/x", { method: "PATCH", body: { status: "flagged" } }), params({ id: "x" }));
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ success: false, error: "Invalid status" });
    const missing = await commentStatus.PATCH(req("/x", { method: "PATCH", body: { status: "active" } }), params({ id: randomUUID() }));
    expect(missing.status).toBe(404);
  });

  it("bans a user from commenting (with expiry), replaces the ban, and unbans", async () => {
    const admin = await signIn("admin");
    const target = await makeUser();

    expect((await commentBan.POST(req("/x", { method: "POST", body: {} }), routeCtx)).status).toBe(400);
    const badDays = await commentBan.POST(req("/x", { method: "POST", body: { userId: target.id, durationDays: -1 } }), routeCtx);
    expect(badDays.status).toBe(400);
    const unknown = await commentBan.POST(req("/x", { method: "POST", body: { userId: randomUUID() } }), routeCtx);
    expect(unknown.status).toBe(404);

    const res = await commentBan.POST(req("/x", { method: "POST", body: { userId: target.id, reason: "spam", durationDays: 7 } }), routeCtx);
    expect(await res.json()).toEqual({ success: true });
    const ban = await testDb.commentBan.findUniqueOrThrow({ where: { userId: target.id } });
    expect(ban).toMatchObject({ reason: "spam", bannedBy: admin.id });
    expect(ban.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);

    await commentBan.POST(req("/x", { method: "POST", body: { userId: target.id } }), routeCtx);
    expect((await testDb.commentBan.findUniqueOrThrow({ where: { userId: target.id } })).expiresAt).toBeNull();

    const un = await commentUnban.DELETE(req("/x", { method: "DELETE" }), params({ userId: target.id }));
    expect(await un.json()).toEqual({ success: true });
    expect(await testDb.commentBan.count({ where: { userId: target.id } })).toBe(0);
    const actions = (await testDb.auditLog.findMany({ where: { targetId: target.id } })).map((a) => a.action).sort();
    expect(actions).toEqual(["comment.ban", "comment.ban", "comment.unban"]);
  });

  it("does not ban a soft-deleted user", async () => {
    await signIn("admin");
    const gone = await makeUser();
    await testDb.user.update({ where: { id: gone.id }, data: { status: "DELETED" } });
    const res = await commentBan.POST(req("/x", { method: "POST", body: { userId: gone.id } }), routeCtx);
    expect(res.status).toBe(404);
  });
});

describe("banned words", () => {
  it("adds (trimmed, lower-cased), lists, refreshes the filter cache and removes", async () => {
    await signIn("admin");
    const word = `Zz${token()}`;

    expect((await bannedWords.POST(req("/x", { method: "POST", body: { word: "  " } }), routeCtx)).status).toBe(400);
    const res = await bannedWords.POST(req("/x", { method: "POST", body: { word: `  ${word}  ` } }), routeCtx);
    expect(res.status).toBe(201);
    const { data } = await res.json();
    wordIds.push(data.id);
    expect(data).toMatchObject({ word: word.toLowerCase(), language: "both", isActive: true });
    expect(await loadBannedWords()).toContain(word.toLowerCase());

    const dup = await bannedWords.POST(req("/x", { method: "POST", body: { word } }), routeCtx);
    expect(dup.status).toBe(409);

    const list = (await (await bannedWords.GET(req("/x"), routeCtx)).json()).data;
    expect(list.some((w: { id: string }) => w.id === data.id)).toBe(true);

    const del = await bannedWord.DELETE(req("/x", { method: "DELETE" }), params({ id: data.id }));
    expect(await del.json()).toEqual({ success: true });
    expect(await loadBannedWords()).not.toContain(word.toLowerCase());
    expect((await bannedWord.DELETE(req("/x", { method: "DELETE" }), params({ id: data.id }))).status).toBe(404);
    expect((await testDb.auditLog.findMany({ where: { targetId: data.id } })).map((a) => a.action).sort()).toEqual([
      "banned-word.add",
      "banned-word.remove",
    ]);
  });
});

describe("watchlist", () => {
  it("lists upcoming items of active users with search and sportCode; stats have the old fields", async () => {
    await signIn("admin");
    const fan = await makeUser();
    const gone = await makeUser();
    const t = token();
    const base = { eventId: `e_${t}`, eventName: `Match ${t}`, sportCode: "soccer", selectionName: "Home", initialOdds: 2 };
    const soon = new Date(Date.now() + 86_400_000);
    await testDb.watchlistItem.create({ data: { ...base, userId: fan.id, startTime: soon } });
    await testDb.watchlistItem.create({ data: { ...base, selectionName: "Past", userId: fan.id, startTime: new Date(Date.now() - 86_400_000) } });
    await testDb.watchlistItem.create({ data: { ...base, userId: gone.id, startTime: soon } });
    await testDb.user.update({ where: { id: gone.id }, data: { status: "DELETED" } });

    const res = await watchlistItems.GET(req(`/admin/watchlist/items?search=${t}&sportCode=soccer`), routeCtx);
    const body = await res.json();
    expect(body.pagination).toEqual({ page: 1, limit: 20, total: 1, pages: 1 });
    expect(body.items[0]).toMatchObject({ selectionName: "Home", user: { email: fan.email } });
    expect((await (await watchlistItems.GET(req(`/admin/watchlist/items?search=${t}&sportCode=nba`), routeCtx)).json()).items).toEqual([]);

    const { stats } = await (await watchlistStats.GET(req("/x"), routeCtx)).json();
    expect(Object.keys(stats).sort()).toEqual(
      ["mostWatchedEvents", "scheduler", "snapshotsLast24h", "totalItems", "uniqueEvents", "uniqueUsers"],
    );
    expect(stats.totalItems).toBeGreaterThanOrEqual(1);
    // laneta-server's oddsWatchlistScheduler.getStatus() shape; no worker status in tests (no REDIS_URL).
    expect(stats.scheduler).toMatchObject({ isActive: false, isRunning: false, lastExecution: null, schedule: "Worker status not available" });
  });
});

describe("system health", () => {
  it("reports server and postgres; scheduler in the admin app's shape but unknown without a worker status; no queue without REDIS_URL", async () => {
    await signIn("superadmin");
    const res = await health.GET(req("/x"), routeCtx);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.postgres).toEqual({ connected: true });
    expect(body.server.nodeVersion).toBe(process.version);
    expect(typeof body.redis.connected).toBe("boolean");
    // The admin app's System page reads these without null checks.
    expect(body.scheduler).toMatchObject({
      available: false,
      status: "unknown",
      topEvents: { isActive: false, isRunning: false },
      digest: { isActive: false, timezone: "America/Mexico_City" },
    });
    expect(typeof body.scheduler.topEvents.schedule).toBe("string");
    expect(typeof body.scheduler.digest.schedule).toBe("string");
    expect(body.emailQueue).toEqual({ available: false, reason: "REDIS_URL is not set: emails are sent without a queue" });
    expect(body.sockets).toEqual({ onlineUsers: 0, totalConnections: 0 });
  });

  const fakeQueue = (counts: Partial<Record<"waiting" | "active" | "completed" | "failed", number>> | Error): EmailQueueLike => {
    const count = (n: keyof Exclude<typeof counts, Error>) => async () => {
      if (counts instanceof Error) throw counts;
      return counts[n] ?? 0;
    };
    return {
      add: async () => ({}),
      addBulk: async () => [],
      close: async () => {},
      getWaitingCount: count("waiting"),
      getActiveCount: count("active"),
      getCompletedCount: count("completed"),
      getFailedCount: count("failed"),
    };
  };

  it("emailQueue has the BullMQ email queue's counts", async () => {
    await signIn("superadmin");
    setEmailQueue(fakeQueue({ waiting: 4, active: 1, completed: 120, failed: 2 }));
    try {
      const body = await (await health.GET(req("/x"), routeCtx)).json();
      expect(body.emailQueue).toEqual({ available: true, waiting: 4, active: 1, completed: 120, failed: 2 });
    } finally {
      setEmailQueue(undefined);
    }
  });

  it("emailQueue is unavailable, with the error, when the queue can't be read", async () => {
    await signIn("superadmin");
    setEmailQueue(fakeQueue(new Error("Connection is closed.")));
    try {
      const res = await health.GET(req("/x"), routeCtx);
      expect(res.status).toBe(200);
      expect((await res.json()).emailQueue).toEqual({ available: false, error: "Connection is closed." });
    } finally {
      setEmailQueue(undefined);
    }
  });
});

describe("realtime (no Redis in tests: nobody connected)", () => {
  it("nobody is online and a broadcast reaches no one but is audited", async () => {
    const admin = await signIn("admin");
    expect(await (await onlineUsers.GET(req("/x"), routeCtx)).json()).toEqual({ count: 0, users: [] });
    expect((await stats.GET(req("/x"), routeCtx).then((r) => r.json())).onlineUsers).toBe(0);

    const bad = await broadcast.POST(req("/x", { method: "POST", body: { title: "t" } }), routeCtx);
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "Missing required fields: title, message" });

    const res = await broadcast.POST(req("/x", { method: "POST", body: { title: "Hi", message: "There" } }), routeCtx);
    expect(await res.json()).toEqual({ success: true, recipientCount: 0 });
    const logs = await testDb.auditLog.findMany({ where: { adminId: admin.id, action: "notification.broadcast" } });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.details).toEqual({ title: "Hi", message: "There", recipientCount: 0 });
  });

  it("uses a registered gateway for online users, stats and broadcasts", async () => {
    const admin = await signIn("admin");
    const online = await makeUser();
    const deleted = await makeUser();
    await testDb.user.update({ where: { id: deleted.id }, data: { status: "DELETED" } });
    const sent = vi.fn(async () => 5);
    const gateway: RealtimeAdminGateway = {
      getOnlineUsers: async () => [
        { clerkId: online.clerkId, socketCount: 2 },
        { clerkId: deleted.clerkId, socketCount: 1 },
      ],
      getConnectionCount: async () => 3,
      broadcastNotification: sent,
      emitAuditAction: async () => {},
    };
    setRealtimeAdminGateway(gateway);

    const list = await (await onlineUsers.GET(req("/x"), routeCtx)).json();
    expect(list.count).toBe(2);
    expect(list.users).toMatchObject([{ id: online.id, socketCount: 2 }]);
    expect((await (await stats.GET(req("/x"), routeCtx)).json()).onlineUsers).toBe(2);

    const res = await broadcast.POST(req("/x", { method: "POST", body: { title: "A", message: "B", type: "warning" } }), routeCtx);
    expect(await res.json()).toEqual({ success: true, recipientCount: 5 });
    // Users get no admin details; the admin is in the audit row.
    expect(sent).toHaveBeenCalledWith({ title: "A", message: "B", type: "warning" });
    expect(JSON.stringify(sent.mock.calls)).not.toContain(admin.email);
    const audit = await testDb.auditLog.findFirst({ where: { adminId: admin.id, action: "notification.broadcast" }, orderBy: { createdAt: "desc" } });
    expect(audit).toMatchObject({ adminId: admin.id, details: { title: "A", message: "B", recipientCount: 5 } });
  });
});

describe("audit:action", () => {
  const recording = () => {
    const events: Parameters<RealtimeAdminGateway["emitAuditAction"]>[0][] = [];
    setRealtimeAdminGateway({ ...noopRealtimeGateway, emitAuditAction: async (e) => void events.push(e) });
    return events;
  };

  it("is sent to the admin room for the AuditLog row a successful admin change wrote", async () => {
    const admin = await signIn("admin");
    const events = recording();
    const res = await broadcast.POST(req("/x", { method: "POST", body: { title: "Hi", message: "There" } }), routeCtx);
    expect(res.status).toBe(200);
    const [row] = await testDb.auditLog.findMany({ where: { adminId: admin.id, action: "notification.broadcast" } });
    expect(events).toEqual([{ id: row!.id, action: "notification.broadcast", targetType: null, targetId: null, adminId: admin.id, createdAt: row!.createdAt }]);
  });

  it("is sent after the change's transaction, with the row's target", async () => {
    const admin = await signIn("admin");
    const target = await makeUser();
    const events = recording();
    const res = await commentBan.POST(req("/x", { method: "POST", body: { userId: target.id, reason: "spam" } }), routeCtx);
    expect(res.ok).toBe(true);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ action: "comment.ban", targetId: target.id, adminId: admin.id });
    // The row is committed by the time the event goes out.
    expect(await testDb.auditLog.count({ where: { id: events[0]!.id } })).toBe(1);
  });

  it("is not sent when the request fails", async () => {
    await signIn("admin");
    const events = recording();
    const bad = await broadcast.POST(req("/x", { method: "POST", body: { title: "t" } }), routeCtx);
    expect(bad.status).toBe(400);
    expect(events).toEqual([]);
  });
});
