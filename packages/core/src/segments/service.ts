import { prisma, Prisma, type PrismaClient } from "@laneta/db";
import { ENGAGEMENT_SEGMENTS, getSegmentUserIds, type EngagementSegment } from "../admin/engagement";
import { recordAdminAction, type AdminActor } from "../admin/audit";
import { toCsv, type CsvColumn } from "../admin/csv";
import { parseAdminPaging, parseBool, parseDateRange } from "../admin/filters";
import { AUDIENCE_TYPES, previewAudience, validateAudienceConfig } from "../campaigns/audience";

// Saved audiences ("custom segments") and the engagement segments, rewritten from
// laneta-server routes/adminSegments.js and the segment routes of routes/admin.js.
// A saved segment is copied onto a campaign when picked (editing it later changes no
// campaign). Every change and its AuditLog row commit together.

export { ENGAGEMENT_SEGMENTS };
export const isEngagementSegment = (value: string): value is EngagementSegment =>
  (ENGAGEMENT_SEGMENTS as readonly string[]).includes(value);

const CREATOR = { select: { id: true, email: true, firstName: true, lastName: true } } as const;
const NAME_TAKEN = "A segment with that name already exists";

type Invalid = { status: "invalid"; error: string };
const invalid = (error: string): Invalid => ({ status: "invalid", error });
const isUnique = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

// ---------------------------------------------------------------------------
// Engagement segments (active / cooling / dead)
// ---------------------------------------------------------------------------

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

// ---------------------------------------------------------------------------
// Saved segments
// ---------------------------------------------------------------------------

/**
 * GET /api/admin/segments?type=custom. Filters: search (name), isArchived
 * (default false: archived ones are hidden), from/to/days (created); sortBy
 * createdAt, updatedAt, name (default name asc); page, limit (1-100, default 50).
 */
export async function listSegments(params: URLSearchParams, db: PrismaClient = prisma) {
  const page = Math.max(1, Number.parseInt(params.get("page") ?? "", 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(params.get("limit") ?? "", 10) || 50));
  const where: Prisma.SegmentWhereInput = { isArchived: parseBool(params.get("isArchived")) ?? false };
  const search = params.get("search");
  if (search) where.name = { contains: search, mode: "insensitive" };
  const range = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (range) where.createdAt = range;

  const sortBy = params.get("sortBy");
  const field = (["createdAt", "updatedAt", "name"] as const).find((f) => f === sortBy) ?? "name";
  const fallbackDir = field === "name" ? "asc" : "desc";
  const dir = params.get("sortDir") === "asc" ? "asc" : params.get("sortDir") === "desc" ? "desc" : fallbackDir;

  const [items, total] = await Promise.all([
    db.segment.findMany({
      where,
      orderBy: { [field]: dir },
      skip: (page - 1) * limit,
      take: limit,
      include: { createdBy: CREATOR },
    }),
    db.segment.count({ where }),
  ]);
  return { page, limit, total, totalPages: Math.ceil(total / limit), items };
}

type ListedSegment = Awaited<ReturnType<typeof listSegments>>["items"][number];

const SEGMENTS_CSV: CsvColumn<ListedSegment>[] = [
  { label: "id", value: (s) => s.id },
  { label: "name", value: (s) => s.name },
  { label: "audienceType", value: (s) => s.audienceType },
  { label: "cachedCount", value: (s) => s.cachedCount },
  { label: "cachedAt", value: (s) => s.cachedAt },
  { label: "createdByEmail", value: (s) => s.createdBy.email },
  { label: "createdAt", value: (s) => s.createdAt },
];

export function segmentsCsv(items: readonly ListedSegment[]): string {
  return toCsv(items, SEGMENTS_CSV);
}

/** GET /api/admin/segments/:id (a segment id). Null when unknown. */
export function getSegment(id: string, db: PrismaClient = prisma) {
  return db.segment.findUnique({ where: { id }, include: { createdBy: CREATOR } });
}

interface SegmentFields {
  name?: string;
  description?: string | null;
  audienceType?: string;
  audienceConfig?: Record<string, unknown>;
  isArchived?: boolean;
}

function sanitize(raw: unknown): SegmentFields {
  const body = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const out: SegmentFields = {};
  if (typeof body.name === "string") out.name = body.name.trim();
  if (typeof body.description === "string" || body.description === null) out.description = body.description || null;
  if (typeof body.audienceType === "string") out.audienceType = body.audienceType;
  if (body.audienceConfig && typeof body.audienceConfig === "object") out.audienceConfig = body.audienceConfig as Record<string, unknown>;
  if (typeof body.isArchived === "boolean") out.isArchived = body.isArchived;
  return out;
}

function validateForCreate(body: SegmentFields): string | null {
  if (!body.name) return "name is required";
  if (!body.audienceType) return "audienceType is required";
  if (!(AUDIENCE_TYPES as readonly string[]).includes(body.audienceType)) return "audienceType must be segment, filter, or email_list";
  return validateAudienceConfig(body.audienceType, body.audienceConfig ?? {});
}

