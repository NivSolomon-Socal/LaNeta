import type { Prisma, PostSubmissionStatus, SocialFollowStatus, StationClaimStatus } from "@laneta/db";
import type { Validated } from "./validation";

// Input checks for the admin rewards routes. laneta-server parsed with
// parseFloat/parseInt and no checks, so bad input reached the database and
// answered 500 (or stored NaN); here it is a 400 with the field's name.

const MAX_TEXT = 500;
const MAX_POINTS = 1_000_000;

type Body = Record<string, unknown>;
const asBody = (body: unknown): Body => (body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : {});

/** A number (or numeric string, as the admin app may send) ≥ 0 and ≤ 1,000,000, rounded to 2 decimals. */
function points(value: unknown, field: string, { positive = false } = {}): Validated<number> {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  const rounded = Math.round(n * 100) / 100;
  if (!Number.isFinite(n) || rounded < 0 || rounded > MAX_POINTS || (positive && rounded <= 0)) {
    return { ok: false, error: `${field} must be a number ${positive ? "above 0" : "from 0"} up to ${MAX_POINTS}` };
  }
  return { ok: true, data: rounded };
}

function int(value: unknown, field: string, min: number): Validated<number> {
  const n = typeof value === "number" ? value : typeof value === "string" && /^-?\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < min) return { ok: false, error: `${field} must be a whole number of at least ${min}` };
  return { ok: true, data: n };
}

function text(value: unknown, field: string, { required = false } = {}): Validated<string> {
  if (typeof value !== "string" || (required && !value.trim())) return { ok: false, error: `${field} must be ${required ? "a non-empty" : "a"} string` };
  if (value.length > MAX_TEXT) return { ok: false, error: `${field} must be at most ${MAX_TEXT} characters` };
  return { ok: true, data: required ? value.trim() : value };
}

function bool(value: unknown, field: string): Validated<boolean> {
  return typeof value === "boolean" ? { ok: true, data: value } : { ok: false, error: `${field} must be true or false` };
}

export type TaskUpdate = Partial<{
  points: number;
  isActive: boolean;
  maxPerUser: number | null;
  cooldownHours: number | null;
  name: string;
  description: string;
  rules: string | null;
  sortOrder: number;
}>;

/** PATCH /admin/rewards/tasks/:id: only the fields sent are changed (as laneta-server). */
export function validateTaskUpdate(raw: unknown): Validated<TaskUpdate> {
  const body = asBody(raw);
  const data: TaskUpdate = {};
  const checks: [string, () => Validated<unknown>][] = [
    ["points", () => points(body.points, "points")],
    ["isActive", () => bool(body.isActive, "isActive")],
    // 0 is allowed, as in laneta-server: the task can't be earned any more (null = no limit).
    ["maxPerUser", () => (body.maxPerUser === null ? { ok: true, data: null } : int(body.maxPerUser, "maxPerUser", 0))],
    ["cooldownHours", () => (body.cooldownHours === null ? { ok: true, data: null } : int(body.cooldownHours, "cooldownHours", 0))],
    ["name", () => text(body.name, "name", { required: true })],
    ["description", () => text(body.description, "description")],
    ["rules", () => (body.rules === null || body.rules === "" ? { ok: true, data: null } : text(body.rules, "rules"))],
    ["sortOrder", () => int(body.sortOrder, "sortOrder", 0)],
  ];
  for (const [field, check] of checks) {
    if (body[field] === undefined) continue;
    const result = check();
    if (!result.ok) return result;
    (data as Record<string, unknown>)[field] = result.data;
  }
  return { ok: true, data };
}

export type StationInput = {
  name: string;
  description: string;
  pointsRequired: number;
  prizeName: string;
  prizeDetails?: Prisma.InputJsonValue;
  sortOrder: number;
};
export type StationUpdate = Partial<StationInput & { isActive: boolean }>;

