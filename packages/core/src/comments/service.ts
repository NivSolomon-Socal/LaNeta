import { prisma, type Prisma, type PrismaClient, type Role } from "@laneta/db";
import type { CommentSort, CreateCommentInput, PageQuery, ReportReasonInput } from "./validation";
import { commentRoom, fireAndForget, noopCommentEffects, type CommentEffects } from "./effects";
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

/** Which of these comments `viewerId` liked (nobody, without a viewer). One query. */
async function likedBy(viewerId: string | null | undefined, commentIds: string[], db: PrismaClient): Promise<Set<string>> {
  if (!viewerId || commentIds.length === 0) return new Set();
  const likes = await db.commentLike.findMany({
    where: { userId: viewerId, commentId: { in: commentIds } },
    select: { commentId: true },
  });
  return new Set(likes.map((like) => like.commentId));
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

/**
 * Active top-level comments for an event, each with its first 3 active replies.
 * Every comment and reply carries `isLiked` for `query.viewerId` (false if none).
 */
export async function listEventComments(
  eventId: string,
  query: PageQuery & { sort: CommentSort; viewerId?: string | null },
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
  const liked = await likedBy(query.viewerId, items.flatMap((c) => [c.id, ...c.replies.map((r) => r.id)]), db);
  const comments = items.map((c) => ({
    ...c,
    isLiked: liked.has(c.id),
    replies: c.replies.map((r) => ({ ...r, isLiked: liked.has(r.id) })),
  }));
  return { comments, hasMore, nextCursor };
}

/**
 * One comment with its first 5 active replies, or null if it doesn't exist or
 * isn't active. A flagged comment is not returned: it is awaiting admin
 * review (laneta-server still served it, so a toxic comment stayed readable by link).
 */
export async function getComment(id: string, db: PrismaClient = prisma) {
  const comment = await db.comment.findUnique({
    where: { id },
    include: { ...withUser, replies: activeReplies(SINGLE_REPLY_PREVIEW) },
    omit: PUBLIC_OMIT,
  });
  return comment && comment.status === "active" ? comment : null;
}

/**
 * Active replies to a comment, oldest first, or null if the parent doesn't
 * exist or was removed (laneta-server returned an empty list). Each reply
 * carries `isLiked` for `query.viewerId` (false if none).
 */
export async function listReplies(parentId: string, query: PageQuery & { viewerId?: string | null }, db: PrismaClient = prisma) {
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
  const liked = await likedBy(query.viewerId, items.map((r) => r.id), db);
  return { replies: items.map((r) => ({ ...r, isLiked: liked.has(r.id) })), hasMore, nextCursor };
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
 * After it is saved (laneta-server's order): queues AI moderation, awards the
 * `comment` reward points (dedup key comment:<id>), sends comment:new to the
 * event's room and PostHog "comment_posted". Each goes through `effects`
 * (no-op by default) and none of them can fail the request.
 */
export async function createComment(
  userId: string,
  input: CreateCommentInput,
  db: PrismaClient = prisma,
  effects: CommentEffects = noopCommentEffects,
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
  if (!comment) return { ok: false, reason: "parent_not_found" };

  fireAndForget("queue moderation", () => effects.queueModeration(comment.id));
  fireAndForget("award points", () =>
    effects.awardPoints({
      userId,
      taskType: "comment",
      dedupKey: `comment:${comment.id}`,
      metadata: { commentId: comment.id, eventId: comment.eventId },
      description: "Commented on an event",
    }),
  );
  fireAndForget("emit comment:new", () =>
    effects.emit(commentRoom(comment.eventId), "comment:new", { comment, parentId: comment.parentId }),
  );
  fireAndForget("track comment_posted", () =>
    effects.track(userId, "comment_posted", {
      event_id: comment.eventId,
      event_name: comment.eventName,
      is_reply: comment.parentId !== null,
      content_length: comment.content.length,
    }),
  );
  return { ok: true, comment };
}

type DeleteCommentResult = { ok: true } | { ok: false; reason: "not_found" | "forbidden" };

/**
 * Marks a comment removed. Its author or an admin may do it. Deleting a
 * comment that is already removed succeeds without changing anything
 * (laneta-server lowered the parent's reply count again each time).
 * Replies under a removed comment stay as they are.
 *
 * When this call removed it: sends comment:deleted to the event's room and
 * PostHog "comment_deleted" through `effects` (laneta-server sent both again
 * for an already removed comment).
 */
export async function deleteComment(
  commentId: string,
  actor: { id: string; role: Role },
  db: PrismaClient = prisma,
  effects: CommentEffects = noopCommentEffects,
): Promise<DeleteCommentResult> {
  const comment = await db.comment.findUnique({
    where: { id: commentId },
    select: { userId: true, parentId: true, eventId: true },
  });
  if (!comment) return { ok: false, reason: "not_found" };
  const isOwner = comment.userId === actor.id;
  if (!isOwner && !ADMIN_ROLES.includes(actor.role)) return { ok: false, reason: "forbidden" };

  const removedNow = await db.$transaction(async (tx) => {
    const removed = await tx.comment.updateMany({
      where: { id: commentId, status: { not: "removed" } },
      data: { status: "removed" },
    });
    if (removed.count > 0 && comment.parentId) {
      await tx.comment.update({ where: { id: comment.parentId }, data: { repliesCount: { decrement: 1 } } });
    }
    return removed.count > 0;
  });

  if (removedNow) {
    fireAndForget("emit comment:deleted", () =>
      effects.emit(commentRoom(comment.eventId), "comment:deleted", { commentId, parentId: comment.parentId }),
    );
    fireAndForget("track comment_deleted", () =>
      effects.track(actor.id, "comment_deleted", {
        comment_id: commentId,
        event_id: comment.eventId,
        deleted_by_admin: !isOwner,
      }),
    );
  }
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
 * When this call changed the like: PostHog "comment_liked" through `effects`,
 * and on a like (not an unlike) comment:liked to the event's room.
 * Changed: laneta-server sent comment:liked to a room literally named
 * "comments:*", which no client joins, so nobody received it.
 */
export async function toggleLike(
  commentId: string,
  userId: string,
  db: PrismaClient = prisma,
  effects: CommentEffects = noopCommentEffects,
): Promise<{ liked: boolean } | null> {
  const comment = await db.comment.findUnique({ where: { id: commentId }, select: { status: true, eventId: true } });
  if (!comment || comment.status === "removed") return null;

  const result = await db
    .$transaction(async (tx) => {
      const unliked = await tx.commentLike.deleteMany({ where: { commentId, userId } });
      if (unliked.count > 0) {
        await tx.comment.update({ where: { id: commentId }, data: { likesCount: { decrement: unliked.count } } });
        return { liked: false, changed: true };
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
      return { liked: true, changed: liked.count > 0 };
    })
    .catch((error: unknown) => {
      if (error instanceof CommentRemovedError) return null; // the transaction rolled the like back
      throw error;
    });
  if (!result) return null;

  if (result.changed) {
    if (result.liked) {
      fireAndForget("emit comment:liked", () => effects.emit(commentRoom(comment.eventId), "comment:liked", { commentId }));
    }
    fireAndForget("track comment_liked", () =>
      effects.track(userId, "comment_liked", { comment_id: commentId, liked: result.liked }),
    );
  }
  return { liked: result.liked };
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
 * After a new report: PostHog "comment_reported" through `effects`.
 */
export async function reportComment(
  commentId: string,
  userId: string,
  report: { reason: ReportReasonInput; details: string | null },
  db: PrismaClient = prisma,
  effects: CommentEffects = noopCommentEffects,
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
  fireAndForget("track comment_reported", () =>
    effects.track(userId, "comment_reported", { comment_id: commentId, reason: report.reason }),
  );
  return { ok: true };
}
