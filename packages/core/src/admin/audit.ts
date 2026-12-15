import { AsyncLocalStorage } from "node:async_hooks";
import { prisma, type Prisma, type PrismaClient } from "@laneta/db";
import { getRealtimeAdminGateway, type AuditActionEvent } from "../admin-ops/gateway";
import { toCsv, type CsvColumn } from "./csv";
import { parseAdminPaging, parseDateRange, parseList, parseSort } from "./filters";

/** Who did it. adminId is null for internal API key requests (no user), as in laneta-server. */
export interface AdminActor {
  adminId: string | null;
  ipAddress: string | null;
}

export interface AdminAction {
  action: string;
  targetId?: string;
  targetType?: string;
  details?: Prisma.InputJsonValue;
}

/**
 * Writes one AuditLog row. Pass the transaction of the change it records so
 * both commit together (laneta-server wrote it afterwards, fire-and-forget).
 *
 * Then announces it with the `audit:action` event to the admin room (the
 * admin app refetches its audit log). Inside `withAuditEvents` (every
 * `withRole` route) the event waits until the request has finished, so it is
 * never sent for a row whose transaction is still open or rolled back.
 * Outside one it is sent right away.
 */
export async function recordAdminAction(
  db: PrismaClient | Prisma.TransactionClient,
  actor: AdminActor,
  { action, targetId, targetType, details }: AdminAction,
): Promise<void> {
  const row = await db.auditLog.create({
    select: { id: true, createdAt: true },
    data: {
      adminId: actor.adminId,
      action,
      targetId: targetId ?? null,
      targetType: targetType ?? null,
      ...(details !== undefined && { details }),
      ipAddress: actor.ipAddress,
    },
  });
  const event: AuditActionEvent = {
    id: row.id,
    action,
    targetType: targetType ?? null,
    targetId: targetId ?? null,
    adminId: actor.adminId,
    createdAt: row.createdAt,
  };
  const pending = pendingAuditEvents.getStore();
  if (pending) pending.push(event);
  else await publishAuditEvents([event]);
}

const pendingAuditEvents = new AsyncLocalStorage<AuditActionEvent[]>();

async function publishAuditEvents(events: AuditActionEvent[]): Promise<void> {
  for (const event of events) {
    try {
      await getRealtimeAdminGateway().emitAuditAction(event);
    } catch (error) {
      console.warn("[admin/audit] audit:action not sent:", (error as Error).message);
    }
  }
}

/**
 * Runs `fn` and holds back the `audit:action` events of the rows it records
 * until it has finished: they are sent if it resolved and `publish(result)` is
 * true (e.g. a successful response), dropped if it threw or `publish` is false.
 */
export async function withAuditEvents<T>(fn: () => Promise<T>, publish: (result: T) => boolean = () => true): Promise<T> {
  const events: AuditActionEvent[] = [];
  const result = await pendingAuditEvents.run(events, fn);
  if (events.length > 0 && publish(result)) await publishAuditEvents(events);
  return result;
}

/**
 * Rows written with the internal API key have no admin; the admin app reads
 * log.admin.firstName without a null check, so those rows get this stand-in.
 */
export const INTERNAL_ADMIN = { email: "internal", firstName: "Internal", lastName: "" } as const;

const SORTABLE = ["createdAt", "action"] as const;

/** GET /api/admin/audit-log: filters action, targetType (comma lists), adminId, search, from/to/days; sort; paging. */
export async function listAuditLog(params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const where: Prisma.AuditLogWhereInput = {};

  const actions = parseList(params, "action");
  if (actions) where.action = { in: actions };
  const targetTypes = parseList(params, "targetType");
  if (targetTypes) where.targetType = { in: targetTypes };
  const adminId = params.get("adminId");
  if (adminId) where.adminId = adminId;

  const search = params.get("search");
  if (search) {
    where.OR = [
      { action: { contains: search, mode: "insensitive" } },
      { admin: { email: { contains: search, mode: "insensitive" } } },
      { admin: { firstName: { contains: search, mode: "insensitive" } } },
    ];
  }
  const range = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (range) where.createdAt = range;

  const [rows, total] = await Promise.all([
    db.auditLog.findMany({
      where,
      orderBy: parseSort(params, SORTABLE, "createdAt"),
      skip: (page - 1) * limit,
      take: limit,
      select: {
        id: true,
        action: true,
        targetId: true,
        targetType: true,
        details: true,
        ipAddress: true,
        createdAt: true,
        admin: { select: { email: true, firstName: true, lastName: true } },
      },
    }),
    db.auditLog.count({ where }),
  ]);
  const logs = rows.map((row) => ({ ...row, admin: row.admin ?? INTERNAL_ADMIN }));
  return { total, page, limit, totalPages: Math.ceil(total / limit), logs };
}

type AuditRow = Awaited<ReturnType<typeof listAuditLog>>["logs"][number];

const AUDIT_CSV: CsvColumn<AuditRow>[] = [
  { label: "createdAt", value: (r) => r.createdAt },
  { label: "action", value: (r) => r.action },
  { label: "targetType", value: (r) => r.targetType },
  { label: "targetId", value: (r) => r.targetId },
  { label: "adminEmail", value: (r) => r.admin.email },
  { label: "adminName", value: (r) => `${r.admin.firstName ?? ""} ${r.admin.lastName ?? ""}`.trim() },
  { label: "ipAddress", value: (r) => r.ipAddress },
  { label: "details", value: (r) => r.details },
];

export function auditLogCsv(logs: readonly AuditRow[]): string {
  return toCsv(logs, AUDIT_CSV);
}
