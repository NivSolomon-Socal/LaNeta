-- TremendousWebhookEvent — log + dedup table for incoming Tremendous webhooks.
-- See model docstring in schema.prisma for purpose.
CREATE TABLE "TremendousWebhookEvent" (
    "id"          TEXT NOT NULL,
    "eventId"     TEXT NOT NULL,
    "eventType"   TEXT NOT NULL,
    "payload"     JSONB NOT NULL,
    "receivedAt"  TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),
    "failedAt"    TIMESTAMP(3),
    "failedError" TEXT,
    CONSTRAINT "TremendousWebhookEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TremendousWebhookEvent_eventId_key" ON "TremendousWebhookEvent"("eventId");
CREATE INDEX "TremendousWebhookEvent_eventType_idx"     ON "TremendousWebhookEvent"("eventType");
CREATE INDEX "TremendousWebhookEvent_processedAt_idx"   ON "TremendousWebhookEvent"("processedAt");
CREATE INDEX "TremendousWebhookEvent_failedAt_idx"      ON "TremendousWebhookEvent"("failedAt");
