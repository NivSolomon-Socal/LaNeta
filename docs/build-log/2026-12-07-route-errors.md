# Route errors: `withErrors` inside `withAuth`, `withRole` and `withApiKey`

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `route-errors` (from `dev`) |
| **PR** | [#48](https://github.com/NivSolomon-Socal/LaNeta/pull/48) → `dev` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-07 |
| **Last logged commit** | `e76fa57` route-errors: architecture and MIGRATION.md - wrappers include withErrors |
| **Tests** | api 321, core 350, redis 38, sports 85, db 2; worker 11 skipped (2026-12-07) |
| **Depends on** | `errors` (`withErrors`, `reportError`) and `auth` (`lib/auth.ts`), both in `dev` |

## Why
Only `/api/health` used `withErrors`. In every authenticated route, an error thrown outside the route's own try/catch, or by the auth step itself (the user lookup when the database is down), reached Next.js's default error handling instead of our `{ success: false, error }` JSON, and was reported without the user. The architecture doc's gaps table listed folding `withErrors` into the auth wrappers as the follow-up.

## Goals
1. A throw in the handler or in the auth step answers `500 { success: false, error: "Internal server error" }`, never the error's message.
2. It is reported exactly once through `reportError`, with the signed-in user's id when known and a `where`.
3. 401 / 403 / 404 / 400 answers are unchanged.
4. Routes that already catch and answer their own errors behave as before.

## Non-goals
- Webhook routes (Clerk, Resend): they don't use these wrappers and keep their own error handling, because Svix retries depend on 500 vs 200.
- Removing the routes' own catch-and-log blocks, or naming `where` per route.

## Anti-goals
- A double report for one error (`withRole` over `withAuth`).
- An internal message (database host, Prisma text) in a response body.

## Design
### Wrappers (`apps/api/lib/auth.ts`)
- `withAuth` is now `withErrors(async (req, ctx, scope) => …)`. After loading the user it sets `scope.userId = user.id`; for a `pending` user (`allowMissingUser`) it sets `scope.clerkId`. API-key requests have no user.
- `withRole` builds on `withAuth`, so it gets the catch once, no second `withErrors`.
- `withApiKey` is wrapped in `withErrors` too.
- New option `where` on all three (`{ where?: string }`; for `withApiKey` the second argument). Default: the request path, as in `withErrors`.

### `withErrors` (`apps/api/lib/errors.ts`)
- The handler gets a third argument, `scope: ReportScope` (`{ userId?, clerkId? }`), spread into `reportError`'s context. Existing two-argument handlers (`/api/health`) work unchanged.
- `reportError` puts `userId` on the Sentry scope (`setUser({ id })`) and passes `clerkId` as extra context, logged once through `@laneta/core/errors`.

### Unchanged
- The `Authentication is not configured` 500 (no Clerk key) is a returned response, not a throw.
- `onRequestError` still reports throws in routes without a wrapper (sports, top events); the wrappers now catch first everywhere else.

## Calls made by Claude
- `where` defaults to the request path instead of naming every route (no route files edited) (2026-12-07).
- A `pending` user's Clerk id goes into the report as context, since there is no User id yet (2026-12-07).
- `withErrors` gets a mutable `scope` argument rather than a separate wrapper, so there is one catch implementation (2026-12-07).
- Left the `Last updated` line of `current-architecture.md` alone so parallel branches into `dev` merge without conflicts there (2026-12-07).

## Changelog

### 2026-12-07: first version
- **Why:** the architecture gaps table's `withErrors` follow-up. **Asked by:** the user (approved plan).
- **Changed:** thrown errors in `withAuth` / `withRole` / `withApiKey` routes, and in the auth step, now answer the generic JSON 500 and are reported once with the user id; before, they fell through to Next.js. New `where` option.
- **Commits:** `2d549d2` route-errors: withErrors inside withAuth, withRole and withApiKey; `e76fa57` route-errors: architecture and MIGRATION.md - wrappers include withErrors
- **Files:** `apps/api/lib/errors.ts` (scope argument), `apps/api/lib/auth.ts` (wrappers), `apps/api/lib/auth.test.ts`, `apps/api/app/api/route-errors.test.ts`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** api 313 → 321. `auth.test.ts` "errors inside the wrappers" (6): each wrapper's throwing handler gives the generic 500 and one report (user id, Clerk id for pending, none for API key); a failed user lookup gives the generic 500; 401 / 403 unchanged and unreported. `route-errors.test.ts` (2): `GET /api/admin/stats` and `GET /api/watchlist` answer the generic JSON 500 when core throws while loading the user; a route's own catch keeps `Failed to get stats` and the wrapper reports nothing.
- **Checked:** `pnpm lint`, `pnpm test`, `pnpm build` green, against a separate test database.

## Implementation
| Path | Role |
|---|---|
| `apps/api/lib/errors.ts` | `withErrors(handler, where?)` with `ReportScope` |
| `apps/api/lib/auth.ts` | `withAuth`, `withRole`, `withApiKey` include `withErrors` |
| `apps/api/lib/auth.test.ts` | Wrapper error tests |
| `apps/api/app/api/route-errors.test.ts` | Admin and user routes when core throws |

Commits, oldest first:
- `2d549d2` 2026-12-07 route-errors: withErrors inside withAuth, withRole and withApiKey
- `e76fa57` 2026-12-07 route-errors: architecture and MIGRATION.md - wrappers include withErrors

## Verification
`pnpm lint`, `pnpm test` (api 321, core 350, redis 38, sports 85, db 2; worker 11 skipped) and `pnpm build` green on 2026-12-07.

## Open issues & follow-ups
- Name `where` per route if request paths with ids make Sentry grouping noisy.
