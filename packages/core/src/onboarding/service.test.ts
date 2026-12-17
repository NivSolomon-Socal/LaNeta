import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createUserFromClerk } from "../users/service";
import { completeOnboarding } from "./service";
import { DEFAULT_AMOUNT_TO_BET } from "../users/defaults";
import { validateOnboarding, type OnboardingInput } from "./validation";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk(
    { clerkId, email: `${clerkId}@example.com`, firstName: "", lastName: "", imageUrl: "", signupMethod: "email" },
    db,
  );
  return user;
}

const input: OnboardingInput = {
  phoneNumber: "+525512345678",
  amountToBet: 750,
  timeToSpendMinutes: 120,
  alerts: false,
};

afterEach(async () => {
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(() => db.$disconnect());

describe("completeOnboarding", () => {
  it("stores the default amount to bet (100) when the request has none", async () => {
    const user = await newUser();
    const { amountToBet: _omitted, ...withoutAmount } = input;
    const validated = validateOnboarding(withoutAmount);
    if (!validated.ok) throw new Error(validated.details.join("; "));

    const result = await completeOnboarding(user.id, validated.data, db);
    expect(result.status === "completed" && result.user.preferences?.amountToBet).toBe(DEFAULT_AMOUNT_TO_BET);
  });

  it("saves answers, phone and time zone, and marks onboarding complete", async () => {
    const user = await newUser();
    const result = await completeOnboarding(
      user.id,
      {
        ...input,
        timeZone: "America/Tijuana",
        existingAccounts: ["caliente", "codere"],
        emailPreferences: { weeklyDigest: true, promotions: false },
      },
      db,
    );

    expect(result.status).toBe("completed");
    if (result.status !== "completed") return;
    expect(result.user).toMatchObject({ onboardingCompleted: true, phoneNumber: "+525512345678", timeZone: "America/Tijuana" });
    expect(result.user.preferences).toMatchObject({
      amountToBet: 750,
      timeToSpendMinutes: 120,
      alerts: false,
      existingAccounts: ["caliente", "codere"],
      oddsAlerts: true, // not sent → unchanged default
      sportsAlerts: true, // not sent → unchanged default
      weeklyDigest: true,
      promotions: false,
    });

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row.onboardingCompletedAt).toBeInstanceOf(Date);
  });

  it("saves oddsAlerts separately from alerts (the email flag)", async () => {
    const [oddsOff, emailOff] = [await newUser(), await newUser()];
    const a = await completeOnboarding(oddsOff.id, { ...input, alerts: true, oddsAlerts: false }, db);
    const b = await completeOnboarding(emailOff.id, { ...input, alerts: false, oddsAlerts: true }, db);
    expect(a.status === "completed" && a.user.preferences).toMatchObject({ alerts: true, oddsAlerts: false });
    expect(b.status === "completed" && b.user.preferences).toMatchObject({ alerts: false, oddsAlerts: true });
  });

  it("keeps the default time zone when none is sent", async () => {
    const user = await newUser();
    const result = await completeOnboarding(user.id, input, db);
    expect(result.status === "completed" && result.user.timeZone).toBe("America/Mexico_City");
  });

  it("returns already_completed and changes nothing on a second submission", async () => {
    const user = await newUser();
    await completeOnboarding(user.id, input, db);

    const second = await completeOnboarding(user.id, { ...input, phoneNumber: "+14155552671", amountToBet: 1 }, db);
    expect(second).toEqual({ status: "already_completed" });

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row.phoneNumber).toBe("+525512345678");
    expect(row.preferences?.amountToBet).toBe(750);
  });

  it("lets exactly one of several simultaneous submissions win", async () => {
    const user = await newUser();
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) => completeOnboarding(user.id, { ...input, amountToBet: i }, db)),
    );

    expect(results.filter((r) => r.status === "completed")).toHaveLength(1);
    expect(results.filter((r) => r.status === "already_completed")).toHaveLength(4);
  });

  it("creates the preferences row if the user has none", async () => {
    const user = await newUser();
    await db.userPreferences.delete({ where: { userId: user.id } });

    const result = await completeOnboarding(user.id, input, db);
    expect(result.status === "completed" && result.user.preferences?.amountToBet).toBe(750);
  });

  it("allows the same phone number on two accounts (not unique until SMS verification)", async () => {
    const [a, b] = [await newUser(), await newUser()];
    expect((await completeOnboarding(a.id, input, db)).status).toBe("completed");
    expect((await completeOnboarding(b.id, input, db)).status).toBe("completed");
  });

  it("returns not_found for an unknown user id", async () => {
    expect(await completeOnboarding(randomUUID(), input, db)).toEqual({ status: "not_found" });
  });

  it("never completes onboarding for a deleted user: returns not_found and changes nothing", async () => {
    const user = await newUser();
    await db.user.update({ where: { id: user.id }, data: { status: "DELETED", deletedAt: new Date() } });

    expect(await completeOnboarding(user.id, input, db)).toEqual({ status: "not_found" });

    const row = await db.user.findUniqueOrThrow({ where: { id: user.id }, include: { preferences: true } });
    expect(row).toMatchObject({ onboardingCompleted: false, onboardingCompletedAt: null, phoneNumber: null });
    expect(row.preferences?.amountToBet).not.toBe(750);
  });
});
