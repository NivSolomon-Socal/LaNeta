import { randomUUID } from "node:crypto";
import { createPrismaClient, seedBannedWords } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createComment,
  deleteComment,
  getComment,
  isCommentBanned,
  listEventComments,
  listReplies,
  reportComment,
  toggleLike,
} from "./service";
import type { CommentEffects } from "./effects";
import type { CreateCommentInput } from "./validation";
import { deleteUserByClerkId } from "../users/service";
import { checkContent, invalidateBannedWordsCache } from "./word-filter";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];
// A fresh event per test keeps lists independent of other tests' rows.
let eventId: string;

async function newUser(role: "user" | "admin" | "superadmin" = "user") {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  return db.user.create({ data: { clerkId, email: `${clerkId}@example.com`, firstName: "Lu", role } });
}

const input = (content: string, extra: Partial<CreateCommentInput> = {}): CreateCommentInput => ({
  eventId,
  content,
  parentId: null,
  eventName: "",
  eventLeague: "",
  eventDate: null,
  ...extra,
});

async function post(userId: string, content = "Buen partido", extra: Partial<CreateCommentInput> = {}) {
  const result = await createComment(userId, input(content, extra), db);
  if (!result.ok) throw new Error(`createComment failed: ${result.reason}`);
  return result.comment;
}

const page = { cursor: null, limit: 20 };

/**
 * The test database, except comment.findUnique returns `stale`: as if the
 * comment was checked just before another request removed it.
 */
function withStaleRead(stale: Record<string, unknown>) {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== "comment") return Reflect.get(target, prop, receiver);
      return new Proxy(target.comment, {
        get(model, method) {
          if (method === "findUnique") return async () => stale;
          const value = Reflect.get(model, method);
          return typeof value === "function" ? value.bind(model) : value;
        },
      });
    },
  }) as typeof db;
}

beforeAll(async () => {
  await seedBannedWords(db);
});
beforeEach(() => {
  eventId = `ev_${randomUUID()}`;
  invalidateBannedWordsCache();
});
afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("word filter (database list)", () => {
  it("blocks seeded words and lets ordinary comments through", async () => {
    expect(await checkContent("qué partido tan bueno", db)).toEqual({ passed: true });
    expect((await checkContent("eres un PENDEJO", db)).passed).toBe(false);
    expect((await checkContent("sh1t happens", db)).passed).toBe(false);
    // Whole words: laneta-server's substring match refused these.
    expect((await checkContent("qué cálculo tan ridículo", db)).passed).toBe(true);
  });

  it("seeding never changes an existing word, so an admin's choice stays", async () => {
    await db.bannedWord.upsert({ where: { word: "perro" }, update: { isActive: true }, create: { word: "perro" } });
    await seedBannedWords(db);
    expect((await db.bannedWord.findUnique({ where: { word: "perro" } }))?.isActive).toBe(true);
    await db.bannedWord.delete({ where: { word: "perro" } });
    invalidateBannedWordsCache();
  });

  it("ignores inactive words and caches the list until invalidated", async () => {
    // Letters only: the filter rewrites digits, so a word with digits could never match.
    const word = `zz${randomUUID().replace(/[^a-f]/g, "").slice(0, 8)}qx`;
    await db.bannedWord.create({ data: { word, isActive: false } });
    try {
      expect((await checkContent(word, db)).passed).toBe(true);
      await db.bannedWord.update({ where: { word }, data: { isActive: true } });
      expect((await checkContent(word, db)).passed).toBe(true); // cached
      invalidateBannedWordsCache();
      expect((await checkContent(word, db)).passed).toBe(false);
    } finally {
      await db.bannedWord.delete({ where: { word } });
    }
  });
});

