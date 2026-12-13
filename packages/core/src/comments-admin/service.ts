import { prisma, Prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { invalidateBannedWordCache } from "./word-filter";

// Comment moderation, ported from routes/admin.js. The player comments feature
// (post, like, report) is a separate branch; this reads and moderates its tables.
// Removing a comment only changes that comment: replies under it stay visible
// (the same rule as a soft-deleted user's comments).

export const MAX_PAGE = 50;
export const COMMENT_STATUSES = ["active", "flagged", "removed"] as const;
export const REPORT_REASONS = ["spam", "harassment", "hate_speech", "misinformation", "other"] as const;
export type CommentStatus = (typeof COMMENT_STATUSES)[number];
export type ReportReason = (typeof REPORT_REASONS)[number];

const COMMENT_USER = { id: true, firstName: true, lastName: true, email: true, imageUrl: true } as const;
const REPORTER = { firstName: true, email: true } as const;

/** limit 1-50 (default `fallback`); cursor is the id of the last row of the previous page. */
export function parseCursorPaging(params: URLSearchParams, fallback: number) {
  const n = Number.parseInt(params.get("limit") ?? "", 10);
  return { take: n >= 1 ? Math.min(n, MAX_PAGE) : fallback, cursor: params.get("cursor") || undefined };
}

async function page<T>(take: number, cursor: string | undefined, fetch: (args: { take: number; cursor?: { id: string }; skip?: number }) => Promise<T[]>) {
  const rows = await fetch({ take: take + 1, ...(cursor && { cursor: { id: cursor }, skip: 1 }) });
  const hasMore = rows.length > take;
  if (hasMore) rows.pop();
  return { rows, hasMore };
}

/** GET /comments/all: top-level comments with replies; status ("all" = any), eventId, search. */
export async function listAllComments(params: URLSearchParams, db: PrismaClient = prisma) {
  const { take, cursor } = parseCursorPaging(params, 20);
  const status = params.get("status");
  if (status && status !== "all" && !(COMMENT_STATUSES as readonly string[]).includes(status)) return { error: "Invalid status" as const };
  const search = params.get("search");
  const eventId = params.get("eventId");
  const where: Prisma.CommentWhereInput = {
    parentId: null,
    ...(status && status !== "all" && { status: status as CommentStatus }),
    ...(eventId && { eventId }),
    ...(search && {
      OR: [
        { content: { contains: search, mode: "insensitive" } },
        { user: { firstName: { contains: search, mode: "insensitive" } } },
        { user: { lastName: { contains: search, mode: "insensitive" } } },
        { user: { email: { contains: search, mode: "insensitive" } } },
      ],
    }),
  };
  const { rows, hasMore } = await page(take, cursor, (args) =>
    db.comment.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...args,
      include: {
        user: { select: COMMENT_USER },
        replies: {
          orderBy: { createdAt: "asc" },
          include: {
            user: { select: COMMENT_USER },
            reports: { include: { user: { select: REPORTER } } },
            _count: { select: { reports: true, likes: true } },
          },
        },
        reports: { include: { user: { select: REPORTER } } },
        _count: { select: { reports: true, likes: true, replies: true } },
      },
    }),
  );
  return { comments: rows, hasMore };
}

/** GET /comments/reports: newest first; reason filter ("all" = any). */
export async function listCommentReports(params: URLSearchParams, db: PrismaClient = prisma) {
  const { take, cursor } = parseCursorPaging(params, 30);
  const reason = params.get("reason");
  if (reason && reason !== "all" && !(REPORT_REASONS as readonly string[]).includes(reason)) return { error: "Invalid reason" as const };
  const { rows, hasMore } = await page(take, cursor, (args) =>
    db.commentReport.findMany({
      where: reason && reason !== "all" ? { reason: reason as ReportReason } : {},
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      ...args,
      include: {
        user: { select: COMMENT_USER },
        comment: { include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } } },
      },
    }),
  );
  return { reports: rows, hasMore };
}

/** GET /comments/flagged: comments with `status` (default flagged), last updated first. */
export async function listFlaggedComments(params: URLSearchParams, db: PrismaClient = prisma) {
  const { take, cursor } = parseCursorPaging(params, 20);
  const status = params.get("status") ?? "flagged";
  if (!(COMMENT_STATUSES as readonly string[]).includes(status)) return { error: "Invalid status" as const };
  const { rows, hasMore } = await page(take, cursor, (args) =>
    db.comment.findMany({
      where: { status: status as CommentStatus },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      ...args,
      include: {
        user: { select: COMMENT_USER },
        reports: { include: { user: { select: REPORTER } } },
        _count: { select: { reports: true, likes: true } },
      },
    }),
  );
  return { comments: rows, hasMore };
}

/** GET /comments/stats. `total` counts active comments, as in laneta-server. */
export async function getCommentStats(db: PrismaClient = prisma) {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const [total, flagged, removed, bans, reportsToday] = await Promise.all([
    db.comment.count({ where: { status: "active" } }),
    db.comment.count({ where: { status: "flagged" } }),
    db.comment.count({ where: { status: "removed" } }),
    db.commentBan.count(),
    db.commentReport.count({ where: { createdAt: { gte: startOfDay } } }),
  ]);
  return { total, flagged, removed, bans, reportsToday };
}

