# Route rate limits: per-user limits on station claim, PATCH /me, admin role and delete

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `route-rate-limits` |
| **PR** | → `dev` (opened with this step) |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `5799cce` route-rate-limits: MIGRATION.md - per-user rate limits on claim, PATCH /me, admin role/delete |
| **Tests** | db 2, core 350, redis 38, sports 85, api 332, worker 11 skipped (2026-12-07) |
| **Depends on** | `redis` (`lib/rate-limit.ts`, `proxy.ts`), `user-profile`, `rewards-points-core`, `admin-core` (the routes), all on `dev` |

## Why
`redis` brought the general per-IP limit on every `/api/*` route and the `withRateLimit` / `checkRateLimit` building blocks, but the routes that laneta-server limited more tightly still said "Not ported yet: the rate limit". Without them a player can claim reward stations (each claim creates an admin task) or hammer profile updates at 100 per minute, and a superadmin token can change roles or delete users at the same rate.

## What we verified (2026-12-07)
- `laneta-server/middleware/rateLimiter.js`: `strictRateLimit` 2 per hour, `sensitiveRateLimit` 10 per minute, both keyed by `req.ip`, 429 `{ success: false, error: { message, retryAfter } }` with `Retry-After` and `X-RateLimit-*`.
- `routes/rewards.js`: `POST /stations/:id/claim` uses `strictRateLimit` (comment: each claim creates an admin task). `routes/user.js`: `PATCH /me` uses `sensitiveRateLimit`. `routes/admin.js`: `PATCH /users/:id/role` and `DELETE /users/:id` use `sensitiveRateLimit` after `requireRole('superadmin')`.
- `apps/api/lib/rate-limit.ts` on `dev` already has the presets (`RATE_LIMITS.strict` / `sensitive`), the 429 body (`error` is a string) and `checkRateLimit` with a custom key.

## Goals
1. Station claim: 2 per hour; `PATCH /api/user/me`, admin role change and admin delete: 10 per minute.
2. Counted per signed-in user, so users behind one IP don't share a bucket; by IP only when there's no user (internal API key).
3. Auth runs first: no token is still 401, a wrong role still 403, and those calls don't count.
4. An over-limit request does no work (no DB write, no Clerk call).
5. Same 429 body and headers as the proxy; `RATE_LIMIT_ENABLED=false` turns it off.

## Non-goals
- Limits on routes not ported yet (`/admin/email/test`, `/admin/hot-games/trigger`, `/admin/notifications/broadcast`, top-events regenerate): they come with their routes.

## Anti-goals
- A 429 that hides a 401, or a rejected request that still saves or deletes something.

## Approaches
**A. `withRateLimit` around `withAuth` with a key function.** The key would need the user before auth runs (decode the token twice), and the limit would run before the 401.
**B. `withUserRateLimit` inside `withAuth` / `withRole` (picked).** Gets the verified `auth` context, so it runs after the auth checks and before the handler. Picked by Claude, following the approved plan (count after auth).

## Design
### API
- `lib/rate-limit.ts`: `withUserRateLimit(policy, handler)` wraps an authed handler `(req, auth, ctx)`. Key `user:<clerkId>` when `auth` has a Clerk id (signed-in or pending user), otherwise the IP key (`ipKey`, same rules as the proxy: not counted without an IP outside production). Calls `checkRateLimit`, returns its 429 as is, or adds `X-RateLimit-Limit` / `X-RateLimit-Remaining` to the handler's response with `withHeaders`.
- `POST /api/rewards/stations/:id/claim`: `withAuth(withUserRateLimit(RATE_LIMITS.strict, …))`.
- `PATCH /api/user/me`: `withAuth(withUserRateLimit(RATE_LIMITS.sensitive, …), { allowMissingUser: true })`.
- `PATCH /api/admin/users/:id/role`, `DELETE /api/admin/users/:id`: `withRole(SUPERADMIN, withUserRateLimit(RATE_LIMITS.sensitive, …), { allowApiKey: true })`: the role check runs before the limit.
- Buckets are per policy (`sensitive:user:<id>`), so `PATCH /me` and admin actions by the same person share the 10/min `sensitive` bucket, as in laneta-server (one prefix per limiter).
### Config
No new env vars. `RATE_LIMIT_ENABLED=false` turns these off with the rest; Redis (`REDIS_URL`) shares counts across instances.

Changed from laneta-server: counted per user instead of per IP (users on one carrier IP don't block each other); the 429 `error` is the string already used by the proxy.

## Calls made by Claude
- Key on the Clerk id (also covers a `pending` user on `PATCH /me`) rather than our user id (2026-12-07).
- `PATCH /me` and admin role/delete share the `sensitive` bucket per user, as laneta-server's single `rl:sensitive` prefix did (2026-12-07).
- Internal API key calls are counted by IP, like laneta-server (2026-12-07).

## Changelog

### 2026-12-07: per-user limits on the four routes
- **Why:** parity with laneta-server's strict/sensitive route limits. **Asked by:** the user (approved plan, PR into `dev`).
- **Changed:** claim → 429 after 2 per hour per user; `PATCH /me`, admin role, admin delete → 429 after 10 per minute per user. Before: only the general 100/min per IP.
- **Commits:** see Implementation.
- **Files:** `apps/api/lib/rate-limit.ts` (`withUserRateLimit`), the four `route.ts` files, `apps/api/app/api/rate-limited-routes.test.ts` (new).
- **Tests:** api 313 → 332 (19 new in `rate-limited-routes.test.ts`).
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green on a separate test database (`laneta_test_route_rate_limits`).

## Implementation
- `465a0ed` route-rate-limits: per-user limits on station claim, PATCH /me, admin role and delete
- `44e6430` route-rate-limits: architecture - per-user route limits, withUserRateLimit
- `5799cce` route-rate-limits: MIGRATION.md - per-user rate limits on claim, PATCH /me, admin role/delete

| File | What |
|---|---|
| `apps/api/lib/rate-limit.ts` | `withUserRateLimit`; strict preset comment names the claim |
| `apps/api/app/api/rewards/stations/[id]/claim/route.ts` | strict, per user |
| `apps/api/app/api/user/me/route.ts` | `PATCH`: sensitive, per user |
| `apps/api/app/api/admin/users/[id]/role/route.ts` | sensitive, per admin |
| `apps/api/app/api/admin/users/[id]/route.ts` | `DELETE`: sensitive, per admin |
| `apps/api/app/api/rate-limited-routes.test.ts` | Per route: limit count and 429 body/headers, per-user buckets, 401 first and not counted, limits off; a blocked `PATCH /me` saves nothing; a blocked delete doesn't call Clerk; API key calls counted by IP |

## Verification
In-memory limiter in tests (`setRateLimiter(new MemoryRateLimiter())`). Full suite on 2026-12-07: db 2, core 350, redis 38, sports 85, api 332 passed; worker 11 skipped. Lint and build green.