describe("createComment", () => {
  it("creates an active top-level comment with the author's public fields", async () => {
    const user = await newUser();
    const result = await createComment(
      user.id,
      input("¡Golazo!", { eventName: "América vs Chivas", eventDate: new Date("2026-12-10T02:00:00Z") }),
      db,
    );
    expect(result).toMatchObject({
      ok: true,
      comment: {
        eventId,
        content: "¡Golazo!",
        eventName: "América vs Chivas",
        status: "active",
        parentId: null,
        likesCount: 0,
        repliesCount: 0,
        user: { id: user.id, clerkId: user.clerkId, firstName: "Lu", lastName: "", imageUrl: "" },
      },
    });
    if (result.ok) expect(Object.keys(result.comment.user).sort()).toEqual(["clerkId", "firstName", "id", "imageUrl", "lastName"]);
  });

  it("creates a reply and raises the parent's reply count", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const reply = await post(user.id, "De acuerdo", { parentId: parent.id });
    expect(reply.parentId).toBe(parent.id);
    expect((await db.comment.findUnique({ where: { id: parent.id } }))?.repliesCount).toBe(1);
  });

  it("gives a reply its parent's event, whatever the request says", async () => {
    const user = await newUser();
    const parent = await post(user.id, "top", { eventName: "América vs Chivas", eventLeague: "Liga MX" });
    const reply = await post(user.id, "reply", { parentId: parent.id, eventId: "other_event", eventName: "Other", eventLeague: "" });
    expect(reply).toMatchObject({ eventId, eventName: "América vs Chivas", eventLeague: "Liga MX" });
  });

  it("refuses a reply when the parent is removed between the check and the write", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    await db.comment.update({ where: { id: parent.id }, data: { status: "removed" } });
    const stale = { status: "active", parentId: null, eventId, eventName: "", eventLeague: "", eventDate: null };

    const result = await createComment(user.id, input("reply", { parentId: parent.id }), withStaleRead(stale));
    expect(result).toEqual({ ok: false, reason: "parent_not_found" });
    expect(await db.comment.count({ where: { parentId: parent.id } })).toBe(0);
    expect((await db.comment.findUnique({ where: { id: parent.id } }))?.repliesCount).toBe(0);
  });

  it("refuses a reply to a reply, or to a missing or removed comment", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const reply = await post(user.id, "reply", { parentId: parent.id });
    expect(await createComment(user.id, input("x", { parentId: reply.id }), db)).toEqual({ ok: false, reason: "reply_to_reply" });
    expect(await createComment(user.id, input("x", { parentId: randomUUID() }), db)).toEqual({ ok: false, reason: "parent_not_found" });
    await db.comment.update({ where: { id: parent.id }, data: { status: "removed" } });
    expect(await createComment(user.id, input("x", { parentId: parent.id }), db)).toEqual({ ok: false, reason: "parent_not_found" });
  });

  it("refuses banned words and saves nothing", async () => {
    const user = await newUser();
    expect(await createComment(user.id, input("qué pendejada"), db)).toEqual({ ok: false, reason: "filtered" });
    expect(await db.comment.count({ where: { eventId } })).toBe(0);
  });

  it("refuses users with an active comment ban; an expired ban no longer counts", async () => {
    const user = await newUser();
    await db.commentBan.create({ data: { userId: user.id, bannedBy: "admin" } });
    expect(await isCommentBanned(user.id, db)).toBe(true);
    expect(await createComment(user.id, input("hola"), db)).toEqual({ ok: false, reason: "banned" });

    await db.commentBan.update({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() + 60_000) } });
    expect(await isCommentBanned(user.id, db)).toBe(true);

    await db.commentBan.update({ where: { userId: user.id }, data: { expiresAt: new Date(Date.now() - 1_000) } });
    expect(await isCommentBanned(user.id, db)).toBe(false);
    expect((await createComment(user.id, input("hola"), db)).ok).toBe(true);
  });
});

