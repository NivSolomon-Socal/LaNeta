import { prisma, type Prisma, type PrismaClient, type Role } from "@laneta/db";
import { deleteUserByClerkId } from "../users/service";
import { recordAdminAction, type AdminActor } from "./audit";
import { ENGAGEMENT_SEGMENTS, getEngagementSegment, getSegmentUserIds } from "./engagement";
import { toCsv, type CsvColumn } from "./csv";
import { parseAdminPaging, parseBool, parseDateRange, parseList, parseSort } from "./filters";

// Every admin query sees ACTIVE users only. A soft-deleted row keeps its real
// email, so without this it would show up in lists, search and stats.
const ACTIVE = { status: "ACTIVE" } as const;

const ROLES = ["user", "admin", "superadmin"] as const satisfies readonly Role[];
const STAFF: readonly Role[] = ["admin", "superadmin"];

const LIST_SELECT = {
  id: true,
  clerkId: true,
  email: true,
  firstName: true,
  lastName: true,
  role: true,
  isBanned: true,
  signupMethod: true,
  lastSignedInAt: true,
  onboardingCompleted: true,
  timeZone: true,
  clickId: true,
  network: true,
  referredBy: true,
  createdAt: true,
  preferences: { select: { alerts: true, sportsAlerts: true, weeklyDigest: true, promotions: true } },
  subscription: { select: { type: true } },
} satisfies Prisma.UserSelect;

const SORTABLE = ["createdAt", "lastSignedInAt", "email", "firstName", "lastName"] as const;

function nameOrEmailContains(text: string): Prisma.UserWhereInput[] {
  return [
    { email: { contains: text, mode: "insensitive" } },
    { firstName: { contains: text, mode: "insensitive" } },
    { lastName: { contains: text, mode: "insensitive" } },
  ];
}

/**
 * GET /api/admin/users. Filters as in laneta-server: search, role,
 * signupMethod, subscription (free/premium/none), isBanned,
 * onboardingCompleted, hasReferrer, from/to/days (created),
 * lastSignedInFrom/To; sortBy/sortDir; page, limit (1-100).
 * `segment` (active/cooling/dead, a list ORs them) filters by email engagement.
 */
