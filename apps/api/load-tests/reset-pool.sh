#!/bin/sh
# Deletes the load-test pool users (laneta-load-NNN+clerk_test@example.com) from the database, with everything
# they own. The k6 tests need them not onboarded and with an empty watchlist, and the API keeps a user that was
# soft-deleted (user.deleted) and doesn't bring it back, so a pool user can't be reset through the API.
#
# Local databases only: it refuses any DATABASE_URL whose host isn't localhost. Needs psql and DATABASE_URL.
# Run by run.sh before and after a test; also `pnpm load:reset` (from apps/api, with .env.local loaded).
set -eu

: "${DATABASE_URL:?Set DATABASE_URL (see load-tests/README.md)}"
case "$DATABASE_URL" in
  *@localhost[:/]* | *@127.0.0.1[:/]* | *@\[::1\][:/]*) ;;
  *) echo "reset-pool: refusing to run, DATABASE_URL is not a local database" >&2; exit 1 ;;
esac
command -v psql >/dev/null || { echo "reset-pool: psql not found (brew install libpq)" >&2; exit 1; }

deleted=$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -tA <<'SQL'
WITH gone AS (
  DELETE FROM "User" WHERE email ~ '^laneta-load-[0-9]{3}\+clerk_test@example\.com$' RETURNING 1
) SELECT count(*) FROM gone;
SQL
)
echo "reset-pool: removed $deleted pool user(s) from the database"
