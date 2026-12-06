#!/bin/sh
# Build-log check: finds changes on the current branch that its build-log entry
# (docs/build-log/<date>-<branch>.md) doesn't record yet:
#   - the branch has its own commits but no entry at all (a new feature), or
#   - the entry's "Last logged commit" is older than the branch's latest code commit.
# Commits that only touch docs/build-log/ (the log itself) and commits that came
# from main don't count. Nothing happens on main/master or when the log is current.
#
# Usage: build-log-check.sh [session|stop]
#   session (default) - SessionStart hook: prints a reminder. Never blocks.
#   stop              - Stop hook: keeps Claude from ending its turn until it has run
#                       /build-log and committed the entry, so the file is created
#                       as soon as a feature has commits. Blocks at most once in a row
#                       (stop_hook_active), so it can never loop.
# Always exits 0; read-only.

mode=${1:-session}

if [ "$mode" = stop ]; then
  input=$(cat)
  # Claude is already continuing because of this hook: let it stop.
  printf '%s' "$input" | grep -Eq '"stop_hook_active"[[:space:]]*:[[:space:]]*true' && exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0

check() {
  branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || return
  case "$branch" in main|master) return ;; esac
  git rev-parse --verify --quiet origin/main >/dev/null || return

  ahead=$(git rev-list --count --no-merges origin/main..HEAD 2>/dev/null || echo 0)
  [ "$ahead" -gt 0 ] || return

  slug=$(printf '%s' "$branch" | tr '/' '-')
  file=$(ls docs/build-log/*-"$slug".md 2>/dev/null | head -n 1)
  if [ -z "$file" ]; then
    echo "Build log: branch '$branch' has $ahead commit(s) not on main but no docs/build-log/*-$slug.md entry."
    return
  fi

  # Files written before the changelog format have no "Last logged commit" row: nothing to compare.
  logged=$(sed -n 's/^| \*\*Last logged commit\*\* | `\([0-9a-f]\{7,40\}\)`.*/\1/p' "$file" | head -n 1)
  [ -n "$logged" ] || return

  if ! git cat-file -e "$logged^{commit}" 2>/dev/null || ! git merge-base --is-ancestor "$logged" HEAD 2>/dev/null; then
    echo "Build log: $file names '$logged' as its last logged commit, but it isn't in this branch's history (rebased?)."
    return
  fi

  unlogged=$(git rev-list --count --no-merges "$logged"..HEAD ^origin/main -- . ':(exclude)docs/build-log' 2>/dev/null || echo 0)
  [ "$unlogged" -gt 0 ] || return

  echo "Build log: branch '$branch' has $unlogged commit(s) after $logged that $file doesn't record yet."
}

msg=$(check)
[ -n "$msg" ] || exit 0

if [ "$mode" = stop ]; then
  reason="$msg Run /build-log now to create or update the entry, then commit it (and push if the branch is pushed) before finishing."
  # JSON-escape backslashes and quotes.
  reason=$(printf '%s' "$reason" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"decision":"block","reason":"%s"}\n' "$reason"
else
  echo "$msg Run /build-log before asking to open or update its PR (see CLAUDE.md)."
fi
exit 0