/** POST /admin/rewards/stations: name and pointsRequired required (laneta-server's message), the rest default as before. */
export function validateStationCreate(raw: unknown): Validated<StationInput> {
  const body = asBody(raw);
  if (typeof body.name !== "string" || !body.name.trim() || body.pointsRequired == null) {
    return { ok: false, error: "name and pointsRequired are required" };
  }
  const update = validateStationUpdate({ ...body, isActive: undefined });
  if (!update.ok) return update;
  const { name, pointsRequired, description, prizeName, prizeDetails, sortOrder } = update.data;
  return {
    ok: true,
    data: {
      name: name!,
      pointsRequired: pointsRequired!,
      description: description ?? "",
      prizeName: prizeName ?? "",
      ...(prizeDetails !== undefined && { prizeDetails }),
      sortOrder: sortOrder ?? 0,
    },
  };
}

/** PATCH /admin/rewards/stations/:id: only the fields sent are changed. */
export function validateStationUpdate(raw: unknown): Validated<StationUpdate> {
  const body = asBody(raw);
  const data: StationUpdate = {};
  const checks: [keyof StationUpdate, () => Validated<unknown>][] = [
    ["name", () => text(body.name, "name", { required: true })],
    ["description", () => text(body.description, "description")],
    ["pointsRequired", () => points(body.pointsRequired, "pointsRequired", { positive: true })],
    ["prizeName", () => text(body.prizeName, "prizeName")],
    [
      "prizeDetails",
      () =>
        body.prizeDetails !== null && typeof body.prizeDetails === "object"
          ? { ok: true, data: body.prizeDetails }
          : { ok: false, error: "prizeDetails must be an object" },
    ],
    ["sortOrder", () => int(body.sortOrder, "sortOrder", 0)],
    ["isActive", () => bool(body.isActive, "isActive")],
  ];
  for (const [field, check] of checks) {
    if (body[field] === undefined) continue;
    const result = check();
    if (!result.ok) return result;
    (data as Record<string, unknown>)[field] = result.data;
  }
  return { ok: true, data };
}

/** The most one bonus can add; the biggest station asks for 10,000, so one bonus can reach it. */
export const MAX_BONUS_POINTS = 10_000;
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{1,100}$/;

export type BonusInput = { userId: string; points: number; description: string; idempotencyKey: string | null };

/**
 * POST /admin/rewards/bonus: laneta-server's 400 message for a missing user id or
 * non-positive points.
 * An empty or missing reason (description) is "Admin bonus", as in laneta-server (the
 * admin app's dialog allows an empty reason).
 * Changed: at most 10,000 points per bonus (was 1,000,000; kept as a guard against typos,
 * user's decision 2026-12-13), and an
 * optional idempotency key (the Idempotency-Key header, or `idempotencyKey` in the body):
 * the same key for the same user never awards twice.
 */
/** laneta-server's reason for a bonus sent without one. */
export const DEFAULT_BONUS_DESCRIPTION = "Admin bonus";

export function validateBonus(raw: unknown, headerKey?: string | null): Validated<BonusInput> {
  const body = asBody(raw);
  const required = { ok: false as const, error: "userId and positive points are required" };
  if (typeof body.userId !== "string" || !body.userId.trim()) return required;
  const p = points(body.points, "points", { positive: true });
  if (!p.ok) return required;
  if (p.data > MAX_BONUS_POINTS) return { ok: false, error: `points must be at most ${MAX_BONUS_POINTS} per bonus` };
  const missing = body.description === undefined || body.description === null || (typeof body.description === "string" && !body.description.trim());
  const d = missing ? { ok: true as const, data: DEFAULT_BONUS_DESCRIPTION } : text(body.description, "description", { required: true });
  if (!d.ok) return d;

  const rawKey = headerKey ?? body.idempotencyKey;
  let idempotencyKey: string | null = null;
  if (rawKey !== undefined && rawKey !== null && rawKey !== "") {
    if (typeof rawKey !== "string" || !IDEMPOTENCY_KEY.test(rawKey)) {
      return { ok: false, error: "Idempotency-Key must be 1-100 letters, digits or _ . : -" };
    }
    idempotencyKey = rawKey;
  }
  return { ok: true, data: { userId: body.userId.trim(), points: p.data, description: d.data, idempotencyKey } };
}

