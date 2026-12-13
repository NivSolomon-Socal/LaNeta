/**
 * Day arithmetic for top events (laneta-server isWithinNextDays.js). Days start at
 * local midnight of the machine running the code, as before; `now` is injected for tests.
 */
const startOfDay = (d: Date) => {
  const copy = new Date(d);
  copy.setHours(0, 0, 0, 0);
  return copy;
};

/** True when the date is between today 00:00 (inclusive) and `days` days later (exclusive). */
export function isWithinNextDays(date: string | Date, days: number, now: Date = new Date()): boolean {
  const start = startOfDay(now);
  const end = new Date(start);
  end.setDate(start.getDate() + days);
  const when = new Date(date);
  return when >= start && when < end;
}

/** Whole days from today to the event's day (0 = today). */
export function daysUntilEvent(date: string | Date, now: Date = new Date()): number {
  return Math.floor((startOfDay(new Date(date)).getTime() - startOfDay(now).getTime()) / 86_400_000);
}

export function isWithinDayRange(date: string | Date, minDays: number, maxDays: number, now: Date = new Date()): boolean {
  const days = daysUntilEvent(date, now);
  return days >= minDays && days <= maxDays;
}