describe("listEventComments", () => {
  it("lists active top-level comments newest first with up to 3 active replies, oldest first", async () => {
    const user = await newUser();
    const first = await post(user.id, "first");
    const second = await post(user.id, "second");
    // Rows made in the same millisecond would tie; give them clearly different times.
    await db.comment.update({ where: { id: first.id }, data: { createdAt: new Date(Date.now() - 60_000) } });
    const flagged = await post(user.id, "flagged");
    await db.comment.update({ where: { id: flagged.id }, data: { status: "flagged" } });
    const replies = [];
    for (const [i, text] of ["r1", "r2", "r3", "r4"].entries()) {
      const reply = await post(user.id, text, { parentId: first.id });
      await db.comment.update({ where: { id: reply.id }, data: { createdAt: new Date(Date.now() - 50_000 + i * 1_000) } });
      replies.push(reply);
    }
    await db.comment.update({ where: { id: replies[0]!.id }, data: { status: "removed" } });

    const result = await listEventComments(eventId, { ...page, sort: "newest" }, db);
    expect(result.comments.map((c) => c.content)).toEqual(["second", "first"]);
    expect(result.comments[1]?.replies.map((r) => r.content)).toEqual(["r2", "r3", "r4"]);
    expect(result.comments[1]?.replies[0]?.user.id).toBe(user.id);
    expect(result).toMatchObject({ hasMore: false, nextCursor: null });
    expect(second.id).toBe(result.comments[0]?.id);
  });

  it("sorts by likes with sort=top", async () => {
    const user = await newUser();
    const low = await post(user.id, "low");
    const high = await post(user.id, "high");
    await db.comment.update({ where: { id: low.id }, data: { likesCount: 1 } });
    await db.comment.update({ where: { id: high.id }, data: { likesCount: 9 } });
    const { comments } = await listEventComments(eventId, { ...page, sort: "top" }, db);
    expect(comments.map((c) => c.content)).toEqual(["high", "low"]);
  });

  it("pages with a cursor without repeating or skipping comments", async () => {
    const user = await newUser();
    for (let i = 0; i < 5; i += 1) await post(user.id, `c${i}`);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const result = await listEventComments(eventId, { cursor, limit: 2, sort: "top" }, db);
      seen.push(...result.comments.map((c) => c.content));
      expect(result.hasMore).toBe(result.nextCursor !== null);
      cursor = result.nextCursor;
    } while (cursor);
    expect(seen.sort()).toEqual(["c0", "c1", "c2", "c3", "c4"]);
  });

  it("hides a deleted user's comments but keeps other users' replies under them", async () => {
    const leaving = await newUser();
    const staying = await newUser();
    const theirs = await post(leaving.id, "bye");
    const reply = await post(staying.id, "reply", { parentId: theirs.id });
    await post(staying.id, "mine");

    await deleteUserByClerkId(leaving.clerkId, db);

    const { comments } = await listEventComments(eventId, { ...page, sort: "newest" }, db);
    expect(comments.map((c) => c.content)).toEqual(["mine"]);
    expect(await getComment(theirs.id, db)).toBeNull();
    expect((await db.comment.findUnique({ where: { id: reply.id } }))?.status).toBe("active");
  });

  it("doesn't drop a comment when the cursor comment is removed between pages", async () => {
    const user = await newUser();
    const base = Date.now() - 60_000;
    const ids: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      const c = await post(user.id, `c${i}`);
      await db.comment.update({ where: { id: c.id }, data: { createdAt: new Date(base + i * 1_000) } });
      ids.push(c.id);
    }
    const first = await listEventComments(eventId, { cursor: null, limit: 2, sort: "newest" }, db);
    expect(first.comments.map((c) => c.content)).toEqual(["c3", "c2"]);
    await db.comment.update({ where: { id: first.nextCursor! }, data: { status: "removed" } });

    const second = await listEventComments(eventId, { cursor: first.nextCursor, limit: 2, sort: "newest" }, db);
    expect(second.comments.map((c) => c.content)).toEqual(["c1", "c0"]);
  });

  it("never returns moderation notes", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const reply = await post(user.id, "reply", { parentId: parent.id });
    await db.comment.updateMany({ where: { id: { in: [parent.id, reply.id] } }, data: { moderationNote: "secret" } });

    const listed = await listEventComments(eventId, { ...page, sort: "newest" }, db);
    const single = await getComment(parent.id, db);
    const replies = await listReplies(parent.id, page, db);
    for (const row of [listed.comments[0], listed.comments[0]?.replies[0], single, single?.replies[0], replies?.replies[0], reply]) {
      expect(row).toBeDefined();
      expect(row).not.toHaveProperty("moderationNote");
    }
  });

  it("returns an empty page for an unknown cursor", async () => {
    const user = await newUser();
    await post(user.id);
    expect((await listEventComments(eventId, { cursor: randomUUID(), limit: 20, sort: "newest" }, db)).comments).toEqual([]);
  });
});

