import {
  COMMENT_MODERATION_CONCURRENCY,
  COMMENT_MODERATION_QUEUE,
  moderateComment,
  type CommentClassifier,
  type CommentModerationJobData,
  type ModerationOutcome,
} from "@laneta/core/comments";
import type { PrismaClient } from "@laneta/db";
import type { QueueConsumer } from "./queues";

/**
 * Consumer of the `comment-moderation` queue (laneta-server services/comments/moderationQueue.js):
 * 3 jobs at a time, each runs `moderateComment` (OpenAI check; flags a toxic comment for admin
 * review, fails open). Retries (2 attempts, backoff from 5 s) come from the producer's job options.
 * `deps` replaces the classifier and database in tests.
 */
export function moderationConsumer(
  deps: { classifier?: CommentClassifier | null; db?: PrismaClient } = {},
): QueueConsumer<CommentModerationJobData, ModerationOutcome> {
  return {
    queue: COMMENT_MODERATION_QUEUE,
    process: (job) => moderateComment(job.data.commentId, deps),
    concurrency: COMMENT_MODERATION_CONCURRENCY,
  };
}
