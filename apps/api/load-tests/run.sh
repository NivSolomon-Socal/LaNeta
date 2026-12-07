#!/bin/sh
# Runs one k6 test with a clean pool: reset, test, reset again (also on Ctrl-C), and exits with k6's status.
# Usage (from apps/api, .env.local loaded): sh load-tests/run.sh <onboarding|...>   (see `pnpm load:<name>`)
# PROFILE, BASE_URL, CLERK_SECRET_KEY and CLERK_WEBHOOK_SECRET come from the environment.
set -u
here=$(cd "$(dirname "$0")" && pwd)
test_name=${1:?Usage: run.sh <test name>}
[ -f "$here/$test_name.k6.js" ] || { echo "run.sh: no such test: $test_name.k6.js" >&2; exit 2; }

# The pool's database rows can only be reset when the API runs against the local database.
case "${BASE_URL:-http://localhost:4000}" in
  http://localhost[:/]* | http://localhost | http://127.0.0.1[:/]* | http://127.0.0.1) reset=1 ;;
  *) reset=0; echo "run.sh: BASE_URL is not local; not resetting the pool (a pool user can be used once per environment)" >&2 ;;
esac

reset_pool() { [ "$reset" = 1 ] && sh "$here/reset-pool.sh"; return 0; }

reset_pool || exit 1
trap 'reset_pool; exit 130' INT TERM
k6 run "$here/$test_name.k6.js"
status=$?
reset_pool
exit $status