describe("isLiked for the viewer", () => {
  it("marks the viewer's likes on comments, their replies and paged replies; false for others and anonymous", async () => {
    const author = await newUser();
    const fan = await newUser();
    const other = await newUser();
    const top = await post(author.id, "top");
    const plain = await post(author.id, "plain");
    const reply = await post(author.id, "reply", { parentId: top.id });
    await toggleLike(top.id, fan.id, db);
    await toggleLike(reply.id, fan.id, db);
    await toggleLike(plain.id, other.id, db);

    const flags = (r: Awaited<ReturnType<typeof listEventComments>>) =>
      Object.fromEntries(r.comments.map((c) => [c.content, [c.isLiked, c.replies.map((x) => x.isLiked)]]));
    const asFan = await listEventComments(eventId, { ...page, sort: "newest", viewerId: fan.id }, db);
    expect(flags(asFan)).toEqual({ top: [true, [true]], plain: [false, []] });
    expect(flags(await listEventComments(eventId, { ...page, sort: "newest", viewerId: other.id }, db))).toEqual({
      top: [false, [false]],
      plain: [true, []],
    });
    expect(flags(await listEventComments(eventId, { ...page, sort: "newest" }, db))).toEqual({
      top: [false, [false]],
      plain: [false, []],
    });

    expect((await listReplies(top.id, { ...page, viewerId: fan.id }, db))?.replies.map((r) => r.isLiked)).toEqual([true]);
    expect((await listReplies(top.id, page, db))?.replies.map((r) => r.isLiked)).toEqual([false]);

    await toggleLike(top.id, fan.id, db); // unlike
    expect(flags(await listEventComments(eventId, { ...page, sort: "newest", viewerId: fan.id }, db)).top?.[0]).toBe(false);
  });
});

describe("getComment / listReplies", () => {
  it("returns an active comment with up to 5 active replies, and null once flagged or removed", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    for (let i = 0; i < 6; i += 1) await post(user.id, `r${i}`, { parentId: parent.id });

    expect((await getComment(parent.id, db))?.replies).toHaveLength(5);
    await db.comment.update({ where: { id: parent.id }, data: { status: "flagged" } });
    expect(await getComment(parent.id, db)).toBeNull();
    await db.comment.update({ where: { id: parent.id }, data: { status: "removed" } });
    expect(await getComment(parent.id, db)).toBeNull();
    expect(await getComment(randomUUID(), db)).toBeNull();
  });

  it("pages replies oldest first and returns null for a missing or removed parent", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    for (let i = 0; i < 3; i += 1) {
      const reply = await post(user.id, `r${i}`, { parentId: parent.id });
      await db.comment.update({ where: { id: reply.id }, data: { createdAt: new Date(Date.now() - 50_000 + i * 1_000) } });
    }

    const first = await listReplies(parent.id, { cursor: null, limit: 2 }, db);
    expect(first?.replies.map((r) => r.content)).toEqual(["r0", "r1"]);
    expect(first?.hasMore).toBe(true);
    const second = await listReplies(parent.id, { cursor: first!.nextCursor, limit: 2 }, db);
    expect(second).toMatchObject({ hasMore: false, nextCursor: null });
    expect(second?.replies.map((r) => r.content)).toEqual(["r2"]);

    expect(await listReplies(randomUUID(), page, db)).toBeNull();
    await db.comment.update({ where: { id: parent.id }, data: { status: "removed" } });
    expect(await listReplies(parent.id, page, db)).toBeNull();
  });
});

describe("deleteComment", () => {
  it("lets the author remove a reply once; the parent's reply count drops once", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const reply = await post(user.id, "reply", { parentId: parent.id });

    expect(await deleteComment(reply.id, user, db)).toEqual({ ok: true });
    expect(await deleteComment(reply.id, user, db)).toEqual({ ok: true });
    expect((await db.comment.findUnique({ where: { id: reply.id } }))?.status).toBe("removed");
    expect((await db.comment.findUnique({ where: { id: parent.id } }))?.repliesCount).toBe(0);
  });

  it("lets admins and superadmins remove anyone's comment, but not other users", async () => {
    const author = await newUser();
    const other = await newUser();
    const comment = await post(author.id);
    expect(await deleteComment(comment.id, other, db)).toEqual({ ok: false, reason: "forbidden" });
    expect(await deleteComment(comment.id, await newUser("admin"), db)).toEqual({ ok: true });
    expect(await deleteComment((await post(author.id)).id, await newUser("superadmin"), db)).toEqual({ ok: true });
    expect(await deleteComment(randomUUID(), author, db)).toEqual({ ok: false, reason: "not_found" });
  });

  it("leaves replies under a removed comment as they are", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const reply = await post(user.id, "reply", { parentId: parent.id });
    await deleteComment(parent.id, user, db);
    expect((await db.comment.findUnique({ where: { id: reply.id } }))?.status).toBe("active");
  });
});

