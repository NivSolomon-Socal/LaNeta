import { prisma, type PrismaClient, type SignupMethod } from "@laneta/db";
import { getEmailConfig } from "./config";
import { resolveSubject } from "./overrides";
import { sendOnce, sendWithRetry, waitAtMost, type RetryOptions } from "./retry";
import { resendSender, type EmailSender } from "./sender";
import { adminNewUserEmailHtml, adminNewUserSubject, WELCOME_PREVIEW, WELCOME_SUBJECT, welcomeEmailHtml } from "./templates";
import { buildUnsubscribeUrl } from "./unsubscribe";

// Signup emails, rewritten from laneta-server services/email/emailService.js
// (sendWelcomeEmail, sendNewUserAdminNotification).
//
// Not ported (see MIGRATION.md):
// - testimonial (24h after signup, was delayed through QStash): deferred until it has
//   real content. It will use Resend scheduledAt (OutgoingEmail.scheduledAt); QStash is gone.
// - hot-game alerts, odds-movement alerts, reward-delivered, campaigns: they go through
//   the BullMQ email queue, which moves with apps/worker.

export interface SignupEmailUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  signupMethod?: SignupMethod | null;
}

export interface EmailDeps {
  db?: PrismaClient;
  /** Default: Resend (needs RESEND_API_KEY). */
  sender?: EmailSender;
  /** Welcome email retries and per-attempt timeout. Default: DEFAULT_RETRY (3 attempts, 5s each). */
  retry?: RetryOptions;
}

/** How long the signup routes wait for the signup emails before answering. */
export const SIGNUP_EMAIL_WAIT_MS = 3_000;

export class EmailSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EmailSendError";
  }
}

/** Headers laneta-server put on every user email: log id and one-click unsubscribe. */
function userEmailHeaders(emailLogId: string, unsubscribeUrl: string): Record<string, string> {
  return {
    "X-Entity-Ref-ID": emailLogId,
    "List-Unsubscribe": `<${unsubscribeUrl}>`,
    "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
  };
}

/**
 * Welcome email, sent right away. Records an EmailLog row (queued → sent, or
 * failed with the error) and throws EmailSendError when Resend refuses it.
 * Failures a retry can fix (network, timeout, Resend 5xx or rate limit) are
 * retried with backoff (deps.retry), reusing the same row, payload and
 * idempotency key. A status the Resend webhook already recorded is kept: if it
 * reported the email before our last attempt failed, the email counts as sent. The key is per user, so neither a retry nor a repeated call
 * within Resend's 24h window sends it twice.
 */
export async function sendWelcomeEmail(user: SignupEmailUser, deps: EmailDeps = {}): Promise<{ emailLogId: string; resendId: string }> {
  const db = deps.db ?? prisma;
  const sender = deps.sender ?? resendSender();
  const { from, replyTo } = getEmailConfig();

  const unsubscribeUrl = buildUnsubscribeUrl(user.id);
  const html = welcomeEmailHtml({
    firstName: user.firstName,
    recipientEmail: user.email,
    unsubscribeUrl,
    preheaderText: WELCOME_PREVIEW,
  });
  const subject = await resolveSubject("welcome", WELCOME_SUBJECT, db);

  const emailLog = await db.emailLog.create({
    data: {
      userId: user.id,
      subject,
      recipient: user.email,
      status: "queued",
      contentJson: { type: "welcome", firstName: user.firstName },
    },
    select: { id: true },
  });

  // A thrown error (network down) counts as failed too; laneta-server left the row "queued".
  const result = await sendWithRetry(
    sender,
    {
      from,
        to: user.email,
        replyTo,
        subject,
        html,
        tags: [
          { name: "category", value: "welcome" },
          { name: "email_log_id", value: emailLog.id },
        ],
        headers: userEmailHeaders(emailLog.id, unsubscribeUrl),
    },
    { ...deps.retry, idempotencyKey: `welcome:${user.id}` },
  );

  // Each write applies only while the row is still "queued". The Resend webhook
  // (/api/webhooks/resend) may already have moved it forward, e.g. to "delivered",
  // and its status must not go backwards.
  if (!result.ok) {
    const error = result.attempts > 1 ? `${result.error} (after ${result.attempts} attempts)` : result.error;
    const { count } = await db.emailLog.updateMany({
      where: { id: emailLog.id, status: "queued" },
      data: { status: "failed", errorMessage: error },
    });
    if (count === 0) {
      // A webhook already reported this email, so Resend accepted one of the attempts
      // counted as failed here (e.g. one that timed out on our side).
      const row = await db.emailLog.findUniqueOrThrow({ where: { id: emailLog.id }, select: { status: true, resendMessageId: true } });
      if (row.resendMessageId) {
        console.warn(`[email] welcome to user ${user.id}: last attempt failed (${error}) but Resend already reported it ${row.status}; keeping that`);
        return { emailLogId: emailLog.id, resendId: row.resendMessageId };
      }
    }
    throw new EmailSendError(error);
  }

  const { count } = await db.emailLog.updateMany({
    where: { id: emailLog.id, status: "queued" },
    data: { status: "sent", resendMessageId: result.id, sentAt: new Date() },
  });
  if (count === 0) {
    // A webhook got here first: keep its status, fill in only what it didn't set.
    await db.emailLog.updateMany({ where: { id: emailLog.id, resendMessageId: null }, data: { resendMessageId: result.id } });
    await db.emailLog.updateMany({ where: { id: emailLog.id, sentAt: null }, data: { sentAt: new Date() } });
  }
  const retried = result.attempts > 1 ? `, attempt ${result.attempts}` : "";
  console.info(`[email] welcome sent to user ${user.id} (resend ${result.id}${retried})`);
  return { emailLogId: emailLog.id, resendId: result.id };
}

