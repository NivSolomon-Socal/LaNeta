import { prisma, type PrismaClient, type SignupMethod } from "@laneta/db";
import { getEmailConfig } from "./config";
import { resolveSubject } from "./overrides";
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
}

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
 * The idempotency key is per user, so a repeated call within Resend's 24h window
 * doesn't send it twice.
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
  const result = await sender
    .send(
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
      { idempotencyKey: `welcome:${user.id}` },
    )
    .catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : String(error) }));

  if (!result.ok) {
    await db.emailLog.update({
      where: { id: emailLog.id },
      data: { status: "failed", errorMessage: result.error },
    });
    throw new EmailSendError(result.error);
  }

  await db.emailLog.update({
    where: { id: emailLog.id },
    data: { status: "sent", resendMessageId: result.id, sentAt: new Date() },
  });
  console.info(`[email] welcome sent to user ${user.id} (resend ${result.id})`);
  return { emailLogId: emailLog.id, resendId: result.id };
}

/**
 * Tells the team about a new signup (ADMIN_NOTIFY_EMAILS). No EmailLog, no
 * unsubscribe link, no reply-to, like laneta-server. Returns false when it wasn't
 * sent (no recipients configured, or Resend refused it); errors are logged, never thrown.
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

    const result = await sender.send(
      {
        from,
        to: adminNotifyEmails,
        subject,
        html,
        tags: [{ name: "category", value: "admin_notification" }],
      },
      { idempotencyKey: `admin_new_user:${user.id}` },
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

/**
 * Everything a new signup triggers: the welcome email and the team notification.
 * Call it once, when the user row is created (Clerk user.created, or /user/me when
 * it creates the user first). Never throws: a failed email is logged and must not
 * fail the signup.
 */
export async function sendSignupEmails(
  user: SignupEmailUser,
  deps: EmailDeps = {},
): Promise<{ welcome: boolean; adminNotification: boolean }> {
  const [welcome, adminNotification] = await Promise.all([
    sendWelcomeEmail(user, deps).then(
      () => true,
      (error: unknown) => {
        console.error(`[email] welcome email for user ${user.id} failed:`, error);
        return false;
      },
    ),
    sendNewUserAdminNotification(user, deps),
  ]);
  return { welcome, adminNotification };
}
