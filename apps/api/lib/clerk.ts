import { createClerkClient, type ClerkClient, type User, type UserJSON } from "@clerk/backend";
import { isClerkAPIResponseError } from "@clerk/backend/errors";
import type { ClerkUserInput, ClerkUserUpdate } from "@laneta/core/users";
import type { SignupMethod } from "@laneta/db";

let client: ClerkClient | undefined;

// Lazy so importing this module during `next build` doesn't need CLERK_SECRET_KEY.
export function clerkClient(): ClerkClient {
  client ??= createClerkClient({ secretKey: requireEnv("CLERK_SECRET_KEY") });
  return client;
}

/** Whether a Clerk user still exists: false on Clerk's 404, true on success. Other errors are thrown. */
export async function clerkUserExists(clerkId: string): Promise<boolean> {
  try {
    await clerkClient().users.getUser(clerkId);
    return true;
  } catch (error) {
    if (isClerkAPIResponseError(error) && error.status === 404) return false;
    throw error;
  }
}

/**
 * Origins allowed to use our session tokens (the token's `azp` claim), from
 * CLERK_AUTHORIZED_PARTIES, comma-separated, e.g. "https://app.laneta.mx,https://admin.laneta.mx".
 * Empty means not checked (local development); set it in every deployed environment.
 */
export function authorizedParties(): string[] | undefined {
  const parties = (process.env.CLERK_AUTHORIZED_PARTIES ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  return parties.length > 0 ? parties : undefined;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const PROVIDER_TO_SIGNUP: Record<string, SignupMethod> = {
  google: "google",
  facebook: "facebook",
  apple: "apple",
};

// Clerk providers look like "oauth_google"; anything unknown counts as email.
export function signupMethodFromProvider(provider: string | undefined): SignupMethod {
  return PROVIDER_TO_SIGNUP[provider?.replace(/^oauth_/, "") ?? ""] ?? "email";
}

function stringOrUndefined(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/**
 * Only the primary email, and only if Clerk marks it verified. No fallback to
 * another address: if email verification were ever turned off in Clerk by mistake,
 * an unverified address could otherwise claim an existing user's row by email.
 */
function verifiedPrimaryEmail(
  primaryId: string | null | undefined,
  emails: { id: string; address: string; status: string | undefined }[],
): string | undefined {
  const primary = emails.find((e) => e.id === primaryId);
  return primary?.status === "verified" ? primary.address : undefined;
}

// ---- Webhook payloads (snake_case JSON) ----

function primaryEmailFromJSON(data: UserJSON): string | undefined {
  return verifiedPrimaryEmail(
    data.primary_email_address_id,
    data.email_addresses.map((e) => ({ id: e.id, address: e.email_address, status: e.verification?.status })),
  );
}

export function clerkUserInputFromJSON(data: UserJSON): ClerkUserInput | null {
  const email = primaryEmailFromJSON(data);
  if (!email) return null;
  return {
    clerkId: data.id,
    email,
    firstName: data.first_name ?? "",
    lastName: data.last_name ?? "",
    imageUrl: data.image_url ?? "",
    signupMethod: signupMethodFromProvider(data.external_accounts[0]?.provider),
    referralCode: stringOrUndefined(data.unsafe_metadata?.referralCode),
  };
}

// ---- Backend SDK user (camelCase), used by the /me fallback and user.updated ----

function primaryEmailFromUser(user: User): string | undefined {
  return verifiedPrimaryEmail(
    user.primaryEmailAddressId,
    user.emailAddresses.map((e) => ({ id: e.id, address: e.emailAddress, status: e.verification?.status })),
  );
}

export function clerkUserInputFromUser(user: User): ClerkUserInput | null {
  const email = primaryEmailFromUser(user);
  if (!email) return null;
  return {
    clerkId: user.id,
    email,
    firstName: user.firstName ?? "",
    lastName: user.lastName ?? "",
    imageUrl: user.imageUrl ?? "",
    signupMethod: signupMethodFromProvider(user.externalAccounts[0]?.provider),
    referralCode: stringOrUndefined(user.unsafeMetadata?.referralCode),
  };
}

/** The fields user.updated syncs. An unverified primary email is left out, so the stored one is kept. */
export function clerkUserUpdateFromUser(user: User): ClerkUserUpdate {
  return {
    clerkId: user.id,
    email: primaryEmailFromUser(user),
    firstName: user.firstName ?? "",
    lastName: user.lastName ?? "",
    imageUrl: user.imageUrl ?? "",
    lastSignedInAt: user.lastSignInAt ? new Date(user.lastSignInAt) : undefined,
  };
}

/**
 * The user's current data in Clerk, for user.updated. Webhooks can arrive out of order
 * (a failed delivery is retried for about a day), so an event's own payload may be older
 * than what we already stored; Clerk's current state never is.
 * Null when the user no longer exists in Clerk (its user.deleted event handles it).
 * Other errors (Clerk unreachable) are thrown.
 */
export async function currentClerkUserUpdate(clerkId: string): Promise<ClerkUserUpdate | null> {
  try {
    return clerkUserUpdateFromUser(await withClerkRetry(() => clerkClient().users.getUser(clerkId)));
  } catch (error) {
    if (isClerkAPIResponseError(error) && error.status === 404) return null;
    throw error;
  }
}

const CLERK_RETRY_DELAYS_MS = [200, 1000];

/** Whether Clerk answered with an error that can pass on its own: rate limited (429) or a server error (5xx). */
function isTransientClerkError(error: unknown): boolean {
  return isClerkAPIResponseError(error) && (error.status === 429 || error.status >= 500);
}

/**
 * Runs a Clerk API call, retrying it after each delay while Clerk answers 429 or 5xx
 * (by default 3 tries over about 1.2s, short enough for a webhook's response time).
 * Any other error is thrown at once; when every try fails, the last error is thrown.
 * A longer outage is left to the caller (the webhook answers 500 and Svix retries).
 */
export async function withClerkRetry<T>(call: () => Promise<T>, delaysMs: readonly number[] = CLERK_RETRY_DELAYS_MS): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (error) {
      if (attempt >= delaysMs.length || !isTransientClerkError(error)) throw error;
      await new Promise((resolve) => setTimeout(resolve, delaysMs[attempt]));
    }
  }
}
