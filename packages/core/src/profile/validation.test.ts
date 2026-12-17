import { describe, expect, it } from "vitest";
import { validateProfileUpdate, validateTracking } from "./validation";

function profileDetails(body: unknown): string[] {
  const r = validateProfileUpdate(body);
  if (r.ok) throw new Error("expected validation to fail");
  return r.details;
}

function trackingDetails(body: unknown): string[] {
  const r = validateTracking(body);
  if (r.ok) throw new Error("expected validation to fail");
  return r.details;
}

describe("validateProfileUpdate", () => {
  it("accepts a single field", () => {
    expect(validateProfileUpdate({ alerts: false })).toEqual({ ok: true, data: { alerts: false } });
  });

  it("accepts oddsAlerts on its own", () => {
    expect(validateProfileUpdate({ oddsAlerts: false })).toEqual({ ok: true, data: { oddsAlerts: false } });
  });

  it("accepts and normalizes every field", () => {
    const r = validateProfileUpdate({
      firstName: "  Lu ",
      lastName: "",
      phoneNumber: "+52 1 55 1234 5678",
      timeZone: "america/monterrey",
      language: "english",
      existingAccounts: ["caliente", "caliente", "bet365"],
      amountToBet: 99.5,
      timeToSpendMinutes: 1440,
      alerts: true,
      emailPreferences: { promotions: false },
    });
    expect(r).toEqual({
      ok: true,
      data: {
        firstName: "Lu",
        lastName: "",
        phoneNumber: "+525512345678",
        timeZone: "America/Monterrey",
        language: "english",
        existingAccounts: ["caliente", "bet365"],
        amountToBet: 99.5,
        timeToSpendMinutes: 1440,
        alerts: true,
        emailPreferences: { promotions: false },
      },
    });
  });

  it.each([
    {},
    { somethingElse: 1 },
    { emailPreferences: {} },
    { emailPreferences: null },
    { emailPreferences: "all" },
    { emailPreferences: { sms: true } },
    { phoneCountry: "US" },
  ])("rejects an update with nothing to change: %j", (body) => {
    expect(profileDetails(body)).toEqual(["No valid fields to update"]);
  });

  it.each([null, [], "text", 42])("rejects a body that isn't a JSON object: %j", (body) => {
    expect(profileDetails(body)).toEqual(["Request body must be a JSON object"]);
  });

  it.each([
    [{ firstName: "" }, "firstName must be between 1 and 50 characters"],
    [{ firstName: "   " }, "firstName must be between 1 and 50 characters"],
    [{ firstName: "x".repeat(51) }, "firstName must be between 1 and 50 characters"],
    [{ firstName: 7 }, "firstName must be a string"],
    [{ lastName: "x".repeat(51) }, "lastName must be at most 50 characters"],
    [{ lastName: null }, "lastName must be a string"],
    [{ phoneNumber: "12345" }, "phoneNumber must be a valid phone number"],
    [{ phoneNumber: null }, "phoneNumber can't be removed, only changed to another valid number"],
    [{ phoneNumber: "" }, "phoneNumber can't be removed, only changed to another valid number"],
    [{ phoneNumber: "   " }, "phoneNumber can't be removed, only changed to another valid number"],
    [{ phoneNumber: 5512345678 }, "phoneNumber must be a string"],
    [{ phoneNumber: "81 1234 5678", phoneCountry: "US" }, "phoneNumber must be a valid phone number"],
    [{ phoneNumber: "55 1234 5678", phoneCountry: "XX" }, "phoneCountry must be a valid country code (e.g. MX, US, ES)"],
    [{ timeZone: "" }, "timeZone must be a string up to 64 characters"],
    [{ timeZone: 5 }, "timeZone must be a string up to 64 characters"],
    [{ timeZone: null }, "timeZone must be a string up to 64 characters"],
    [{ timeZone: "x".repeat(65) }, "timeZone must be a string up to 64 characters"],
    [{ language: "french" }, "language must be spanish or english"],
    [{ amountToBet: -1 }, "amountToBet must be a non-negative number"],
    [{ amountToBet: null }, "amountToBet must be a non-negative number"],
    [{ timeToSpendMinutes: 90.5 }, "timeToSpendMinutes must be a whole number of minutes"],
    [{ timeToSpendMinutes: 1441 }, "timeToSpendMinutes must be at most 1440 (24 hours)"],
    [{ alerts: "yes" }, "alerts must be a boolean"],
    [{ oddsAlerts: "yes" }, "oddsAlerts must be a boolean"],
    [{ emailPreferences: { weeklyDigest: 1 } }, "weeklyDigest must be a boolean"],
    [{ existingAccounts: ["fakebook"] }, expect.stringMatching(/^existingAccounts must contain valid brand names/)],
  ])("rejects %j", (body, message) => {
    expect(profileDetails(body)).toEqual([message]);
  });

  it("reads a number typed without + with the picked phoneCountry", () => {
    expect(validateProfileUpdate({ phoneNumber: "202 555 0123", phoneCountry: "us" })).toEqual({
      ok: true,
      data: { phoneNumber: "+12025550123" },
    });
  });

  it("lets a country code in the number win over phoneCountry", () => {
    expect(validateProfileUpdate({ phoneNumber: "+52 55 1234 5678", phoneCountry: "US" })).toEqual({
      ok: true,
      data: { phoneNumber: "+525512345678" },
    });
  });

  it("drops a time zone string it doesn't know and saves the rest", () => {
    expect(validateProfileUpdate({ firstName: "Lu", timeZone: "Etc/Unknown" })).toEqual({
      ok: true,
      data: { firstName: "Lu" },
    });
  });

  it("accepts a lone time zone it doesn't know as an update with nothing to save, as laneta-server answered 200", () => {
    expect(validateProfileUpdate({ timeZone: "Etc/Unknown" })).toEqual({ ok: true, data: {} });
  });

  it("still rejects a time zone that isn't a string", () => {
    expect(profileDetails({ timeZone: 5 })).toEqual(["timeZone must be a string up to 64 characters"]);
  });

  it.each([{ phoneCountry: "XX" }, { phoneCountry: 5 }, { phoneCountry: null }])(
    "ignores phoneCountry without a phoneNumber: %j doesn't block the other fields",
    (country) => {
      expect(validateProfileUpdate({ firstName: "Ana", ...country })).toEqual({ ok: true, data: { firstName: "Ana" } });
    },
  );

  it("still checks phoneCountry when a phoneNumber is sent", () => {
    expect(profileDetails({ phoneNumber: "55 1234 5678", phoneCountry: 5 })).toEqual([
      expect.stringMatching(/^phoneCountry must be/),
    ]);
  });

  it("ignores a null or non-object emailPreferences and unknown keys, as laneta-server did", () => {
    expect(validateProfileUpdate({ alerts: false, emailPreferences: null })).toEqual({ ok: true, data: { alerts: false } });
    expect(validateProfileUpdate({ emailPreferences: { promotions: true, oddsAlerts: false } })).toEqual({
      ok: true,
      data: { emailPreferences: { promotions: true } },
    });
  });

  it("reports several problems at once", () => {
    expect(profileDetails({ firstName: "", alerts: 1 })).toEqual([
      "firstName must be between 1 and 50 characters",
      "alerts must be a boolean",
    ]);
  });
});

describe("validateTracking", () => {
  it("accepts and trims the tracking fields", () => {
    expect(validateTracking({ clickId: " abc ", network: "tiktok", area: "mx-north" })).toEqual({
      ok: true,
      data: { clickId: "abc", network: "tiktok", area: "mx-north" },
    });
  });

  it("treats empty strings and null as not sent", () => {
    expect(validateTracking({ clickId: "abc", network: "", area: null })).toEqual({
      ok: true,
      data: { clickId: "abc", network: undefined, area: undefined },
    });
  });

  it.each([{}, { area: "mx" }, { clickId: "", network: "  " }])("needs clickId or network: %j", (body) => {
    expect(trackingDetails(body)).toEqual(["clickId or network required"]);
  });

  it.each([
    [{ clickId: 123 }, "clickId must be a string"],
    [{ network: { $ne: null } }, "network must be a string"],
    [{ clickId: "x".repeat(256) }, "clickId must be at most 255 characters"],
    ["text", "Request body must be a JSON object"],
  ])("rejects %j", (body, message) => {
    expect(trackingDetails(body)).toEqual([message]);
  });
});
