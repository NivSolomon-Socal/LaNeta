-- AlterTable
ALTER TABLE "UserPreferences" ADD COLUMN     "existingAccounts" TEXT[] DEFAULT ARRAY[]::TEXT[];
