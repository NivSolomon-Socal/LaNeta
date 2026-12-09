import { noopCommentEffects, type CommentEffects } from "@laneta/core/comments";

/**
 * The comment routes' side effects after a successful action: AI moderation
 * queue, reward points, socket events, PostHog (see @laneta/core/comments
 * effects.ts). No-op until each outside service is wired:
 * - queueModeration: the comment-moderation BullMQ queue (apps/worker)
 * - awardPoints: the rewards points writer
 * - emit: the realtime publisher (apps/worker)
 * - track: PostHog (analytics)
 */
export const commentEffects: CommentEffects = noopCommentEffects;
