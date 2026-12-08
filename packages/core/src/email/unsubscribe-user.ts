import { prisma, type PrismaClient } from "@laneta/db";
import { verifyUnsubscribeToken } from "./unsubscribe";

/**
 * The preferences an unsubscribe link turns off. Same as laneta-server's
 * routes/unsubscribe.js: `oddsAlerts` is left as it is.
 */
export const UNSUBSCRIBE_PREFERENCES = {
  alerts: false,
  sportsAlerts: false,
  weeklyDigest: false,
  promotions: false,
} as const;

export type UnsubscribeResult =
  | { status: "invalid_token" }
  | { status: "not_found" }
  | { status: "unsubscribed"; userId: string };

/**
 * Unsubscribes a user from an email link (`uid` + HMAC `token`). No sign-in needed:
 * the token proves the link came from us.
 *
 * Changes from laneta-server:
 * - A soft-deleted user (`status: DELETED`) is "not_found".
 * - A user without a preferences row gets one (with the email preferences off)
 *   instead of a 500.
 *
 * Throws `EmailConfigError` when UNSUBSCRIBE_SECRET is not set.
 */
export async function unsubscribeUser(
  uid: string,
  token: string,
  deps: { db?: PrismaClient } = {},
): Promise<UnsubscribeResult> {
  if (!verifyUnsubscribeToken(uid, token)) return { status: "invalid_token" };

  const db = deps.db ?? prisma;
  const user = await db.user.findFirst({ where: { id: uid, status: "ACTIVE" }, select: { id: true } });
  if (!user) return { status: "not_found" };

  await db.userPreferences.upsert({
    where: { userId: user.id },
    update: UNSUBSCRIBE_PREFERENCES,
    create: { userId: user.id, ...UNSUBSCRIBE_PREFERENCES },
  });
  return { status: "unsubscribed", userId: user.id };
}