/**
 * Tells the team about a new signup (ADMIN_NOTIFY_EMAILS). No EmailLog, no
 * unsubscribe link, no reply-to, like laneta-server. One attempt, with the same
 * time limit as each welcome attempt. Returns false when it wasn't sent (no
 * recipients configured, Resend refused it, or it timed out); errors are logged, never thrown.
 */
export async function sendNewUserAdminNotification(user: SignupEmailUser, deps: EmailDeps = {}): Promise<boolean> {
  const { from, adminNotifyEmails } = getEmailConfig();
  if (adminNotifyEmails.length === 0) {
    console.info("[email] ADMIN_NOTIFY_EMAILS is empty; new-signup notification not sent");
    return false;
  }

  try {
    const db = deps.db ?? prisma;
    const sender = deps.sender ?? resendSender();
    const name = [user.firstName, user.lastName].filter(Boolean).join(" ") || "N/A";
    const html = adminNewUserEmailHtml({ name, email: user.email, userId: user.id, signupMethod: user.signupMethod });
    const subject = await resolveSubject("admin_new_user", adminNewUserSubject(user.email), db);

    const result = await sendOnce(
      sender,
      {
        from,
        to: adminNotifyEmails,
        subject,
        html,
        tags: [{ name: "category", value: "admin_notification" }],
      },
      { idempotencyKey: `admin_new_user:${user.id}`, timeoutMs: deps.retry?.attemptTimeoutMs },
    );
    if (!result.ok) {
      console.error(`[email] new-signup notification for user ${user.id} failed: ${result.error}`);
      return false;
    }
    console.info(`[email] team notified of new user ${user.id}`);
    return true;
  } catch (error) {
    console.error(`[email] new-signup notification for user ${user.id} failed:`, error);
    return false;
  }
}

/** true: sent; false: failed or not sent; "pending": still sending when waitMs ran out. */
export type SignupEmailStatus = boolean | "pending";

/**
 * Everything a new signup triggers: the welcome email and the team notification.
 * Call it once, when the user row is created (Clerk user.created, or /user/me when
 * it creates the user first). Never throws: a failed email is logged and must not
 * fail the signup.
 *
 * With `waitMs`, resolves after at most that long so the caller's response isn't
 * held: an email still sending (e.g. welcome retries) is reported "pending" and
 * keeps going in the background; its outcome is logged and kept in EmailLog.
 */
export async function sendSignupEmails(
  user: SignupEmailUser,
  deps: EmailDeps = {},
  options: { waitMs?: number } = {},
): Promise<{ welcome: SignupEmailStatus; adminNotification: SignupEmailStatus }> {
  const welcome = sendWelcomeEmail(user, deps).then(
    () => true,
    (error: unknown) => {
      console.error(`[email] welcome email for user ${user.id} failed:`, error);
      return false;
    },
  );
  const adminNotification = sendNewUserAdminNotification(user, deps);
  if (options.waitMs === undefined) {
    const [w, a] = await Promise.all([welcome, adminNotification]);
    return { welcome: w, adminNotification: a };
  }

  const done = await waitAtMost<[boolean, boolean] | null>(Promise.all([welcome, adminNotification]), options.waitMs, null);
  // Time is up: an email that has already settled reports its result, the other one "pending".
  const [w, a] = done ?? [await waitAtMost<SignupEmailStatus>(welcome, 0, "pending"), await waitAtMost<SignupEmailStatus>(adminNotification, 0, "pending")];
  if (w === "pending" || a === "pending") {
    console.warn(`[email] signup emails for user ${user.id} still sending after ${options.waitMs}ms; answering without waiting`);
  }
  return { welcome: w, adminNotification: a };
}
