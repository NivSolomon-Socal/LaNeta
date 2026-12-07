import { createHmac, timingSafeEqual } from "node:crypto";
import { Prisma, prisma, type PrismaClient } from "@laneta/db";
import { getEmailConfig, requireEnv } from "./config";

// Same token as laneta-server (hex HMAC-SHA256 of the user id), so unsubscribe links
// in emails it already sent keep working. Unlike laneta-server there is no fallback
// secret: UNSUBSCRIBE_SECRET must be set (use the old server's value to keep old links valid).

export function generateUnsubscribeToken(userId: string): string {
  return createHmac("sha256", requireEnv("UNSUBSCRIBE_SECRET")).update(userId).digest("hex");
}

/**
 * Constant-time check of an unsubscribe token. Throws EmailConfigError when
 * UNSUBSCRIBE_SECRET is missing, so no token is ever accepted without it.
 */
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

/** The email preferences an unsubscribe link turns off (the same four as laneta-server). */
export const UNSUBSCRIBED_PREFERENCES = {
  alerts: false,
  sportsAlerts: false,
  weeklyDigest: false,
  promotions: false,
} as const;

export type UnsubscribeResult = { status: "unsubscribed" } | { status: "invalid_token" } | { status: "not_found" };

/**
 * Unsubscribes a user from an emailed link: checks the token, then turns off the
 * four email preferences. Other preferences are left alone.
 *
 * Changed from laneta-server: a soft-deleted user is "not_found", and a user
 * without a UserPreferences row gets one created with the four off (laneta-server
 * answered 500).
 */
export async function unsubscribeWithToken(
  userId: string,
  token: string,
  db: PrismaClient = prisma,
): Promise<UnsubscribeResult> {
  if (!verifyUnsubscribeToken(userId, token)) return { status: "invalid_token" };

  const user = await db.user.findFirst({ where: { id: userId, status: "ACTIVE" }, select: { id: true } });
  if (!user) return { status: "not_found" };

  try {
    await db.userPreferences.upsert({
      where: { userId },
      create: { userId, ...UNSUBSCRIBED_PREFERENCES },
      update: UNSUBSCRIBED_PREFERENCES,
    });
  } catch (error) {
    // The user was hard-deleted between the lookup and the write.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") return { status: "not_found" };
    throw error;
  }

  console.info(`[unsubscribe] user ${userId} unsubscribed via link`);
  return { status: "unsubscribed" };
}
