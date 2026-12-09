-- The daily stats snapshots are not part of the new system (removed by the user,
-- 2026-12-09): laneta-server's dailyStatsSnapshot job and the admin trends that read
-- DailyStats are not ported, and TelegramDailyStats was never written by any code.
-- Dropping the tables deletes their rows.

-- DropTable
DROP TABLE "DailyStats";

-- DropTable
DROP TABLE "TelegramDailyStats";
