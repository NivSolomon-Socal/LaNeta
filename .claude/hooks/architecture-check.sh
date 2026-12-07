#!/bin/sh
# Architecture check: finds feature-branch changes to apps/ or packages/ that
# docs/architecture/current-architecture.md doesn't describe yet:
#   - the branch changes apps/ or packages/ but never updated the file, or
#   - it changed apps/ or packages/ again after the file's last update on this branch.
# Commits that came from main don't count. Branches that only touch docs, .claude/
# or other paths are left alone. Nothing happens on main/master.
#
# Usage: architecture-check.sh [session|stop]
#   session (default) - SessionStart hook: prints a reminder. Never blocks.
#   stop              - Stop hook: keeps Claude from ending its turn until it has run
#                       /architecture and committed the update. Blocks at most once in a
#                       row (stop_hook_active), so it can never loop.
# Always exits 0; read-only.

mode=${1:-session}
doc=docs/architecture/current-architecture.md

if [ "$mode" = stop ]; then
  input=$(cat)
  # Claude is already continuing because of a Stop hook: let it stop.
  printf '%s' "$input" | grep -Eq '"stop_hook_active"[[:space:]]*:[[:space:]]*true' && exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-.}" 2>/dev/null || exit 0

check() {
  branch=$(git symbolic-ref --quiet --short HEAD 2>/dev/null) || return
  case "$branch" in main|master) return ;; esac
  git rev-parse --verify --quiet origin/main >/dev/null || return

  code=$(git rev-list --count --no-merges origin/main..HEAD -- apps packages 2>/dev/null || echo 0)
  [ "$code" -gt 0 ] || return

  last=$(git log -1 --format=%h origin/main..HEAD -- "$doc" 2>/dev/null)
  if [ -z "$last" ]; then
    echo "Architecture: branch '$branch' changes apps/ or packages/ in $code commit(s) but hasn't updated $doc."
    return
  fi

  newer=$(git rev-list --count --no-merges "$last"..HEAD ^origin/main -- apps packages 2>/dev/null || echo 0)
  [ "$newer" -gt 0 ] || return

  echo "Architecture: branch '$branch' has $newer commit(s) changing apps/ or packages/ after $doc was last updated ($last)."
}

msg=$(check)
[ -n "$msg" ] || exit 0

if [ "$mode" = stop ]; then
  reason="$msg Run /architecture now to update it, then commit it (and push if the branch is pushed) before finishing."
  reason=$(printf '%s' "$reason" | sed 's/\\/\\\\/g; s/"/\\"/g')
  printf '{"decision":"block","reason":"%s"}\n' "$reason"
else
  echo "$msg Run /architecture before asking to open or update its PR (see CLAUDE.md)."
fi
exit 0
