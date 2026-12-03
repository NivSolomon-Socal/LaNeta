-- User.email is unique among ACTIVE users only, so a deleted user keeps their real email
-- and the address can sign up again. Replaces the originalEmail column added by
-- 20261203120000_add_user_status (that migration is kept unchanged: databases may have applied it).
-- Safe on existing data: every row is ACTIVE and emails are already unique.

-- DropIndex
DROP INDEX "User_email_key";

-- AlterTable
ALTER TABLE "User" DROP COLUMN "originalEmail";

-- CreateIndex
CREATE INDEX "User_email_idx" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email") WHERE (status = 'ACTIVE');
