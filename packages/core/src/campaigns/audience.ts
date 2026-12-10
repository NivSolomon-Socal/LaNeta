import { prisma, type AudienceType, type Prisma, type PrismaClient } from "@laneta/db";
import { getUserIdsBySegment } from "../admin/engagement";

// Audience resolution, rewritten from laneta-server services/email/campaignService.js
// (validateAudienceConfig, buildFilterWhere, resolveAudience, previewAudience,
// validateStepFilter, resolveStepAudience).
//
// Changed: only ACTIVE users are ever resolved (a soft-deleted user keeps its real
// email, so laneta-server's queries would have mailed it).

const SAMPLE_SIZE = 10;
const DAY_MS = 86_400_000;

export const AUDIENCE_TYPES = ["segment", "filter", "email_list"] as const satisfies readonly AudienceType[];

export type AudienceConfig = Record<string, unknown>;

/** What a campaign send needs from each user (one projection for every audience type). */
export const AUDIENCE_USER_SELECT = {
  id: true,
  email: true,
  firstName: true,
  lastName: true,
  clickId: true,
  network: true,
  createdAt: true,
  preferences: { select: { language: true, alerts: true, promotions: true, existingAccounts: true } },
} satisfies Prisma.UserSelect;

export type AudienceUser = Prisma.UserGetPayload<{ select: typeof AUDIENCE_USER_SELECT }>;

/** A resolved recipient: a user, or (email_list with allowUnregistered) a bare address. */
export type AudienceRecipient =
  | AudienceUser
  | { id: null; email: string; firstName: ""; lastName: ""; preferences: null };

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (value: string) => EMAIL_REGEX.test(value);