export async function listUsers(params: URLSearchParams, db: PrismaClient = prisma) {
  const { page, limit } = parseAdminPaging(params);
  const and: Prisma.UserWhereInput[] = [ACTIVE];

  const search = params.get("search");
  if (search) and.push({ OR: nameOrEmailContains(search) });

  const roles = parseList(params, "role", ROLES);
  if (roles) and.push({ role: { in: roles } });

  const methods = parseList(params, "signupMethod", ["email", "google", "facebook", "apple"] as const);
  if (methods) and.push({ signupMethod: { in: methods } });

  const subscriptions = parseList(params, "subscription", ["free", "premium", "none"] as const);
  if (subscriptions) {
    const types = subscriptions.filter((s) => s !== "none");
    const or: Prisma.UserWhereInput[] = [];
    if (types.length > 0) or.push({ subscription: { is: { type: { in: types } } } });
    if (subscriptions.includes("none")) or.push({ subscriptionId: null });
    and.push({ OR: or });
  }

  const isBanned = parseBool(params.get("isBanned"));
  if (isBanned !== undefined) and.push({ isBanned });
  const onboardingCompleted = parseBool(params.get("onboardingCompleted"));
  if (onboardingCompleted !== undefined) and.push({ onboardingCompleted });
  const hasReferrer = parseBool(params.get("hasReferrer"));
  if (hasReferrer !== undefined) and.push({ referredBy: hasReferrer ? { not: null } : null });

  const created = parseDateRange(params.get("from"), params.get("to"), params.get("days"));
  if (created) and.push({ createdAt: created });
  const signedIn = parseDateRange(params.get("lastSignedInFrom"), params.get("lastSignedInTo"));
  if (signedIn) and.push({ lastSignedInAt: signedIn });

  const segments = parseList(params, "segment", ENGAGEMENT_SEGMENTS);
  if (segments) {
    const bySegment = await getSegmentUserIds(db);
    and.push({ id: { in: segments.flatMap((s) => bySegment[s]) } });
  }

  const where = { AND: and };
  const [users, total] = await Promise.all([
    db.user.findMany({
      where,
      select: LIST_SELECT,
      orderBy: parseSort(params, SORTABLE, "createdAt"),
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.user.count({ where }),
  ]);
  return { total, page, limit, totalPages: Math.ceil(total / limit), users };
}

type ListedUser = Awaited<ReturnType<typeof listUsers>>["users"][number];

const USERS_CSV: CsvColumn<ListedUser>[] = [
  ...(["id", "email", "firstName", "lastName", "role", "signupMethod", "isBanned", "onboardingCompleted"] as const).map(
    (key): CsvColumn<ListedUser> => ({ label: key, value: (u) => u[key] }),
  ),
  { label: "subscription", value: (u) => u.subscription?.type ?? "none" },
  ...(["timeZone", "clickId", "network", "referredBy", "lastSignedInAt", "createdAt"] as const).map(
    (key): CsvColumn<ListedUser> => ({ label: key, value: (u) => u[key] }),
  ),
];

/** The current page as CSV (laneta-server exported the page too, not every match). */
export function usersCsv(users: readonly ListedUser[]): string {
  return toCsv(users, USERS_CSV);
}

/** Watchlist rows in the detail view; laneta-server returned all of them. */
const DETAIL_WATCHLIST_LIMIT = 100;
/** Referred users in the detail view, newest first; the total is referralCode.signupCount. */
export const DETAIL_REFERRED_LIMIT = 100;

/**
 * GET /api/admin/users/:id. Null for an unknown or deleted user.
 * referredUsers: the 100 newest active users whose referredBy is this user's code
 * (laneta-server read referral point transactions, which are empty while the
 * referral task is off, and returned all of them).
 * `segment`: the user's email engagement segment.
 */
export async function getUserDetail(userId: string, db: PrismaClient = prisma) {
  const user = await db.user.findFirst({
    where: { id: userId, ...ACTIVE },
    select: {
      id: true,
      clerkId: true,
      email: true,
      firstName: true,
      lastName: true,
      imageUrl: true,
      role: true,
      isBanned: true,
      signupMethod: true,
      onboardingCompleted: true,
      timeZone: true,
      lastSignedInAt: true,
      clickId: true,
      network: true,
      referredBy: true,
      createdAt: true,
      preferences: {
        select: {
          language: true,
          alerts: true,
          sportsAlerts: true,
          weeklyDigest: true,
          promotions: true,
          amountToBet: true,
          timeToSpendMinutes: true,
          existingAccounts: true,
        },
      },
      subscription: { select: { name: true, type: true } },
      emailLogs: {
        orderBy: { createdAt: "desc" },
        take: 20,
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
        },
      },
      watchlistItems: {
        orderBy: { createdAt: "desc" },
        take: DETAIL_WATCHLIST_LIMIT,
        select: {
          id: true,
          eventId: true,
          eventName: true,
          sportCode: true,
          selectionName: true,
          initialOdds: true,
          targetOdds: true,
          startTime: true,
          createdAt: true,
        },
      },
      referralCode: { select: { code: true, signupCount: true, createdAt: true } },
      userPoints: { select: { totalPoints: true } },
    },
  });
  if (!user) return null;

  const person = { id: true, email: true, firstName: true, lastName: true, imageUrl: true } as const;
  const [referrer, referred] = await Promise.all([
    user.referredBy
      ? db.referralCode.findFirst({ where: { code: user.referredBy, user: ACTIVE }, select: { user: { select: person } } })
      : null,
    user.referralCode
      ? db.user.findMany({
          where: { referredBy: user.referralCode.code, ...ACTIVE },
          orderBy: { createdAt: "desc" },
          take: DETAIL_REFERRED_LIMIT,
          select: { ...person, createdAt: true },
        })
      : [],
  ]);

  return {
    ...user,
    userPoints: user.userPoints && { totalPoints: Number(user.userPoints.totalPoints.toFixed(2)) },
    segment: await getEngagementSegment(userId, db),
    referredByUser: referrer?.user ?? null,
    referredUsers: referred.map((u) => ({ ...u, points: null, referredAt: u.createdAt })),
  };
}

export type RoleChangeResult =
  | { status: "updated"; user: { id: string; email: string; role: Role } }
  | { status: "invalid_role" }
  | { status: "own_role" }
  | { status: "not_found" }
  | { status: "last_superadmin" };

/** A superadmin can be demoted only while another active superadmin remains. */
export function canDemoteSuperadmin(activeSuperadmins: number): boolean {
  return activeSuperadmins > 1;
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/**
 * PATCH /api/admin/users/:id/role (superadmin). Same rules as laneta-server
 * (no changing your own role except to superadmin), plus: the last active
 * superadmin can't be demoted. Role changes are serialized so two superadmins
 * can't demote each other at once.
 */
export async function changeUserRole(
  actor: AdminActor,
  targetId: string,
  role: unknown,
  db: PrismaClient = prisma,
): Promise<RoleChangeResult> {
  if (!isRole(role)) return { status: "invalid_role" };
  if (actor.adminId === targetId && role !== "superadmin") return { status: "own_role" };

  return db.$transaction(async (tx): Promise<RoleChangeResult> => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended('admin:roles', 0))`;
    const target = await tx.user.findFirst({ where: { id: targetId, ...ACTIVE }, select: { role: true } });
    if (!target) return { status: "not_found" };
    if (target.role === "superadmin" && role !== "superadmin") {
      const superadmins = await tx.user.count({ where: { role: "superadmin", ...ACTIVE } });
      if (!canDemoteSuperadmin(superadmins)) return { status: "last_superadmin" };
    }
    const user = await tx.user.update({ where: { id: targetId }, data: { role }, select: { id: true, email: true, role: true } });
    await recordAdminAction(tx, actor, { action: "user.role_change", targetId, targetType: "user", details: { newRole: role } });
    return { status: "updated", user };
  });
}

export type BanResult = { status: "updated" } | { status: "own_account" } | { status: "not_found" } | { status: "staff" };

/**
 * PATCH /api/admin/users/:id/ban. Admins and superadmins can't be banned;
 * changed from laneta-server: they can be unbanned (it blocked both, so a
 * banned admin stayed banned). The ban applies on the user's next request.
 */
export async function setUserBan(actor: AdminActor, targetId: string, isBanned: boolean, db: PrismaClient = prisma): Promise<BanResult> {
  if (actor.adminId === targetId) return { status: "own_account" };
  return db.$transaction(async (tx): Promise<BanResult> => {
    const target = await tx.user.findFirst({ where: { id: targetId, ...ACTIVE }, select: { role: true } });
    if (!target) return { status: "not_found" };
    if (isBanned && STAFF.includes(target.role)) return { status: "staff" };
    await tx.user.update({ where: { id: targetId }, data: { isBanned } });
    await recordAdminAction(tx, actor, { action: isBanned ? "user.ban" : "user.unban", targetId, targetType: "user" });
    return { status: "updated" };
  });
}

const OVERRIDABLE = ["alerts", "sportsAlerts", "weeklyDigest", "promotions"] as const;
type PreferenceOverride = Partial<Record<(typeof OVERRIDABLE)[number], boolean>>;

/** Only boolean values for the four email/alert switches; anything else is ignored. */
export function pickPreferenceOverrides(body: unknown): PreferenceOverride {
  const source = (body ?? {}) as Record<string, unknown>;
  const picked: PreferenceOverride = {};
  for (const key of OVERRIDABLE) if (typeof source[key] === "boolean") picked[key] = source[key];
  return picked;
}

/**
 * PATCH /api/admin/users/:id/preferences. Returns the four switches, or null
 * for an unknown or deleted user. A missing preferences row is created
 * (laneta-server answered "User not found" for it).
 */
export async function overrideUserPreferences(
  actor: AdminActor,
  targetId: string,
  overrides: PreferenceOverride,
  db: PrismaClient = prisma,
) {
  return db.$transaction(async (tx) => {
    const target = await tx.user.findFirst({ where: { id: targetId, ...ACTIVE }, select: { id: true } });
    if (!target) return null;
    const prefs = await tx.userPreferences.upsert({
      where: { userId: targetId },
      update: overrides,
      create: { userId: targetId, ...overrides },
      select: { alerts: true, sportsAlerts: true, weeklyDigest: true, promotions: true },
    });
    await recordAdminAction(tx, actor, { action: "user.preferences_override", targetId, targetType: "user", details: overrides });
    return prefs;
  });
}

export type DeleteCheck =
  | { status: "ok"; target: { id: string; clerkId: string; email: string } }
  | { status: "own_account" }
  | { status: "not_found" }
  | { status: "staff" };

/** Checks before DELETE /api/admin/users/:id; the route deletes the Clerk account next. */
export async function checkUserDelete(actor: AdminActor, targetId: string, db: PrismaClient = prisma): Promise<DeleteCheck> {
  if (actor.adminId === targetId) return { status: "own_account" };
  const target = await db.user.findFirst({ where: { id: targetId, ...ACTIVE }, select: { id: true, clerkId: true, email: true, role: true } });
  if (!target) return { status: "not_found" };
  if (STAFF.includes(target.role)) return { status: "staff" };
  return { status: "ok", target: { id: target.id, clerkId: target.clerkId, email: target.email } };
}

/**
 * After the Clerk account is gone: the same soft delete as Clerk's user.deleted
 * webhook (laneta-server hard-deleted the row). If the webhook got there first,
 * there's nothing left to do. Audited either way.
 */
export async function softDeleteUser(actor: AdminActor, target: { id: string; clerkId: string; email: string }, db: PrismaClient = prisma) {
  await deleteUserByClerkId(target.clerkId, db);
  await recordAdminAction(db, actor, { action: "user.delete", targetId: target.id, targetType: "user", details: { email: target.email } });
}

/** GET /api/admin/search?q=: the 5 newest active users matching email or name; under 2 characters → none. */
export async function searchUsers(query: string, db: PrismaClient = prisma) {
  const q = query.trim();
  if (q.length < 2) return [];
  return db.user.findMany({
    where: { ...ACTIVE, OR: nameOrEmailContains(q) },
    select: { id: true, email: true, firstName: true, lastName: true, imageUrl: true, role: true },
    take: 5,
    orderBy: { createdAt: "desc" },
  });
}
