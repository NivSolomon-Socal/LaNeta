# La Neta: rules and context for Claude

## Project goal

We are migrating La Neta from 4 old repos into this pnpm + Turborepo monorepo, **one functionality at a time**.

- Old repos (read-only reference): `../La Neta- Old/`
  - `laneta-server`: Express + Prisma backend, including the Telegram bot
  - `laneta-client-main`: Next.js player web app
  - `laneta-lp-dev`: Next.js marketing / landing pages
  - `laneta-admin-main`: Next.js admin back office
- Target architecture (source of truth): https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z
- Architecture docs (in git, readable on GitHub), in `docs/architecture/`:
  - `target-architecture.md`: Markdown copy of the target diagram. Re-sync with `/architecture target` when the diagram changes.
  - `current-architecture.md`: what exists in the code. Updated by `/architecture` after every feature.
  - `legacy-architecture.md`: the old 4-repo system.

## Stack

- Everything is **Next.js + TypeScript**, except `apps/worker` and `apps/telegram-bot`, which are plain **Node + TypeScript**.
- pnpm workspaces + Turborepo. Each app deploys as its own Railway service.
- Versions: use whatever versions fit the project best and stay compatible with each other. The diagram's versions (e.g. Next.js 14) are not binding; upgrade freely, and mention notable version choices in the plan.

## Target layout

