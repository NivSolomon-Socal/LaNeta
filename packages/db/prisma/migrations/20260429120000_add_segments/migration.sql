-- Saved/named audience config. Reusable across campaigns via copy-on-use:
-- when an admin picks a Segment in the campaign editor, the UI snapshots the
-- audienceType + audienceConfig onto the Campaign row. Editing the Segment
-- later does NOT mutate already-running campaigns.

CREATE TABLE "Segment" (
  "id"             TEXT NOT NULL,
  "name"           TEXT NOT NULL,
  "description"    TEXT,
  "audienceType"   "AudienceType" NOT NULL,
  "audienceConfig" JSONB NOT NULL,
  "cachedCount"    INTEGER,
  "cachedAt"       TIMESTAMP(3),
  "createdById"    TEXT NOT NULL,
  "isArchived"     BOOLEAN NOT NULL DEFAULT false,
  "createdAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "Segment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Segment_name_key" ON "Segment"("name");
CREATE INDEX "Segment_isArchived_name_idx" ON "Segment"("isArchived", "name");
CREATE INDEX "Segment_createdById_idx"     ON "Segment"("createdById");

ALTER TABLE "Segment"
  ADD CONSTRAINT "Segment_createdById_fkey"
  FOREIGN KEY ("createdById") REFERENCES "User"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
