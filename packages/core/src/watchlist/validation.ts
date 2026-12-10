import { z } from "zod";

// Error messages match laneta-server's routes/watchlist.js so the client can show them unchanged.
export const MISSING_FIELDS_ERROR = "Missing required fields";
export const CURRENT_ODDS_ERROR = "currentOdds must be a number greater than 1";
export const TARGET_ODDS_ERROR = "targetOdds must be a number greater than 1";
export const START_TIME_ERROR = "startTime must be a valid date";
export const PATCH_TARGET_ODDS_ERROR = "targetOdds must be a number greater than 1 or null";

/** Decimal odds: a payout of 1 or less is not a bet. */
const odds = (message: string) => z.number(message).gt(1, message);

/**
 * Required fields, in laneta-server's sense: present and truthy. The old route
 * rejected any falsy value (missing, null, "", 0) with one "Missing required fields".
 * Text fields must now also be strings (laneta-server passed other types to Prisma,
 * which failed with a 500); eventId may be a number, as before, and is stored as text.
 */
const requiredText = z.string(MISSING_FIELDS_ERROR).min(1, MISSING_FIELDS_ERROR);

const addSchema = z.object(
  {
    eventId: z
      .union([requiredText, z.number(MISSING_FIELDS_ERROR).refine((n) => n !== 0, MISSING_FIELDS_ERROR)], {
        error: MISSING_FIELDS_ERROR,
      })
      .transform(String),
    eventName: requiredText,
    sportCode: requiredText,
    selectionName: requiredText,
    currentOdds: odds(CURRENT_ODDS_ERROR),
    // Optional: missing or null means no target. Any value sent must be valid (0 is rejected, as before).
    targetOdds: odds(TARGET_ODDS_ERROR)
      .nullish()
      .transform((t) => t ?? null),
    // Anything `new Date()` accepts, as before: an ISO string or epoch milliseconds.
    startTime: z
      .union([z.string(), z.number()], { error: START_TIME_ERROR })
      .transform((value, ctx) => {
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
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

  const order = [MISSING_FIELDS_ERROR, CURRENT_ODDS_ERROR, TARGET_ODDS_ERROR, START_TIME_ERROR];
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
