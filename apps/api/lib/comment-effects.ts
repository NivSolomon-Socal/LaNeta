import { queueCommentModeration, type CommentEffects } from "@laneta/core/comments";
import { emitToRoom } from "@laneta/core/realtime";

/**
 * The comment routes' side effects after a successful action (see @laneta/core/comments
 * effects.ts):
 * - queueModeration: the comment-moderation BullMQ queue, consumed by apps/worker
 * - emit: the realtime publisher; apps/worker delivers it to the `comments:<eventId>` room
 * - awardPoints: no-op until the rewards points writer is wired
 * - track: no-op until PostHog (analytics) is wired
 */
export const commentEffects: CommentEffects = {
  queueModeration: (commentId) => queueCommentModeration(commentId),
  awardPoints: () => undefined,
  emit: (room, event, payload) => emitToRoom(room, event, payload),
  track: () => undefined,
};
