-- AlterEnum
ALTER TYPE "RewardTaskType" ADD VALUE 'upload_post';

-- CreateEnum
CREATE TYPE "PostSubmissionStatus" AS ENUM ('pending', 'approved', 'rejected');

-- AlterTable
ALTER TABLE "RewardTask" ADD COLUMN "rules" TEXT;

-- CreateTable
CREATE TABLE "UserPostSubmission" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "instagramUrl" TEXT,
    "facebookUrl" TEXT,
    "tiktokUrl" TEXT,
    "twitterUrl" TEXT,
    "youtubeUrl" TEXT,
    "status" "PostSubmissionStatus" NOT NULL DEFAULT 'pending',
    "adminNotes" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserPostSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "UserPostSubmission_userId_idx" ON "UserPostSubmission"("userId");

-- CreateIndex
CREATE INDEX "UserPostSubmission_status_idx" ON "UserPostSubmission"("status");

-- AddForeignKey
ALTER TABLE "UserPostSubmission" ADD CONSTRAINT "UserPostSubmission_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
