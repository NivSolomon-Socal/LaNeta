-- AlterEnum
ALTER TYPE "RewardTaskType" ADD VALUE 'caliente_signup';
ALTER TYPE "RewardTaskType" ADD VALUE 'caliente_fd';

-- AlterTable
ALTER TABLE "RewardTask" ALTER COLUMN "points" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "PointTransaction" ALTER COLUMN "points" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "UserPoints" ALTER COLUMN "totalPoints" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "RewardStation" ALTER COLUMN "pointsRequired" SET DATA TYPE DOUBLE PRECISION;
