import { timingSafeEqual } from "node:crypto";

/** Timing-safe check of the X-API-Key header against INTERNAL_API_KEY. */
export function hasValidApiKey(req: Request): boolean {
  const given = req.headers.get("x-api-key");
  const expected = process.env.INTERNAL_API_KEY;
  if (!given || !expected) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
