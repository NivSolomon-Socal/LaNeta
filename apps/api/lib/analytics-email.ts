import { getAnalytics, type EmailWebhookProperties } from "@laneta/analytics";
import { prisma } from "@laneta/db";
import { findPerson } from "./analytics";

/** Resend webhook types → PostHog event names. */
const EMAIL_EVENTS = {
  "email.delivered": "email_delivered",
  "email.delivery_delayed": "email_delivery_delayed",
  "email.opened": "email_opened",
  "email.clicked": "email_clicked",
  "email.bounced": "email_bounced",
  "email.complained": "email_complained",
} as const;

interface ResendPayload {
  type?: string;
  data?: {
    email_id?: string;
    subject?: string;
    to?: string[] | string;
    click?: { link?: string };
    bounce?: { type?: string; message?: string };
  };
}

/**
 * Sends the PostHog event for one applied Resend webhook delivery, under the email's
 * recipient: which email (template, subject, campaign), and the link clicked or the bounce.
 * A hard bounce or complaint that turned the user's emails off also sends user_suppressed.
 * Fire and forget: never fails the webhook.
 */
export function trackEmailWebhook(payload: unknown, emailLogId: string, suppressedUserId: string | null): void {
  const event = payload as ResendPayload;
  const name = EMAIL_EVENTS[event.type as keyof typeof EMAIL_EVENTS];
  void (async () => {
    const analytics = getAnalytics();
    if (!analytics.enabled) return;
    const log = await prisma.emailLog.findUnique({
      where: { id: emailLogId },
      select: { userId: true, subject: true, campaignId: true, resendMessageId: true, template: { select: { type: true } } },
    });
    if (!log) return;
    const user = await findPerson(log.userId);
    if (!user) return;
    const base: EmailWebhookProperties = {
      resend_id: log.resendMessageId ?? event.data?.email_id ?? null,
      template: log.template?.type ?? null,
      subject: log.subject,
      to_email: user.email,
      campaign_id: log.campaignId,
    };
    if (name === "email_clicked") analytics.trackUser(user, name, { ...base, link_url: event.data?.click?.link ?? null });
    else if (name === "email_bounced") {
      analytics.trackUser(user, name, {
        ...base,
        bounce_type: event.data?.bounce?.type ?? null,
        bounce_reason: event.data?.bounce?.message ?? null,
      });
    } else if (name) analytics.trackUser(user, name, base);

    if (suppressedUserId) {
      analytics.trackUser(user, "user_suppressed", {
        reason: event.type === "email.complained" ? "spam_complaint" : "hard_bounce",
        list: "all",
      });
    }
  })().catch((error: unknown) => console.warn("[analytics] email event failed:", (error as Error).message));
}

/** PostHog "unsubscribed" for a one-click unsubscribe. Fire and forget. */
export function trackUnsubscribe(userId: string): void {
  void findPerson(userId)
    .then((user) => user && getAnalytics().trackUser(user, "unsubscribed", { source: "link", list: "all" }))
    .catch((error: unknown) => console.warn("[analytics] unsubscribe event failed:", (error as Error).message));
}

/**
 * email_delivery_delayed: @laneta/core/email-events doesn't apply this Resend event to
 * EmailLog (nothing to store), so it is looked up here by Resend id, and sent under the
 * recipient. Fire and forget.
 */
export function trackDelayedEmail(payload: unknown): void {
  const event = payload as ResendPayload;
  const resendId = event.data?.email_id;
  if (event.type !== "email.delivery_delayed" || !resendId) return;
  void (async () => {
    const analytics = getAnalytics();
    if (!analytics.enabled) return;
    const log = await prisma.emailLog.findFirst({ where: { resendMessageId: resendId }, select: { id: true } });
    if (log) trackEmailWebhook(payload, log.id, null);
  })().catch((error: unknown) => console.warn("[analytics] delayed email event failed:", (error as Error).message));
}
