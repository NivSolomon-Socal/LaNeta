-- Removes campaigns, admin reports and support tickets (not used by the monorepo).
-- DESTRUCTIVE: drops these tables and EmailLog.campaignId / campaignStepId with their data.
-- Do not deploy to a database that laneta-server still uses for these features.
-- DropForeignKey
ALTER TABLE "EmailLog" DROP CONSTRAINT "EmailLog_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "EmailLog" DROP CONSTRAINT "EmailLog_campaignStepId_fkey";

-- DropForeignKey
ALTER TABLE "Campaign" DROP CONSTRAINT "Campaign_createdById_fkey";

-- DropForeignKey
ALTER TABLE "CampaignStep" DROP CONSTRAINT "CampaignStep_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "CampaignStep" DROP CONSTRAINT "CampaignStep_offsetFromStepId_fkey";

-- DropForeignKey
ALTER TABLE "CampaignRecipient" DROP CONSTRAINT "CampaignRecipient_campaignId_fkey";

-- DropForeignKey
ALTER TABLE "CampaignRecipient" DROP CONSTRAINT "CampaignRecipient_campaignStepId_fkey";

-- DropForeignKey
ALTER TABLE "CampaignRecipient" DROP CONSTRAINT "CampaignRecipient_emailLogId_fkey";

-- DropForeignKey
ALTER TABLE "Report" DROP CONSTRAINT "Report_generatedBy_fkey";

-- DropForeignKey
ALTER TABLE "SupportTicket" DROP CONSTRAINT "SupportTicket_userId_fkey";

-- DropForeignKey
ALTER TABLE "SupportMessage" DROP CONSTRAINT "SupportMessage_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "SupportMessage" DROP CONSTRAINT "SupportMessage_adminId_fkey";

-- DropIndex
DROP INDEX "EmailLog_campaignId_idx";

-- DropIndex
DROP INDEX "EmailLog_campaignStepId_idx";

-- AlterTable
ALTER TABLE "EmailLog" DROP COLUMN "campaignId",
DROP COLUMN "campaignStepId";

-- DropTable
DROP TABLE "Campaign";

-- DropTable
DROP TABLE "CampaignStep";

-- DropTable
DROP TABLE "CampaignRecipient";

-- DropTable
DROP TABLE "Report";

-- DropTable
DROP TABLE "SupportTicket";

-- DropTable
DROP TABLE "SupportMessage";

-- DropEnum
DROP TYPE "CampaignStatus";

-- DropEnum
DROP TYPE "CampaignStepStatus";

-- DropEnum
DROP TYPE "CampaignStepTrigger";

-- DropEnum
DROP TYPE "CampaignRecipientStatus";

-- DropEnum
DROP TYPE "ReportType";

-- DropEnum
DROP TYPE "TicketStatus";

-- DropEnum
DROP TYPE "MessageDirection";

