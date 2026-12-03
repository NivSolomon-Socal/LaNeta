-- 1. Real foreign keys for user ids that were plain text (TremendousOrder, TelegramUser).
-- 2. User.email becomes citext: unique and compared case-insensitively for every writer.
-- Stops with an error instead of changing data when emails differ only in case or a payout
-- record points to a missing user: fix those by hand, then run the migration again.

CREATE EXTENSION IF NOT EXISTS citext;

DO $$
DECLARE
  dup text;
  orphan text;
BEGIN
  SELECT string_agg(lower_email, ', ') INTO dup FROM (
    SELECT lower("email") AS lower_email FROM "User" GROUP BY lower("email") HAVING count(*) > 1
  ) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'User emails that differ only in case (merge them first): %', dup;
  END IF;

  SELECT string_agg(o."id", ', ') INTO orphan FROM "TremendousOrder" o
  WHERE NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = o."userId")
     OR NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = o."createdByAdminId");
  IF orphan IS NOT NULL THEN
    RAISE EXCEPTION 'TremendousOrder rows whose userId or createdByAdminId has no User (fix them first): %', orphan;
  END IF;
END $$;

-- Optional links to users that no longer exist are cleared.
UPDATE "TremendousOrder" o SET "approvedByAdminId" = NULL
WHERE o."approvedByAdminId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = o."approvedByAdminId");
UPDATE "TelegramUser" t SET "userId" = NULL
WHERE t."userId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "User" u WHERE u."id" = t."userId");

-- AlterTable
ALTER TABLE "User" ALTER COLUMN "email" SET DATA TYPE CITEXT;

-- AddForeignKey
ALTER TABLE "TremendousOrder" ADD CONSTRAINT "TremendousOrder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TremendousOrder" ADD CONSTRAINT "TremendousOrder_createdByAdminId_fkey" FOREIGN KEY ("createdByAdminId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TremendousOrder" ADD CONSTRAINT "TremendousOrder_approvedByAdminId_fkey" FOREIGN KEY ("approvedByAdminId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramUser" ADD CONSTRAINT "TelegramUser_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

