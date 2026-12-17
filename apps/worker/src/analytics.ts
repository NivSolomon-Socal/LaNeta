import { excerpt, getAnalytics, type AnalyticsUser } from "@laneta/analytics";
import type { OddsMovement, OddsNotification } from "@laneta/core/odds-watchlist";
import { isBatchEmailJob, type EmailJobData } from "@laneta/core/email-queue";
import { prisma, type PrismaClient } from "@laneta/db";

/**
 * PostHog events the worker sends (docs/posthog/event-catalog.md): every one is sent
 * under the user it is about, with the common properties (user_id, user_email, …) that
 * `trackUser` adds, and `server_app: "worker"`. Each function is fire and forget: a
 * failure is logged and never fails a job.
 */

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

const warn = (what: string) => (error: unknown) =>
  console.warn(`[analytics] ${what} failed:`, error instanceof Error ? error.message : error);

/** Runs `work` in the background when PostHog is configured. */
function background(what: string, work: () => Promise<void>): void {
  if (!getAnalytics().enabled) return;
  void work().catch(warn(what));
}

async function peopleBy(where: { id: { in: string[] } } | { clerkId: { in: string[] } }, db: PrismaClient): Promise<AnalyticsUser[]> {
  return db.user.findMany({ where, select: PERSON_SELECT });
}

type AlertType = "odds_movement" | "target_reached";
const alertType = (move: OddsMovement): AlertType => (move.targetHit ? "target_reached" : "odds_movement");

/** One odds move as alert properties: the match, the selection and old → new odds. */
const moveProps = (move: OddsMovement) => ({
  event_id: move.eventId,
  event_name: move.eventName,
  sport_code: null,
  selection_name: move.selectionName,
  odds_from: move.previousOdds,
  odds_to: move.currentOdds,
});

/**
 * odds-watchlist sent an in-app notification: alert_sent (channel socket), plus
 * watchlist_target_odds_reached when the move crossed the user's target.
 */
export function trackOddsNotification(clerkId: string, notification: OddsNotification, db: PrismaClient = prisma): void {
  background("odds notification", async () => {
    const [user] = await peopleBy({ clerkId: { in: [clerkId] } }, db);
    if (!user) return;
    const move = notification.data;
    const analytics = getAnalytics();
    analytics.trackUser(user, "alert_sent", { type: alertType(move), channel: "socket", ...moveProps(move) });
    if (move.targetHit && move.targetOdds != null) {
      analytics.trackUser(user, "watchlist_target_odds_reached", {
        event_id: move.eventId,
        event_name: move.eventName,
        sport_code: null,
        selection_name: move.selectionName,
        target_odds: move.targetOdds,
        odds_reached: move.currentOdds,
      });
    }
  });
}

/**
 * odds-watchlist's email decision for one offline user: alert_sent (channel email) for
 * each move emailed, or alert_skipped with the reason (throttled, netted_out, emails_off,
 * send_failed) for each move that wasn't.
 */
export function trackOddsEmail(
  userId: string,
  movements: OddsMovement[],
  outcome: "sent" | "throttled" | "netted_out" | "emails_off" | "send_failed",
  db: PrismaClient = prisma,
): void {
  background("odds email", async () => {
    const [user] = await peopleBy({ id: { in: [userId] } }, db);
    if (!user) return;
    const analytics = getAnalytics();
    if (outcome === "throttled" || outcome === "netted_out" || outcome === "emails_off") {
      analytics.trackUser(user, "email_skipped", {
        template: "odds_movement_alert",
        reason: outcome,
        details: movements.map((m) => `${m.eventName} — ${m.selectionName}`).join("; ") || null,
      });
    }
    for (const move of movements) {
      if (outcome === "sent") analytics.trackUser(user, "alert_sent", { type: alertType(move), channel: "email", ...moveProps(move) });
      else {
        analytics.trackUser(user, "alert_skipped", {
          type: alertType(move),
          reason: outcome,
          event_id: move.eventId,
          event_name: move.eventName,
          sport_code: null,
          selection_name: move.selectionName,
        });
      }
    }
  });
}

interface GameJson {
  name?: unknown;
}

/**
 * After the email queue handled a job: email_sent or email_send_failed for each email
 * in it, read back from its EmailLog row (so a batch's partial results are right), under
 * the recipient. A hot-game alert email also sends hot_games_sent and alert_sent.
 */