describe("toggleLike", () => {
  it("likes, then unlikes, keeping likesCount in step", async () => {
    const author = await newUser();
    const fan = await newUser();
    const comment = await post(author.id);
    const likes = async () => (await db.comment.findUnique({ where: { id: comment.id } }))?.likesCount;

    expect(await toggleLike(comment.id, fan.id, db)).toEqual({ liked: true });
    expect(await likes()).toBe(1);
    expect(await toggleLike(comment.id, fan.id, db)).toEqual({ liked: false });
    expect(await likes()).toBe(0);
  });

  it("counts concurrent likes from one user once", async () => {
    const author = await newUser();
    const fan = await newUser();
    const comment = await post(author.id);
    await Promise.all([toggleLike(comment.id, fan.id, db), toggleLike(comment.id, fan.id, db)]);
    const likeRows = await db.commentLike.count({ where: { commentId: comment.id } });
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.likesCount).toBe(likeRows);
  });

  it("rolls a like back when the comment is removed between the check and the write", async () => {
    const user = await newUser();
    const comment = await post(user.id);
    await db.comment.update({ where: { id: comment.id }, data: { status: "removed" } });

    expect(await toggleLike(comment.id, user.id, withStaleRead({ status: "active" }))).toBeNull();
    expect(await db.commentLike.count({ where: { commentId: comment.id } })).toBe(0);
    expect((await db.comment.findUnique({ where: { id: comment.id } }))?.likesCount).toBe(0);
  });

  it("returns null for a missing or removed comment and counts nothing", async () => {
    const user = await newUser();
    const comment = await post(user.id);
    await db.comment.update({ where: { id: comment.id }, data: { status: "removed" } });
    expect(await toggleLike(comment.id, user.id, db)).toBeNull();
    expect(await toggleLike(randomUUID(), user.id, db)).toBeNull();
    expect(await db.commentLike.count({ where: { commentId: comment.id } })).toBe(0);
  });
});

describe("reportComment", () => {
  it("allows one report per user per comment", async () => {
    const author = await newUser();
    const reporter = await newUser();
    const comment = await post(author.id);
    expect(await reportComment(comment.id, reporter.id, { reason: "spam", details: "links" }, db)).toEqual({ ok: true });
    expect(await reportComment(comment.id, reporter.id, { reason: "other", details: null }, db)).toEqual({
      ok: false,
      reason: "already_reported",
    });
    expect(await db.commentReport.findFirst({ where: { commentId: comment.id } })).toMatchObject({ reason: "spam", details: "links" });
  });

  it("flags the comment at 3 reports", async () => {
    const author = await newUser();
    const comment = await post(author.id);
    for (let i = 0; i < 3; i += 1) {
      const status = (await db.comment.findUnique({ where: { id: comment.id } }))?.status;
      expect(status).toBe("active");
      await reportComment(comment.id, (await newUser()).id, { reason: "harassment", details: null }, db);
    }
    expect(await db.comment.findUnique({ where: { id: comment.id } })).toMatchObject({
      status: "flagged",
      moderationNote: "Auto-flagged: 3 user reports",
    });
  });

  it("returns not_found for a missing or removed comment", async () => {
    const user = await newUser();
    const comment = await post(user.id);
    await db.comment.update({ where: { id: comment.id }, data: { status: "removed" } });
    expect(await reportComment(comment.id, user.id, { reason: "spam", details: null }, db)).toEqual({ ok: false, reason: "not_found" });
    expect(await reportComment(randomUUID(), user.id, { reason: "spam", details: null }, db)).toEqual({ ok: false, reason: "not_found" });
  });
});

