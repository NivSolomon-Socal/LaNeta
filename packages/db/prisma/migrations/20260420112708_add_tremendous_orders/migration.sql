-- CreateEnum
CREATE TYPE "TremendousOrderStatus" AS ENUM ('pending_approval', 'approved', 'delivered', 'delivery_failed', 'canceled', 'order_failed', 'flagged');

-- CreateEnum
CREATE TYPE "TremendousOrderSource" AS ENUM ('station_claim');

-- AlterEnum
ALTER TYPE "StationClaimStatus" ADD VALUE 'rejected';

-- DropIndex
DROP INDEX "RewardStation_pointsRequired_idx";

-- AlterTable
ALTER TABLE "UserStation" ADD COLUMN     "rejectedAt" TIMESTAMP(3),
ADD COLUMN     "rejectionReason" TEXT;

-- CreateTable
CREATE TABLE "TremendousOrder" (
    "id" TEXT NOT NULL,
    "sourceType" "TremendousOrderSource" NOT NULL DEFAULT 'station_claim',
    "userStationId" TEXT,
    "userId" TEXT NOT NULL,
    "tremendousOrderId" TEXT NOT NULL,
    "tremendousRewardId" TEXT,
    "approvalId" TEXT,
    "externalId" TEXT NOT NULL,
    "status" "TremendousOrderStatus" NOT NULL DEFAULT 'pending_approval',
    "fundingSourceId" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'MXN',
    "recipientEmail" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL DEFAULT '',
    "deliveryMethod" TEXT NOT NULL DEFAULT 'EMAIL',
    "estimatedDeliveryAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "failedReason" TEXT,
    "createdByAdminId" TEXT NOT NULL,
    "approvedByAdminId" TEXT,
    "approvedAt" TIMESTAMP(3),
    "rawCreateResponse" JSONB,
    "lastWebhookEvent" TEXT,
    "lastWebhookAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TremendousOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TremendousOrder_userStationId_key" ON "TremendousOrder"("userStationId");

-- CreateIndex
CREATE UNIQUE INDEX "TremendousOrder_tremendousOrderId_key" ON "TremendousOrder"("tremendousOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "TremendousOrder_externalId_key" ON "TremendousOrder"("externalId");

-- CreateIndex
CREATE INDEX "TremendousOrder_userId_idx" ON "TremendousOrder"("userId");

-- CreateIndex
CREATE INDEX "TremendousOrder_status_idx" ON "TremendousOrder"("status");

-- CreateIndex
CREATE INDEX "TremendousOrder_tremendousOrderId_idx" ON "TremendousOrder"("tremendousOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "RewardStation_pointsRequired_key" ON "RewardStation"("pointsRequired");

-- CreateIndex
CREATE INDEX "UserStation_status_idx" ON "UserStation"("status");

-- AddForeignKey
ALTER TABLE "TremendousOrder" ADD CONSTRAINT "TremendousOrder_userStationId_fkey" FOREIGN KEY ("userStationId") REFERENCES "UserStation"("id") ON DELETE SET NULL ON UPDATE CASCADE;
