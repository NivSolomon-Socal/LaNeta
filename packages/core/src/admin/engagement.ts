import { prisma, type Prisma, type PrismaClient } from "@laneta/db";
import { recordAdminAction, type AdminActor } from "./audit";
import { parseAdminPaging } from "./filters";

// Rewritten from laneta-server services/email/engagementSegment.js (segments,
// dead-user suppression). Not ported: getExcludedUserIds' Redis cache (the burst
// sends move with apps/worker), suppressConsecutiveUnopenedUsers and
// checkDeliverabilityRates (scheduler jobs, they move with apps/worker).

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

/** One CTE over every ACTIVE user (deleted users are never in a segment). */
async function classifyAllUsers(db: PrismaClient): Promise<{ id: string; segment: EngagementSegment }[]> {
  return db.$queryRaw<{ id: string; segment: EngagementSegment }[]>`
    WITH engagement AS (
      SELECT
        u.id,
        MAX(e."openedAt")    AS last_opened,
        MAX(e."clickedAt")   AS last_clicked,
        MAX(e."deliveredAt") AS last_delivered,
        COUNT(e.id)          AS total_emails
      FROM "User" u
      LEFT JOIN "EmailLog" e
        ON e."userId" = u.id
        AND e."createdAt" >= NOW() - INTERVAL '7 days'
      WHERE u."status" = 'ACTIVE'
      GROUP BY u.id
    )
    SELECT id,
      CASE
        WHEN total_emails = 0 THEN 'active'
        WHEN GREATEST(
          COALESCE(last_opened,  '1970-01-01'::timestamp),
          COALESCE(last_clicked, '1970-01-01'::timestamp)
        ) >= NOW() - INTERVAL '3 days' THEN 'active'
        WHEN last_delivered >= NOW() - INTERVAL '3 days' THEN 'cooling'
        ELSE 'dead'
      END AS segment
    FROM engagement
  `;
}

/** Ids of the active users in one segment. */
export async function getUserIdsBySegment(segment: EngagementSegment, db: PrismaClient = prisma): Promise<string[]> {
  const rows = await classifyAllUsers(db);
  return rows.filter((r) => r.segment === segment).map((r) => r.id);
}

/** User counts and ids per segment from one query. */
export async function getSegmentUserIds(db: PrismaClient = prisma): Promise<Record<EngagementSegment, string[]>> {
  const result: Record<EngagementSegment, string[]> = { active: [], cooling: [], dead: [] };
  for (const row of await classifyAllUsers(db)) result[row.segment].push(row.id);
  return result;
}

/** GET /api/admin/segments: users per engagement segment (active users only). */
export async function getEngagementCounts(db: PrismaClient = prisma) {
  const ids = await getSegmentUserIds(db);
  const { active, cooling, dead } = { active: ids.active.length, cooling: ids.cooling.length, dead: ids.dead.length };
  return { active, cooling, dead, total: active + cooling + dead };
}

/** GET /api/admin/segments/:segment (active|cooling|dead): its users, newest first; search, page, limit (1-100, default 20). */
export async function listEngagementUsers(segment: EngagementSegment, params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const ids = (await getSegmentUserIds(db))[segment];
  const where: Prisma.UserWhereInput = { id: { in: ids } };
  const search = params.get("search");
  if (search) {
    where.OR = [
      { email: { contains: search, mode: "insensitive" } },
      { firstName: { contains: search, mode: "insensitive" } },
      { lastName: { contains: search, mode: "insensitive" } },
    ];
  }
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
  const deadIds = await getUserIdsBySegment("dead", db);
  return db.$transaction(async (tx) => {
    const { count } =
      deadIds.length === 0
        ? { count: 0 }
        : await tx.userPreferences.updateMany({ where: { userId: { in: deadIds }, alerts: true }, data: { alerts: false } });
    await recordAdminAction(tx, actor, { action: "email.suppress", details: { suppressed: count } });
    return count;
  });
}
