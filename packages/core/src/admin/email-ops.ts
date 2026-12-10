import { prisma, type EmailStatus, type PrismaClient, type Prisma } from "@laneta/db";
import { getEmailConfig } from "../email/config";
import { resendSender, type EmailSender } from "../email/sender";
import { adminNewUserEmailHtml, adminNewUserSubject, WELCOME_PREVIEW, WELCOME_SUBJECT, welcomeEmailHtml } from "../email/templates";
import { buildUnsubscribeUrl } from "../email/unsubscribe";
import { recordAdminAction, type AdminActor } from "./audit";
import { toCsv, type CsvColumn } from "./csv";
import { parseAdminPaging, parseDateRange, parseList, parseSort } from "./filters";

// Rewritten from laneta-server routes/admin.js (email/test, email/stats, email/logs).

/**
 * Types the test send supports. laneta-server also had "testimonial" and
 * "odds_movement"; those templates aren't ported yet (see email/service.ts),
 * so they are refused as invalid types until they are.
 */
export const TEST_EMAIL_TYPES = ["welcome", "admin_notification"] as const;
export type TestEmailType = (typeof TEST_EMAIL_TYPES)[number];

export type TestEmailResult =
  | { status: "missing_fields" }
  | { status: "invalid_type" }
  | { status: "failed"; error: string }
  | { status: "sent"; resendId: string };

/** POST /api/admin/email/test { to, type }: sends a sample email. Audit row email.test_sent after a successful send. */
export async function sendTestEmail(
  actor: AdminActor,
  input: { to?: unknown; type?: unknown },
  deps: { db?: PrismaClient; sender?: EmailSender } = {},
): Promise<TestEmailResult> {
  const { to, type } = input;
  if (!to || !type || typeof to !== "string") return { status: "missing_fields" };
  if (typeof type !== "string" || !(TEST_EMAIL_TYPES as readonly string[]).includes(type)) return { status: "invalid_type" };

  const db = deps.db ?? prisma;
  const { from, replyTo } = getEmailConfig();
  let subject: string;
  let html: string;
  if (type === "welcome") {
    subject = WELCOME_SUBJECT;
    html = welcomeEmailHtml({
      firstName: "Test",
      recipientEmail: to,
      unsubscribeUrl: buildUnsubscribeUrl("test-000"),
      preheaderText: WELCOME_PREVIEW,
    });
  } else {
    subject = adminNewUserSubject("test@example.com");
    html = adminNewUserEmailHtml({ name: "Test User", email: "test@example.com", userId: "test-000", signupMethod: "google" });
  }

  const sender = deps.sender ?? resendSender();
  const result = await sender.send({ from, to, replyTo, subject, html, tags: [{ name: "category", value: "test" }] });
  if (!result.ok) return { status: "failed", error: result.error };

  await recordAdminAction(db, actor, { action: "email.test_sent", targetType: "email", details: { to, type } });
  return { status: "sent", resendId: result.id };
}

const round1 = (n: number) => Number(n.toFixed(1));

/** GET /api/admin/email/stats?days (1-365, default 30). */
export async function getEmailStats(params: URLSearchParams, db: PrismaClient = prisma) {
  const days = Math.min(365, Math.max(1, Number.parseInt(params.get("days") ?? "", 10) || 30));
  const since = new Date(Date.now() - days * 86_400_000);

  const [statusCounts, opened, clicked] = await Promise.all([
    db.emailLog.groupBy({ by: ["status"], where: { createdAt: { gte: since } }, _count: true }),
    db.emailLog.count({ where: { createdAt: { gte: since }, openedAt: { not: null } } }),
    db.emailLog.count({ where: { createdAt: { gte: since }, clickedAt: { not: null } } }),
  ]);

  const counts: Partial<Record<EmailStatus, number>> = {};
  for (const row of statusCounts) counts[row.status] = row._count;

  const delivered = counts.delivered ?? 0;
  const bounced = counts.bounced ?? 0;
  const failed = counts.failed ?? 0;
  const queued = counts.queued ?? 0;
  const sent = (counts.sent ?? 0) + delivered;
  // As laneta-server: "complained" rows are not part of the total.
  const total = sent + bounced + failed + queued;

  return {
    period: `${days} days`,
    total,
    queued,
    sent,
    delivered,
    bounced,
    failed,
    opened,
    clicked,
    openRate: delivered > 0 ? round1((opened / delivered) * 100) : 0,
    clickRate: delivered > 0 ? round1((clicked / delivered) * 100) : 0,
    bounceRate: total > 0 ? round1((bounced / total) * 100) : 0,
  };
}

const STATUSES = ["queued", "sent", "delivered", "bounced", "complained", "failed"] as const satisfies readonly EmailStatus[];
/** Turns the parsed sort into an EmailLog orderBy: "recipient" is the user's email. */
function logOrder(sort: Record<(typeof SORTABLE)[number], "asc" | "desc">): Prisma.EmailLogOrderByWithRelationInput {
  const { recipient, ...own } = sort;
  return recipient ? { user: { email: recipient } } : own;
}

const SORTABLE = ["createdAt", "sentAt", "deliveredAt", "openedAt", "recipient", "status"] as const;
// EmailLog stores no address: sorting and searching by recipient use the user's email.

/** GET /api/admin/email/logs: filters status (list), search (recipient/subject), from/to/days; sort; paging. */
export async function listEmailLogs(params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const where: Prisma.EmailLogWhereInput = {};

  const statuses = parseList(params, "status", STATUSES);
  if (statuses) where.status = { in: statuses };

  const search = params.get("search");
  if (search) {
    where.OR = [
      { user: { email: { contains: search, mode: "insensitive" } } },
      { subject: { contains: search, mode: "insensitive" } },
    ];
  }
  const range = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (range) where.createdAt = range;

  const [logs, total] = await Promise.all([
    db.emailLog.findMany({
      where,
      orderBy: logOrder(parseSort(params, SORTABLE, "createdAt")),
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        subject: true,
        status: true,
        sentAt: true,
        deliveredAt: true,
        openedAt: true,
        clickedAt: true,
        errorMessage: true,
        contentJson: true,
        createdAt: true,
        user: { select: { id: true, email: true, firstName: true, lastName: true } },
      },
    }),
    db.emailLog.count({ where }),
  ]);
  return { total, page, limit, totalPages: Math.ceil(total / limit), logs };
}

type EmailLogRow = Awaited<ReturnType<typeof listEmailLogs>>["logs"][number];

const EMAIL_LOGS_CSV: CsvColumn<EmailLogRow>[] = [
  ...(["id", "subject", "status", "sentAt", "deliveredAt", "openedAt", "clickedAt", "errorMessage"] as const).map(
    (key): CsvColumn<EmailLogRow> => ({ label: key, value: (l) => l[key] }),
  ),
  { label: "userId", value: (l) => l.user?.id },
  { label: "userEmail", value: (l) => l.user?.email },
  { label: "createdAt", value: (l) => l.createdAt },
];

export function emailLogsCsv(logs: readonly EmailLogRow[]): string {
  return toCsv(logs, EMAIL_LOGS_CSV);
}
