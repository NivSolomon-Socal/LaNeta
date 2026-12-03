-- Originally 20261201112820_add_user_phone_number; renamed to run after main's
-- newest migration. IF NOT EXISTS keeps it a no-op on databases that already
-- applied it under the old name.

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "phoneNumber" TEXT;

-- CreateIndex
CREATE INDEX IF NOT EXISTS "User_phoneNumber_idx" ON "User"("phoneNumber");
