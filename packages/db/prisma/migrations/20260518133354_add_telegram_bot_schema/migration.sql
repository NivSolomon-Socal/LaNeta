-- CreateEnum
CREATE TYPE "BotClickSource" AS ENUM ('dm', 'channel');

-- CreateEnum
CREATE TYPE "ChannelStatus" AS ENUM ('pending', 'active', 'revoked', 'left');

-- CreateEnum
CREATE TYPE "ChannelPostType" AS ENUM ('hot_games', 'event_alert', 'odds_movement', 'manual');

-- CreateEnum
CREATE TYPE "PostStatus" AS ENUM ('sent', 'failed', 'deleted');

-- AlterTable
ALTER TABLE "CampaignStep" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- AlterTable
ALTER TABLE "Segment" ALTER COLUMN "updatedAt" DROP DEFAULT;

-- CreateTable
CREATE TABLE "TelegramUser" (
    "id" TEXT NOT NULL,
    "telegramId" BIGINT NOT NULL,
    "username" TEXT,
    "firstName" TEXT NOT NULL DEFAULT '',
    "lastName" TEXT NOT NULL DEFAULT '',
    "languageCode" TEXT NOT NULL DEFAULT 'es',
    "clickId" TEXT,
    "network" TEXT,
    "area" TEXT,
    "isBlocked" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramUser_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramWatchlistItem" (
    "id" TEXT NOT NULL,
    "telegramUserId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "sport" TEXT NOT NULL,
    "eventName" TEXT NOT NULL,
    "startTime" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramWatchlistItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BotClick" (
    "id" TEXT NOT NULL,
    "telegramUserId" TEXT,
    "eventId" TEXT NOT NULL,
    "sport" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "clickId" TEXT,
    "network" TEXT,
    "area" TEXT,
    "source" "BotClickSource" NOT NULL DEFAULT 'dm',
    "channelId" TEXT,
    "postId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BotClick_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramChannel" (
    "id" TEXT NOT NULL,
    "telegramChatId" BIGINT NOT NULL,
    "title" TEXT NOT NULL,
    "chatType" TEXT NOT NULL,
    "addedByUserId" TEXT NOT NULL,
    "status" "ChannelStatus" NOT NULL DEFAULT 'pending',
    "allowedSports" TEXT[] DEFAULT ARRAY['futbol']::TEXT[],
    "frequencyMinutes" INTEGER NOT NULL DEFAULT 240,
    "postingHourStart" INTEGER NOT NULL DEFAULT 9,
    "postingHourEnd" INTEGER NOT NULL DEFAULT 22,
    "timezone" TEXT NOT NULL DEFAULT 'America/Mexico_City',
    "memberCount" INTEGER,
    "lastPostAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramChannel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelPost" (
    "id" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "telegramMessageId" BIGINT,
    "postType" "ChannelPostType" NOT NULL,
    "eventIds" TEXT[],
    "bodyKey" TEXT NOT NULL,
    "bodyVars" JSONB NOT NULL,
    "status" "PostStatus" NOT NULL DEFAULT 'sent',
    "errorMessage" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelPost_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TelegramDailyStats" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "dau" INTEGER NOT NULL,
    "newUsers" INTEGER NOT NULL,
    "totalUsers" INTEGER NOT NULL,
    "activeChannels" INTEGER NOT NULL,
    "channelTotalMembers" INTEGER NOT NULL,
    "channelPostCount" INTEGER NOT NULL,
    "channelPostFailures" INTEGER NOT NULL,
    "botClickCount" INTEGER NOT NULL,
    "watchlistAdds" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TelegramDailyStats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TelegramUser_telegramId_key" ON "TelegramUser"("telegramId");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramUser_userId_key" ON "TelegramUser"("userId");

-- CreateIndex
CREATE INDEX "TelegramUser_lastSeenAt_idx" ON "TelegramUser"("lastSeenAt");

-- CreateIndex
CREATE INDEX "TelegramUser_clickId_network_idx" ON "TelegramUser"("clickId", "network");

-- CreateIndex
CREATE INDEX "TelegramWatchlistItem_startTime_idx" ON "TelegramWatchlistItem"("startTime");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramWatchlistItem_telegramUserId_eventId_key" ON "TelegramWatchlistItem"("telegramUserId", "eventId");

-- CreateIndex
CREATE INDEX "BotClick_telegramUserId_createdAt_idx" ON "BotClick"("telegramUserId", "createdAt");

-- CreateIndex
CREATE INDEX "BotClick_eventId_provider_idx" ON "BotClick"("eventId", "provider");

-- CreateIndex
CREATE INDEX "BotClick_channelId_createdAt_idx" ON "BotClick"("channelId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramChannel_telegramChatId_key" ON "TelegramChannel"("telegramChatId");

-- CreateIndex
CREATE INDEX "TelegramChannel_status_idx" ON "TelegramChannel"("status");

-- CreateIndex
CREATE INDEX "ChannelPost_channelId_sentAt_idx" ON "ChannelPost"("channelId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "TelegramDailyStats_date_key" ON "TelegramDailyStats"("date");

-- AddForeignKey
ALTER TABLE "TelegramWatchlistItem" ADD CONSTRAINT "TelegramWatchlistItem_telegramUserId_fkey" FOREIGN KEY ("telegramUserId") REFERENCES "TelegramUser"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotClick" ADD CONSTRAINT "BotClick_telegramUserId_fkey" FOREIGN KEY ("telegramUserId") REFERENCES "TelegramUser"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotClick" ADD CONSTRAINT "BotClick_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "TelegramChannel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BotClick" ADD CONSTRAINT "BotClick_postId_fkey" FOREIGN KEY ("postId") REFERENCES "ChannelPost"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TelegramChannel" ADD CONSTRAINT "TelegramChannel_addedByUserId_fkey" FOREIGN KEY ("addedByUserId") REFERENCES "TelegramUser"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelPost" ADD CONSTRAINT "ChannelPost_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "TelegramChannel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
