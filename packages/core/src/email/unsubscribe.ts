import { createHmac, timingSafeEqual } from "node:crypto";
import { getEmailConfig, requireEnv } from "./config";

// Same token as laneta-server (hex HMAC-SHA256 of the user id), so unsubscribe links
// in emails it already sent keep working. Unlike laneta-server there is no fallback
// secret: UNSUBSCRIBE_SECRET must be set (use the old server's value to keep old links valid).

export function generateUnsubscribeToken(userId: string): string {
  return createHmac("sha256", requireEnv("UNSUBSCRIBE_SECRET")).update(userId).digest("hex");
}

export function verifyUnsubscribeToken(userId: string, token: string): boolean {
  const expected = Buffer.from(generateUnsubscribeToken(userId));
  const actual = Buffer.from(token);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Link to the client's /unsubscribe page, e.g. https://laneta.ai/unsubscribe?uid=...&token=... */
export function buildUnsubscribeUrl(userId: string): string {
  const url = new URL("/unsubscribe", getEmailConfig().clientUrl);
  url.searchParams.set("uid", userId);
  url.searchParams.set("token", generateUnsubscribeToken(userId));
  return url.toString();
}
