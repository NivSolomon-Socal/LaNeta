import type { Prisma } from "@laneta/db";

// The engagement segments (laneta-server services/email/engagementSegment.js) and their
// Prisma filter. Kept apart from engagement.ts (suppression, deliverability alert) so the
// email code can filter its audiences by segment without importing the admin services.

export const ENGAGEMENT_SEGMENTS = ["active", "cooling", "dead"] as const;
export type EngagementSegment = (typeof ENGAGEMENT_SEGMENTS)[number];
export const isEngagementSegment = (value: string): value is EngagementSegment =>
  (ENGAGEMENT_SEGMENTS as readonly string[]).includes(value);

export const DAY_MS = 86_400_000;

/**
 * The segment from a user's emails of the last 7 days: no emails or an open/click in
 * the last 3 days is "active"; else a delivery in the last 3 days is "cooling"; else "dead".
 */
export function classifyEngagement(
  emails: { total: number; lastOpened: Date | null; lastClicked: Date | null; lastDelivered: Date | null },
  now = Date.now(),
): EngagementSegment {
  if (emails.total === 0) return "active";
  const threeDaysAgo = now - 3 * DAY_MS;
  const engaged = Math.max(emails.lastOpened?.getTime() ?? 0, emails.lastClicked?.getTime() ?? 0);
  if (engaged >= threeDaysAgo) return "active";
  if ((emails.lastDelivered?.getTime() ?? 0) >= threeDaysAgo) return "cooling";
  return "dead";
}

/** Emails that never left: still waiting in the queue, or given up on. */
const UNSENT_STATUSES = ["queued", "failed"] as const;

export interface SegmentWhereOptions {
  /**
   * Count only emails that were sent (not `queued` or `failed`). laneta-server counted
   * every email, which the admin segments and the weekly suppression keep doing. The
   * hot-game burst sets it: a retry after a failed batch must not see the users of that
   * batch as dead because of the email it couldn't send them.
   */
  sentEmailsOnly?: boolean;
}

/**
 * The Prisma filter for the ACTIVE users in one segment (deleted users are never in a
 * segment), the rules of classifyEngagement on the emails of the last 7 days:
 * - active: no email, or one opened or clicked in the last 3 days;
 * - cooling: not active, and one delivered in the last 3 days;
 * - dead: the rest (emails, none engaged with or delivered in the last 3 days).
 * Postgres does the work (EXISTS subqueries on EmailLog(userId, createdAt)), so it
 * stacks with other user filters, paging and counts without loading ids into Node.
 */
export function segmentWhere(segment: EngagementSegment, now = new Date(), options: SegmentWhereOptions = {}): Prisma.UserWhereInput {
  const since7 = new Date(now.getTime() - 7 * DAY_MS);
  const since3 = new Date(now.getTime() - 3 * DAY_MS);
  const recent: Prisma.EmailLogWhereInput = {
    createdAt: { gte: since7 },
    ...(options.sentEmailsOnly && { status: { notIn: [...UNSENT_STATUSES] } }),
  };
  const engaged: Prisma.EmailLogWhereInput = { ...recent, OR: [{ openedAt: { gte: since3 } }, { clickedAt: { gte: since3 } }] };
  const delivered: Prisma.EmailLogWhereInput = { ...recent, deliveredAt: { gte: since3 } };
  switch (segment) {
    case "active":
      return { status: "ACTIVE", OR: [{ emailLogs: { none: recent } }, { emailLogs: { some: engaged } }] };
    case "cooling":
      return { status: "ACTIVE", AND: [{ emailLogs: { some: delivered } }, { emailLogs: { none: engaged } }] };
    case "dead":
      return {
        status: "ACTIVE",
        AND: [{ emailLogs: { some: recent } }, { emailLogs: { none: engaged } }, { emailLogs: { none: delivered } }],
      };
  }
}
