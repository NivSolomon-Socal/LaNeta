import { describe, expect, it } from "vitest";
import { normalizePhoneNumber } from "./phone";
import { validateOnboarding } from "./validation";

const valid = {
  phoneNumber: "55 1234 5678",
  amountToBet: 500,
  timeToSpendMinutes: 60,
  alerts: true,
};

function details(body: unknown): string[] {
  const r = validateOnboarding(body);
  if (r.ok) throw new Error("expected validation to fail");
  return r.details;
}

describe("normalizePhoneNumber", () => {
  it.each([
    ["55 1234 5678", "+525512345678"],
    ["5512345678", "+525512345678"],
    ["+52 55 1234 5678", "+525512345678"],
    ["+52 1 55 1234 5678", "+525512345678"], // legacy Mexican mobile "1"
    ["+5215512345678", "+525512345678"],
    ["0052 55 1234 5678", "+525512345678"],
    ["(55) 1234-5678", "+525512345678"],
    ["+1 415 555 2671", "+14155552671"], // other countries need the +code
    ["+44 20 7946 0958", "+442079460958"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected);
  });

  it.each(["", "   ", "12345", "abc", "+52 55 1234", "+999 1234567", "55 1234 5678 9999"])(
    "rejects %j",
    (input) => {
      expect(normalizePhoneNumber(input)).toBeNull();
    },
  );
});

describe("validateOnboarding", () => {
  it("accepts a minimal valid body and normalizes the phone", () => {
    const r = validateOnboarding(valid);
    expect(r).toEqual({ ok: true, data: { ...valid, phoneNumber: "+525512345678" } });
  });

  it("accepts every optional field", () => {
    const r = validateOnboarding({
      ...valid,
      timeZone: "America/Monterrey",
      emailPreferences: { sportsAlerts: false, weeklyDigest: true },
      existingAccounts: ["caliente", "bet365"],
    });
    expect(r.ok).toBe(true);
  });

  it("ignores unknown top-level fields (like laneta-server)", () => {
    const r = validateOnboarding({ ...valid, somethingElse: 1 });
    expect(r.ok && "somethingElse" in r.data).toBe(false);
  });

  it("requires every required field, with laneta-server's messages", () => {
    expect(details({})).toEqual([
      "phoneNumber is required",
      "amountToBet is required",
      "timeToSpendMinutes is required",
      "alerts is required",
    ]);
    expect(details(null)).toContain("phoneNumber is required");
  });

  it("treats null like missing", () => {
    expect(details({ ...valid, amountToBet: null })).toEqual(["amountToBet is required"]);
  });

  it.each([
    [{ phoneNumber: "12345" }, "phoneNumber must be a valid phone number"],
    [{ phoneNumber: 5512345678 }, "phoneNumber must be a string"],
    [{ amountToBet: -1 }, "amountToBet must be a non-negative number"],
    [{ amountToBet: "500" }, "amountToBet must be a non-negative number"],
    [{ timeToSpendMinutes: -5 }, "timeToSpendMinutes must be a non-negative number"],
    [{ alerts: "yes" }, "alerts must be a boolean"],
    [{ timeZone: "Mars/Olympus" }, "timeZone must be a valid IANA time zone (e.g. America/Mexico_City)"],
    [{ emailPreferences: "all" }, "emailPreferences must be an object"],
    [{ emailPreferences: { promotions: "no" } }, "emailPreferences.promotions must be a boolean"],
    [{ emailPreferences: { sms: true } }, "emailPreferences.sms is not a valid preference"],
    [{ existingAccounts: "caliente" }, expect.stringMatching(/^existingAccounts must contain valid brand names/)],
    [{ existingAccounts: ["caliente", "fakebook"] }, expect.stringMatching(/^existingAccounts must contain valid brand names/)],
  ])("rejects %j", (patch, message) => {
    expect(details({ ...valid, ...patch })).toEqual([message]);
  });

  it("reports several problems at once", () => {
    expect(details({ ...valid, phoneNumber: "x", alerts: 1 })).toEqual([
      "phoneNumber must be a valid phone number",
      "alerts must be a boolean",
    ]);
  });
});
