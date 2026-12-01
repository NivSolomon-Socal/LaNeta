-- Add rewards_program system-template type so the rewards announcement can be
-- registered alongside welcome / testimonial / hot_game_alert.
ALTER TYPE "EmailTemplateType" ADD VALUE IF NOT EXISTS 'rewards_program';

-- Add 'scheduled' status so a campaign can sit in draft-rendered state with a
-- future runtime; the campaign scheduler flips it to 'sending' when due.
ALTER TYPE "CampaignStatus" ADD VALUE IF NOT EXISTS 'scheduled' BEFORE 'sending';

-- Per-campaign scheduled runtime. NULL = send immediately on /:id/send.
ALTER TABLE "Campaign" ADD COLUMN "scheduledFor" TIMESTAMP(3);

-- Index used by the campaign scheduler tick: WHERE status='scheduled' AND scheduledFor <= now()
CREATE INDEX "Campaign_status_scheduledFor_idx" ON "Campaign"("status", "scheduledFor");
