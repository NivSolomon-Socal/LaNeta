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

export function clerkUserUpdateFromJSON(data: UserJSON): ClerkUserUpdate {
  return {
    clerkId: data.id,
    email: primaryEmailFromJSON(data),
    firstName: data.first_name ?? "",
    lastName: data.last_name ?? "",
    imageUrl: data.image_url ?? "",
    lastSignedInAt: data.last_sign_in_at ? new Date(data.last_sign_in_at) : undefined,
  };
}

// ---- Backend SDK user (camelCase), used by the /me fallback ----

export function clerkUserInputFromUser(user: User): ClerkUserInput | null {
  const email = verifiedPrimaryEmail(
    user.primaryEmailAddressId,
    user.emailAddresses.map((e) => ({ id: e.id, address: e.emailAddress, status: e.verification?.status })),
  );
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
