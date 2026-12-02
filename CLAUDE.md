# La Neta: rules and context for Claude

## Project goal

We are migrating La Neta from 4 old repos into this pnpm + Turborepo monorepo, **one functionality at a time**.

- Old repos (read-only reference): `../La Neta- Old/`
  - `laneta-server`: Express + Prisma backend, including the Telegram bot
  - `laneta-client-main`: Next.js player web app
  - `laneta-lp-dev`: Next.js marketing / landing pages
  - `laneta-admin-main`: Next.js admin back office
- Target architecture (source of truth): https://claude.ai/artifact/8jHJyLiKmeKPzRoAq8bP5Z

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

### One branch per functionality

For each functionality (e.g. auth, onboarding, rewards):

1. Read the relevant old code and present the plan.
2. After approval, create a branch from `main`. Name it after the functionality, **without a `feat/` prefix** (e.g. `auth`, `onboarding`).
3. Implement it with tests.
4. Verify: install, lint/type-check, test, build, and run the app where relevant.
5. Document the step with the `build-log` skill (`/build-log`): it writes `docs/build-log/<date>-<branch>.md` (specs + implementation) and updates the index. Commit it on the same branch.
6. Commit and push the branch.
7. **Ask before opening a pull request.** Open it only after the user says yes. Never merge it.

### Scope

- Make changes only inside this repo.
- The old repos in `../La Neta- Old/` are read-only: read them, never change them.