describe("side effects", () => {
  const spyEffects = () =>
    ({ queueModeration: vi.fn(), awardPoints: vi.fn(), emit: vi.fn(), track: vi.fn() }) satisfies CommentEffects;
  const calls = (effects: ReturnType<typeof spyEffects>) =>
    Object.values(effects).reduce((total, fn) => total + fn.mock.calls.length, 0);

  it("after posting: moderation job, points, comment:new and comment_posted", async () => {
    const user = await newUser();
    const parent = await post(user.id);
    const effects = spyEffects();
    const result = await createComment(user.id, input("Qué golazo", { parentId: parent.id }), db, effects);
    if (!result.ok) throw new Error(result.reason);
    const { comment } = result;

    expect(effects.queueModeration).toHaveBeenCalledWith(comment.id);
    expect(effects.awardPoints).toHaveBeenCalledWith({
      userId: user.id,
      taskType: "comment",
      dedupKey: `comment:${comment.id}`,
      metadata: { commentId: comment.id, eventId },
      description: "Commented on an event",
    });
    expect(effects.emit).toHaveBeenCalledWith(`comments:${eventId}`, "comment:new", { comment, parentId: parent.id });
    expect(effects.track).toHaveBeenCalledWith(user.id, "comment_posted", {
      event_id: eventId,
      event_name: "",
      is_reply: true,
      content_length: "Qué golazo".length,
    });
  });

  it("nothing when posting is refused", async () => {
    const user = await newUser();
    const effects = spyEffects();
    expect((await createComment(user.id, input("qué pendejada"), db, effects)).ok).toBe(false);
    expect(calls(effects)).toBe(0);
  });

  it("a failing effect doesn't fail the request or stop the others", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newUser();
    const effects = spyEffects();
    effects.queueModeration.mockImplementation(() => {
      throw new Error("redis down");
    });
    effects.awardPoints.mockRejectedValue(new Error("db down"));
    expect((await createComment(user.id, input("hola"), db, effects)).ok).toBe(true);
    expect(effects.emit).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledOnce();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it("after a delete: comment:deleted and comment_deleted, once; deleted_by_admin for staff", async () => {
    const author = await newUser();
    const admin = await newUser("admin");
    const parent = await post(author.id);
    const reply = await post(author.id, "reply", { parentId: parent.id });
    const effects = spyEffects();

    await deleteComment(reply.id, author, db, effects);
    await deleteComment(reply.id, author, db, effects); // already removed: nothing again
    expect(effects.emit).toHaveBeenCalledOnce();
    expect(effects.emit).toHaveBeenCalledWith(`comments:${eventId}`, "comment:deleted", { commentId: reply.id, parentId: parent.id });
    expect(effects.track).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledWith(author.id, "comment_deleted", {
      comment_id: reply.id,
      event_id: eventId,
      deleted_by_admin: false,
    });

    await deleteComment(parent.id, admin, db, effects);
    expect(effects.track).toHaveBeenLastCalledWith(admin.id, "comment_deleted", {
      comment_id: parent.id,
      event_id: eventId,
      deleted_by_admin: true,
    });
    expect(await deleteComment(parent.id, await newUser(), db, effects)).toEqual({ ok: false, reason: "forbidden" });
    expect(effects.track).toHaveBeenCalledTimes(2);
  });

  it("after a like: comment:liked to the event's room and comment_liked; after an unlike only comment_liked", async () => {
    const author = await newUser();
    const fan = await newUser();
    const comment = await post(author.id);
    const effects = spyEffects();

    await toggleLike(comment.id, fan.id, db, effects);
    expect(effects.emit).toHaveBeenCalledWith(`comments:${eventId}`, "comment:liked", { commentId: comment.id });
    expect(effects.track).toHaveBeenCalledWith(fan.id, "comment_liked", { comment_id: comment.id, liked: true });

    await toggleLike(comment.id, fan.id, db, effects);
    expect(effects.emit).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenLastCalledWith(fan.id, "comment_liked", { comment_id: comment.id, liked: false });

    expect(await toggleLike(randomUUID(), fan.id, db, effects)).toBeNull();
    expect(effects.track).toHaveBeenCalledTimes(2);
  });

  it("after a new report: comment_reported; nothing for a repeat", async () => {
    const author = await newUser();
    const reporter = await newUser();
    const comment = await post(author.id);
    const effects = spyEffects();
    await reportComment(comment.id, reporter.id, { reason: "spam", details: null }, db, effects);
    await reportComment(comment.id, reporter.id, { reason: "spam", details: null }, db, effects);
    expect(effects.track).toHaveBeenCalledOnce();
    expect(effects.track).toHaveBeenCalledWith(reporter.id, "comment_reported", { comment_id: comment.id, reason: "spam" });
  });
});
