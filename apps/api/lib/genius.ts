import { createHash, timingSafeEqual } from "node:crypto";
import { creditGeniusConversion, extractClickId, type GeniusConversion } from "@laneta/core/rewards";
import { jsonError } from "@/lib/http";

function sameSecret(given: string, expected: string): boolean {
  // Hash both so the comparison doesn't depend on the secret's length.
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/**
 * GET /api/webhooks/genius/{signup,fd}?secret=…&clickid=… — a Genius postback.
 * Answers like laneta-server (200, so Genius doesn't retry what can't change):
 * { success: false, error: "clickid is required" }, { success: true, matched: false,
 * queued: true } and { success: true, matched: true, awarded }.
 *
 * Changed from laneta-server:
 * - GENIUS_POSTBACK_SECRET is required (laneta-server skipped the check when it
 *   wasn't set, so anyone could award points): unset → 500, nothing credited.
 *   The secret is compared in constant time.
 * - A wrong or missing secret answers 401 { success: false, error: "unauthorized" }
 *   (was 200), so a misconfigured secret shows up in Genius's dashboard.
 * - A postback with no matching user yet is kept (queued: true, a new field) and
 *   credited when a user gets that click id (creditPendingGeniusConversions, called by
 *   PATCH /api/user/tracking); laneta-server lost it.
 * - A database error is a 500, so Genius can retry (awarding is once per user).
 */
export async function handleGeniusPostback(req: Request, conversion: GeniusConversion): Promise<Response> {
  const label = `[genius-webhook] ${conversion}`;
  const expected = process.env.GENIUS_POSTBACK_SECRET;
  if (!expected) {
    console.error(`${label}: GENIUS_POSTBACK_SECRET is not set; postback refused`);
    return jsonError(500, "Webhook secret not configured");
  }

  const params = new URL(req.url).searchParams;
  if (!sameSecret(params.get("secret") ?? "", expected)) {
    console.warn(`${label}: invalid or missing postback secret`);
    return jsonError(401, "unauthorized");
  }

  const clickId = extractClickId(params);
  if (!clickId) {
    console.warn(`${label}: missing clickid`);
    return Response.json({ success: false, error: "clickid is required" });
  }

  try {
    const result = await creditGeniusConversion(clickId, conversion);
    if (!result.matched) {
      console.warn(`${label}: no user found for clickId=${clickId}; kept to credit when a user gets it`);
      return Response.json({ success: true, matched: false, queued: result.queued });
    }
    console.info(`${label}: user=${result.userId} clickId=${clickId} awarded=${result.awarded ? "yes" : "no"}`);
    return Response.json({ success: true, matched: true, awarded: result.awarded });
  } catch (error) {
    console.error(`${label}: failed for clickId=${clickId} (${(error as { code?: string }).code ?? (error as Error).name}):`, error);
    return jsonError(500, "Webhook handling failed");
  }
}
