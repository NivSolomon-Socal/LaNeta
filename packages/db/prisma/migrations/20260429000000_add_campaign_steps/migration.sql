-- Phase 1 of the multi-step Campaigns rollout. ADDITIVE only:
--   * Adds CampaignStep table + step-level enums.
--   * Adds CampaignRecipient.campaignStepId / EmailLog.campaignStepId (nullable).
--   * Backfills exactly one Step per existing Campaign (ordinal = 1) carrying
--     the same per-send fields, and tags every existing CampaignRecipient /
--     EmailLog with the new step id.
--   * Replaces the (campaignId, email) unique on CampaignRecipient with
--     (campaignStepId, email) — a user can now receive multiple emails inside
--     one journey.
--
-- The per-send columns on Campaign (subject/html/scheduledFor/...) STAY for
-- now and continue to be the source of truth until Phase 2 swaps reads to
-- CampaignStep. Phase 8 drops them after the new path is stable.

-- 1. New enums
CREATE TYPE "CampaignStepStatus" AS ENUM (
  'draft', 'waiting', 'scheduled', 'sending', 'sent', 'failed', 'canceled'
);
CREATE TYPE "CampaignStepTrigger" AS ENUM (
  'absolute', 'relative_to_previous'
);

-- 2. CampaignStep table
CREATE TABLE "CampaignStep" (
  "id"               TEXT NOT NULL,
  "campaignId"       TEXT NOT NULL,
  "ordinal"          INTEGER NOT NULL,
  "name"             TEXT,
  "subject"          TEXT NOT NULL,
  "fromName"         TEXT NOT NULL DEFAULT 'LA NETA',
  "fromEmail"        TEXT,
  "html"             TEXT NOT NULL,
  "variables"        JSONB NOT NULL DEFAULT '[]',
  "staticParams"     JSONB NOT NULL DEFAULT '{}',
  "audienceFilter"   JSONB NOT NULL DEFAULT '{}',
  "triggerType"      "CampaignStepTrigger" NOT NULL DEFAULT 'absolute',
  "scheduledFor"     TIMESTAMP(3),
  "offsetFromStepId" TEXT,
  "offsetMinutes"    INTEGER,
  "status"           "CampaignStepStatus" NOT NULL DEFAULT 'draft',
  "totalRecipients"  INTEGER NOT NULL DEFAULT 0,
  "queuedCount"      INTEGER NOT NULL DEFAULT 0,
  "sentCount"        INTEGER NOT NULL DEFAULT 0,
  "failedCount"      INTEGER NOT NULL DEFAULT 0,
  "deliveredCount"   INTEGER NOT NULL DEFAULT 0,
  "bouncedCount"     INTEGER NOT NULL DEFAULT 0,
  "openedCount"      INTEGER NOT NULL DEFAULT 0,
  "clickedCount"     INTEGER NOT NULL DEFAULT 0,
  "startedAt"        TIMESTAMP(3),
  "completedAt"      TIMESTAMP(3),
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "CampaignStep_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "CampaignStep"
  ADD CONSTRAINT "CampaignStep_campaignId_fkey"
  FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CampaignStep"
  ADD CONSTRAINT "CampaignStep_offsetFromStepId_fkey"
  FOREIGN KEY ("offsetFromStepId") REFERENCES "CampaignStep"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE UNIQUE INDEX "CampaignStep_campaignId_ordinal_key"
  ON "CampaignStep"("campaignId", "ordinal");
CREATE INDEX "CampaignStep_status_scheduledFor_idx"
  ON "CampaignStep"("status", "scheduledFor");
CREATE INDEX "CampaignStep_offsetFromStepId_idx"
  ON "CampaignStep"("offsetFromStepId");
CREATE INDEX "CampaignStep_campaignId_idx"
  ON "CampaignStep"("campaignId");

-- 3. CampaignRecipient gets a nullable campaignStepId (tightened in Phase 8).
ALTER TABLE "CampaignRecipient"
  ADD COLUMN "campaignStepId" TEXT;

ALTER TABLE "CampaignRecipient"
  ADD CONSTRAINT "CampaignRecipient_campaignStepId_fkey"
  FOREIGN KEY ("campaignStepId") REFERENCES "CampaignStep"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "CampaignRecipient_campaignStepId_status_idx"
  ON "CampaignRecipient"("campaignStepId", "status");

-- 4. EmailLog gets a nullable campaignStepId.
ALTER TABLE "EmailLog"
  ADD COLUMN "campaignStepId" TEXT;

ALTER TABLE "EmailLog"
  ADD CONSTRAINT "EmailLog_campaignStepId_fkey"
  FOREIGN KEY ("campaignStepId") REFERENCES "CampaignStep"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "EmailLog_campaignStepId_idx" ON "EmailLog"("campaignStepId");

-- 5. Backfill: one Step per existing Campaign (ordinal = 1), copying per-send
--    columns. Status is mapped 1:1 from Campaign.status to CampaignStepStatus
--    (note: Campaign has no 'waiting' value, so no rows land in waiting).
INSERT INTO "CampaignStep" (
  "id", "campaignId", "ordinal", "name",
  "subject", "fromName", "fromEmail", "html", "variables", "staticParams",
  "audienceFilter", "triggerType", "scheduledFor", "status",
  "totalRecipients", "queuedCount", "sentCount", "failedCount",
  "deliveredCount", "bouncedCount", "openedCount", "clickedCount",
  "startedAt", "completedAt", "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  c."id",
  1,
  NULL,
  c."subject", c."fromName", c."fromEmail", c."html", c."variables", c."staticParams",
  '{}'::jsonb,
  'absolute'::"CampaignStepTrigger",
  c."scheduledFor",
  CASE c."status"::text
    WHEN 'draft'     THEN 'draft'::"CampaignStepStatus"
    WHEN 'scheduled' THEN 'scheduled'::"CampaignStepStatus"
    WHEN 'sending'   THEN 'sending'::"CampaignStepStatus"
    WHEN 'sent'      THEN 'sent'::"CampaignStepStatus"
    WHEN 'failed'    THEN 'failed'::"CampaignStepStatus"
    WHEN 'canceled'  THEN 'canceled'::"CampaignStepStatus"
  END,
  c."totalRecipients", c."queuedCount", c."sentCount", c."failedCount",
  c."deliveredCount", c."bouncedCount", c."openedCount", c."clickedCount",
  c."startedAt", c."completedAt", c."createdAt", c."updatedAt"
FROM "Campaign" c;

-- 6. Backfill CampaignRecipient.campaignStepId by joining via campaignId on
--    the freshly-inserted ordinal=1 rows. After this, every existing
--    recipient is tied to its journey's only step.
UPDATE "CampaignRecipient" cr
SET "campaignStepId" = s."id"
FROM "CampaignStep" s
WHERE s."campaignId" = cr."campaignId"
  AND s."ordinal" = 1;

-- 7. Backfill EmailLog.campaignStepId for any campaign-attributed log row.
UPDATE "EmailLog" el
SET "campaignStepId" = s."id"
FROM "CampaignStep" s
WHERE el."campaignId" IS NOT NULL
  AND s."campaignId" = el."campaignId"
  AND s."ordinal" = 1;

-- 8. Add a per-step unique alongside the existing (campaignId, email) unique.
--    Postgres treats NULL as distinct, so rows still being written by the
--    legacy createRecipients path (which leaves campaignStepId NULL) don't
--    collide with each other. The (campaignId, email) constraint stays for
--    now to preserve the legacy contract; Phase 2 drops it once multi-step
--    writes are live.
CREATE UNIQUE INDEX "CampaignRecipient_campaignStepId_email_key"
  ON "CampaignRecipient"("campaignStepId", "email");
