import type { Analytics } from "./client";
import type { AnalyticsUser } from "./context";
import { identifyUser, type PersonUser } from "./person";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SignedUpUser extends AnalyticsUser, PersonUser {
  referredBy?: string | null;
}

export interface SignupDetails {
  signupMethod: string;
  createdVia: "webhook" | "me_fallback";
  referralCode?: string | null;
  /** True when the Clerk account was linked to an existing row with the same email. */
  linkedExisting?: boolean;
}

/**
 * Records a new account: person properties, the user_signed_up event and, when the
 * landing page forwarded its anonymous PostHog id, the alias that joins the visit to
 * the user. Only a UUID is accepted as `anonymousId`: otherwise anyone could set it
 * to another user's id and permanently merge the two identities.
 */
export function trackSignup(analytics: Analytics, user: SignedUpUser, details: SignupDetails, anonymousId?: unknown): void {
  identifyUser(analytics, { ...user, signupMethod: details.signupMethod });
  analytics.identify(
    user.id,
    {},
    {
      email: user.email,
      signup_method: details.signupMethod,
      signed_up_at: new Date().toISOString(),
      referred_by: user.referredBy ?? null,
      first_click_id: user.clickId ?? null,
      market: "mx",
    },
  );
  analytics.trackUser({ ...user, signupMethod: details.signupMethod }, "user_signed_up", {
    signup_method: details.signupMethod,
    referral_code: details.referralCode ?? null,
    created_via: details.createdVia,
    linked_existing: details.linkedExisting ?? false,
  });
  if (typeof anonymousId === "string" && anonymousId !== user.id && UUID_RE.test(anonymousId)) {
    analytics.alias(user.id, anonymousId);
  }
}
