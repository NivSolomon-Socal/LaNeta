import type { SocialPlatform } from "@laneta/db";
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

export const SOCIAL_PLATFORMS = ["twitter", "instagram", "tiktok", "facebook", "youtube"] as const satisfies readonly SocialPlatform[];
export const USERNAME_MAX_LENGTH = 100;

/** platform: one of SOCIAL_PLATFORMS. username: required, trimmed, at most 100 characters (new limit). */
export function validateSocialFollow(body: unknown): Validated<{ platform: SocialPlatform; username: string }> {
  const { platform, username } = (body ?? {}) as { platform?: unknown; username?: unknown };
  if (!(SOCIAL_PLATFORMS as readonly unknown[]).includes(platform)) return { ok: false, error: "Invalid platform" };
  if (typeof username !== "string" || !username.trim()) return { ok: false, error: "Username is required" };
  if (username.trim().length > USERNAME_MAX_LENGTH) {
    return { ok: false, error: `Username must be at most ${USERNAME_MAX_LENGTH} characters` };
  }
  return { ok: true, data: { platform: platform as SocialPlatform, username: username.trim() } };
}

/**
 * username: optional; missing or null is stored as "". Changed: anything other
 * than a string is a 400 (laneta-server answered 500), and at most 100 characters.
 */
export function validateTelegramJoin(body: unknown): Validated<{ username: string }> {
  const username = (body as { username?: unknown } | null)?.username;
  if (username == null) return { ok: true, data: { username: "" } };
  if (typeof username !== "string") return { ok: false, error: "Username must be a string" };
  if (username.trim().length > USERNAME_MAX_LENGTH) {
    return { ok: false, error: `Username must be at most ${USERNAME_MAX_LENGTH} characters` };
  }
  return { ok: true, data: { username: username.trim() } };
}

export const POST_SUBMISSION_FIELDS = ["instagramUrl", "facebookUrl", "tiktokUrl", "twitterUrl", "youtubeUrl"] as const;
export type PostSubmissionUrls = Partial<Record<(typeof POST_SUBMISSION_FIELDS)[number], string>>;
export const URL_MAX_LENGTH = 2048;

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Each field is optional; a missing, null or "" field is skipped. Any other
 * value must be an http(s) URL (trimmed), at most 2048 characters (new limit).
 * At least one URL is required. Fields are checked in POST_SUBMISSION_FIELDS
 * order and the first bad one is reported, as in laneta-server.
 */
export function validatePostSubmission(body: unknown): Validated<PostSubmissionUrls> {
  const source = (body && typeof body === "object" ? body : {}) as Record<string, unknown>;
  const urls: PostSubmissionUrls = {};
  for (const field of POST_SUBMISSION_FIELDS) {
    const raw = source[field];
    if (raw == null || raw === "") continue;
    if (typeof raw !== "string" || !isHttpUrl(raw.trim())) return { ok: false, error: `Invalid URL for ${field}` };
    if (raw.trim().length > URL_MAX_LENGTH) {
      return { ok: false, error: `URL for ${field} must be at most ${URL_MAX_LENGTH} characters` };
    }
    urls[field] = raw.trim();
  }
  if (Object.keys(urls).length === 0) return { ok: false, error: "At least one social network URL is required" };
  return { ok: true, data: urls };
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