/**
 * POST /api/admin/segments and /from-config. With `withCount` (the query
 * ?previewCount=true, always on for from-config) the audience size is counted and cached;
 * a failed count only leaves the cache empty. A duplicate name is { status: "name_taken" } (409).
 * `action` is the audit action (segment.create or segment.create_from_config).
 */
export async function createSegment(
  actor: AdminActor,
  rawBody: unknown,
  { withCount, action = "segment.create" }: { withCount: boolean; action?: string },
  db: PrismaClient = prisma,
) {
  if (!actor.adminId) return { status: "no_admin" } as const;
  const body = sanitize(rawBody);
  const problem = validateForCreate(body);
  if (problem) return invalid(problem);

  let cachedCount: number | null = null;
  let cachedAt: Date | null = null;
  if (withCount) {
    try {
      cachedCount = (await previewAudience(body.audienceType!, body.audienceConfig ?? {}, db)).count;
      cachedAt = new Date();
    } catch (error) {
      console.warn("[segments] count while creating failed:", error);
    }
  }
  try {
    const segment = await db.$transaction(async (tx) => {
      const s = await tx.segment.create({
        data: {
          name: body.name!,
          description: body.description ?? null,
          audienceType: body.audienceType as never,
          audienceConfig: (body.audienceConfig ?? {}) as Prisma.InputJsonObject,
          cachedCount,
          cachedAt,
          createdById: actor.adminId!,
        },
      });
      await recordAdminAction(tx, actor, {
        action,
        targetId: s.id,
        targetType: "Segment",
        ...(action === "segment.create" && { details: { name: s.name, audienceType: s.audienceType } }),
      });
      return s;
    });
    return { status: "ok", segment } as const;
  } catch (error) {
    if (isUnique(error)) return { status: "name_taken", error: NAME_TAKEN } as const;
    throw error;
  }
}

/**
 * PATCH /api/admin/segments/:id: name, description, audienceType, audienceConfig,
 * isArchived. Changing the audience clears the cached count. Campaigns already made
 * from it are not touched.
 */
export async function updateSegment(actor: AdminActor, id: string, rawBody: unknown, db: PrismaClient = prisma) {
  const existing = await db.segment.findUnique({ where: { id } });
  if (!existing) return { status: "not_found" } as const;

  const body = sanitize(rawBody);
  if ("name" in body && !body.name) return invalid("name must not be empty");
  const data: Prisma.SegmentUncheckedUpdateInput = {
    ...(body.name !== undefined && { name: body.name }),
    ...(body.description !== undefined && { description: body.description }),
    ...(body.isArchived !== undefined && { isArchived: body.isArchived }),
  };
  if (body.audienceType || body.audienceConfig) {
    const audienceType = body.audienceType || existing.audienceType;
    const audienceConfig = body.audienceConfig || (existing.audienceConfig as Record<string, unknown>);
    const problem = validateAudienceConfig(audienceType, audienceConfig);
    if (problem) return invalid(problem);
    if (body.audienceType) data.audienceType = body.audienceType as never;
    if (body.audienceConfig) data.audienceConfig = body.audienceConfig as Prisma.InputJsonObject;
    data.cachedCount = null;
    data.cachedAt = null;
  }
  try {
    const segment = await db.$transaction(async (tx) => {
      const s = await tx.segment.update({ where: { id }, data });
      await recordAdminAction(tx, actor, { action: "segment.update", targetId: id, targetType: "Segment", details: { fields: Object.keys(data) } });
      return s;
    });
    return { status: "ok", segment } as const;
  } catch (error) {
    if (isUnique(error)) return { status: "name_taken", error: NAME_TAKEN } as const;
    throw error;
  }
}

/** DELETE /api/admin/segments/:id: archives it (isArchived), never deletes the row. */
export async function archiveSegment(actor: AdminActor, id: string, db: PrismaClient = prisma) {
  const existing = await db.segment.findUnique({ where: { id }, select: { id: true } });
  if (!existing) return { status: "not_found" } as const;
  await db.$transaction(async (tx) => {
    await tx.segment.update({ where: { id }, data: { isArchived: true } });
    await recordAdminAction(tx, actor, { action: "segment.archive", targetId: id, targetType: "Segment" });
  });
  return { status: "ok" } as const;
}

/** POST /api/admin/segments/:id/preview: the audience's count and sample, nothing saved. Null when unknown. */
export async function previewSegment(id: string, db: PrismaClient = prisma) {
  const segment = await db.segment.findUnique({ where: { id } });
  if (!segment) return null;
  return previewAudience(segment.audienceType, (segment.audienceConfig ?? {}) as Record<string, unknown>, db);
}

/**
 * POST /api/admin/segments/:id/refresh-count: counts the audience and saves it as
 * cachedCount/cachedAt. Not audited (a cache refresh, as in laneta-server). Null when unknown.
 */
export async function refreshSegmentCount(id: string, db: PrismaClient = prisma) {
  const segment = await db.segment.findUnique({ where: { id } });
  if (!segment) return null;
  const { count } = await previewAudience(segment.audienceType, (segment.audienceConfig ?? {}) as Record<string, unknown>, db);
  return db.segment.update({ where: { id }, data: { cachedCount: count, cachedAt: new Date() } });
}
