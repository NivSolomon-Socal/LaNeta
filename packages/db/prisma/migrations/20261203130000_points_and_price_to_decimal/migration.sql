-- Money and points: Float -> exact decimals (2 places; the smallest reward today is 0.01).
-- The cast rounds each value to 2 decimals, which also removes float noise (0.30000000000000004 -> 0.30).
-- Changes column types in place: do not deploy to a database laneta-server still writes Floats to.

-- AlterTable
ALTER TABLE "Subscription" ALTER COLUMN "price" SET DATA TYPE DECIMAL(10,2);

-- AlterTable
ALTER TABLE "RewardTask" ALTER COLUMN "points" SET DATA TYPE DECIMAL(12,2);

-- AlterTable
ALTER TABLE "PointTransaction" ALTER COLUMN "points" SET DATA TYPE DECIMAL(12,2);

-- AlterTable
ALTER TABLE "UserPoints" ALTER COLUMN "totalPoints" SET DATA TYPE DECIMAL(12,2);

-- AlterTable
ALTER TABLE "RewardStation" ALTER COLUMN "pointsRequired" SET DATA TYPE DECIMAL(12,2);


-- Recalculate every cached total from the (now exact) transactions. Revoked points are stored as
-- negative values, so the total is the plain sum.
UPDATE "UserPoints" up
SET "totalPoints" = COALESCE((SELECT SUM(pt."points") FROM "PointTransaction" pt WHERE pt."userId" = up."userId"), 0);
