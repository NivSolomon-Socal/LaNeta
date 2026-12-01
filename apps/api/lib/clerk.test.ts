import type { User, UserJSON } from "@clerk/backend";
import { describe, expect, it } from "vitest";
import {
  clerkUserInputFromJSON,
  clerkUserInputFromUser,
  clerkUserUpdateFromJSON,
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
      { id: "em_1", email_address: "other@example.com" },
      { id: "em_2", email_address: "Primary@Example.com" },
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

  it("falls back to the first email when there is no primary", () => {
    expect(clerkUserInputFromJSON(userJSON({ primary_email_address_id: null }))?.email).toBe("other@example.com");
  });

  it("returns null when the user has no email", () => {
    expect(clerkUserInputFromJSON(userJSON({ email_addresses: [] }))).toBeNull();
  });

  it("ignores a non-string referral code", () => {
    expect(clerkUserInputFromJSON(userJSON({ unsafe_metadata: { referralCode: 42 } }))?.referralCode).toBeUndefined();
  });
});

describe("clerkUserUpdateFromJSON", () => {
  it("converts last_sign_in_at to a Date", () => {
    const update = clerkUserUpdateFromJSON(userJSON({ last_sign_in_at: 1_764_590_400_000 }));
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
      emailAddresses: [{ id: "e1", emailAddress: "x@example.com" }],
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
