import { prisma, type EmailStatus, type PrismaClient } from "@laneta/db";
import { resendEmailEventSchema, type ResendEmailEvent } from "./validation";

// Resend delivery events → EmailLog, rewritten from laneta-server routes/resendWebhook.js.
//
// Changes from laneta-server:
// - A status only moves forward (STATUS_RANK), so a late or repeated event can't undo
//   a newer one: a "sent" arriving after "delivered" changes nothing.
// - deliveredAt / openedAt / clickedAt keep the FIRST time (laneta-server kept the latest),
//   taken from the event's created_at rather than the time we process it.
// - A hard bounce is Resend's bounce.type "Permanent". laneta-server compared it with
//   "hard", which Resend never sends, so hard bounces were never suppressed.
// - Bounce and failure details come from bounce.message and failed.reason (laneta-server
//   read fields that don't exist, so it always stored "Permanent: " / "Delivery failed").
// - Suppression turns off every email preference, not only `alerts`.
//
// Not ported: email.received (inbound support tickets; SupportTicket was removed),
// contact.unsubscribed (never reached in laneta-server; we don't use Resend Audiences),
// campaign recipient counters and the admin "email:delivered" / "campaign:progress"
// socket events (they move with campaigns and apps/worker).

const STATUS_RANK: Record<EmailStatus, number> = {
  queued: 0,
  sent: 1,
  delivered: 2,
  bounced: 3,
  failed: 3,
  complained: 4,
};

/** Statuses a move to `status` may overwrite: the ones ranked below it. */
function statusesBelow(status: EmailStatus): EmailStatus[] {
  return (Object.keys(STATUS_RANK) as EmailStatus[]).filter((s) => STATUS_RANK[s] < STATUS_RANK[status]);
}

/** Everything a user can receive by email. Turned off on a hard bounce or complaint. */
const ALL_EMAIL_OFF = {
  alerts: false,
  sportsAlerts: false,
  oddsAlerts: false,
  weeklyDigest: false,
  promotions: false,
} as const;

export type EmailEventResult =
  /** The event matched an EmailLog. `changed` is false when it was already applied (duplicate or late). */
  | { outcome: "applied"; emailLogId: string; changed: boolean; suppressedUserId: string | null; errorMessage: string | null }
  | { outcome: "skipped"; reason: "no email_id" | "no matching log" }
  /** An event type we don't track (delivery_delayed, received, scheduled, suppressed…). */
  | { outcome: "ignored"; type: string };

type StatusUpdate = { status: EmailStatus; errorMessage?: string };

function statusUpdateFor(event: ResendEmailEvent): StatusUpdate | null {
  const data = event.data ?? {};
  switch (event.type) {
    case "email.sent":
      return { status: "sent" };
    case "email.delivered":
      return { status: "delivered" };
    case "email.bounced": {
      const { type, message } = data.bounce ?? {};
      return { status: "bounced", errorMessage: type ? `${type}: ${message ?? ""}`.trim() : "Bounced" };
    }
    case "email.failed":
      return { status: "failed", errorMessage: data.failed?.reason || "Delivery failed" };
    case "email.complained":
      return { status: "complained", errorMessage: "Spam complaint" };
    default:
      return null;
  }
}

const TRACKED = new Set(["email.sent", "email.delivered", "email.bounced", "email.failed", "email.complained", "email.opened", "email.clicked"]);

function isHardBounce(event: ResendEmailEvent): boolean {
  const type = event.data?.bounce?.type?.toLowerCase();
  return event.type === "email.bounced" && (type === "permanent" || type === "hard");
}

function eventTime(event: ResendEmailEvent): Date {
  const time = event.created_at ? new Date(event.created_at) : new Date(Number.NaN);
  return Number.isNaN(time.getTime()) ? new Date() : time;
}

/** Find the EmailLog by Resend id, or by the email_log_id tag set at send time (backfilling the id). */
async function findEmailLog(db: PrismaClient, emailId: string, tagLogId: string | undefined) {
  const select = { id: true, userId: true } as const;
  const byResendId = await db.emailLog.findFirst({ where: { resendMessageId: emailId }, select });
  if (byResendId || !tagLogId) return byResendId;

  // The event can arrive before the sender stored resendMessageId.
  const byTag = await db.emailLog.findUnique({ where: { id: tagLogId }, select });
  if (byTag) {
    await db.emailLog.updateMany({ where: { id: byTag.id, resendMessageId: null }, data: { resendMessageId: emailId } });
  }
  return byTag;
}

/**
 * Apply one verified Resend webhook event. Safe to repeat: every write is conditional
 * (status only moves forward, timestamps are set once), so a duplicate or late
 * delivery changes nothing. Throws only on unexpected (database) errors.
 */
export async function applyResendEmailEvent(payload: unknown, db: PrismaClient = prisma): Promise<EmailEventResult> {
  const parsed = resendEmailEventSchema.safeParse(payload);
  if (!parsed.success) return { outcome: "skipped", reason: "no email_id" };
  const event = parsed.data;

  const emailId = event.data?.email_id;
  if (!emailId) return { outcome: "skipped", reason: "no email_id" };
  if (!TRACKED.has(event.type)) return { outcome: "ignored", type: event.type };

  const log = await findEmailLog(db, emailId, event.data?.tags?.email_log_id);
  if (!log) return { outcome: "skipped", reason: "no matching log" };

  const at = eventTime(event);
  let changed = false;

  const update = statusUpdateFor(event);
  if (update) {
    const { count } = await db.emailLog.updateMany({
      where: { id: log.id, status: { in: statusesBelow(update.status) } },
      data: update,
    });
    changed = count > 0;
  }

  const firstTime =
    event.type === "email.delivered" ? "deliveredAt" : event.type === "email.opened" ? "openedAt" : event.type === "email.clicked" ? "clickedAt" : null;
  if (firstTime) {
    const { count } = await db.emailLog.updateMany({ where: { id: log.id, [firstTime]: null }, data: { [firstTime]: at } });
    changed ||= count > 0;
  }

  let suppressedUserId: string | null = null;
  if (isHardBounce(event) || event.type === "email.complained") {
    await db.userPreferences.updateMany({ where: { userId: log.userId }, data: ALL_EMAIL_OFF });
    suppressedUserId = log.userId;
  }

  return { outcome: "applied", emailLogId: log.id, changed, suppressedUserId, errorMessage: update?.errorMessage ?? null };
}
