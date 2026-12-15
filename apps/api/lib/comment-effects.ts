import { capText, excerpt, getAnalytics, type AnalyticsUser } from "@laneta/analytics";
import {
  queueCommentModeration,
  type CommentAnalyticsEvent,
  type CommentAnalyticsEvents,
  type CommentEffects,
} from "@laneta/core/comments";
import { emitToRoom } from "@laneta/core/realtime";
import { prisma } from "@laneta/db";

/**
 * The comment routes' side effects after a successful action (see @laneta/core/comments
 * effects.ts):
 * - queueModeration: the comment-moderation BullMQ queue, consumed by apps/worker
 * - emit: the realtime publisher; apps/worker delivers it to the `comments:<eventId>` room
 * - awardPoints: no-op until the rewards points writer is wired
 * - track: PostHog, through `trackCommentEvent`
 */
export const commentEffects: CommentEffects = {
  queueModeration: (commentId) => queueCommentModeration(commentId),
  awardPoints: () => undefined,
  emit: (room, event, payload) => emitToRoom(room, event, payload),
  track: (actorId, event, facts) => trackCommentEvent(actorId, event, facts),
};

const PERSON_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  createdAt: true,
  onboardingCompleted: true,
  signupMethod: true,
  subscription: { select: { name: true } },
} as const;

/** The people an event is about (actor and comment author), by id. Deleted users are included. */
async function people(ids: (string | null)[]): Promise<Map<string, AnalyticsUser>> {
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  const rows = await prisma.user.findMany({ where: { id: { in: wanted } }, select: PERSON_SELECT });
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * Sends a comments-service fact to PostHog under the actor, naming the comment and its
 * author (id, email, excerpt), and tells the author when someone liked or replied to
 * their comment (comment_like_received, comment_reply_received).
 */
export async function trackCommentEvent<E extends CommentAnalyticsEvent>(
  actorId: string,
  event: E,
  facts: CommentAnalyticsEvents[E],
): Promise<void> {
  const analytics = getAnalytics();
  if (!analytics.enabled) return;
  const authorId = "comment_author_id" in facts ? facts.comment_author_id : "parent_author_id" in facts ? facts.parent_author_id : null;
  const found = await people([actorId, authorId]);
  const actor = found.get(actorId);
  if (!actor) return;
  const author = authorId ? found.get(authorId) : undefined;
  const commentRef = (id: string, content: string) => ({
    comment_id: id,
    comment_author_id: authorId,
    comment_author_email: author?.email ?? null,
    comment_excerpt: excerpt(content),
  });

  switch (event) {
    case "comment_posted": {
      const f = facts as CommentAnalyticsEvents["comment_posted"];
      analytics.trackUser(actor, "comment_posted", {
        comment_id: f.comment_id,
        event_id: f.event_id,
        event_name: f.event_name,
        sport_code: null,
        content: capText(f.content),
        content_length: f.content.length,
        is_reply: f.is_reply,
        parent_comment_id: f.parent_comment_id,
        parent_author_id: f.parent_author_id,
        parent_author_email: author?.email ?? null,
      });
      if (f.parent_comment_id && author && author.id !== actor.id) {
        analytics.trackUser(author, "comment_reply_received", {
          parent_comment_id: f.parent_comment_id,
          reply_comment_id: f.comment_id,
          reply_excerpt: excerpt(f.content),
          replied_by_user_id: actor.id,
          replied_by_email: actor.email,
        });
      }
      return;
    }
    case "comment_deleted": {
      const f = facts as CommentAnalyticsEvents["comment_deleted"];
      analytics.trackUser(actor, "comment_deleted", {
        ...commentRef(f.comment_id, f.content),
        event_id: f.event_id,
        deleted_by: f.deleted_by,
        comment_age_hours: Math.round(((Date.now() - new Date(f.created_at).getTime()) / 3_600_000) * 10) / 10,
      });
      return;
    }
    case "comment_liked": {
      const f = facts as CommentAnalyticsEvents["comment_liked"];
      const props = { ...commentRef(f.comment_id, f.content), event_id: f.event_id, likes_after: f.likes_after };
      analytics.trackUser(actor, f.liked ? "comment_liked" : "comment_unliked", props);
      if (f.liked && author && author.id !== actor.id) {
        analytics.trackUser(author, "comment_like_received", {
          comment_id: f.comment_id,
          comment_excerpt: excerpt(f.content),
          liked_by_user_id: actor.id,
          liked_by_email: actor.email,
        });
      }
      return;
    }
    case "comment_reported": {
      const f = facts as CommentAnalyticsEvents["comment_reported"];
      analytics.trackUser(actor, "comment_reported", {
        ...commentRef(f.comment_id, f.content),
        event_id: f.event_id,
        reason: f.reason,
        details: f.details,
      });
      return;
    }
  }
}

/** A user's email by id (to name a comment's author on view events), or null. */
export async function userEmail(id: string | null | undefined): Promise<string | null> {
  if (!id) return null;
  const row = await prisma.user.findUnique({ where: { id }, select: { email: true } });
  return row?.email ?? null;
}
