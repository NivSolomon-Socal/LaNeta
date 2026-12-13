import type { Analytics } from "./client";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SignedUpUser {
  id: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
}

/**
 * Records a new account: person properties, the user_signed_up event and, when the
 * landing page forwarded its anonymous PostHog id, the alias that joins the visit to
 * the user. Only a UUID is accepted as `anonymousId`: otherwise anyone could set it
 * to another user's id and permanently merge the two identities.
 */
export function trackSignup(
  analytics: Analytics,
  user: SignedUpUser,
  signupMethod: string,
  anonymousId?: unknown,
): void {
  analytics.identify(
    user.id,
    { email: user.email, firstName: user.firstName ?? null, lastName: user.lastName ?? null, signupMethod },
    { createdAt: new Date().toISOString() },
  );
  analytics.track(user.id, "user_signed_up", { signup_method: signupMethod });
  if (typeof anonymousId === "string" && anonymousId !== user.id && UUID_RE.test(anonymousId)) {
    analytics.alias(user.id, anonymousId);
  }
}
