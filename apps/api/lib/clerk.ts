import { createClerkClient, type ClerkClient, type User } from "@clerk/backend";
import { isClerkAPIResponseError } from "@clerk/backend/errors";
import type { ClerkUserInput, ClerkUserUpdate } from "@laneta/core/users";
import type { SignupMethod } from "@laneta/db";

let client: ClerkClient | undefined;

// Lazy so importing this module during `next build` doesn't need CLERK_SECRET_KEY.
export function clerkClient(): ClerkClient {
  client ??= createClerkClient({ secretKey: requireEnv("CLERK_SECRET_KEY") });
  return client;
}

/**
 * Whether a Clerk user still exists: false on Clerk's 404, true on success.
 * Brief Clerk errors are retried (withClerkRetry); other errors are thrown.
 */
export async function clerkUserExists(clerkId: string): Promise<boolean> {
  try {
    await withClerkRetry(() => clerkClient().users.getUser(clerkId));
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

// ---- Backend SDK user (camelCase), used by the webhook and the /me fallback ----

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
 * The user's current data in Clerk, for user.created and user.updated. Webhooks can arrive
 * out of order (a failed delivery is retried for about a day), so an event's own payload may
 * be older than what we already stored; Clerk's current state never is.
 * Null when the user no longer exists in Clerk (its user.deleted event handles it).
 * Brief Clerk errors are retried (withClerkRetry); other errors are thrown.
 */
export async function currentClerkUser(clerkId: string): Promise<User | null> {
  try {
    return await withClerkRetry(() => clerkClient().users.getUser(clerkId));
  } catch (error) {
    if (isClerkAPIResponseError(error) && error.status === 404) return null;
    throw error;
  }
}

const CLERK_RETRY_DELAYS_MS = [200, 1000];

/**
 * The longest Retry-After we wait for. Clerk's 429 says how long to back off; a wait
 * longer than this doesn't fit in a webhook's response time (or a user's /me request),
 * so we give up at once and leave the retry to the caller (Svix, or the client).
 */
const MAX_RETRY_AFTER_MS = 2000;

/**
 * Whether Clerk's error can pass on its own: rate limited (429), a server error (5xx),
 * or no answer at all. The SDK wraps a failed fetch (DNS, connection reset, timeout)
 * in a ClerkAPIResponseError without a status, so a missing status means a network failure.
 */
function isTransientClerkError(error: unknown): boolean {
  if (!isClerkAPIResponseError(error)) return false;
  return error.status === undefined || error.status === 429 || error.status >= 500;
}

/**
 * How long to wait before the next try: the planned delay, or longer if Clerk's
 * Retry-After asks for it. Null when Retry-After is longer than maxRetryAfterMs (give up).
 */
function nextDelayMs(error: unknown, plannedMs: number, maxRetryAfterMs: number): number | null {
  const retryAfterSeconds = isClerkAPIResponseError(error) ? error.retryAfter : undefined;
  if (retryAfterSeconds === undefined) return plannedMs;
  const retryAfterMs = retryAfterSeconds * 1000;
  return retryAfterMs > maxRetryAfterMs ? null : Math.max(plannedMs, retryAfterMs);
}

export interface ClerkRetryOptions {
  /** Wait before each retry; its length is the number of retries. */
  delaysMs?: readonly number[];
  /**
   * Overall time limit, retries and waits included. When it passes, withClerkRetry
   * throws ClerkDeadlineError and starts no new try. The SDK can't cancel a request,
   * so a try already sent may still reach Clerk after the deadline.
   */
  deadlineMs?: number;
  /**
   * With deadlineMs: a retry starts only if at least this long is left after its wait
   * (default 1000). Otherwise the last error is thrown, so a try is never sent just to
   * be cut off at once while it may still reach Clerk.
   */
  minTryMs?: number;
  /** The longest Retry-After to wait for; longer means give up at once. */
  maxRetryAfterMs?: number;
  /** For tests. */
  sleep?: (ms: number) => Promise<void>;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Default minTryMs: the least time worth giving one Clerk try. */
export const MIN_CLERK_TRY_MS = 1000;

/** Thrown by withClerkRetry when Clerk hasn't answered within `deadlineMs`. */
export class ClerkDeadlineError extends Error {
  constructor(deadlineMs: number) {
    super(`Clerk did not answer within ${deadlineMs}ms`);
    this.name = "ClerkDeadlineError";
  }
}

/** `promise`, or ClerkDeadlineError once `giveUpAt` (a Date.now() time) passes. */
function beforeDeadline<T>(promise: Promise<T>, giveUpAt: number, deadlineMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ClerkDeadlineError(deadlineMs)), Math.max(0, giveUpAt - Date.now()));
  });
  return Promise.race([promise, expired]).finally(() => clearTimeout(timer));
}

/**
 * Runs a Clerk API call, retrying it while Clerk answers 429 or 5xx or can't be reached
 * (by default 3 tries over about 1.2s, longer if a 429's Retry-After asks for it, capped
 * at 2s a wait: short enough for a webhook's response time).
 * Any other error is thrown at once; when every try fails, the last error is thrown.
 * A longer outage or rate limit is left to the caller (the webhook answers 500 and Svix retries).
 * With `deadlineMs`, the whole thing also ends by then (ClerkDeadlineError).
 */
export async function withClerkRetry<T>(call: () => Promise<T>, options: ClerkRetryOptions = {}): Promise<T> {
  const {
    delaysMs = CLERK_RETRY_DELAYS_MS,
    maxRetryAfterMs = MAX_RETRY_AFTER_MS,
    deadlineMs,
    minTryMs = MIN_CLERK_TRY_MS,
    sleep: wait = sleep,
  } = options;
  const giveUpAt = deadlineMs === undefined ? Infinity : Date.now() + deadlineMs;
  for (let attempt = 0; ; attempt++) {
    try {
      return await (deadlineMs === undefined ? call() : beforeDeadline(call(), giveUpAt, deadlineMs));
    } catch (error) {
      if (attempt >= delaysMs.length || !isTransientClerkError(error)) throw error;
      const delay = nextDelayMs(error, delaysMs[attempt]!, maxRetryAfterMs);
      if (delay === null || giveUpAt - (Date.now() + delay) < minTryMs) throw error;
      await wait(delay);
    }
  }
}
