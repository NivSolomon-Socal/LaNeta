# Player app against the new server: what breaks

| | |
|---|---|
| **Client** | `apps/client`, copied from `laneta-client-main` and upgraded to Next 16, React 19 and Clerk 7 (branch `client`) |
| **Server** | `apps/api` + `apps/worker` on `main` (`bf78b08`), to be hosted on GCP (hosting plan in `docs/hosting/`, not in git yet) |
| **Plan** | [old-client-support-plan.md](old-client-support-plan.md) |
| **Updated** | 2026-12-15 |

Only what breaks or needs a change is listed. Fixed on `client` so far: Clerk sign-in (SDK upgrade), the onboarding phone number, and the sports format (top events and event markets). Everything else the client uses works against the new server: checked by running all three apps locally ([local-dev.md](local-dev.md)).

## Tech stack

The client and the server share no code, so their versions only need to speak the same protocols.

| Layer | Client | Server | Compatible | Condition |
|---|---|---|---|---|
| Framework | Next.js 16.4.6, React 19.3.1 | `apps/api`: Next.js 16.4.6, React 19.3.1; `apps/worker`: plain Node | yes | Separate deployments, HTTP and Socket.io only |
| Auth | `@clerk/nextjs` 7.15 (Core 3) | `@clerk/backend` 3.34 verifies the token | yes | **Same Clerk instance** on both sides. The old client's `@clerk/nextjs` 6 (Core 2) can no longer sign in: fixed by the upgrade on `client` |
| REST | `fetch` + JSON, `Authorization: Bearer` | Next.js route handlers (was Express), same paths | yes | Except the 2 sports responses below |
| Sports data | Reads laneta-server's shapes: the raw feed (`Sport.SBClass…`) and its top-events names (`event_id`, `league_name`, `sport_code`) | laneta-server read the Caliente odds feed itself. `apps/api` reads the **La Neta sports service** (`SPORTS_API_URL`), or the feed directly for vendors in `SPORTS_FEED_VENDORS` | yes | Raw-feed routes keep the old shape. `GET /api/top-events` and `GET /api/sports/event/:id/markets` answer in the service's format, which `apps/client/src/lib/sports-format.ts` reads (fixed on `client`) |
| Realtime | `socket.io-client` 4.8 | `socket.io` 4.8 + Redis adapter on `apps/worker` | yes | Locally the worker has its own port: `NEXT_PUBLIC_SOCKET_URL`. On GCP the load balancer routes `/socket.io` to it |
| Database and cache | None: all data comes through the API | laneta-server: PostgreSQL (Prisma 7 + `@prisma/adapter-pg`) and Redis (`redis` 5, `ioredis`), managed by Railway (nothing in its repo). New: same Prisma on Cloud SQL, `ioredis` on Memorystore | yes | The user data must be copied to Cloud SQL first: issue 6 |
| Hosting | TBD (the old client ran on Railway) | GCP Cloud Run behind Cloudflare and a Google load balancer | with changes | Issues 1–2 and Required config |

## Blocking

| # | Problem | Effect | Fix | Where |
|---|---|---|---|---|
| 1 | **Rate limit can't see the user's IP on GCP.** `apps/api/lib/rate-limit.ts` reads only `X-Real-IP` in production. Railway set it; Cloudflare and Google's load balancer don't | One shared `ip:unknown` bucket: **100 requests a minute for the whole site** | Read `CF-Connecting-IP`, trusted only from Cloudflare | `rate-limit-gcp` |
| 2 | **The client's own route handlers share one IP.** `user/me`, `onboarding`, `tracking`, `alerts/toggle`, `subscription`, `rewards/*` go through `apps/client/src/app/api/*`, so the API sees the client server's IP | Even after fix 1, those users share one limit | Count signed-in requests per verified Clerk user | `rate-limit-gcp` |
| 6 | **User data is still in the Railway PostgreSQL.** | `GET /api/user/me` creates an empty row for an existing Clerk user: onboarding again, no points, watchlist or comments | `pg_dump` / restore into Cloud SQL, then `prisma migrate deploy` (all 23 laneta-server migrations are identical in `packages/db`) | `db-cutover` |
| 7 | **Rewards isn't on `main`.** The 9 `/api/rewards/*` routes are missing | The client checks once per session (`RewardsAvailabilityProvider`). While the API is missing, `/rewards` shows laneta-server's default route and missions (seed copy) for a user with 0 points, navigation stays clickable, and only the write actions are disabled (claim, social follow, Telegram, feedback; the saved referral waits) | Merge #63 and #64: the client switches to the real data by itself | on hold (user) |

## Required config

| Where | Variable | Value |
|---|---|---|
| client | `NEXT_PUBLIC_CALIENTE_API_URL` | The public API domain (the load balancer routes `/api` and `/socket.io` from it) |
| client | `NEXT_PUBLIC_SOCKET_URL` | Unset on GCP. Locally `http://localhost:4100` |
| client | `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Needed at build time too (CI, the Docker image) |
| `api` | `ALLOWED_ORIGINS` | The client's origin. Set it explicitly: the default list holds Railway domains |
| `worker` | `CORS_ORIGINS` | The client's origin. The worker won't start in production without it |
| `api` + `worker` | `CLERK_AUTHORIZED_PARTIES` | The client's origin, plus the other frontends |
| `api` + `worker` | `UNSUBSCRIBE_SECRET` | Same as laneta-server, so links in emails already sent keep working |

## Behaviour that changed

- **Watchlist:** an event that has already started can't be added, and the 10-item limit counts upcoming events only.
- **Affiliate click fallback is missing.** laneta-server saved an organic `clickId` for users without one. Until it is ported (`click-fallback`), attribution for those users is lost.
- **Server-side PostHog events aren't sent** (`user_logged_in`, `affiliate_tracking_saved`, `user_profile_updated`, `onboarding_completed`, `alerts_toggled`, `watchlist_item_added`, `watchlist_item_removed`, `watchlist_target_odds_updated`). They come with analytics #72, on hold. Browser PostHog works.
- **The OG image route** (`/api/og/comment/:id`) is behind sign-in, so link previews get a redirect. Same as the old client.