| Path | Tech | Comes from | Role |
|---|---|---|---|
| `apps/client` | Next.js | laneta-client-main + laneta-lp-dev | Player app with the marketing pages merged in as a route group |
| `apps/admin` | Next.js | laneta-admin-main | Back office |
| `apps/api` | Next.js route handlers | laneta-server (Express) | REST API, admin API, signed webhooks; per-route wrappers (withAuth, withRole, withRateLimit, withApiKey, withErrors) |
| `apps/worker` | Node | laneta-server | Always-on, 1 replica: Socket.io (Redis adapter), node-cron schedulers, BullMQ consumers |
| `apps/telegram-bot` | Node | laneta-server/telegram-bot | Long polling in dev, webhook in prod |
| `packages/core` | TS | server/services/* | Shared business logic |
| `packages/db` | Prisma 7 | server Prisma schema | Schema, migrations, client |
| `packages/types` | TS | — | API and socket event contracts |
| `packages/markets` | TS | — | Per-market config (locale, currency, time zone, books) |
| `packages/ui` | React | client/admin | Shared components |
| `packages/config` | — | — | Shared tsconfig, eslint, tailwind |

Data: PostgreSQL and Redis. External services include Clerk, Resend, QStash, Tremendous, Genius, Chatbase, OpenAI, Perplexity, PostHog, Sentry and Telegram.

## Decisions already made

- No SMTP / Nodemailer in the new code. Errors go to Sentry; all email goes through Resend. The only SMTP mention allowed is `e2e/parity/offline-smtp.cjs`, which disables SMTP in the old server during parity runs.

## How we work

### Plan first, then wait for approval

Before changing anything in this repo (creating, editing or deleting files, installing packages, running migrations, committing, pushing, or changing git branches or config):

1. Read what you need and present a short plan: what will change, which files, and how you'll verify it.
2. Stop and ask for approval. Do not make any change until the user explicitly approves ("go ahead", "yes", "approved").
3. If the plan changes while you work (a new file, a different approach, an extra dependency), stop and ask again before doing the new part.

Reading files, searching and running read-only commands (git status, tests, type checks) need no approval.

### Pull requests and merges: only after explicit approval

Claude may open a pull request or merge anything **only after the user explicitly approves that specific action**.

- **Opening a PR:** ask first, naming the branch and the base. Open it only after a yes.
- **Merging** covers:
  - merging a PR on GitHub (`gh pr merge`)
  - any `git merge` between branches: `main` into a branch, a branch into `main`, or one feature branch into another
- **Approval covers exactly what was named.** "Merge `main` into the open branches" doesn't cover merging `auth` into `onboarding`. A conflict or a GitHub warning that shows up mid-task is not a reason to add a merge: stop, explain, and ask.
- **Undoing a merge** (reset or force-push of a pushed branch) also needs approval.

These commands are also set to "ask" in `.claude/settings.json`, so Claude Code prompts before running them.

This rule replaces any "never merge" wording elsewhere in this file or in the project skills: merging is allowed, but only after the user's explicit approval.

### Integration branch `dev` (since 2026-12-07)

`dev` is the integration branch. Every open feature branch has been merged into it, so features can be tested together before production.

- **New work starts from `dev`.** Branch from an up-to-date `dev`; the PR targets `dev`. This replaces "branch from `main`, PR into `main`" below until the user says otherwise.
- **Merging into `dev`** still needs the user's explicit approval for each PR. Before merging, merge the latest `dev` into the branch, resolve conflicts (keep both sides), and run lint, test and build.
- **Shipping to `main`:** one PR from `dev` into `main`, with a merge commit (not squash), only when the user asks for it. The older PRs into `main` stay open until then.
- **Deferred:** PostHog analytics events, until the user asks for them.

### One branch per functionality

Run each functionality (e.g. auth, onboarding, rewards) through the `/migrate` skill, which holds the step-by-step procedure. The rules it enforces:

- Present the plan, then wait for approval.
- **Independent PRs only.** Branch from an up-to-date `main` (`dev` during the integration round, see above); every PR targets `main` (`dev` during the integration round) and can be merged on its own. Never stack a branch on another unmerged branch.
- If a functionality depends on work that isn't merged into `main` yet, don't start it on top of that work: tell the user and pick something else (`/next`), or wait for the dependency to merge.
- Name the branch after the functionality, **without a `feat/` prefix** (e.g. `auth`, `onboarding`).
- Implement with tests, verify, document the step with `/build-log` (writes `docs/build-log/<date>-<branch>.md` and updates the index), update `docs/architecture/current-architecture.md` with `/architecture`, commit and push, and update `MIGRATION.md`.
- **Check dependencies before opening a PR** (`/pr-check`, part B): the branch contains the latest `main`, holds only this functionality's commits, and everything it uses already exists on `main` or in the branch itself. If the check fails, don't open the PR; report the blocker.
- **Ask before opening a pull request.** Open it only after the user says yes, with base `main` (`dev` during the integration round). Merge only after explicit approval (see above).

### Unit tests for every merged functionality

- Every new functionality must ship with unit tests covering its logic (in the package or app it lives in, run by that workspace's `test` script).
- After a functionality's branch is merged into `main`, check out the updated `main`, pull, and run the full suite with `/verify`. This catches regressions between functionalities, not just in the new one.
- Report the result to the user. If any test fails, stop, show the failing output, and propose a fix (following "Plan first") before starting the next functionality.

### Project skills and agent (`.claude/`)

| Use | When |
|---|---|
| `/migrate <functionality>` | Transfer one functionality end to end |
| `/next` | Choose what to transfer next, based on `MIGRATION.md` |
| `/verify` | Before commits and PRs, after merges, or for "did all tests pass?" |
| `/pr-check` | Before a PR: leftover scan and dependency check; `/pr-check update` brings the branch up to date with `main` |
| `/api-checks <functionality>` | Postman collection (only on request) |
| `/build-log` | After verify, before asking for a PR, and again after every later change to the branch: write the step's design, a Changelog entry for each change, and the full commit list to `docs/build-log/`. `/build-log sync` refreshes every step's status and the index timeline; `/build-log retro` rebuilds past steps. Runs automatically: a Stop hook (`.claude/hooks/build-log-check.sh stop`) keeps Claude from ending a turn while a feature branch has commits but no entry (a new feature), or commits after the entry's last logged commit, until `/build-log` has created or updated the entry and it is committed. The same script warns at SessionStart. `/verify` marks the entry merged after a merge |
| `/architecture` | After every feature (right after `/build-log`), and after every later change to `apps/` or `packages/`: update `docs/architecture/current-architecture.md` to match the branch's code and commit it on the branch. `/architecture target` re-syncs `target-architecture.md` from the diagram. Runs automatically: a Stop hook (`.claude/hooks/architecture-check.sh stop`) keeps Claude from ending a turn while a feature branch has `apps/` or `packages/` commits newer than its last update of the file. The same script warns at SessionStart |
| `/manual-test` | Start the API, expose it with ngrok, get a Clerk token, give curl examples |
| `legacy-mapper` agent | Reads `../La Neta- Old/` and returns a parity map, so the main session doesn't read old files |

`MIGRATION.md` is the progress tracker. Keep it in sync whenever a functionality changes status.

### Scope

- Make changes only inside this repo.
- The old repos in `../La Neta- Old/` are read-only: read them, never change them.
