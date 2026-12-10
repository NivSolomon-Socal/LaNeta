-- The address a log row was sent to is no longer stored: the row has userId, and
-- the address lives on "User". Existing addresses in the logs are deleted with the column.
ALTER TABLE "EmailLog" DROP COLUMN "recipient";
