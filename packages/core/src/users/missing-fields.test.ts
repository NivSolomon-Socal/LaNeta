import { describe, expect, it } from "vitest";
import { isOnboardingComplete, missingOnboardingFields, REQUIRED_ONBOARDING_STEPS } from "./missing-fields";

const prefs = { timeToSpendMinutes: 60, alerts: true };
const complete = { onboardingCompleted: true, phoneNumber: "+525512345678", preferences: prefs };

describe("missingOnboardingFields", () => {
  it("is empty when onboarding is done and every required field has a value", () => {
    expect(missingOnboardingFields(complete)).toEqual([]);
    expect(isOnboardingComplete(complete)).toBe(true);
  });

  it("lists every required step while onboarding isn't completed, even with a phone and preferences", () => {
    const user = { ...complete, onboardingCompleted: false };
    expect(missingOnboardingFields(user)).toEqual([...REQUIRED_ONBOARDING_STEPS]);
    expect(isOnboardingComplete(user)).toBe(false);
  });

  it("reports only the phone for an onboarded user without one (users from before it was required)", () => {
    expect(missingOnboardingFields({ ...complete, phoneNumber: null })).toEqual(["phone"]);
  });

  it("treats a blank phone number as missing", () => {
    expect(missingOnboardingFields({ ...complete, phoneNumber: "  " })).toEqual(["phone"]);
  });

  it("reports time and alerts for an onboarded user without a preferences row", () => {
    expect(missingOnboardingFields({ ...complete, preferences: null })).toEqual(["time", "alerts"]);
  });

  it("lists several missing fields in onboarding order", () => {
    expect(missingOnboardingFields({ ...complete, phoneNumber: null, preferences: null })).toEqual([
      "time",
      "phone",
      "alerts",
    ]);
  });
});
