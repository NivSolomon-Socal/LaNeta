import type { User, UserJSON } from "@clerk/backend";
import { describe, expect, it } from "vitest";
import {
  clerkUserInputFromJSON,
  clerkUserInputFromUser,
  clerkUserUpdateFromUser,
  signupMethodFromProvider,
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