/**
 * PATCH /comments/:id/status: approve (active) or remove. `adminLabel` goes in
 * the moderation note of a removal ("Removed by admin <email>"). Null when
 * the comment doesn't exist (laneta-server answered 500).
 *
 * Keeps the parent's `repliesCount` right, as the player delete does: a reply
 * that becomes removed lowers it by one, a removed reply that is approved
 * raises it by one. Repeating a status, or approving a flagged reply, leaves
 * it as it is (laneta-server never changed the count here, so it drifted).
 * Each status change is a conditional update, so two admins at once can't
 * move the count twice.
 */
export async function setCommentStatus(
  actor: AdminActor,
  commentId: string,
  status: "active" | "removed",
  adminLabel: string,
  db: PrismaClient = prisma,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const comment = await tx.comment.findUnique({ where: { id: commentId }, select: { parentId: true } });
    if (!comment) return false;
    const data = { status, moderationNote: status === "removed" ? `Removed by admin ${adminLabel}` : null };
    // Only the row that crosses into or out of "removed" moves the parent's count.
    const crossing = await tx.comment.updateMany({
      where: { id: commentId, status: status === "removed" ? { not: "removed" } : "removed" },
      data,
    });
    if (crossing.count === 0) await tx.comment.update({ where: { id: commentId }, data });
    else if (comment.parentId) {
      await tx.comment.update({
        where: { id: comment.parentId },
        data: { repliesCount: { increment: status === "removed" ? -1 : 1 } },
      });
    }
    await recordAdminAction(tx, actor, { action: `comment.${status}`, targetType: "comment", targetId: commentId });
    return true;
  });
}

export type CommentBanResult = { status: "banned" } | { status: "not_found" };

/** POST /comments/ban: creates or replaces the ban of an active user. */
export async function banFromComments(
  actor: AdminActor,
  input: { userId: string; reason?: string; durationDays?: number },
  db: PrismaClient = prisma,
): Promise<CommentBanResult> {
  const expiresAt = input.durationDays ? new Date(Date.now() + input.durationDays * 86_400_000) : null;
  return db.$transaction(async (tx): Promise<CommentBanResult> => {
    const target = await tx.user.findFirst({ where: { id: input.userId, status: "ACTIVE" }, select: { id: true } });
    if (!target) return { status: "not_found" };
    // bannedBy is required in the schema: "internal" for API key requests, which have no admin.
    const data = { reason: input.reason ?? null, bannedBy: actor.adminId ?? "internal", expiresAt };
    await tx.commentBan.upsert({ where: { userId: input.userId }, update: data, create: { userId: input.userId, ...data } });
    await recordAdminAction(tx, actor, {
      action: "comment.ban",
      targetType: "user",
      targetId: input.userId,
      details: { reason: input.reason ?? null, durationDays: input.durationDays ?? null },
    });
    return { status: "banned" };
  });
}

/** DELETE /comments/ban/:userId. Always succeeds, even without a ban, as in laneta-server. */
export async function unbanFromComments(actor: AdminActor, userId: string, db: PrismaClient = prisma): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.commentBan.deleteMany({ where: { userId } });
    await recordAdminAction(tx, actor, { action: "comment.unban", targetType: "user", targetId: userId });
  });
}

export function listBannedWords(db: PrismaClient = prisma) {
  return db.bannedWord.findMany({ orderBy: { word: "asc" } });
}

/**
 * POST /banned-words: trimmed and lower-cased. "duplicate" when it exists
 * (laneta-server answered 500). Changed: audited (banned-word.add).
 */
export async function addBannedWord(actor: AdminActor, word: string, language: string, db: PrismaClient = prisma) {
  try {
    const created = await db.$transaction(async (tx) => {
      const row = await tx.bannedWord.create({ data: { word: word.trim().toLowerCase(), language } });
      await recordAdminAction(tx, actor, { action: "banned-word.add", targetType: "banned_word", targetId: row.id, details: { word: row.word, language } });
      return row;
    });
    invalidateBannedWordCache();
    return { status: "created" as const, word: created };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return { status: "duplicate" as const };
    throw error;
  }
}

/** DELETE /banned-words/:id. False when unknown (laneta-server answered 500). Changed: audited (banned-word.remove). */
export async function removeBannedWord(actor: AdminActor, id: string, db: PrismaClient = prisma): Promise<boolean> {
  const removed = await db.$transaction(async (tx) => {
    const row = await tx.bannedWord.findUnique({ where: { id }, select: { word: true } });
    if (!row) return false;
    await tx.bannedWord.delete({ where: { id } });
    await recordAdminAction(tx, actor, { action: "banned-word.remove", targetType: "banned_word", targetId: id, details: { word: row.word } });
    return true;
  });
  if (removed) invalidateBannedWordCache();
  return removed;
}
