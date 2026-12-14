-- A recipient is unique per step, not per campaign. The campaign-wide unique made every
-- step after the first skip its recipients (createMany skipDuplicates), so step 2+ sent
-- nothing and stayed "sending". Rows without a step keep a per-campaign unique.
-- Safe on existing data: the dropped index was stricter than both new ones.

-- DropIndex
DROP INDEX "CampaignRecipient_campaignId_email_key";

-- CreateIndex
CREATE UNIQUE INDEX "CampaignRecipient_campaignId_email_no_step_key" ON "CampaignRecipient"("campaignId", "email") WHERE ("campaignStepId" IS NULL);
