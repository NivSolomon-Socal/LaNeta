import { z } from "zod";

// Error messages match laneta-server's routes/watchlist.js so the client can show them unchanged.
export const MISSING_FIELDS_ERROR = "Missing required fields";
export const CURRENT_ODDS_ERROR = "currentOdds must be a number greater than 1";
export const TARGET_ODDS_ERROR = "targetOdds must be a number greater than 1";
export const START_TIME_ERROR = "startTime must be a valid date";
export const PATCH_TARGET_ODDS_ERROR = "targetOdds must be a number greater than 1 or null";
/**
 * `new Date()`, except that a date-time with no zone ("2026-12-16 02:00:00",
 * "2026-12-16T02:00:00") is read as UTC: the odds feed sends its UTC times that way.
 */
export function parseZonelessAsUtc(value: string): Date {
  const s = value.trim();
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)$/.exec(s);
  return match ? new Date(`${match[1]}T${match[2]}Z`) : new Date(s);
}

export const ALREADY_STARTED_ERROR = "Event has already started";
export const EVENT_ID_ERROR = "eventId must be a string or a whole number";

/**
 * Longest values stored. The unique index on (user, event, selection) is a btree, and
 * Postgres refuses an entry over about 2.7 KB with an error (a 500): these keep it
 * well below, and give the client a 400 instead.
 */
export const MAX_EVENT_ID_LENGTH = 200;
export const MAX_EVENT_NAME_LENGTH = 500;
export const MAX_SELECTION_NAME_LENGTH = 500;
export const MAX_SPORT_CODE_LENGTH = 50;
export const eventIdTooLong = `eventId must be at most ${MAX_EVENT_ID_LENGTH} characters`;
export const eventNameTooLong = `eventName must be at most ${MAX_EVENT_NAME_LENGTH} characters`;
export const selectionNameTooLong = `selectionName must be at most ${MAX_SELECTION_NAME_LENGTH} characters`;
export const sportCodeTooLong = `sportCode must be at most ${MAX_SPORT_CODE_LENGTH} characters`;

/** Dates Postgres and Prisma store without trouble: from 1970 to the end of year 9999. */
const MIN_START_TIME_MS = 0;
const MAX_START_TIME_MS = Date.UTC(9999, 11, 31, 23, 59, 59, 999);

/** Decimal odds: a payout of 1 or less is not a bet. */
const odds = (message: string) => z.number(message).gt(1, message);

/**
 * Required fields, in laneta-server's sense: present and truthy. The old route
 * rejected any falsy value (missing, null, "", 0) with one "Missing required fields".
 * Text fields must now also be strings (laneta-server passed other types to Prisma,
 * which failed with a 500); eventId may be a number, as before, and is stored as text.
 */
const requiredText = (max: number, tooLong: string) =>
  z
    .string(MISSING_FIELDS_ERROR)
    // Whitespace alone is as good as empty; the value itself is stored untrimmed, so it still matches the feed's names.
    .refine((value) => value.trim().length > 0, MISSING_FIELDS_ERROR)
    .refine((value) => value.length <= max, tooLong);

/**
 * A non-empty string, or a whole number (stored as text, as before). Written by hand
 * rather than as a union so each failure keeps its own message.
 */
const eventId = z.unknown().transform((value, ctx) => {
  const fail = (message: string) => {
    ctx.addIssue({ code: "custom", message });
    return z.NEVER;
  };
  if (typeof value === "string") {
    if (value.trim().length === 0) return fail(MISSING_FIELDS_ERROR);
    if (value.length > MAX_EVENT_ID_LENGTH) return fail(eventIdTooLong);
    return value;
  }
  if (typeof value === "number") {
    if (value === 0) return fail(MISSING_FIELDS_ERROR);
    // A whole number only: 1.5 or 1e21 would not survive being stored as text.
    if (!Number.isSafeInteger(value)) return fail(EVENT_ID_ERROR);
    return String(value);
  }
  return fail(MISSING_FIELDS_ERROR);
});

const addSchema = z.object(
  {
    eventId,
    eventName: requiredText(MAX_EVENT_NAME_LENGTH, eventNameTooLong),
    sportCode: requiredText(MAX_SPORT_CODE_LENGTH, sportCodeTooLong),
    selectionName: requiredText(MAX_SELECTION_NAME_LENGTH, selectionNameTooLong),
    currentOdds: odds(CURRENT_ODDS_ERROR),
    // Optional: missing or null means no target. Any value sent must be valid (0 is rejected, as before).
    targetOdds: odds(TARGET_ODDS_ERROR)
      .nullish()
      .transform((t) => t ?? null),
    // Anything `new Date()` accepts, as before: an ISO string or epoch milliseconds. A date
    // and time with no zone is the odds feed's UTC, so it is read as UTC rather than in the
    // server's time zone.
    startTime: z
      .union([z.string(), z.number()], { error: START_TIME_ERROR })
      .transform((value, ctx) => {
        const date = typeof value === "string" ? parseZonelessAsUtc(value) : new Date(value);
        const time = date.getTime();
        if (Number.isNaN(time) || time < MIN_START_TIME_MS || time > MAX_START_TIME_MS) {
          ctx.addIssue({ code: "custom", message: START_TIME_ERROR });
          return z.NEVER;
        }
        return date;
      }),
  },
  { error: MISSING_FIELDS_ERROR },
);

export type AddWatchlistInput = z.output<typeof addSchema>;

export type Validation<T> = { ok: true; data: T } | { ok: false; error: string };

const REQUIRED = ["eventId", "eventName", "sportCode", "selectionName", "currentOdds", "startTime"] as const;

/**
 * POST /api/watchlist body. Reports one error, in laneta-server's order: missing
 * fields first, then currentOdds, targetOdds and startTime.
 */
export function validateAddToWatchlist(body: unknown): Validation<AddWatchlistInput> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return { ok: false, error: MISSING_FIELDS_ERROR };
  }
  const record = body as Record<string, unknown>;
  if (REQUIRED.some((key) => !record[key])) return { ok: false, error: MISSING_FIELDS_ERROR };

  const result = addSchema.safeParse(record);
  if (result.success) return { ok: true, data: result.data };

  const order = [
    MISSING_FIELDS_ERROR,
    EVENT_ID_ERROR,
    eventIdTooLong,
    eventNameTooLong,
    sportCodeTooLong,
    selectionNameTooLong,
    CURRENT_ODDS_ERROR,
    TARGET_ODDS_ERROR,
    START_TIME_ERROR,
  ];
  const messages = result.error.issues.map((i) => i.message);
  return { ok: false, error: order.find((m) => messages.includes(m)) ?? messages[0] ?? MISSING_FIELDS_ERROR };
}

const patchSchema = z.object(
  { targetOdds: odds(PATCH_TARGET_ODDS_ERROR).nullable() },
  { error: PATCH_TARGET_ODDS_ERROR },
);

/** PATCH body: `{ targetOdds }`, a number greater than 1, or null to clear it. Missing is an error. */
export function validateTargetOdds(body: unknown): Validation<number | null> {
  const result = patchSchema.safeParse(body);
  return result.success ? { ok: true, data: result.data.targetOdds } : { ok: false, error: PATCH_TARGET_ODDS_ERROR };
}
