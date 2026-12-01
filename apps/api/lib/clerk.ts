import { createClerkClient, type ClerkClient, type User, type UserJSON } from "@clerk/backend";
import type { ClerkUserInput, ClerkUserUpdate } from "@laneta/core/users";
import type { SignupMethod } from "@laneta/db";

let client: ClerkClient | undefined;

// Lazy so importing this module during `next build` doesn't need CLERK_SECRET_KEY.
export function clerkClient(): ClerkClient {
  client ??= createClerkClient({ secretKey: requireEnv("CLERK_SECRET_KEY") });
  return client;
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

// ---- Webhook payloads (snake_case JSON) ----

export function primaryEmailFromJSON(data: UserJSON): string | undefined {
  const primary = data.email_addresses.find((e) => e.id === data.primary_email_address_id);
  return (primary ?? data.email_addresses[0])?.email_address;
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
  const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
  const email = (primary ?? user.emailAddresses[0])?.emailAddress;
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
