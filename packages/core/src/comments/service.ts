import { prisma, type Prisma, type PrismaClient, type Role } from "@laneta/db";
import type { CommentSort, CreateCommentInput, PageQuery, ReportReasonInput } from "./validation";
import { checkContent } from "./word-filter";

/** The author fields every comment response carries (as in laneta-server). */
const COMMENT_USER_SELECT = {
  id: true,
  clerkId: true,
  firstName: true,
  lastName: true,
  imageUrl: true,
} as const satisfies Prisma.UserSelect;

/** Replies shown under each top-level comment in a list, and under a single comment. */
const LIST_REPLY_PREVIEW = 3;
const SINGLE_REPLY_PREVIEW = 5;
/** This many reports flag a comment for review. */
const AUTO_FLAG_REPORTS = 3;

const ADMIN_ROLES: readonly Role[] = ["admin", "superadmin"];

const withUser = { user: { select: COMMENT_USER_SELECT } } as const;
/** Moderation notes are for admins: never in a public comment response (laneta-server sent them). */
const PUBLIC_OMIT = { moderationNote: true } as const;
const activeReplies = (take: number) => ({
  where: { status: "active" as const },
  orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
  take,
  include: withUser,
  omit: PUBLIC_OMIT,
});

/** Cursor pagination: fetch one extra row to know whether there is a next page. */
function paginate<T extends { id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  return { items, hasMore, nextCursor: hasMore ? (items.at(-1)?.id ?? null) : null };
}

type PageOrder = "newest" | "top" | "oldest";

/**
 * Rows that come after the cursor comment in `order` (keyset pagination):
 * compared by the cursor row's values, with id breaking ties, so the next page
 * is right even if the cursor comment was removed or flagged meanwhile. With
 * "top", a comment whose likes change between requests can still move across
 * pages. No cursor → {}; a cursor that matches no comment → null (empty page).
 */
async function afterCursor(
  cursor: string | null,
  order: PageOrder,
  db: PrismaClient,
): Promise<Prisma.CommentWhereInput | null> {
  if (!cursor) return {};
  const row = await db.comment.findUnique({ where: { id: cursor }, select: { id: true, createdAt: true, likesCount: true } });
  if (!row) return null;
  if (order === "top") {
    return { OR: [{ likesCount: { lt: row.likesCount } }, { likesCount: row.likesCount, id: { lt: row.id } }] };
  }
  if (order === "newest") {
    return { OR: [{ createdAt: { lt: row.createdAt } }, { createdAt: row.createdAt, id: { lt: row.id } }] };
  }
  return { OR: [{ createdAt: { gt: row.createdAt } }, { createdAt: row.createdAt, id: { gt: row.id } }] };
}

/** Active top-level comments for an event, each with its first 3 active replies. */
export async function listEventComments(
  eventId: string,
  query: PageQuery & { sort: CommentSort },
  db: PrismaClient = prisma,
) {
  const after = await afterCursor(query.cursor, query.sort, db);
  if (!after) return { comments: [], hasMore: false, nextCursor: null };
  const rows = await db.comment.findMany({
    where: { eventId, parentId: null, status: "active", ...after },
    // id breaks ties, so pages don't skip or repeat comments with equal likes or times.
    orderBy: query.sort === "top" ? [{ likesCount: "desc" }, { id: "desc" }] : [{ createdAt: "desc" }, { id: "desc" }],
    take: query.limit + 1,
    include: { ...withUser, replies: activeReplies(LIST_REPLY_PREVIEW) },
    omit: PUBLIC_OMIT,
  });
  const { items, hasMore, nextCursor } = paginate(rows, query.limit);
  return { comments: items, hasMore, nextCursor };
}

/** One comment with its first 5 active replies, or null if it doesn't exist or was removed. A flagged comment is still returned. */
export async function getComment(id: string, db: PrismaClient = prisma) {
  const comment = await db.comment.findUnique({
    where: { id },
    include: { ...withUser, replies: activeReplies(SINGLE_REPLY_PREVIEW) },
    omit: PUBLIC_OMIT,
  });
  return comment && comment.status !== "removed" ? comment : null;
}

