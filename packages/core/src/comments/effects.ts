import type { ServerEventPayloads } from "@laneta/types";

// What happens after a comment action succeeds, outside the database: the AI
// moderation job, reward points, live socket events and PostHog events
// (laneta-server did these inline in routes/comments.js).
//
// The comments service decides what to send and when; each outside service is
// reached through CommentEffects, which the caller passes in. Until the worker
// (queue, sockets), the rewards points writer and analytics are wired, apps use
// noopCommentEffects, so the service logic is complete and tested without them.

/** Socket room for one event's comments (laneta-server: `comments:<eventId>`). */
export const commentRoom = (eventId: string): string => `comments:${eventId}`;

/**
 * Socket events and their payloads, as laneta-server sent them (the realtime
 * publisher adds the `timestamp` laneta-server's emitToRoom added; the client
 * reads these shapes, and @laneta/types declares the same ones).
 */
export type CommentSocketEvents = Pick<ServerEventPayloads, "comment:new" | "comment:deleted" | "comment:liked">;
export type CommentSocketEvent = keyof CommentSocketEvents;

/**
 * PostHog events and the facts the service knows about them: the comment, its text and
 * its author's id. The app's `track` adds who the actor and the author are (name, email)
 * before sending (apps/api lib/comment-effects.ts).
 */
export interface CommentAnalyticsEvents {
  comment_posted: {
    comment_id: string;
    event_id: string;
    event_name: string;
    content: string;
    is_reply: boolean;
    parent_comment_id: string | null;
    parent_author_id: string | null;
  };
  comment_deleted: {
    comment_id: string;
    event_id: string;
    comment_author_id: string;
    content: string;
    created_at: string;
    deleted_by: "author" | "admin" | "superadmin";
  };
  comment_liked: {
    comment_id: string;
    event_id: string;
    liked: boolean;
    comment_author_id: string;
    content: string;
    likes_after: number | null;
  };
  comment_reported: {
    comment_id: string;
    event_id: string;
    reason: string;
    details: string | null;
    comment_author_id: string;
    content: string;
  };
}
export type CommentAnalyticsEvent = keyof CommentAnalyticsEvents;

/** Same fields as the rewards points writer's input, so wiring it is a pass-through. */
export interface CommentPointsAward {
  userId: string;
  taskType: "comment";
  dedupKey: string;
  metadata: { commentId: string; eventId: string };
  description: string;
}

export interface CommentEffects {
  /** Adds the comment to the `comment-moderation` queue (see moderation.ts for the job settings). */
  queueModeration(commentId: string): unknown;
  /** Awards the `comment` reward task (0.01 points, 1-hour cooldown, set in the reward task seed). */
  awardPoints(award: CommentPointsAward): unknown;
  /** Sends a socket event to a room. */
  emit<E extends CommentSocketEvent>(room: string, event: E, payload: ServerEventPayloads[E]): unknown;
  /** Sends a PostHog event; distinctId is the user's database id, as in laneta-server. */
  track<E extends CommentAnalyticsEvent>(distinctId: string, event: E, properties: CommentAnalyticsEvents[E]): unknown;
}

/** Does nothing: the default until the outside services are wired. */
export const noopCommentEffects: CommentEffects = {
  queueModeration: () => undefined,
  awardPoints: () => undefined,
  emit: () => undefined,
  track: () => undefined,
};

/**
 * Runs one side effect without letting it fail the request: a throw or a
 * rejected promise is logged and swallowed, and nothing is awaited
 * (fire-and-forget, as in laneta-server).
 */
export function fireAndForget(label: string, run: () => unknown): void {
  const log = (error: unknown) =>
    console.error(`[comments] ${label} failed:`, error instanceof Error ? error.message : error);
  try {
    // Promise.resolve also covers thenables; for a plain value it does nothing.
    Promise.resolve(run()).catch(log);
  } catch (error) {
    log(error);
  }
}
