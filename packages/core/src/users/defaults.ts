/**
 * Amount to bet for a player who hasn't given one: new users, onboarding without
 * amountToBet, and /me when there is no preferences row. A plain number, like the
 * stored value (the client shows it in the market's currency).
 *
 * Keep in sync with UserPreferences.amountToBet @default in packages/db/prisma/schema.prisma;
 * a test checks that the database default matches.
 */
export const DEFAULT_AMOUNT_TO_BET = 100;
