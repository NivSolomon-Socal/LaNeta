/**
 * Who an event is about. Every server event carries these as its common properties
 * (docs/posthog/event-catalog.md, "Common properties"), so any event can be filtered
 * by `user_email` in PostHog and names one specific person.
 *
 * Structural on purpose: the API's AuthUser, a Prisma User row, or a hand-built object
 * from a job all fit.
 */
export interface AnalyticsUser {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role?: string | null;
  createdAt?: Date | string | null;
  onboardingCompleted?: boolean | null;
  signupMethod?: string | null;
  subscription?: { name: string } | null;
}

/** The person an admin action was done to: at least its id and email. */
export interface AnalyticsTarget {
  id: string;
  email?: string | null;
}

export type AnalyticsSource = "api" | "worker" | "bot";

export interface UserContextProperties {
  user_id: string;
  user_email: string;
  user_full_name: string | null;
  user_role: string | null;
  user_subscription: string | null;
  user_signup_method: string | null;
  days_since_signup: number | null;
  onboarding_completed: boolean | null;
  market: string;
  platform: "server";
  /** Which app sent the event ("api", "worker", "bot"). Not `source`: events use that name for their own meaning. */
  server_app: AnalyticsSource;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The market every event belongs to (one market today; packages/markets will own this). */
export const DEFAULT_MARKET = "mx";

export function fullName(user: Pick<AnalyticsUser, "firstName" | "lastName">): string | null {
  const name = [user.firstName, user.lastName].map((part) => part?.trim()).filter(Boolean).join(" ");
  return name || null;
}

export function daysSince(date: Date | string | null | undefined, now: Date = new Date()): number | null {
  if (!date) return null;
  const time = new Date(date).getTime();
  if (Number.isNaN(time)) return null;
  return Math.max(0, Math.floor((now.getTime() - time) / DAY_MS));
}

/** The common properties for an event about `user`. */
export function userContext(user: AnalyticsUser, source: AnalyticsSource, now: Date = new Date()): UserContextProperties {
  return {
    user_id: user.id,
    user_email: user.email,
    user_full_name: fullName(user),
    user_role: user.role ?? null,
    user_subscription: user.subscription === undefined ? null : (user.subscription?.name ?? "free"),
    user_signup_method: user.signupMethod ?? null,
    days_since_signup: daysSince(user.createdAt, now),
    onboarding_completed: user.onboardingCompleted ?? null,
    market: DEFAULT_MARKET,
    platform: "server",
    server_app: source,
  };
}

/** distinct_id for admin actions made with the internal API key (no person behind them). */
export const INTERNAL_ACTOR_ID = "internal-api-key";

/** The common properties when the actor is the internal API key, not a person. */
export function internalContext(source: AnalyticsSource): Omit<UserContextProperties, "user_email"> & { user_email: null } {
  return {
    user_id: INTERNAL_ACTOR_ID,
    user_email: null,
    user_full_name: null,
    user_role: "internal",
    user_subscription: null,
    user_signup_method: null,
    days_since_signup: null,
    onboarding_completed: null,
    market: DEFAULT_MARKET,
    platform: "server",
    server_app: source,
  };
}

/** At most this many characters of user text (comments, feedback) go into an event. */
export const MAX_TEXT_LENGTH = 500;
/** Length of the excerpts that name a comment on events about it. */
export const EXCERPT_LENGTH = 100;

export function capText(text: string | null | undefined, max = MAX_TEXT_LENGTH): string {
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export const excerpt = (text: string | null | undefined): string => capText(text, EXCERPT_LENGTH);
