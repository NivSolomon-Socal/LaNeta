#!/bin/sh
# SessionStart hook: remind Claude when the current branch has its own commits
# but no build-log entry yet (docs/build-log/<date>-<branch>.md).
# Read-only and never blocks: it always exits 0, and prints nothing when all is well.

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || exit 0
case "$branch" in main|master) exit 0 ;; esac
git rev-parse --verify --quiet origin/main >/dev/null || exit 0

ahead=$(git rev-list --count --no-merges origin/main..HEAD 2>/dev/null || echo 0)
[ "$ahead" -gt 0 ] || exit 0

slug=$(printf '%s' "$branch" | tr '/' '-')
ls docs/build-log/*-"$slug".md >/dev/null 2>&1 && exit 0

echo "Build log: branch '$branch' has $ahead commit(s) not on main but no docs/build-log/*-$slug.md entry. Run /build-log before asking to open its PR (see CLAUDE.md)."
exit 0
