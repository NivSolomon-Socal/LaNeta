-- CreateTable
CREATE TABLE "GeniusPendingConversion" (
    "id" TEXT NOT NULL,
    "clickId" TEXT NOT NULL,
    "conversion" "RewardTaskType" NOT NULL,
    "userId" TEXT,
    "creditedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GeniusPendingConversion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "GeniusPendingConversion_clickId_idx" ON "GeniusPendingConversion"("clickId");

-- CreateIndex
CREATE UNIQUE INDEX "GeniusPendingConversion_clickId_conversion_key" ON "GeniusPendingConversion"("clickId", "conversion");
