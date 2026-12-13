import { getSharedRedisClient, waitForRedis, type RedisClient } from "@laneta/redis";
import { Queue } from "bullmq";
import {
  COMMENT_MODERATION_JOB,
  COMMENT_MODERATION_JOB_OPTIONS,
  COMMENT_MODERATION_QUEUE,
  moderateComment,
  type CommentModerationJobData,
} from "./moderation";

// Producer side of the `comment-moderation` queue, ported from laneta-server
// services/comments/moderationQueue.js (`queueModeration`). apps/worker consumes the jobs
// (comment moderation consumer). Uses the shared fail-fast `@laneta/redis` client.

/** The part of a BullMQ Queue the producer uses; tests pass a fake. */
export interface ModerationQueueLike {
  add(name: string, data: CommentModerationJobData, opts?: typeof COMMENT_MODERATION_JOB_OPTIONS): Promise<{ id?: string }>;
  close(): Promise<void>;
}

export type QueueModerationResult =
  | { queued: true; jobId: string | undefined }
  /** No REDIS_URL: moderated right away (after the same delay), no retries. */
  | { queued: false };
// Redis set but not answering also returns { queued: false }: the comment is moderated in this process instead of never.

const READY_TIMEOUT_MS = 3_000;

let queue: ModerationQueueLike | undefined;
let connection: RedisClient | undefined;
let warnedNoRedis = false;

/** A BullMQ Queue named `comment-moderation`; the job options are passed on each add. */
export function createModerationQueue(redis: RedisClient, options: { prefix?: string } = {}): Queue<CommentModerationJobData> {
  const created = new Queue<CommentModerationJobData>(COMMENT_MODERATION_QUEUE, {
    connection: redis,
    ...(options.prefix && { prefix: options.prefix }),
  });
  created.on("error", (error) => console.warn("[comment-moderation] queue error:", error.message));
  return created;
}

/** Use this queue instead of one built from REDIS_URL (tests). `undefined` resets. The caller closes what it passes in. */
export function setModerationQueue(next: ModerationQueueLike | undefined, redis?: RedisClient): void {
  queue = next;
  connection = redis;
}

function currentQueue(): ModerationQueueLike | undefined {
  if (queue) return queue;
  const shared = getSharedRedisClient();
  if (!shared) return undefined;
  connection = shared;
  queue = createModerationQueue(shared);
  return queue;
}

/** Runs the check in this process after the queue's delay, so a comment is never left unchecked. */
function moderateLater(commentId: string): void {
  setTimeout(() => {
    moderateComment(commentId).catch((error: Error) => console.error("[comment-moderation] direct run failed:", error.message));
  }, COMMENT_MODERATION_JOB_OPTIONS.delay).unref();
}

/**
 * Queues the AI check of one comment (delay 2 s, 2 attempts, as laneta-server).
 * Without REDIS_URL it moderates in-process after the same delay and logs a warning once.
 * Redis set but unreachable: the same in-process check (laneta-server lost the comment's check). A queue error from add() still throws.
 */
export async function queueCommentModeration(commentId: string): Promise<QueueModerationResult> {
  const target = currentQueue();
  if (!target) {
    if (!warnedNoRedis) {
      warnedNoRedis = true;
      console.warn("[comment-moderation] REDIS_URL is not set: moderating comments in this process (no retries)");
    }
    moderateLater(commentId);
    return { queued: false };
  }
  if (connection && !(await waitForRedis(connection, READY_TIMEOUT_MS))) {
    console.warn("[comment-moderation] Redis is unreachable: moderating this comment in this process (no retries)");
    moderateLater(commentId);
    return { queued: false };
  }
  const job = await target.add(COMMENT_MODERATION_JOB, { commentId }, COMMENT_MODERATION_JOB_OPTIONS);
  return { queued: true, jobId: job.id };
}

/** Closes the queue (shutdown, tests), not the Redis connection. */
export async function closeModerationQueue(): Promise<void> {
  const closing = queue;
  queue = undefined;
  connection = undefined;
  if (closing) await closing.close().catch((error: Error) => console.warn("[comment-moderation] close:", error.message));
}
