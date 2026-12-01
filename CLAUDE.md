# La Neta: rules for Claude

## Plan first, then wait for approval

Before changing anything in this repo (creating, editing or deleting files, installing packages, running migrations, committing, or changing git branches or config):

1. Read what you need and present a short plan: what will change, which files, and how you'll verify it.
2. Stop and ask for approval. Do not make any change until the user explicitly approves ("go ahead", "yes", "approved").
3. If the plan changes while you work (a new file, a different approach, an extra dependency), stop and ask again before doing the new part.

Reading files, searching and running read-only commands (git status, tests, type checks) need no approval.

## Scope

- Make changes only inside this repo (`/Users/niv/Desktop/Code/LaNeta`).
- The old repos in `../La Neta- Old/` are read-only reference for the migration: read them, never change them.
- Never open pull requests (this is also blocked in `.claude/settings.json`).
