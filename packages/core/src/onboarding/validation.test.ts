import { describe, expect, it } from "vitest";
import { normalizePhoneNumber } from "../users/phone";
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
  });

  it.each([null, [], "text", 42])("rejects a body that isn't a JSON object: %j", (body) => {
    expect(details(body)).toEqual(["Request body must be a JSON object"]);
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
    [{ timeToSpendMinutes: 90.5 }, "timeToSpendMinutes must be a whole number of minutes"],
    [{ timeToSpendMinutes: 1441 }, "timeToSpendMinutes must be at most 1440 (24 hours)"],
    [{ timeToSpendMinutes: 3_000_000_000 }, "timeToSpendMinutes must be at most 1440 (24 hours)"],
    [{ alerts: "yes" }, "alerts must be a boolean"],
    [{ emailPreferences: "all" }, "emailPreferences must be an object"],
    [{ emailPreferences: { promotions: "no" } }, "emailPreferences.promotions must be a boolean"],
    [{ emailPreferences: { sms: true } }, "emailPreferences.sms is not a valid preference"],
    [{ existingAccounts: "caliente" }, expect.stringMatching(/^existingAccounts must contain valid brand names/)],
    [{ existingAccounts: ["caliente", "fakebook"] }, expect.stringMatching(/^existingAccounts must contain valid brand names/)],
  ])("rejects %j", (patch, message) => {
    expect(details({ ...valid, ...patch })).toEqual([message]);
  });

  it("accepts the boundaries: 0 and 1440 minutes, 0 and decimal amounts", () => {
    for (const patch of [
      { timeToSpendMinutes: 0 },
      { timeToSpendMinutes: 1440 },
      { amountToBet: 0 },
      { amountToBet: 99.99 },
    ]) {
      expect(validateOnboarding({ ...valid, ...patch }).ok).toBe(true);
    }
  });

  it("stores the time zone in its canonical spelling", () => {
    const r = validateOnboarding({ ...valid, timeZone: "america/mexico_city" });
    expect(r.ok && r.data.timeZone).toBe("America/Mexico_City");
  });

  it.each(["", "   ", "Etc/Unknown", "Mars/Olympus", null, 42, { tz: "UTC" }])(
    "drops an unusable time zone instead of failing: %j",
    (timeZone) => {
      const r = validateOnboarding({ ...valid, timeZone });
      expect(r).toEqual({ ok: true, data: { ...valid, phoneNumber: "+525512345678", timeZone: undefined } });
    },
  );

  it("removes repeated brands", () => {
    const r = validateOnboarding({ ...valid, existingAccounts: ["caliente", "bet365", "caliente"] });
    expect(r.ok && r.data.existingAccounts).toEqual(["caliente", "bet365"]);
  });

  it("reports several problems at once", () => {
    expect(details({ ...valid, phoneNumber: "x", alerts: 1 })).toEqual([
      "phoneNumber must be a valid phone number",
      "alerts must be a boolean",
    ]);
  });
});
