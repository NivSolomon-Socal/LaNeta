import type { User, UserJSON } from "@clerk/backend";
import { ClerkAPIResponseError } from "@clerk/backend/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  clerkClient,
  clerkUserExists,
  clerkUserInputFromJSON,
  clerkUserInputFromUser,
  clerkUserUpdateFromUser,
  signupMethodFromProvider,
  withClerkRetry,
} from "./clerk";

function userJSON(overrides: Partial<UserJSON> = {}): UserJSON {
  return {
    id: "user_1",
    first_name: "Ana",
    last_name: null,
    image_url: "https://img/a.png",
    primary_email_address_id: "em_2",
    email_addresses: [
      { id: "em_1", email_address: "other@example.com", verification: { status: "verified" } },
      { id: "em_2", email_address: "Primary@Example.com", verification: { status: "verified" } },
    ],
    external_accounts: [],
    unsafe_metadata: {},
    last_sign_in_at: null,
    ...overrides,
  } as unknown as UserJSON;
}

describe("signupMethodFromProvider", () => {
  it.each([
    ["oauth_google", "google"],
    ["oauth_facebook", "facebook"],
    ["oauth_apple", "apple"],
    ["google", "google"],
    ["oauth_github", "email"],
    [undefined, "email"],
  ])("%s -> %s", (provider, expected) => {
    expect(signupMethodFromProvider(provider)).toBe(expected);
  });
});

describe("clerkUserInputFromJSON", () => {
  it("uses the primary email, empty strings for missing names, and the OAuth provider", () => {
    const input = clerkUserInputFromJSON(
      userJSON({
        external_accounts: [{ provider: "oauth_google" }] as UserJSON["external_accounts"],
        unsafe_metadata: { referralCode: "REF1" },
      }),
    );
    expect(input).toEqual({
      clerkId: "user_1",
      email: "Primary@Example.com",
      firstName: "Ana",
      lastName: "",
      imageUrl: "https://img/a.png",
      signupMethod: "google",
      referralCode: "REF1",
    });
  });

  it("returns null when there is no primary email, even if another email is verified", () => {
    expect(clerkUserInputFromJSON(userJSON({ primary_email_address_id: null }))).toBeNull();
  });

  it.each(["unverified", "expired", undefined])("returns null when the primary email is %s", (status) => {
    const emails = [{ id: "em_2", email_address: "p@example.com", verification: status ? { status } : null }];
    expect(clerkUserInputFromJSON(userJSON({ email_addresses: emails } as Partial<UserJSON>))).toBeNull();
  });

  it("returns null when the user has no email", () => {
    expect(clerkUserInputFromJSON(userJSON({ email_addresses: [] }))).toBeNull();
  });

  it("ignores a non-string referral code", () => {
    expect(clerkUserInputFromJSON(userJSON({ unsafe_metadata: { referralCode: 42 } }))?.referralCode).toBeUndefined();
  });
});

function sdkUser(overrides: Record<string, unknown> = {}): User {
  return {
    id: "user_1",
    firstName: "Ana",
    lastName: null,
    imageUrl: "https://img/a.png",
    primaryEmailAddressId: "em_2",
    emailAddresses: [
      { id: "em_1", emailAddress: "other@example.com", verification: { status: "verified" } },
      { id: "em_2", emailAddress: "Primary@Example.com", verification: { status: "verified" } },
    ],
    externalAccounts: [],
    unsafeMetadata: {},
    lastSignInAt: null,
    ...overrides,
  } as unknown as User;
}

describe("clerkUserUpdateFromUser", () => {
  it("maps the backend SDK user, with empty strings for missing names", () => {
    expect(clerkUserUpdateFromUser(sdkUser())).toEqual({
      clerkId: "user_1",
      email: "Primary@Example.com",
      firstName: "Ana",
      lastName: "",
      imageUrl: "https://img/a.png",
      lastSignedInAt: undefined,
    });
  });

  it("leaves the email out when the primary is not verified, so the stored one is kept", () => {
    const emails = [{ id: "em_2", emailAddress: "new@example.com", verification: { status: "unverified" } }];
    expect(clerkUserUpdateFromUser(sdkUser({ emailAddresses: emails })).email).toBeUndefined();
  });

  it("converts lastSignInAt to a Date", () => {
    const update = clerkUserUpdateFromUser(sdkUser({ lastSignInAt: 1_764_590_400_000 }));
    expect(update.lastSignedInAt?.toISOString()).toBe(new Date(1_764_590_400_000).toISOString());
  });
});

describe("clerkUserInputFromUser", () => {
  it("maps the backend SDK user", () => {
    const user = {
      id: "user_9",
      firstName: null,
      lastName: "Ruiz",
      imageUrl: "",
      primaryEmailAddressId: "e1",
      emailAddresses: [{ id: "e1", emailAddress: "x@example.com", verification: { status: "verified" } }],
      externalAccounts: [{ provider: "oauth_apple" }],
      unsafeMetadata: {},
    } as unknown as User;

    expect(clerkUserInputFromUser(user)).toEqual({
      clerkId: "user_9",
      email: "x@example.com",
      firstName: "",
      lastName: "Ruiz",
      imageUrl: "",
      signupMethod: "apple",
      referralCode: undefined,
    });
  });
});