export function trackEmailJob(data: EmailJobData, outcome: { error?: unknown; attempt: number; final: boolean }, db: PrismaClient = prisma): void {
  background("email job", async () => {
    const ids = (isBatchEmailJob(data) ? data.batch : [data]).map((item) => item.emailLogId);
    const logs = await db.emailLog.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        status: true,
        subject: true,
        resendMessageId: true,
        errorMessage: true,
        contentJson: true,
        template: { select: { type: true } },
        user: { select: PERSON_SELECT },
      },
    });
    const analytics = getAnalytics();
    for (const log of logs) {
      const content = (log.contentJson ?? {}) as { type?: unknown; gameIds?: unknown; games?: unknown };
      const template = log.template?.type ?? (typeof content.type === "string" ? content.type : "unknown");
      if (log.status === "queued" || log.status === "failed") {
        if (!outcome.error && log.status === "queued") continue; // not handled by this job
        analytics.trackUser(log.user, "email_send_failed", {
          template,
          reason: log.errorMessage ?? (outcome.error instanceof Error ? outcome.error.message : "unknown"),
          attempt: outcome.attempt,
          final: outcome.final,
        });
        continue;
      }
      analytics.trackUser(log.user, "email_sent", { template, subject: log.subject, resend_id: log.resendMessageId });
      if (template === "hot_game_alert") {
        const gameIds = Array.isArray(content.gameIds) ? content.gameIds.map(String) : [];
        const games = Array.isArray(content.games) ? (content.games as GameJson[]) : [];
        analytics.trackUser(log.user, "hot_games_sent", { event_ids: gameIds, games_count: gameIds.length });
        games.forEach((game, index) =>
          analytics.trackUser(log.user, "alert_sent", {
            type: "hot_game",
            channel: "email",
            event_id: gameIds[index] ?? "",
            event_name: typeof game.name === "string" ? game.name : null,
            sport_code: null,
            selection_name: null,
            odds_from: null,
            odds_to: null,
          }),
        );
      }
    }
  });
}

/** The AI moderation job flagged a comment: comment_flagged_by_ai, under the comment's author. */
export function trackModerationFlag(commentId: string, db: PrismaClient = prisma): void {
  background("moderation flag", async () => {
    const comment = await db.comment.findUnique({
      where: { id: commentId },
      select: { content: true, eventId: true, status: true, moderationNote: true, user: { select: PERSON_SELECT } },
    });
    if (!comment) return;
    getAnalytics().trackUser(comment.user, "comment_flagged_by_ai", {
      comment_id: commentId,
      comment_author_id: comment.user.id,
      comment_author_email: comment.user.email,
      comment_excerpt: excerpt(comment.content),
      event_id: comment.eventId,
      status: comment.status,
      ai_reason: comment.moderationNote,
    });
  });
}

/**
 * Wraps one weekly suppression step: the users whose alerts it turned off (alerts on
 * before, off after) each get became_inactive with the reason. The step itself is
 * unchanged (laneta-server's suppression logic stays as it is).
 */
export async function withSuppressionEvents<T>(
  reason: "dead" | "consecutive_unopened",
  step: () => Promise<T>,
  db: PrismaClient = prisma,
): Promise<T> {
  if (!getAnalytics().enabled) return step();
  const before = await db.userPreferences.findMany({ where: { alerts: true }, select: { userId: true } }).catch(() => null);
  const result = await step();
  if (before && before.length > 0) {
    background("suppression", async () => {
      const ids = before.map((row) => row.userId);
      const off = await db.userPreferences.findMany({ where: { userId: { in: ids }, alerts: false }, select: { userId: true } });
      const users = await peopleBy({ id: { in: off.map((row) => row.userId) } }, db);
      for (const user of users) getAnalytics().trackUser(user, "became_inactive", { reason, list: "all" });
    });
  }
  return result;
}

/** The HTTP status in a sports API error message ("… answered 503: …"), or null. */
export function statusFromError(error: unknown): number | null {
  const match = (error instanceof Error ? error.message : String(error)).match(/answered (\d{3})/);
  return match ? Number(match[1]) : null;
}

/** System event odds_feed_failed: a job could not read the sports API (no person, no email). */
export function trackFeedFailed(job: "hot-game-alerts" | "odds-watchlist", error: unknown, eventId: string | null = null): void {
  getAnalytics().trackSystem("odds_feed_failed", {
    job,
    event_id: eventId,
    cause: error instanceof Error ? error.message : String(error),
    status: statusFromError(error),
  });
}

/** System event top_events_empty: the sports API listed no hot games. */
export function trackTopEventsEmpty(vendor: string | null): void {
  getAnalytics().trackSystem("top_events_empty", { job: "hot-game-alerts", vendor });
}

/**
 * email_queued for each email put on the queue (registered with onEmailsQueued at worker
 * start), under the recipient: template, subject and address, read from its EmailLog row.
 */
export function trackEmailsQueued(emailLogIds: string[], db: PrismaClient = prisma): void {
  if (emailLogIds.length === 0) return;
  background("email queued", async () => {
    const logs = await db.emailLog.findMany({
      where: { id: { in: emailLogIds } },
      select: { id: true, subject: true, contentJson: true, template: { select: { type: true } }, user: { select: PERSON_SELECT } },
    });
    for (const log of logs) {
      const content = (log.contentJson ?? {}) as { type?: unknown };
      getAnalytics().trackUser(log.user, "email_queued", {
        template: log.template?.type ?? (typeof content.type === "string" ? content.type : "unknown"),
        subject: log.subject,
        to_email: log.user.email,
        email_log_id: log.id,
      });
    }
  });
}

/** email_skipped for users who get no email from a send, with the reason, under each user. */
export function trackEmailsSkipped(userIds: string[], template: string, reason: string, details: string | null = null, db: PrismaClient = prisma): void {
  if (userIds.length === 0) return;
  background("email skipped", async () => {
    const users = await peopleBy({ id: { in: userIds } }, db);
    for (const user of users) getAnalytics().trackUser(user, "email_skipped", { template, reason, details });
  });
}