/**
 * Active replies to a comment, oldest first, or null if the parent doesn't
 * exist or was removed (laneta-server returned an empty list).
 */
export async function listReplies(parentId: string, query: PageQuery, db: PrismaClient = prisma) {
  const parent = await db.comment.findUnique({ where: { id: parentId }, select: { status: true } });
  if (!parent || parent.status === "removed") return null;
  const after = await afterCursor(query.cursor, "oldest", db);
  if (!after) return { replies: [], hasMore: false, nextCursor: null };
  const rows = await db.comment.findMany({
    where: { parentId, status: "active", ...after },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: query.limit + 1,
    include: withUser,
    omit: PUBLIC_OMIT,
  });
  const { items, hasMore, nextCursor } = paginate(rows, query.limit);
  return { replies: items, hasMore, nextCursor };
}

/** True while the user has a comment ban with no end date or one in the future. */
export async function isCommentBanned(userId: string, db: PrismaClient = prisma): Promise<boolean> {
  const ban = await db.commentBan.findUnique({ where: { userId }, select: { expiresAt: true } });
  return ban !== null && (ban.expiresAt === null || ban.expiresAt > new Date());
}

type CreateCommentResult =
  | { ok: true; comment: Awaited<ReturnType<typeof createRow>> }
  | { ok: false; reason: "banned" | "parent_not_found" | "reply_to_reply" | "filtered" };

type EventFields = Pick<CreateCommentInput, "eventId" | "eventName" | "eventLeague" | "eventDate">;

function createRow(tx: Prisma.TransactionClient, userId: string, input: CreateCommentInput, event: EventFields) {
  return tx.comment.create({
    data: {
      eventId: event.eventId,
      eventName: event.eventName,
      eventLeague: event.eventLeague,
      eventDate: event.eventDate,
      userId,
      parentId: input.parentId,
      content: input.content,
    },
    include: withUser,
    omit: PUBLIC_OMIT,
  });
}

/**
 * Posts a top-level comment or a reply (replies are one level deep). Checks,
 * in laneta-server's order: comment ban, parent, banned words. The comment is
 * published as active; the reply count of the parent goes up in the same
 * transaction. A reply takes its parent's event fields, whatever the request
 * says (laneta-server stored the request's, so a reply could claim another event).
 *
 * Not ported yet: AI moderation (worker), +points for commenting (rewards
 * points writer), the comment:new socket event (worker), PostHog.
 */
export async function createComment(
  userId: string,
  input: CreateCommentInput,
  db: PrismaClient = prisma,
): Promise<CreateCommentResult> {
  if (await isCommentBanned(userId, db)) return { ok: false, reason: "banned" };

  let event: EventFields = input;
  if (input.parentId) {
    const parent = await db.comment.findUnique({
      where: { id: input.parentId },
      select: { status: true, parentId: true, eventId: true, eventName: true, eventLeague: true, eventDate: true },
    });
    if (!parent || parent.status === "removed") return { ok: false, reason: "parent_not_found" };
    if (parent.parentId) return { ok: false, reason: "reply_to_reply" };
    event = parent;
  }

  if (!(await checkContent(input.content, db)).passed) return { ok: false, reason: "filtered" };

  const comment = await db.$transaction(async (tx) => {
    if (input.parentId) {
      // Re-checked here: the parent may have been removed since the check above.
      const counted = await tx.comment.updateMany({
        where: { id: input.parentId, status: { not: "removed" } },
        data: { repliesCount: { increment: 1 } },
      });
      if (counted.count === 0) return null;
    }
    return createRow(tx, userId, input, event);
  });
  return comment ? { ok: true, comment } : { ok: false, reason: "parent_not_found" };
}

type DeleteCommentResult = { ok: true } | { ok: false; reason: "not_found" | "forbidden" };