export function validateSocialReview(raw: unknown): Validated<{ status: Exclude<SocialFollowStatus, "pending"> }> {
  const status = asBody(raw).status;
  if (status !== "verified" && status !== "rejected") return { ok: false, error: "Status must be verified or rejected" };
  return { ok: true, data: { status } };
}

export function validatePostReview(
  raw: unknown,
): Validated<{ status: Exclude<PostSubmissionStatus, "pending">; adminNotes: string | null }> {
  const body = asBody(raw);
  if (body.status !== "approved" && body.status !== "rejected") return { ok: false, error: "Status must be approved or rejected" };
  let adminNotes: string | null = null;
  if (body.adminNotes != null && body.adminNotes !== "") {
    if (String(body.adminNotes).length > 2000) return { ok: false, error: "adminNotes must be at most 2000 characters" };
    adminNotes = String(body.adminNotes);
  }
  return { ok: true, data: { status: body.status, adminNotes } };
}

export const ADMIN_MAX_PAGE_SIZE = 200;

/** page ≥ 1 (default 1), limit 1-200 (default 20); anything else falls back (laneta-server: 500 or NaN pages). */
export function parseAdminPage(params: URLSearchParams): { page: number; limit: number } {
  const int = (v: string | null) => (v !== null && /^\d+$/.test(v) ? Number(v) : NaN);
  const page = int(params.get("page"));
  const limit = int(params.get("limit"));
  return { page: page >= 1 ? page : 1, limit: limit >= 1 ? Math.min(limit, ADMIN_MAX_PAGE_SIZE) : 20 };
}

const CLAIM_STATUSES: readonly StationClaimStatus[] = ["available", "claimed", "rejected", "fulfilled"];
const CLAIM_SORT_FIELDS = ["claimedAt", "createdAt", "updatedAt"] as const;

export type ClaimListQuery = {
  statuses: StationClaimStatus[];
  stationId?: string;
  userId?: string;
  claimedAt?: { gte?: Date; lte?: Date };
  sortBy: (typeof CLAIM_SORT_FIELDS)[number];
  sortDir: "asc" | "desc";
  page: number;
  limit: number;
};

/**
 * GET /admin/rewards/claims query, as laneta-server's adminFilters: status is a
 * comma list of known statuses (default claimed: the ones waiting), from/to on
 * claimedAt (unparseable dates ignored), sortBy claimedAt|createdAt|updatedAt
 * (default claimedAt asc).
 */
export function parseClaimListQuery(params: URLSearchParams): ClaimListQuery {
  const statuses = (params.get("status") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is StationClaimStatus => (CLAIM_STATUSES as readonly string[]).includes(s));
  const date = (v: string | null) => {
    if (!v) return undefined;
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? undefined : d;
  };
  const gte = date(params.get("from"));
  const lte = date(params.get("to"));
  const sortBy = (CLAIM_SORT_FIELDS as readonly string[]).includes(params.get("sortBy") ?? "")
    ? (params.get("sortBy") as ClaimListQuery["sortBy"])
    : "claimedAt";
  const dir = params.get("sortDir");
  return {
    statuses: statuses.length ? statuses : ["claimed"],
    ...(params.get("stationId") && { stationId: params.get("stationId")! }),
    ...(params.get("userId") && { userId: params.get("userId")! }),
    ...((gte || lte) && { claimedAt: { ...(gte && { gte }), ...(lte && { lte }) } }),
    sortBy,
    sortDir: dir === "desc" ? "desc" : "asc",
    ...parseAdminPage(params),
  };
}
