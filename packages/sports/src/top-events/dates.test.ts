import { describe, expect, it } from "vitest";
import { daysUntilEvent, isWithinDayRange, isWithinNextDays } from "./dates";

const now = new Date(2026, 11, 10, 15, 30); // 10 Dec 2026, local time
const at = (day: number, hour = 12) => new Date(2026, 11, day, hour);

describe("isWithinNextDays", () => {
  it("includes all of today, even hours already past", () => expect(isWithinNextDays(at(10, 0), 1, now)).toBe(true));
  it("excludes yesterday and the day `days` from today", () => {
    expect(isWithinNextDays(at(9, 23), 7, now)).toBe(false);
    expect(isWithinNextDays(at(16, 23), 7, now)).toBe(true);
    expect(isWithinNextDays(at(17, 0), 7, now)).toBe(false);
  });
  it("rejects an unreadable date", () => expect(isWithinNextDays("not a date", 7, now)).toBe(false));
});

describe("daysUntilEvent / isWithinDayRange", () => {
  it("counts calendar days: 0 today, 1 tomorrow", () => {
    expect(daysUntilEvent(at(10, 23), now)).toBe(0);
    expect(daysUntilEvent(at(11, 0), now)).toBe(1);
    expect(daysUntilEvent(at(13), now)).toBe(3);
  });
  it("range is inclusive at both ends", () => {
    expect(isWithinDayRange(at(12), 3, 7, now)).toBe(false);
    expect(isWithinDayRange(at(13), 3, 7, now)).toBe(true);
    expect(isWithinDayRange(at(17), 3, 7, now)).toBe(true);
    expect(isWithinDayRange(at(18), 3, 7, now)).toBe(false);
  });
});
