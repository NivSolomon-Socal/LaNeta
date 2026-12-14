import { prisma, RewardTaskType, Role, SignupMethod, SubscriptionType, type AudienceType, type Prisma, type PrismaClient } from "@laneta/db";
import type { EngagementSegment } from "../admin/engagement";

// Audience resolution, rewritten from laneta-server services/email/campaignService.js
// (validateAudienceConfig, buildFilterWhere, resolveAudience, previewAudience,
// validateStepFilter, resolveStepAudience).
//
// Changed from laneta-server:
// - Only ACTIVE, unbanned users who accept marketing email: preferences.alerts (the
//   unsubscribe link turns it off) AND preferences.promotions. laneta-server only
//   checked alerts, so users who had turned promotions off still got campaigns.
// - email_list can't skip opt-outs (respectOptOuts:false) or mail addresses without an
//   account (allowUnregistered): both are refused. Unregistered addresses had no EmailLog,
//   so their result could never be recorded and their step never finished.
// - An audience is a database filter (audienceWhere), so counts use COUNT and the send
//   reads users in pages instead of loading everyone into memory. That includes the
//   engagement segments (engagementSegmentWhere), not a list of their user ids (a list of
//   100k ids is over Postgres's 65,535 bind parameters per query).
// - Filter values outside their enums are refused (laneta-server let the query fail: 500).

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
/** A resolved recipient: always a user with an account. */
export type AudienceRecipient = AudienceUser;

/** Every campaign recipient: active, not banned, and accepting marketing email. */
export const MARKETING_AUDIENCE_BASE = {
  isBanned: false,
  status: "ACTIVE",
  preferences: { is: { alerts: true, promotions: true } },
} as const satisfies Prisma.UserWhereInput;

/**
 * True while the user is still in MARKETING_AUDIENCE_BASE. The worker asks right before
 * each send: a big step takes hours at the campaign rate, and anyone who unsubscribes,
 * complains, bounces hard or is banned meanwhile must not get the email.
 */