/** null when valid, else laneta-server's message. */
export function validateAudienceConfig(audienceType: string, audienceConfig: AudienceConfig = {}): string | null {
  if (audienceType === "segment") {
    const segment = audienceConfig.segment;
    if (!["active", "cooling", "all_subscribers"].includes(segment as string)) return `Invalid segment: ${segment}`;
    return null;
  }
  if (audienceType === "filter") {
    const filter = audienceConfig.filter ?? {};
    if (typeof filter !== "object") return "filter must be an object";
    return null;
  }
  if (audienceType === "email_list") {
    const list = Array.isArray(audienceConfig.emails) ? audienceConfig.emails : [];
    if (list.length === 0) return "email_list requires at least one address";
    const bad = list.filter((e) => typeof e !== "string" || !EMAIL_REGEX.test(e));
    if (bad.length > 0) return `Invalid email addresses: ${bad.slice(0, 3).join(", ")}`;
    return null;
  }
  return `Unknown audienceType: ${audienceType}`;
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const isStringArray = (value: unknown): value is string[] => Array.isArray(value) && value.length > 0;

/**
 * User filter of the "filter" audience (and of a step's audienceFilter). Keys:
 * subscriptionType, signupMethodIn, roleIn, hasOnboardingCompleted, referredBy
 * ("__any__" = has one), lastSignedIn/created Before/AfterDays, hasClickId, network,
 * language, promotionsEnabled, alertsEnabled (default on), existingAccountsHasAny/All,
 * completedRewardTaskTypes, notCompletedRewardTaskTypes. Unknown keys are ignored.
 * Always: not banned, ACTIVE. Values are cast to the Prisma enums like laneta-server
 * passed them through; a value outside an enum makes the query fail (500).
 */
export function buildFilterWhere(rawFilter: unknown = {}, now = Date.now()): Prisma.UserWhereInput {
  const filter = asObject(rawFilter);
  const where: Prisma.UserWhereInput = { isBanned: false, status: "ACTIVE" };
  const ago = (days: number) => new Date(now - days * DAY_MS);

  if (filter.subscriptionType) where.subscription = { type: filter.subscriptionType as never };
  if (isStringArray(filter.signupMethodIn)) where.signupMethod = { in: filter.signupMethodIn as never[] };
  if (isStringArray(filter.roleIn)) where.role = { in: filter.roleIn as never[] };

  const signedIn: Prisma.DateTimeNullableFilter = {};
  if (typeof filter.lastSignedInBeforeDays === "number") signedIn.lt = ago(filter.lastSignedInBeforeDays);
  if (typeof filter.lastSignedInAfterDays === "number") signedIn.gt = ago(filter.lastSignedInAfterDays);
  if (Object.keys(signedIn).length > 0) where.lastSignedInAt = signedIn;

  const created: Prisma.DateTimeFilter = {};
  if (typeof filter.createdBeforeDays === "number") created.lt = ago(filter.createdBeforeDays);
  if (typeof filter.createdAfterDays === "number") created.gt = ago(filter.createdAfterDays);
  if (Object.keys(created).length > 0) where.createdAt = created;

  if (filter.hasOnboardingCompleted === true) where.onboardingCompleted = true;
  if (filter.hasClickId === true) where.clickId = { not: null };
  if (filter.hasClickId === false) where.clickId = null;
  if (typeof filter.network === "string" && filter.network) where.network = filter.network;
  if (typeof filter.referredBy === "string" && filter.referredBy) {
    where.referredBy = filter.referredBy === "__any__" ? { not: null } : filter.referredBy;
  }

  const prefs: Prisma.UserPreferencesWhereInput = {};
  if (filter.language) prefs.language = filter.language as string;
  if (filter.promotionsEnabled === true) prefs.promotions = true;
  if (filter.alertsEnabled !== false) prefs.alerts = true; // default ON unless explicitly false
  if (isStringArray(filter.existingAccountsHasAny)) prefs.existingAccounts = { hasSome: filter.existingAccountsHasAny };
  if (isStringArray(filter.existingAccountsHasAll)) {
    prefs.existingAccounts = { ...(prefs.existingAccounts as object | undefined), hasEvery: filter.existingAccountsHasAll };
  }
  where.preferences = { is: prefs };

  if (isStringArray(filter.completedRewardTaskTypes)) {
    where.pointTransactions = { some: { task: { type: { in: filter.completedRewardTaskTypes as never[] } } } };
  }
  if (isStringArray(filter.notCompletedRewardTaskTypes)) {
    where.NOT = { pointTransactions: { some: { task: { type: { in: filter.notCompletedRewardTaskTypes as never[] } } } } };
  }
  return where;
}

/**
 * The recipients of an audience. Never banned or deleted users; honors
 * preferences.alerts except for an email_list with respectOptOuts:false.
 * email_list: matching users, plus (allowUnregistered) the other addresses.
 */
export async function resolveAudience(
  audienceType: string,
  audienceConfig: AudienceConfig = {},
  db: PrismaClient = prisma,
): Promise<AudienceRecipient[]> {
  const base = { isBanned: false, status: "ACTIVE" } as const;

  if (audienceType === "segment") {
    const segment = audienceConfig.segment;
    const optedIn = { preferences: { is: { alerts: true } } };
    if (segment === "all_subscribers") {
      return db.user.findMany({ where: { ...base, ...optedIn }, select: AUDIENCE_USER_SELECT });
    }
    if (segment !== "active" && segment !== "cooling" && segment !== "dead") return [];
    const ids = await getUserIdsBySegment(segment, db);
    if (ids.length === 0) return [];
    return db.user.findMany({ where: { ...base, id: { in: ids }, ...optedIn }, select: AUDIENCE_USER_SELECT });
  }

  if (audienceType === "filter") {
    return db.user.findMany({ where: buildFilterWhere(audienceConfig.filter), select: AUDIENCE_USER_SELECT });
  }

  if (audienceType === "email_list") {
    const emails = (Array.isArray(audienceConfig.emails) ? audienceConfig.emails : []).map((e) => String(e).toLowerCase().trim());
    if (emails.length === 0) return [];
    const respectOptOuts = audienceConfig.respectOptOuts !== false;
    const allowUnregistered = audienceConfig.allowUnregistered === true;

    const matched = await db.user.findMany({
      where: { ...base, email: { in: emails }, ...(respectOptOuts && { preferences: { is: { alerts: true } } }) },
      select: AUDIENCE_USER_SELECT,
    });
    const out: AudienceRecipient[] = [...matched];
    if (allowUnregistered) {
      const known = new Set(matched.map((u) => u.email.toLowerCase()));
      for (const email of new Set(emails)) {
        if (!known.has(email)) out.push({ id: null, email, firstName: "", lastName: "", preferences: null });
      }
    }
    return out;
  }
  return [];
}

export interface AudiencePreview {
  count: number;
  sample: { email: string; firstName: string | null; userId: string | null }[];
  /** Set (count 0) when the config is invalid; laneta-server answered 200 with it. */
  error?: string;
}

/** Count and a sample for the editor's live count; persists nothing. */
export async function previewAudience(
  audienceType: string,
  audienceConfig: AudienceConfig,
  db: PrismaClient = prisma,
): Promise<AudiencePreview> {
  const error = validateAudienceConfig(audienceType, audienceConfig);
  if (error) return { count: 0, sample: [], error };
  const recipients = await resolveAudience(audienceType, audienceConfig, db);
  return {
    count: recipients.length,
    sample: recipients.slice(0, SAMPLE_SIZE).map((r) => ({ email: r.email, firstName: r.firstName || null, userId: r.id || null })),
  };
}

/** A step's audienceFilter: null when valid, else laneta-server's message. */
export function validateStepFilter(filter: unknown = {}): string | null {
  if (filter == null) return null;
  if (typeof filter !== "object" || Array.isArray(filter)) return "audienceFilter must be an object";
  const f = filter as Record<string, unknown>;
  if (f.language != null && typeof f.language !== "string") return "language must be a string";
  for (const key of ["promotionsEnabled", "alertsEnabled", "hasClickId", "hasOnboardingCompleted"]) {
    if (f[key] != null && typeof f[key] !== "boolean") return `${key} must be a boolean`;
  }
  for (const key of ["lastSignedInBeforeDays", "lastSignedInAfterDays", "createdBeforeDays", "createdAfterDays"]) {
    if (f[key] != null && typeof f[key] !== "number") return `${key} must be a number`;
  }
  for (const key of ["signupMethodIn", "roleIn", "existingAccountsHasAny", "existingAccountsHasAll", "completedRewardTaskTypes", "notCompletedRewardTaskTypes"]) {
    if (f[key] != null && !Array.isArray(f[key])) return `${key} must be an array`;
  }
  return null;
}

/**
 * A step's audience: the campaign's audience narrowed by the step's own filter
 * (re-resolved at send time, nobody is locked in). Null when the campaign doesn't exist.
 */
export async function resolveStepAudience(
  campaignId: string,
  stepFilter: unknown = {},
  db: PrismaClient = prisma,
): Promise<AudienceRecipient[] | null> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { audienceType: true, audienceConfig: true } });
  if (!campaign) return null;
  const base = await resolveAudience(campaign.audienceType, asObject(campaign.audienceConfig), db);
  if (Object.keys(asObject(stepFilter)).length === 0) return base;

  const baseIds = base.flatMap((r) => (r.id ? [r.id] : []));
  if (baseIds.length === 0) return [];
  return db.user.findMany({
    where: { AND: [{ id: { in: baseIds } }, buildFilterWhere(stepFilter)] },
    select: AUDIENCE_USER_SELECT,
  });
}
