import { prisma, type Prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "./audit";

/** The actor of scheduled jobs (apps/worker): no admin and no IP, like internal API key requests. */
export const SYSTEM_ACTOR: AdminActor = { adminId: null, ipAddress: null };
import { sendDeliverabilityAlert } from "./deliverability-alert";
import { parseAdminPaging } from "./filters";

// Rewritten from laneta-server services/email/engagementSegment.js (segments,
// dead-user suppression, consecutive-unopened suppression, deliverability rates;
// the last three run weekly from apps/worker's digest job). Not ported:
// getExcludedUserIds' Redis cache (the burst sends move with apps/worker).

export const ENGAGEMENT_SEGMENTS = ["active", "cooling", "dead"] as const;
export type EngagementSegment = (typeof ENGAGEMENT_SEGMENTS)[number];
export const isEngagementSegment = (value: string): value is EngagementSegment =>
  (ENGAGEMENT_SEGMENTS as readonly string[]).includes(value);

const DAY_MS = 86_400_000;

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

/**
 * The Prisma filter for the ACTIVE users in one segment (deleted users are never in a
 * segment), the rules of classifyEngagement on the emails of the last 7 days:
 * - active: no email, or one opened or clicked in the last 3 days;
 * - cooling: not active, and one delivered in the last 3 days;
 * - dead: the rest (emails, none engaged with or delivered in the last 3 days).
 * Postgres does the work (EXISTS subqueries on EmailLog(userId, createdAt)), so it
 * stacks with other user filters, paging and counts without loading ids into Node.
 */
export function segmentWhere(segment: EngagementSegment, now = new Date()): Prisma.UserWhereInput {
  const since7 = new Date(now.getTime() - 7 * DAY_MS);
  const since3 = new Date(now.getTime() - 3 * DAY_MS);
  const recent: Prisma.EmailLogWhereInput = { createdAt: { gte: since7 } };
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

/** Ids of the active users in one segment. */
export async function getUserIdsBySegment(segment: EngagementSegment, db: PrismaClient = prisma): Promise<string[]> {
  const rows = await db.user.findMany({ where: segmentWhere(segment), select: { id: true } });
  return rows.map((r) => r.id);
}

/** Ids per segment (one query each, with the same `now`). */
export async function getSegmentUserIds(db: PrismaClient = prisma): Promise<Record<EngagementSegment, string[]>> {
  const now = new Date();
  const [active, cooling, dead] = await Promise.all(
    ENGAGEMENT_SEGMENTS.map(async (segment) =>
      (await db.user.findMany({ where: segmentWhere(segment, now), select: { id: true } })).map((r) => r.id),
    ),
  );
  return { active: active!, cooling: cooling!, dead: dead! };
}

/** GET /api/admin/segments: users per engagement segment (active users only). Counts only, no ids. */
export async function getEngagementCounts(db: PrismaClient = prisma) {
  const now = new Date();
  const [active, cooling, dead] = await Promise.all(ENGAGEMENT_SEGMENTS.map((segment) => db.user.count({ where: segmentWhere(segment, now) })));
  return { active: active!, cooling: cooling!, dead: dead!, total: active! + cooling! + dead! };
}

/** GET /api/admin/segments/:segment (active|cooling|dead): its users, newest first; search, page, limit (1-100, default 20). */
export async function listEngagementUsers(segment: EngagementSegment, params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const and: Prisma.UserWhereInput[] = [segmentWhere(segment)];
  const search = params.get("search");
  if (search) {
    and.push({
      OR: [
        { email: { contains: search, mode: "insensitive" } },
        { firstName: { contains: search, mode: "insensitive" } },
        { lastName: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  const where: Prisma.UserWhereInput = { AND: and };
  const [users, total] = await Promise.all([
    db.user.findMany({
      where,
      select: { id: true, email: true, firstName: true, lastName: true, role: true, lastSignedInAt: true, clickId: true, network: true, createdAt: true },
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.user.count({ where }),
  ]);
  return { segment, total, page, limit, totalPages: Math.ceil(total / limit), users };
}

/** One user's segment ("active" when they got no email in the last 7 days). */
export async function getEngagementSegment(userId: string, db: PrismaClient = prisma): Promise<EngagementSegment> {
  const since = new Date(Date.now() - 7 * DAY_MS);
  const agg = await db.emailLog.aggregate({
    where: { userId, createdAt: { gte: since } },
    _count: { _all: true },
    _max: { openedAt: true, clickedAt: true, deliveredAt: true },
  });
  return classifyEngagement({
    total: agg._count._all,
    lastOpened: agg._max.openedAt,
    lastClicked: agg._max.clickedAt,
    lastDelivered: agg._max.deliveredAt,
  });
}

/**
 * POST /api/admin/email/suppress: turns preferences.alerts off for every dead
 * user who still has it on. Returns how many were suppressed. The audit row
 * (email.suppress) is written in the same transaction, also when the count is 0.
 */
export async function suppressDeadUsers(actor: AdminActor, db: PrismaClient = prisma): Promise<number> {
  return db.$transaction(async (tx) => {
    // One UPDATE: the dead filter runs in Postgres, no ids pass through Node.
    const { count } = await tx.userPreferences.updateMany({ where: { alerts: true, user: segmentWhere("dead") }, data: { alerts: false } });
    await recordAdminAction(tx, actor, { action: "email.suppress", details: { suppressed: count } });
    return count;
  });
}

/** laneta-server: users whose last 5 delivered emails were all unopened are suppressed. */
export const CONSECUTIVE_UNOPENED_LIMIT = 5;

/**
 * Turns preferences.alerts off for every user whose last `limit` delivered emails
 * were all neither opened nor clicked (users with fewer delivered emails are left
 * alone). Returns how many were suppressed. The audit row (email.suppress_unopened)
 * is written in the same transaction, also when the count is 0. Weekly, from the
 * worker's digest job.
 */
export async function suppressConsecutiveUnopenedUsers(
  actor: AdminActor,
  limit = CONSECUTIVE_UNOPENED_LIMIT,
  db: PrismaClient = prisma,
): Promise<number> {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`limit must be a positive integer, got ${limit}`);
  const rows = await db.$queryRaw<{ userId: string }[]>`
    WITH recent_delivered AS (
      SELECT "userId", "openedAt", "clickedAt",
        ROW_NUMBER() OVER (PARTITION BY "userId" ORDER BY "deliveredAt" DESC) AS rn
      FROM "EmailLog"
      WHERE status = 'delivered' AND "deliveredAt" IS NOT NULL
    )
    SELECT "userId"
    FROM recent_delivered
    WHERE rn <= ${limit}
    GROUP BY "userId"
    HAVING COUNT(*) = ${limit}
       AND COUNT(*) FILTER (WHERE "openedAt" IS NULL AND "clickedAt" IS NULL) = ${limit}
  `;
  const userIds = rows.map((r) => r.userId);
  return db.$transaction(async (tx) => {
    const { count } =
      userIds.length === 0
        ? { count: 0 }
        : await tx.userPreferences.updateMany({ where: { userId: { in: userIds }, alerts: true }, data: { alerts: false } });
    await recordAdminAction(tx, actor, { action: "email.suppress_unopened", details: { suppressed: count, limit } });
    return count;
  });
}

/** laneta-server's alert thresholds over the last 7 days of emails. */
export const BOUNCE_RATE_THRESHOLD = 0.03; // 3%
export const COMPLAINT_RATE_THRESHOLD = 0.0005; // 0.05%

export interface DeliverabilityRates {
  sent: number;
  bounced: number;
  complained: number;
  bounceRate: number;
  complaintRate: number;
}

/** Thrown by checkDeliverabilityRates when a rate is at or over its threshold. */
export class DeliverabilityAlert extends Error {
  constructor(
    message: string,
    readonly rates: DeliverabilityRates,
  ) {
    super(message);
    this.name = "DeliverabilityAlert";
  }
}

/** The rates from the 7-day counts (null when nothing was sent) and the thresholds they cross. */
export function evaluateDeliverability(counts: { sent: number; bounced: number; complained: number }): {
  rates: DeliverabilityRates;
  alerts: string[];
} | null {
  const { sent, bounced, complained } = counts;
  if (sent === 0) return null;
  const rates = { sent, bounced, complained, bounceRate: bounced / sent, complaintRate: complained / sent };
  const alerts: string[] = [];
  if (rates.bounceRate >= BOUNCE_RATE_THRESHOLD) {
    alerts.push(`Bounce rate ${(rates.bounceRate * 100).toFixed(2)}% exceeds ${BOUNCE_RATE_THRESHOLD * 100}% threshold`);
  }
  if (rates.complaintRate >= COMPLAINT_RATE_THRESHOLD) {
    alerts.push(`Complaint rate ${(rates.complaintRate * 100).toFixed(3)}% exceeds ${COMPLAINT_RATE_THRESHOLD * 100}% threshold`);
  }
  return { rates, alerts };
}

/**
 * Bounce and complaint rates of the last 7 days of emails ("sent" = sent, delivered,
 * bounced or complained). Returns them (null when nothing was sent). When one is at or
 * over its threshold it emails ALERT_EMAILS (`notify`, default sendDeliverabilityAlert,
 * as laneta-server's error email did) and then throws DeliverabilityAlert, so the
 * worker's digest run also fails and the alert is in its log and lastError.
 */
export async function checkDeliverabilityRates(
  db: PrismaClient = prisma,
  notify: (alert: { rates: DeliverabilityRates; alerts: string[] }) => Promise<unknown> = sendDeliverabilityAlert,
): Promise<DeliverabilityRates | null> {
  const [row] = await db.$queryRaw<{ sent: bigint; bounced: bigint; complained: bigint }[]>`
    SELECT
      COUNT(*) FILTER (WHERE status IN ('sent', 'delivered', 'bounced', 'complained')) AS sent,
      COUNT(*) FILTER (WHERE status = 'bounced') AS bounced,
      COUNT(*) FILTER (WHERE status = 'complained') AS complained
    FROM "EmailLog"
    WHERE "createdAt" >= NOW() - INTERVAL '7 days'
  `;
  const result = evaluateDeliverability({ sent: Number(row?.sent ?? 0), bounced: Number(row?.bounced ?? 0), complained: Number(row?.complained ?? 0) });
  if (!result) return null;
  if (result.alerts.length > 0) {
    // A failed email must not hide the alert: log it and still throw below.
    await notify(result).catch((error: unknown) => console.error("[deliverability] alert email failed:", error));
    throw new DeliverabilityAlert(`Email deliverability alert: ${result.alerts.join("; ")}`, result.rates);
  }
  return result.rates;
}
