-- AlterTable
ALTER TABLE "UserPreferences" ADD COLUMN     "oddsAlerts" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "WatchlistItem" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "sportCode" TEXT NOT NULL,
    "selectionName" TEXT NOT NULL,
    "initialOdds" DOUBLE PRECISION NOT NULL,
    "targetOdds" DOUBLE PRECISION,
    "startTime" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchlistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OddsSnapshot" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "marketType" TEXT NOT NULL,
    "selections" JSONB NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OddsSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "WatchlistItem_userId_idx" ON "WatchlistItem"("userId");

-- CreateIndex
CREATE INDEX "WatchlistItem_eventId_idx" ON "WatchlistItem"("eventId");

-- CreateIndex
CREATE INDEX "WatchlistItem_startTime_idx" ON "WatchlistItem"("startTime");

-- CreateIndex
CREATE UNIQUE INDEX "WatchlistItem_userId_eventId_selectionName_key" ON "WatchlistItem"("userId", "eventId", "selectionName");

-- CreateIndex
CREATE INDEX "OddsSnapshot_eventId_capturedAt_idx" ON "OddsSnapshot"("eventId", "capturedAt");

-- AddForeignKey
ALTER TABLE "WatchlistItem" ADD CONSTRAINT "WatchlistItem_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