export async function acceptsMarketingEmail(userId: string, db: PrismaClient = prisma): Promise<boolean> {
  return (await db.user.count({ where: { id: userId, ...MARKETING_AUDIENCE_BASE } })) > 0;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (value: string) => EMAIL_REGEX.test(value);

/**
 * A sender address: plain characters only, so it can't break the From header it goes
 * into (`"Name" <address>`): no quotes, angle brackets, commas or spaces.
 */
const SENDER_REGEX = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
export const isValidSenderEmail = (value: string) => SENDER_REGEX.test(value);

/** Day counts in a filter: whole days up to 100 years (a bigger one is an invalid date). */
const MAX_FILTER_DAYS = 36_500;

const ENUM_KEYS: Record<string, readonly string[]> = {
  signupMethodIn: Object.values(SignupMethod),
  roleIn: Object.values(Role),
  completedRewardTaskTypes: Object.values(RewardTaskType),
  notCompletedRewardTaskTypes: Object.values(RewardTaskType),
};

/** null when valid, else laneta-server's message (or ours for what it didn't check). */
export function validateAudienceConfig(audienceType: string, audienceConfig: AudienceConfig = {}): string | null {
  if (audienceType === "segment") {
    const segment = audienceConfig.segment;
    if (!["active", "cooling", "all_subscribers"].includes(segment as string)) return `Invalid segment: ${segment}`;
    return null;
  }
  if (audienceType === "filter") {
    const filter = audienceConfig.filter ?? {};
    if (typeof filter !== "object" || Array.isArray(filter)) return "filter must be an object";
    return validateStepFilter(filter);
  }
  if (audienceType === "email_list") {
    const list = Array.isArray(audienceConfig.emails) ? audienceConfig.emails : [];
    if (list.length === 0) return "email_list requires at least one address";
    const bad = list.filter((e) => typeof e !== "string" || !EMAIL_REGEX.test(e));
    if (bad.length > 0) return `Invalid email addresses: ${bad.slice(0, 3).join(", ")}`;
    if (audienceConfig.respectOptOuts === false) return "respectOptOuts:false is not supported: users who unsubscribed are never emailed";
    if (audienceConfig.allowUnregistered === true) return "allowUnregistered is not supported: every recipient needs an account";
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
 * language, existingAccountsHasAny/All, completedRewardTaskTypes,
 * notCompletedRewardTaskTypes. Unknown keys are ignored. Always MARKETING_AUDIENCE_BASE
 * (promotionsEnabled / alertsEnabled can no longer turn the consent check off).
 */
export function buildFilterWhere(rawFilter: unknown = {}, now = Date.now()): Prisma.UserWhereInput {
  const filter = asObject(rawFilter);
  const where: Prisma.UserWhereInput = { isBanned: false, status: "ACTIVE" };
  const ago = (days: number) => new Date(now - days * DAY_MS);

  if (filter.subscriptionType) where.subscription = { type: filter.subscriptionType as SubscriptionType };
  if (isStringArray(filter.signupMethodIn)) where.signupMethod = { in: filter.signupMethodIn as SignupMethod[] };
  if (isStringArray(filter.roleIn)) where.role = { in: filter.roleIn as Role[] };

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

  const prefs: Prisma.UserPreferencesWhereInput = { alerts: true, promotions: true };
  if (typeof filter.language === "string" && filter.language) prefs.language = filter.language;
  if (isStringArray(filter.existingAccountsHasAny)) prefs.existingAccounts = { hasSome: filter.existingAccountsHasAny };
  if (isStringArray(filter.existingAccountsHasAll)) {
    prefs.existingAccounts = { ...(prefs.existingAccounts as object | undefined), hasEvery: filter.existingAccountsHasAll };
  }
  where.preferences = { is: prefs };

  if (isStringArray(filter.completedRewardTaskTypes)) {
    where.pointTransactions = { some: { task: { type: { in: filter.completedRewardTaskTypes as RewardTaskType[] } } } };
  }
  if (isStringArray(filter.notCompletedRewardTaskTypes)) {
    where.NOT = { pointTransactions: { some: { task: { type: { in: filter.notCompletedRewardTaskTypes as RewardTaskType[] } } } } };
  }
  return where;
}

/**
 * The users of an audience as a filter, or null when it matches nobody (unknown type
 * or segment, empty list). Engagement segments are computed first (their ids).
 */
export async function audienceWhere(
  audienceType: string,
  audienceConfig: AudienceConfig = {},
  db: PrismaClient = prisma,
): Promise<Prisma.UserWhereInput | null> {
  if (audienceType === "segment") {
    const segment = audienceConfig.segment;
    if (segment === "all_subscribers") return { ...MARKETING_AUDIENCE_BASE };
    if (segment !== "active" && segment !== "cooling" && segment !== "dead") return null;
    return { AND: [MARKETING_AUDIENCE_BASE, engagementSegmentWhere(segment)] };
  }
  if (audienceType === "filter") return buildFilterWhere(audienceConfig.filter);
  if (audienceType === "email_list") {
    const emails = [...new Set((Array.isArray(audienceConfig.emails) ? audienceConfig.emails : []).map((e) => String(e).toLowerCase().trim()))];
    return emails.length === 0 ? null : { AND: [MARKETING_AUDIENCE_BASE, { email: { in: emails } }] };
  }
  return null;
}

/**
 * The users of an engagement segment as a filter, the same rule as
 * @laneta/core/admin classifyEngagement over their emails of the last 7 days: no
 * emails, or an open or click in the last 3 days, is "active"; else a delivery in the
 * last 3 days is "cooling"; else "dead".
 */
export function engagementSegmentWhere(segment: EngagementSegment, now = Date.now()): Prisma.UserWhereInput {
  const recent = { createdAt: { gte: new Date(now - 7 * DAY_MS) } };
  const threeDaysAgo = new Date(now - 3 * DAY_MS);
  const engaged: Prisma.UserWhereInput = { emailLogs: { some: { ...recent, OR: [{ openedAt: { gte: threeDaysAgo } }, { clickedAt: { gte: threeDaysAgo } }] } } };
  const delivered: Prisma.UserWhereInput = { emailLogs: { some: { ...recent, deliveredAt: { gte: threeDaysAgo } } } };
  const hasEmails: Prisma.UserWhereInput = { emailLogs: { some: recent } };
  if (segment === "active") return { OR: [{ emailLogs: { none: recent } }, engaged] };
  if (segment === "cooling") return { AND: [hasEmails, { NOT: engaged }, delivered] };
  return { AND: [hasEmails, { NOT: engaged }, { NOT: delivered }] };
}

/**
 * A step's audience as a filter: the campaign's audience narrowed by the step's own
 * filter (re-resolved at send time, nobody is locked in). Null when the campaign doesn't
 * exist or the audience is empty.
 */
export async function stepAudienceWhere(campaignId: string, stepFilter: unknown = {}, db: PrismaClient = prisma): Promise<Prisma.UserWhereInput | null> {
  const campaign = await db.campaign.findUnique({ where: { id: campaignId }, select: { audienceType: true, audienceConfig: true } });
  if (!campaign) return null;
  const base = await audienceWhere(campaign.audienceType, asObject(campaign.audienceConfig), db);
  if (!base) return null;
  return Object.keys(asObject(stepFilter)).length === 0 ? base : { AND: [base, buildFilterWhere(stepFilter)] };
}

/** How many users a step would send to (0 when the campaign is missing). */
export async function countStepAudience(campaignId: string, stepFilter: unknown, db: PrismaClient = prisma): Promise<number> {
  const where = await stepAudienceWhere(campaignId, stepFilter, db);
  return where ? db.user.count({ where }) : 0;
}

/** Calls `onPage` with the audience's users, `pageSize` at a time, in id order. `onPage` returning false stops. */
export async function forEachAudiencePage(
  where: Prisma.UserWhereInput,
  onPage: (users: AudienceUser[]) => Promise<boolean | void>,
  { pageSize = 1000, db = prisma }: { pageSize?: number; db?: PrismaClient } = {},
): Promise<void> {
  let cursor: string | undefined;
  for (;;) {
    const users = await db.user.findMany({
      where: cursor ? { AND: [where, { id: { gt: cursor } }] } : where,
      select: AUDIENCE_USER_SELECT,
      orderBy: { id: "asc" },
      take: pageSize,
    });
    if (users.length === 0) return;
    if ((await onPage(users)) === false) return;
    if (users.length < pageSize) return;
    cursor = users[users.length - 1]!.id;
  }
}

/** Every user of an audience at once. For small audiences and tests; sends page through forEachAudiencePage. */
export async function resolveAudience(audienceType: string, audienceConfig: AudienceConfig = {}, db: PrismaClient = prisma): Promise<AudienceUser[]> {
  const where = await audienceWhere(audienceType, audienceConfig, db);
  return where ? db.user.findMany({ where, select: AUDIENCE_USER_SELECT, orderBy: { id: "asc" } }) : [];
}

/** Every user of a step's audience at once (small audiences, tests). Null when the campaign doesn't exist. */
export async function resolveStepAudience(campaignId: string, stepFilter: unknown = {}, db: PrismaClient = prisma): Promise<AudienceUser[] | null> {
  const exists = await db.campaign.findUnique({ where: { id: campaignId }, select: { id: true } });
  if (!exists) return null;
  const where = await stepAudienceWhere(campaignId, stepFilter, db);
  return where ? db.user.findMany({ where, select: AUDIENCE_USER_SELECT, orderBy: { id: "asc" } }) : [];
}

export interface AudiencePreview {
  count: number;
  sample: { email: string; firstName: string | null; userId: string | null }[];
  /** Set (count 0) when the config is invalid; laneta-server answered 200 with it. */
  error?: string;
}

/** Count (COUNT, not a full read) and a sample for the editor's live count; persists nothing. */
export async function previewAudience(audienceType: string, audienceConfig: AudienceConfig, db: PrismaClient = prisma): Promise<AudiencePreview> {
  const error = validateAudienceConfig(audienceType, audienceConfig);
  if (error) return { count: 0, sample: [], error };
  const where = await audienceWhere(audienceType, audienceConfig, db);
  if (!where) return { count: 0, sample: [] };
  const [count, sample] = await Promise.all([
    db.user.count({ where }),
    db.user.findMany({ where, select: { id: true, email: true, firstName: true }, orderBy: { id: "asc" }, take: SAMPLE_SIZE }),
  ]);
  return { count, sample: sample.map((u) => ({ email: u.email, firstName: u.firstName || null, userId: u.id })) };
}

/** A step's audienceFilter (or a filter audience): null when valid, else the first problem. */
export function validateStepFilter(filter: unknown = {}): string | null {
  if (filter == null) return null;
  if (typeof filter !== "object" || Array.isArray(filter)) return "audienceFilter must be an object";
  const f = filter as Record<string, unknown>;
  if (f.language != null && typeof f.language !== "string") return "language must be a string";
  for (const key of ["promotionsEnabled", "alertsEnabled", "hasClickId", "hasOnboardingCompleted"]) {
    if (f[key] != null && typeof f[key] !== "boolean") return `${key} must be a boolean`;
  }
  for (const key of ["lastSignedInBeforeDays", "lastSignedInAfterDays", "createdBeforeDays", "createdAfterDays"]) {
    if (f[key] == null) continue;
    const days = f[key];
    if (typeof days !== "number" || !Number.isFinite(days) || days < 0 || days > MAX_FILTER_DAYS) return `${key} must be a number of days from 0 to ${MAX_FILTER_DAYS}`;
  }
  for (const key of ["signupMethodIn", "roleIn", "existingAccountsHasAny", "existingAccountsHasAll", "completedRewardTaskTypes", "notCompletedRewardTaskTypes"]) {
    if (f[key] != null && (!Array.isArray(f[key]) || (f[key] as unknown[]).some((v) => typeof v !== "string"))) return `${key} must be an array of strings`;
  }
  for (const key of ["network", "referredBy"]) {
    if (f[key] != null && typeof f[key] !== "string") return `${key} must be a string`;
  }
  for (const [key, allowed] of Object.entries(ENUM_KEYS)) {
    const bad = Array.isArray(f[key]) ? (f[key] as unknown[]).filter((v) => !allowed.includes(v as string)) : [];
    if (bad.length > 0) return `${key} has unknown values: ${bad.slice(0, 3).join(", ")} (allowed: ${allowed.join(", ")})`;
  }
  if (f.subscriptionType != null && !(Object.values(SubscriptionType) as string[]).includes(f.subscriptionType as string)) {
    return `subscriptionType must be one of: ${Object.values(SubscriptionType).join(", ")}`;
  }
  return null;
}
