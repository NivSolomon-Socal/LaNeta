import type { Analytics } from "./client";
import { daysSince, fullName, type AnalyticsUser } from "./context";

/** A user with the fields the PostHog person profile shows (all optional but id and email). */
export interface PersonUser extends AnalyticsUser {
  isBanned?: boolean | null;
  timeZone?: string | null;
  clickId?: string | null;
  network?: string | null;
  preferences?: {
    language?: string | null;
    alerts?: boolean | null;
    weeklyDigest?: boolean | null;
    promotions?: boolean | null;
  } | null;
}

/**
 * Refreshes the person profile in PostHog (docs/posthog/event-catalog.md, "Person
 * properties"): `$set` for values that change. Call it after anything that changes
 * them (login, profile, onboarding, alerts), so the profile always shows the current state.
 */
export function identifyUser(analytics: Analytics, user: PersonUser): void {
  const set: Record<string, unknown> = {
    email: user.email,
    name: fullName(user),
    firstName: user.firstName ?? null,
    lastName: user.lastName ?? null,
  };
  if (user.role !== undefined) set.role = user.role;
  if (user.subscription !== undefined) set.subscription = user.subscription?.name ?? "free";
  if (user.onboardingCompleted !== undefined) set.onboarding_completed = user.onboardingCompleted;
  if (user.isBanned !== undefined) set.is_banned = user.isBanned;
  if (user.timeZone !== undefined) set.time_zone = user.timeZone;
  if (user.preferences) {
    const p = user.preferences;
    if (p.language !== undefined) set.language = p.language;
    if (p.alerts !== undefined) set.alerts_enabled = p.alerts;
    if (p.weeklyDigest !== undefined) set.weekly_digest = p.weeklyDigest;
    if (p.promotions !== undefined) set.promotions = p.promotions;
  }
  set.last_seen_at = new Date().toISOString();
  analytics.identify(user.id, set);
}

export interface DeletePersonConfig {
  /** A PostHog personal API key with person:write (POSTHOG_PERSONAL_API_KEY). */
  personalApiKey?: string;
  /** The PostHog project id (POSTHOG_PROJECT_ID). */
  projectId?: string;
  /** The PostHog app host (POSTHOG_APP_HOST), e.g. https://eu.posthog.com: not the ingestion host. */
  appHost?: string;
  fetch?: typeof fetch;
}

export type DeletePersonResult = "deleted" | "not_configured" | "failed";

/**
 * Deletes a person and all their events from PostHog (catalog, "Privacy"): every event
 * carries the user's email, so a deleted account must not leave them behind.
 * Does nothing without POSTHOG_PERSONAL_API_KEY and POSTHOG_PROJECT_ID. Never throws.
 */
export async function deletePostHogPerson(distinctId: string, config: DeletePersonConfig = {}): Promise<DeletePersonResult> {
  const key = (config.personalApiKey ?? process.env.POSTHOG_PERSONAL_API_KEY)?.trim();
  const projectId = (config.projectId ?? process.env.POSTHOG_PROJECT_ID)?.trim();
  if (!key || !projectId) return "not_configured";
  const host = (config.appHost ?? process.env.POSTHOG_APP_HOST?.trim()) || "https://eu.posthog.com";
  const doFetch = config.fetch ?? fetch;
  try {
    const res = await doFetch(`${host.replace(/\/$/, "")}/api/projects/${encodeURIComponent(projectId)}/persons/bulk_delete/`, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body: JSON.stringify({ distinct_ids: [distinctId], delete_events: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return "deleted";
    console.warn(`[analytics] PostHog person delete answered ${res.status}`);
    return "failed";
  } catch (error) {
    console.warn("[analytics] PostHog person delete failed:", (error as Error).message);
    return "failed";
  }
}

/**
 * Records a deleted account. With PostHog person deletion configured, the person and
 * every event (all of which carry their email) are erased, and only a `person_deleted`
 * system event without personal data is kept, so deletions can still be counted.
 * Without it, `user_deleted` is sent under the user like any other event.
 */
export async function forgetUser(
  analytics: Analytics,
  user: AnalyticsUser,
  deletedBy: "user" | "admin",
  config: DeletePersonConfig = {},
): Promise<DeletePersonResult> {
  const days = daysSince(user.createdAt);
  const result = analytics.enabled ? await deletePostHogPerson(user.id, config) : "not_configured";
  if (result === "deleted") {
    analytics.trackSystem("person_deleted", { user_id: user.id, deleted_by: deletedBy, days_since_signup: days });
  } else {
    analytics.trackUser(user, "user_deleted", { deleted_by: deletedBy, days_since_signup: days });
  }
  return result;
}
