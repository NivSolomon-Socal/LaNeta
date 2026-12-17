import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";

// Guard: never let API tests touch a non-test database.
if (!process.env.DATABASE_URL?.includes("test")) {
  throw new Error(`API tests must run against the test database, got: ${process.env.DATABASE_URL}`);
}

export const testDb = createPrismaClient(testDatabaseUrl());

const created: string[] = [];

export function newClerkId(): string {
  const id = `user_test_${randomUUID()}`;
  created.push(id);
  return id;
}

/**
 * A user with a preferences row. By default onboarding is done and every required
 * field has a value, so player routes (withAuth requireComplete) let them through.
 * `onboarded: false` gives a fresh signup; `phoneNumber: null` an onboarded user
 * from before the phone number was required.
 */
export async function createTestUser(
  overrides: {
    role?: "user" | "admin" | "superadmin";
    isBanned?: boolean;
    clerkId?: string;
    onboarded?: boolean;
    phoneNumber?: string | null;
    preferences?: boolean;
  } = {},
) {
  const clerkId = overrides.clerkId ?? newClerkId();
  const onboarded = overrides.onboarded ?? true;
  return testDb.user.create({
    data: {
      clerkId,
      email: `${clerkId}@example.com`,
      role: overrides.role ?? "user",
      isBanned: overrides.isBanned ?? false,
      onboardingCompleted: onboarded,
      onboardingCompletedAt: onboarded ? new Date() : null,
      phoneNumber: overrides.phoneNumber !== undefined ? overrides.phoneNumber : onboarded ? "+525512345678" : null,
      ...(overrides.preferences !== false && { preferences: { create: {} } }),
    },
  });
}

export async function cleanupTestUsers(): Promise<void> {
  await testDb.user.deleteMany({ where: { clerkId: { in: created.splice(0) } } });
}

export const routeCtx = { params: Promise.resolve({}) };
