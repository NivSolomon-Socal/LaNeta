#!/bin/sh
# SessionStart hook: remind Claude when the current branch has changes its
# build-log entry (docs/build-log/<date>-<branch>.md) doesn't record yet:
#   - the branch has its own commits but no entry at all, or
#   - the entry's "Last logged commit" is older than the branch's latest code commit.
# Commits that only touch docs/build-log/ (the log itself) and commits that came
# from main don't count. Read-only and never blocks: it always exits 0, and prints
# nothing when all is well.

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0
branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || exit 0
case "$branch" in main|master) exit 0 ;; esac
git rev-parse --verify --quiet origin/main >/dev/null || exit 0

ahead=$(git rev-list --count --no-merges origin/main..HEAD 2>/dev/null || echo 0)
[ "$ahead" -gt 0 ] || exit 0

slug=$(printf '%s' "$branch" | tr '/' '-')
file=$(ls docs/build-log/*-"$slug".md 2>/dev/null | head -n 1)
if [ -z "$file" ]; then
  echo "Build log: branch '$branch' has $ahead commit(s) not on main but no docs/build-log/*-$slug.md entry. Run /build-log before asking to open its PR (see CLAUDE.md)."
  exit 0
fi

# Files written before the changelog format have no "Last logged commit" row: nothing to compare.
logged=$(sed -n 's/^| \*\*Last logged commit\*\* | `\([0-9a-f]\{7,40\}\)`.*/\1/p' "$file" | head -n 1)
[ -n "$logged" ] || exit 0

if ! git cat-file -e "$logged^{commit}" 2>/dev/null || ! git merge-base --is-ancestor "$logged" HEAD 2>/dev/null; then
  echo "Build log: $file names '$logged' as its last logged commit, but it isn't in this branch's history (rebased?). Run /build-log to bring the entry up to date."
  exit 0
fi

unlogged=$(git rev-list --count --no-merges "$logged"..HEAD ^origin/main -- . ':(exclude)docs/build-log' 2>/dev/null || echo 0)
[ "$unlogged" -gt 0 ] || exit 0

echo "Build log: branch '$branch' has $unlogged commit(s) after $logged that $file doesn't record yet. Run /build-log to add them to its Changelog before asking to open or update its PR."
exit 0
