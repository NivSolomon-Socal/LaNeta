-- Removes admin reports and support tickets (not used by the monorepo).
-- Campaign, CampaignStep, CampaignRecipient and their enums stay.
-- DESTRUCTIVE: drops these tables with their data.
-- Do not deploy to a database that laneta-server still uses for these features.
-- DropForeignKey
ALTER TABLE "Report" DROP CONSTRAINT "Report_generatedBy_fkey";

-- DropForeignKey
ALTER TABLE "SupportTicket" DROP CONSTRAINT "SupportTicket_userId_fkey";

-- DropForeignKey
ALTER TABLE "SupportMessage" DROP CONSTRAINT "SupportMessage_ticketId_fkey";

-- DropForeignKey
ALTER TABLE "SupportMessage" DROP CONSTRAINT "SupportMessage_adminId_fkey";

-- DropTable
DROP TABLE "Report";

-- DropTable
DROP TABLE "SupportTicket";

-- DropTable
DROP TABLE "SupportMessage";

-- DropEnum
DROP TYPE "ReportType";

-- DropEnum
DROP TYPE "TicketStatus";

-- DropEnum
DROP TYPE "MessageDirection";
