import type { SignupMethod } from "@laneta/db";

// Clerk user data, already mapped out of Clerk's payload shape.
// Core stays independent of Clerk's SDK; apps/api does the mapping.
export interface ClerkUserInput {
  clerkId: string;
  email: string;
  firstName: string;
  lastName: string;
  imageUrl: string;
  signupMethod: SignupMethod;
  referralCode?: string;
  lastSignedInAt?: Date;
}

// Fields user.updated syncs. Email is optional: Clerk can send a user with none.
export interface ClerkUserUpdate {
  clerkId: string;
  email?: string;
  firstName: string;
  lastName: string;
  imageUrl: string;
  lastSignedInAt?: Date;
}
