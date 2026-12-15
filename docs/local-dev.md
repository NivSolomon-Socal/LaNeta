# Run the full stack locally

How to run the player app, the API and the worker together on your machine, before anything goes to GCP.

| App | Port | What it is |
|---|---|---|
| `apps/client` | 3000 | Player web app (Next.js 16) |
| `apps/api` | 4000 | REST API (Next.js route handlers) |
| `apps/worker` | 4100 | Socket.io (live notifications), cron jobs, email queue |

In production the load balancer serves `/api` and `/socket.io` on one domain. Locally they are two ports, so the client gets the socket address from `NEXT_PUBLIC_SOCKET_URL`.

## 1. Prerequisites

- Node 22 or later, and pnpm (`corepack enable`).
- PostgreSQL and Redis running locally. With Homebrew: `brew install postgresql@17 redis`, then `brew services start postgresql@17` and `brew services start redis`.
- Access to the La Neta **development** instance in Clerk (Dashboard → API keys).

## 2. Install and set up the database

```bash
pnpm install
createdb laneta_dev
DATABASE_URL="postgresql://$USER@localhost:5432/laneta_dev" pnpm --filter @laneta/db db:deploy
DATABASE_URL="postgresql://$USER@localhost:5432/laneta_dev" pnpm --filter @laneta/db db:seed
```

`db:deploy` applies every migration. `db:seed` adds the reference data: subscription plans and the banned-words list for comments.

Without the `DATABASE_URL=…` prefix, the `@laneta/db` commands use `packages/db/.env` (Prisma loads it with `dotenv`). Check which database it points to before running them that way; a value set in the shell always wins.

## 3. Env files

Copy each example and fill in the values. All three use the same Clerk development instance and the same local Postgres and Redis.

```bash
cp apps/api/.env.example    apps/api/.env.local
cp apps/worker/.env.example apps/worker/.env.local
cp apps/client/.env.example apps/client/.env.local
```

| File | Fill in |
|---|---|
| `apps/api/.env.local` | `DATABASE_URL`, `REDIS_URL`, the Clerk keys, `SPORTS_API_URL` / `SPORTS_API_KEY` / `SPORTS_VENDORS`, `INTERNAL_API_KEY`, `UNSUBSCRIBE_SECRET` |
| `apps/worker/.env.local` | `DATABASE_URL`, `REDIS_URL`, `CLERK_SECRET_KEY` (and `CLERK_JWT_KEY` if you have it) |
| `apps/client/.env.local` | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY`. Keep `NEXT_PUBLIC_CALIENTE_API_URL=http://localhost:4000` and `NEXT_PUBLIC_SOCKET_URL=http://localhost:4100` |

The `.env.local` files are gitignored. Never commit them.

The worker's scheduled jobs that read sports data and send email (hot-game alerts, odds alerts) stay off until you set `API_URL` in `apps/worker/.env.local`. Leave it unset unless you mean to test them: they send real email through Resend.

## 4. Start

```bash
pnpm dev
```

Turbo starts all three apps. Open http://localhost:3000.

Checks:

- http://localhost:4000/api/health → `{"status":"ok", ...}`
- http://localhost:4100/health → `{"status":"ok","redis":"ok", ...}`

## 5. Sign in

Sign in with Google or email on the sign-in page, using an account in the Clerk development instance. The Clerk webhook can't reach `localhost`, so the user row is created by the first `GET /api/user/me` instead. That happens on its own after sign-in.

A new user goes to onboarding first.

## Known gaps (until their branches land)

| What you see | Why | Fixed by |
|---|---|---|
| Onboarding fails with "phoneNumber is required" | The form doesn't ask for a phone number yet | `client-onboarding-phone` |
| Event page shows "404 Pagina no encontrada" | The client reads the old market format | `client-sports-format` |
| Dashboard top events missing | Same: old top-events field names | `client-sports-format` |
| `/api/rewards/*` answers 500 | Rewards isn't on `main` yet | Rewards #63, #64 (on hold) |
| First dashboard load takes ~30 s | The sports service's top events are cold; the next loads are cached | — |

## Troubleshooting

- **Sign-in says the Clerk SDK is outdated:** `apps/client` must be on `@clerk/nextjs` 7. Run `pnpm install` again.
- **Bell never shows notifications:** check `NEXT_PUBLIC_SOCKET_URL` in `apps/client/.env.local` and that http://localhost:4100/health answers. Restart the client after changing a `NEXT_PUBLIC_*` value: they are built into the page.
- **Worker exits with "REDIS_URL is not set":** `apps/worker/.env.local` is missing or doesn't set it.
