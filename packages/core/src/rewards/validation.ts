import type { Paging } from "./points";

// Error strings match laneta-server's routes/rewards.js so the player app can show them unchanged.

export type Validated<T> = { ok: true; data: T } | { ok: false; error: string };

export function validateReferralBody(body: unknown): Validated<{ code: string }> {
  const code = (body as { code?: unknown } | null)?.code;
  if (typeof code !== "string" || !code.trim()) return { ok: false, error: "Referral code is required" };
  return { ok: true, data: { code } };
}

export const FEEDBACK_MIN_LENGTH = 10;
export const FEEDBACK_MAX_LENGTH = 2000;

/**
 * text: 10+ characters after trimming, at most 2000 as sent (as before).
 * rating: optional, a whole number 1-5 (laneta-server stored anything).
 */
export function validateFeedback(body: unknown): Validated<{ text: string; rating: number | null }> {
  const { text, rating } = (body ?? {}) as { text?: unknown; rating?: unknown };
  if (typeof text !== "string" || text.trim().length < FEEDBACK_MIN_LENGTH) {
    return { ok: false, error: `Feedback must be at least ${FEEDBACK_MIN_LENGTH} characters` };
  }
  if (text.length > FEEDBACK_MAX_LENGTH) {
    return { ok: false, error: `Feedback must be at most ${FEEDBACK_MAX_LENGTH} characters` };
  }
  if (rating != null && !(Number.isInteger(rating) && (rating as number) >= 1 && (rating as number) <= 5)) {
    return { ok: false, error: "Rating must be a whole number from 1 to 5" };
  }
  return { ok: true, data: { text: text.trim(), rating: (rating as number | null | undefined) ?? null } };
}

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/**
 * page ≥ 1 (default 1), limit 1-50 (default 20). Anything else falls back to
 * the default instead of failing (laneta-server answered 500 for "abc" and
 * returned totalPages Infinity for limit=0).
 */
export function parsePaging(params: URLSearchParams): Paging {
  const int = (value: string | null) => (value !== null && /^\d+$/.test(value) ? Number(value) : NaN);
  const page = int(params.get("page"));
  const limit = int(params.get("limit"));
  return {
    page: page >= 1 ? page : 1,
    limit: limit >= 1 ? Math.min(limit, MAX_PAGE_SIZE) : DEFAULT_PAGE_SIZE,
  };
}