describe("withClerkRetry", () => {
  const clerkError = (status: number | undefined, retryAfter?: number) =>
    new ClerkAPIResponseError(`HTTP ${status}`, { data: [], status: status as number, retryAfter });
  // What the SDK throws when fetch itself fails (DNS, connection reset): a Clerk error without a status.
  const networkError = () =>
    new ClerkAPIResponseError("fetch failed", { data: [{ code: "unexpected_error", message: "fetch failed" }] } as never);

  /** Records each wait instead of sleeping. */
  function recorder(options: { delaysMs?: number[]; maxRetryAfterMs?: number } = {}) {
    const waits: number[] = [];
    return { waits, options: { delaysMs: [200, 1000], ...options, sleep: async (ms: number) => void waits.push(ms) } };
  }

  /** A call that throws the given errors in order, then returns "ok". */
  function failing(...errors: unknown[]) {
    return vi.fn(async () => {
      const error = errors.shift();
      if (error) throw error;
      return "ok";
    });
  }

  it.each([
    ["a 429", clerkError(429)],
    ["a 500", clerkError(500)],
    ["a 503", clerkError(503)],
    ["a network failure (no status)", networkError()],
  ])("retries %s and returns the next success", async (_, error) => {
    const { waits, options } = recorder();
    const call = failing(error);
    await expect(withClerkRetry(call, options)).resolves.toBe("ok");
    expect(call).toHaveBeenCalledTimes(2);
    expect(waits).toEqual([200]);
  });

  it("gives up after 3 tries and throws the last error", async () => {
    const { waits, options } = recorder();
    const last = clerkError(502);
    const call = failing(clerkError(503), networkError(), last, clerkError(503));
    await expect(withClerkRetry(call, options)).rejects.toBe(last);
    expect(call).toHaveBeenCalledTimes(3);
    expect(waits).toEqual([200, 1000]);
  });

  it("waits as long as a 429's Retry-After asks when that is longer than the planned delay", async () => {
    const { waits, options } = recorder();
    const call = failing(clerkError(429, 1), clerkError(429, 2));
    await expect(withClerkRetry(call, options)).resolves.toBe("ok");
    expect(waits).toEqual([1000, 2000]);
  });

  it("keeps the planned delay when Retry-After is shorter", async () => {
    const { waits, options } = recorder({ delaysMs: [1500] });
    await expect(withClerkRetry(failing(clerkError(429, 1)), options)).resolves.toBe("ok");
    expect(waits).toEqual([1500]);
  });

  it("gives up at once when Retry-After is longer than the most it may wait", async () => {
    const { waits, options } = recorder();
    const error = clerkError(429, 3);
    const call = failing(error);
    await expect(withClerkRetry(call, options)).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it.each([
    ["a 404", clerkError(404)],
    ["a 400", clerkError(400)],
    ["a non-Clerk error (a bug in our code)", new TypeError("x is not a function")],
  ])("does not retry %s", async (_, error) => {
    const { waits, options } = recorder();
    const call = failing(error);
    await expect(withClerkRetry(call, options)).rejects.toBe(error);
    expect(call).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });
});

describe("withClerkRetry with the real Clerk SDK", () => {
  // Stubs fetch, so the SDK's own error handling (status, Retry-After header, network failures) is exercised.
  const clerkUser = {
    object: "user",
    id: "user_1",
    first_name: "Ana",
    last_name: null,
    image_url: "",
    primary_email_address_id: "em_1",
    email_addresses: [
      { object: "email_address", id: "em_1", email_address: "a@example.com", verification: { status: "verified" }, linked_to: [] },
    ],
    external_accounts: [],
    phone_numbers: [],
    web3_wallets: [],
    saml_accounts: [],
    enterprise_accounts: [],
    unsafe_metadata: {},
    public_metadata: {},
    private_metadata: {},
    last_sign_in_at: null,
  };
  const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

  beforeEach(() => {
    process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  });
  afterEach(() => vi.unstubAllGlobals());

  function stubFetch(...answers: (() => Response)[]) {
    const fetch = vi.fn(async () => answers.shift()!());
    vi.stubGlobal("fetch", fetch);
    return fetch;
  }
  const noWait = { sleep: async () => {} };

  it("reads a 429's Retry-After header and waits that long", async () => {
    stubFetch(() => json(429, { errors: [] }, { "Retry-After": "1" }), () => json(200, clerkUser));
    const waits: number[] = [];
    const user = await withClerkRetry(() => clerkClient().users.getUser("user_1"), { sleep: async (ms) => void waits.push(ms) });
    expect(user.id).toBe("user_1");
    expect(waits).toEqual([1000]);
  });

  it("retries when fetch itself fails", async () => {
    const fetch = stubFetch(() => {
      throw new TypeError("fetch failed");
    }, () => json(200, clerkUser));
    await expect(withClerkRetry(() => clerkClient().users.getUser("user_1"), noWait)).resolves.toMatchObject({ id: "user_1" });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("clerkUserExists retries a 429, then answers from Clerk", async () => {
    const fetch = stubFetch(() => json(429, { errors: [] }), () => json(200, clerkUser));
    await expect(clerkUserExists("user_1")).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("clerkUserExists answers false on 404 without retrying", async () => {
    const fetch = stubFetch(() => json(404, { errors: [{ code: "resource_not_found", message: "not found" }] }));
    await expect(clerkUserExists("user_1")).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
