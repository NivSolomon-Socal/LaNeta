import { describe, expect, it } from "vitest";
import { normalizePhoneNumber, toPhoneCountry } from "../users/phone";
import { validateOnboarding } from "./validation";
import { DEFAULT_AMOUNT_TO_BET } from "../users/defaults";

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
    ["0052 1 55 1234 5678", "+525512345678"],
    ["(55) 1234-5678", "+525512345678"],
    ["+1 415 555 2671", "+14155552671"],
    ["+44 20 7946 0958", "+442079460958"],
  ])("defaults to Mexico: %s -> %s", (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected);
  });

  // Local formats, read with the country the client picked.
  it.each([
    ["415 555 2671", "US", "+14155552671"],
    ["(613) 555-0123", "CA", "+16135550123"],
    ["612 34 56 78", "ES", "+34612345678"],
    ["321 1234567", "CO", "+573211234567"],
    ["11 15 1234 5678", "AR", "+5491112345678"], // national mobile "15" → international "9"
    ["011 15 1234-5678", "AR", "+5491112345678"],
    ["(11) 91234-5678", "BR", "+5511912345678"],
    ["07400 123456", "GB", "+447400123456"],
  ] as const)("%s in %s -> %s", (input, country, expected) => {
    expect(normalizePhoneNumber(input, country)).toBe(expected);
  });

  it.each([
    ["+44 20 7946 0958", "US"],
    ["0044 20 7946 0958", "US"],
    ["011 44 20 7946 0958", "US"], // the US international prefix
  ] as const)("a country code in the number wins over the picked country: %s (%s)", (input, country) => {
    expect(normalizePhoneNumber(input, country)).toBe("+442079460958");
  });

  it("checks the number against the picked country's numbering plan", () => {
    expect(normalizePhoneNumber("81 1234 5678", "MX")).toBe("+528112345678");
    expect(normalizePhoneNumber("81 1234 5678", "US")).toBeNull(); // 811 isn't a US area code
  });

  it("without a country, a foreign local number is read as Mexican (why clients should send phoneCountry or +)", () => {
    expect(normalizePhoneNumber("415 555 2671")).toBe("+524155552671");
  });

  it.each(["", "   ", "12345", "abc", "+52 55 1234", "+999 1234567", "55 1234 5678 9999"])(
    "rejects %j",
    (input) => {
      expect(normalizePhoneNumber(input)).toBeNull();
    },
  );
});

describe("toPhoneCountry", () => {
  it.each([["us", "US"], [" mx ", "MX"], ["ES", "ES"]])("%j -> %s", (input, expected) => {
    expect(toPhoneCountry(input)).toBe(expected);
  });
  it.each(["", "XX", "USA", "Mexico"])("rejects %j", (input) => {
    expect(toPhoneCountry(input)).toBeNull();
  });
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
      "timeToSpendMinutes is required",
      "alerts is required",
    ]);
  });

  it.each([null, [], "text", 42])("rejects a body that isn't a JSON object: %j", (body) => {
    expect(details(body)).toEqual(["Request body must be a JSON object"]);
  });

  it("treats null like missing", () => {
    expect(details({ ...valid, timeToSpendMinutes: null })).toEqual(["timeToSpendMinutes is required"]);
  });

  describe("amountToBet default", () => {
    it.each([
      ["missing", undefined],
      ["null", null],
    ])("uses DEFAULT_AMOUNT_TO_BET (100) when amountToBet is %s", (_, amountToBet) => {
      const r = validateOnboarding({ ...valid, amountToBet });
      expect(DEFAULT_AMOUNT_TO_BET).toBe(100);
      expect(r.ok && r.data.amountToBet).toBe(DEFAULT_AMOUNT_TO_BET);
    });

    it.each([0, 99.99, 500])("keeps a value that is sent: %j", (amountToBet) => {
      const r = validateOnboarding({ ...valid, amountToBet });
      expect(r.ok && r.data.amountToBet).toBe(amountToBet);
    });
  });

  it.each([
    [{ phoneNumber: "12345" }, "phoneNumber must be a valid phone number"],
    [{ phoneNumber: 5512345678 }, "phoneNumber must be a string"],
    [{ phoneNumber: "" }, "phoneNumber must be a valid phone number"],
    [{ amountToBet: -1 }, "amountToBet must be a non-negative number"],
    [{ amountToBet: "500" }, "amountToBet must be a non-negative number"],
    [{ timeToSpendMinutes: -5 }, "timeToSpendMinutes must be a non-negative number"],
    [{ timeToSpendMinutes: 90.5 }, "timeToSpendMinutes must be a whole number of minutes"],
    [{ timeToSpendMinutes: 1441 }, "timeToSpendMinutes must be at most 1440 (24 hours)"],
    [{ timeToSpendMinutes: 3_000_000_000 }, "timeToSpendMinutes must be at most 1440 (24 hours)"],
    [{ alerts: "yes" }, "alerts must be a boolean"],
    [{ oddsAlerts: "no" }, "oddsAlerts must be a boolean"],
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
      "alerts must be a boolean",
      "phoneNumber must be a valid phone number",
    ]);
  });

  describe("phoneCountry", () => {
    it("reads a local number with the picked country and doesn't return phoneCountry", () => {
      const r = validateOnboarding({ ...valid, phoneNumber: "415 555 2671", phoneCountry: "us" });
      expect(r).toEqual({ ok: true, data: { ...valid, phoneNumber: "+14155552671" } });
    });

    it("is ignored when the number has a country code", () => {
      const r = validateOnboarding({ ...valid, phoneNumber: "+52 55 1234 5678", phoneCountry: "US" });
      expect(r.ok && r.data.phoneNumber).toBe("+525512345678");
    });

    it.each([undefined, null])("defaults to Mexico when %j", (phoneCountry) => {
      const r = validateOnboarding({ ...valid, phoneCountry });
      expect(r.ok && r.data.phoneNumber).toBe("+525512345678");
    });

    it("rejects a number that isn't valid in the picked country", () => {
      expect(details({ ...valid, phoneNumber: "81 1234 5678", phoneCountry: "US" })).toEqual([
        "phoneNumber must be a valid phone number",
      ]);
    });

    it.each(["XX", "USA", "", 52, true])("rejects an invalid country code %j, without a second phone error", (phoneCountry) => {
      expect(details({ ...valid, phoneCountry })).toEqual([
        "phoneCountry must be a valid country code (e.g. MX, US, ES)",
      ]);
    });

    it("still reports phoneNumber is required alongside a bad country", () => {
      const { phoneNumber: _omit, ...rest } = valid;
      expect(details({ ...rest, phoneCountry: "XX" })).toEqual([
        "phoneNumber is required",
        "phoneCountry must be a valid country code (e.g. MX, US, ES)",
      ]);
    });
  });
});
