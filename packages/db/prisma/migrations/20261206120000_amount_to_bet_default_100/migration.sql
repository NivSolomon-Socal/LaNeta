-- New preference rows default to an amount to bet of 100 instead of 0.
-- Only the column default changes: existing rows keep their value (0 may be a
-- player's real answer). Repeating it is harmless.

-- AlterTable
ALTER TABLE "UserPreferences" ALTER COLUMN "amountToBet" SET DEFAULT 100;
