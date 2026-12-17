import { describe, expect, it } from "vitest";
import {
  CURRENT_ODDS_ERROR,
  EVENT_ID_ERROR,
  MAX_EVENT_ID_LENGTH,
  MAX_EVENT_NAME_LENGTH,
  MAX_SELECTION_NAME_LENGTH,
  MAX_SPORT_CODE_LENGTH,
  eventIdTooLong,
  parseZonelessAsUtc,
  eventNameTooLong,
  selectionNameTooLong,
  sportCodeTooLong,
  MISSING_FIELDS_ERROR,
  PATCH_TARGET_ODDS_ERROR,
  START_TIME_ERROR,
  TARGET_ODDS_ERROR,
  validateAddToWatchlist,
  validateTargetOdds,
} from "./validation";

const valid = {
  eventId: "evt-1",
  eventName: "América vs Chivas",
  sportCode: "FOOT",
  selectionName: "América",
  currentOdds: 2.1,
  startTime: "2026-12-20T02:00:00.000Z",
};

const errorOf = (body: unknown) => {
  const result = validateAddToWatchlist(body);
  return result.ok ? null : result.error;
};

describe("validateAddToWatchlist", () => {
  it("accepts a valid body; targetOdds defaults to null", () => {
    const result = validateAddToWatchlist(valid);
    expect(result).toEqual({
      ok: true,
      data: { ...valid, targetOdds: null, startTime: new Date(valid.startTime) },
    });
  });

  it("stores a numeric eventId as text and accepts epoch-millisecond start times", () => {
    const result = validateAddToWatchlist({ ...valid, eventId: 12345, startTime: 1_800_000_000_000, targetOdds: 3 });
    expect(result.ok && result.data).toMatchObject({
      eventId: "12345",
      targetOdds: 3,
      startTime: new Date(1_800_000_000_000),
    });
  });

  it.each(["eventId", "eventName", "sportCode", "selectionName", "currentOdds", "startTime"])(
    "missing %s → Missing required fields",
    (field) => {
      expect(errorOf({ ...valid, [field]: undefined })).toBe(MISSING_FIELDS_ERROR);
      expect(errorOf({ ...valid, [field]: "" })).toBe(MISSING_FIELDS_ERROR);
      expect(errorOf({ ...valid, [field]: null })).toBe(MISSING_FIELDS_ERROR);
    },
  );

  it("non-object bodies and non-string names → Missing required fields", () => {
    for (const body of [null, "text", 5, [valid]]) expect(errorOf(body)).toBe(MISSING_FIELDS_ERROR);
    expect(errorOf({ ...valid, eventName: 42 })).toBe(MISSING_FIELDS_ERROR);
    expect(errorOf({ ...valid, selectionName: { name: "x" } })).toBe(MISSING_FIELDS_ERROR);
  });

  it("currentOdds must be a number greater than 1", () => {
    expect(errorOf({ ...valid, currentOdds: 1 })).toBe(CURRENT_ODDS_ERROR);
    expect(errorOf({ ...valid, currentOdds: -2 })).toBe(CURRENT_ODDS_ERROR);
    expect(errorOf({ ...valid, currentOdds: "2.5" })).toBe(CURRENT_ODDS_ERROR);
    // 0 is falsy, so laneta-server reported it as missing.
    expect(errorOf({ ...valid, currentOdds: 0 })).toBe(MISSING_FIELDS_ERROR);
  });

  it("targetOdds, when sent, must be a number greater than 1", () => {
    expect(errorOf({ ...valid, targetOdds: 1 })).toBe(TARGET_ODDS_ERROR);
    expect(errorOf({ ...valid, targetOdds: 0 })).toBe(TARGET_ODDS_ERROR);
    expect(errorOf({ ...valid, targetOdds: "3" })).toBe(TARGET_ODDS_ERROR);
    expect(validateAddToWatchlist({ ...valid, targetOdds: null })).toMatchObject({ ok: true, data: { targetOdds: null } });
  });

  it("startTime must be a valid date", () => {
    expect(errorOf({ ...valid, startTime: "not a date" })).toBe(START_TIME_ERROR);
    expect(errorOf({ ...valid, startTime: true })).toBe(START_TIME_ERROR);
  });

  it("a startTime with no zone is the feed's UTC, whatever the server's time zone", () => {
    for (const startTime of ["2026-12-20T02:00:00", "2026-12-20 02:00:00", "2026-12-20T02:00"]) {
      const result = validateAddToWatchlist({ ...valid, startTime });
      expect(result.ok && result.data.startTime.toISOString()).toBe("2026-12-20T02:00:00.000Z");
    }
    // A zone given is kept.
    expect(parseZonelessAsUtc("2026-12-20T02:00:00-06:00").toISOString()).toBe("2026-12-20T08:00:00.000Z");
    expect(parseZonelessAsUtc("2026-12-20T02:00:00.000Z").toISOString()).toBe("2026-12-20T02:00:00.000Z");
  });

  it("rejects whitespace-only text as missing, and stores text untrimmed", () => {
    for (const field of ["eventId", "eventName", "sportCode", "selectionName"]) {
      expect(errorOf({ ...valid, [field]: "   " })).toBe(MISSING_FIELDS_ERROR);
    }
    const result = validateAddToWatchlist({ ...valid, selectionName: " América " });
    expect(result.ok && result.data.selectionName).toBe(" América ");
  });

  it("limits the length of the text fields (they are part of a unique index)", () => {
    const long = (n: number) => "x".repeat(n);
    expect(errorOf({ ...valid, eventId: long(MAX_EVENT_ID_LENGTH + 1) })).toBe(eventIdTooLong);
    expect(errorOf({ ...valid, eventName: long(MAX_EVENT_NAME_LENGTH + 1) })).toBe(eventNameTooLong);
    expect(errorOf({ ...valid, sportCode: long(MAX_SPORT_CODE_LENGTH + 1) })).toBe(sportCodeTooLong);
    expect(errorOf({ ...valid, selectionName: long(MAX_SELECTION_NAME_LENGTH + 1) })).toBe(selectionNameTooLong);
    // Exactly the limit is fine.
    expect(errorOf({ ...valid, selectionName: long(MAX_SELECTION_NAME_LENGTH), eventId: long(MAX_EVENT_ID_LENGTH) })).toBeNull();
  });

  it("a numeric eventId must be a whole number that is stored exactly", () => {
    expect(errorOf({ ...valid, eventId: 1.5 })).toBe(EVENT_ID_ERROR);
    expect(errorOf({ ...valid, eventId: 1e21 })).toBe(EVENT_ID_ERROR);
    expect(errorOf({ ...valid, eventId: Number.MAX_SAFE_INTEGER + 1 })).toBe(EVENT_ID_ERROR);
    expect(errorOf({ ...valid, eventId: true })).toBe(MISSING_FIELDS_ERROR);
    expect(errorOf({ ...valid, eventId: -7 })).toBeNull();
  });

  it("startTime must fall between 1970 and the end of year 9999", () => {
    expect(errorOf({ ...valid, startTime: 8.64e15 })).toBe(START_TIME_ERROR);
    expect(errorOf({ ...valid, startTime: "+275760-09-13T00:00:00.000Z" })).toBe(START_TIME_ERROR);
    expect(errorOf({ ...valid, startTime: -1 })).toBe(START_TIME_ERROR);
    expect(errorOf({ ...valid, startTime: "9999-12-31T23:59:59.999Z" })).toBeNull();
  });

  it("reports errors in laneta-server's order: currentOdds, then targetOdds, then startTime", () => {
    expect(errorOf({ ...valid, currentOdds: 1, targetOdds: 1, startTime: "x" })).toBe(CURRENT_ODDS_ERROR);
    expect(errorOf({ ...valid, targetOdds: 1, startTime: "x" })).toBe(TARGET_ODDS_ERROR);
  });
});

describe("validateTargetOdds", () => {
  it("accepts a number greater than 1, or null to clear", () => {
    expect(validateTargetOdds({ targetOdds: 2.75 })).toEqual({ ok: true, data: 2.75 });
    expect(validateTargetOdds({ targetOdds: null })).toEqual({ ok: true, data: null });
  });

  it.each([[{}], [{ targetOdds: 1 }], [{ targetOdds: "2" }], [null], ["x"]])("rejects %j", (body) => {
    expect(validateTargetOdds(body)).toEqual({ ok: false, error: PATCH_TARGET_ODDS_ERROR });
  });
});