/**
 * Marks a comment removed. Its author or an admin may do it. Deleting a
 * comment that is already removed succeeds without changing anything
 * (laneta-server lowered the parent's reply count again each time).
 * Replies under a removed comment stay as they are.
 *
 * Not ported yet: the comment:deleted socket event (worker), PostHog.
 */
export async function deleteComment(
  commentId: string,
  actor: { id: string; role: Role },
  db: PrismaClient = prisma,
): Promise<DeleteCommentResult> {
  const comment = await db.comment.findUnique({ where: { id: commentId }, select: { userId: true, parentId: true } });
  if (!comment) return { ok: false, reason: "not_found" };
  if (comment.userId !== actor.id && !ADMIN_ROLES.includes(actor.role)) return { ok: false, reason: "forbidden" };

  await db.$transaction(async (tx) => {
    const removed = await tx.comment.updateMany({
      where: { id: commentId, status: { not: "removed" } },
      data: { status: "removed" },
    });
    if (removed.count > 0 && comment.parentId) {
      await tx.comment.update({ where: { id: comment.parentId }, data: { repliesCount: { decrement: 1 } } });
    }
  });
  return { ok: true };
}

/**
 * Likes the comment, or takes the like back if the user already liked it.
 * Returns null if the comment doesn't exist or was removed.
 *
 * Safe under concurrent requests: the like row is unique per user and
 * comment, and likesCount only moves when a row was really added or deleted,
 * so a double click can't count twice.
 *
 * Not ported yet: the comment:liked socket event (worker), PostHog.
 */
export async function toggleLike(
  commentId: string,
  userId: string,
  db: PrismaClient = prisma,
): Promise<{ liked: boolean } | null> {
  const comment = await db.comment.findUnique({ where: { id: commentId }, select: { status: true } });
  if (!comment || comment.status === "removed") return null;

  return db.$transaction(async (tx) => {
    const unliked = await tx.commentLike.deleteMany({ where: { commentId, userId } });
    if (unliked.count > 0) {
      await tx.comment.update({ where: { id: commentId }, data: { likesCount: { decrement: unliked.count } } });
      return { liked: false };
    }
    const liked = await tx.commentLike.createMany({ data: [{ commentId, userId }], skipDuplicates: true });
    if (liked.count > 0) {
      // Re-checked here: the comment may have been removed since the check above.
      const counted = await tx.comment.updateMany({
        where: { id: commentId, status: { not: "removed" } },
        data: { likesCount: { increment: liked.count } },
      });
      if (counted.count === 0) throw new CommentRemovedError();
    }
    return { liked: true };
  }).catch((error: unknown) => {
    if (error instanceof CommentRemovedError) return null; // the transaction rolled the like back
    throw error;
  });
}

/** Thrown inside a transaction to roll it back when the comment was removed meanwhile. */
class CommentRemovedError extends Error {}

type ReportCommentResult = { ok: true } | { ok: false; reason: "not_found" | "already_reported" };

/**
 * Records one report per user per comment. When a comment reaches 3 reports
 * and is still active it becomes flagged, with a note saying why.
 * Returns not_found if the comment doesn't exist or was removed (laneta-server
 * answered 500, or flagged a removed comment).
 *
 * Not ported yet: PostHog.
 */
export async function reportComment(
  commentId: string,
  userId: string,
  report: { reason: ReportReasonInput; details: string | null },
  db: PrismaClient = prisma,
): Promise<ReportCommentResult> {
  const comment = await db.comment.findUnique({ where: { id: commentId }, select: { status: true } });
  if (!comment || comment.status === "removed") return { ok: false, reason: "not_found" };

  const created = await db.commentReport.createMany({
    data: [{ commentId, userId, reason: report.reason, details: report.details }],
    skipDuplicates: true,
  });
  if (created.count === 0) return { ok: false, reason: "already_reported" };

  const reports = await db.commentReport.count({ where: { commentId } });
  if (reports >= AUTO_FLAG_REPORTS) {
    await db.comment.updateMany({
      where: { id: commentId, status: "active" },
      data: { status: "flagged", moderationNote: `Auto-flagged: ${reports} user reports` },
    });
  }
  return { ok: true };
}
