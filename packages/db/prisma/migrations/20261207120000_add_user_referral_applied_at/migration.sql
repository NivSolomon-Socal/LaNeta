-- Marks the moment a user's referral was applied (counted and, if the referral task is active, awarded).
-- Additive and nullable: no backfill.
ALTER TABLE "User" ADD COLUMN "referralAppliedAt" TIMESTAMP(3);
