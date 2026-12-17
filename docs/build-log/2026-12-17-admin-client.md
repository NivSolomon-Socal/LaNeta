# Admin app: `laneta-admin-main` as `apps/admin`, on Next 16 and Clerk 7, with features that have no API shown as disabled

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `admin-client` |
| **PR** | [#85](https://github.com/NivSolomon-Socal/LaNeta/pull/85) → `client` |
| **Dates** | started 2026-12-17 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `4c6cc55` admin-client: architecture - nav opens disabled features, API messages in toasts, socket after access check |
| **Tests** | admin 48, core 712 (5 skipped), api 531, client 84, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-17) |
| **Depends on** | the admin API (#68, merged); the client step's local setup (`docs/local-dev.md`) |
| **Stacked on** | `client` (#75), at the user's request; `client` with #76 was merged in on 2026-12-17 |

## Why

The admin back office (`laneta-admin-main`) was still a separate repo on Next 14 and Clerk 6, pointed at laneta-server. The admin API was ported to `apps/api` in #68, but there was no UI for it in the monorepo. This step moves the whole admin frontend into `apps/admin` so it runs locally against `apps/api` and `apps/worker`, next to the player app.

## What we verified (2026-12-17)
- Every `/api/admin/...` URL the old app calls (`src/lib/api.ts`), checked against the route folders in `apps/api/app/api/admin` on this branch. Campaigns (#71), rewards (#64), Tremendous (#63), `stats/trends` (daily stats removed 2026-12-09), reports and support tickets (removed in db-changes #18), and `email/promotion|broadcast|re-engagement` have no route. Everything else exists.
- The admin branch's own parity pass (build log `2026-12-07-admin-core.md`, 2026-12-13) already matched the response shapes of the existing routes to what this app reads. It left two frontend issues: `admin: null` audit rows (API key or deleted admin), and the user detail's `segment: null`.
- `apps/api` CORS allows `http://localhost:3001` by default. The worker reflects any origin locally when `CORS_ORIGINS` is unset.

## Goals
1. Every page, link and button of the old admin app is in `apps/admin`. Nothing is dropped.
2. A feature whose API isn't in `apps/api` is visible but can't be used. Its links and buttons are disabled with the reason as a tooltip, and its pages render under a reason line with every control disabled.
3. A disabled feature sends no request to the API.
4. Same framework versions as `apps/client` (Next 16.4.6, React 19.3.1, Clerk 7.15.0, TypeScript 6.0.3).

## Non-goals
- Adapting the campaigns, rewards and Tremendous pages to their new APIs. That happens when each PR lands and its flag is turned on. The campaign API now has steps and scheduling, so that page needs real work.
- A shared `packages/ui`. Admin uses shadcn/Radix and the client uses its own atoms, so they share almost nothing.
- Admin-only scheduler status and the hot-games scheduler card. Both depend on the worker publishing cron status (see the admin build log).

## Anti-goals
- A request to a route that doesn't exist from a disabled feature. `lib/api.ts` refuses it before it is sent, and this is tested.
- A disabled feature hidden from admins.
- A feature marked enabled whose routes aren't all in `apps/api`. `features.test.ts` fails in that case.

## Approaches
**A. Own app, `apps/admin` (picked).** It matches the target layout in CLAUDE.md, deploys on its own, and keeps admin libraries (Monaco, Recharts, Radix, React Query) out of the player bundle. The user picked this.
**B. `/admin` inside `apps/client`.** One deploy, but two UI kits in one app and admin on the player domain.

To keep disabled features visible, the user asked that admins see them but not be able to use them ("disabled btn's & links"). A replacement "not available" card was considered and dropped.

## Design
### Feature list (`apps/admin/src/lib/features.ts`)
`FEATURES` maps 19 feature ids to `{ enabled, reason?, routes }`. `routes` are folders under `apps/api/app/api/admin`, with `[id]` for dynamic segments. Off: `statsTrends`, `emailSends`, `campaigns` (#71), `rewards` (#64), `tremendous` (#63), `reports`, `support`. Everything else is on. `featuresForUrl` and `blockedFeatureForUrl` match a request path against the routes.

### Disabled UI (`apps/admin/src/components/feature.tsx`)
- `FeatureLink` is a normal `next/link` when the feature is on. When it's off, it renders a `span role="link" aria-disabled` with the same classes, at 50% opacity with `cursor-not-allowed`, and a tooltip giving the reason. It's used for the sidebar and the emails page's link to campaigns.
- `FeatureButton` is a shadcn `Button`. When the feature is off, it's disabled inside a span that carries the tooltip.
- `FeatureArea` wraps a page or section. When the feature is off, it shows a reason line, then the children inside an `inert` wrapper and a disabled `<fieldset>`, under a `QueryClientProvider` whose queries default to `enabled: false`. The layout stays and nothing can be used.
  - It's used through route layouts for `/campaigns`, `/rewards`, `/reports` and `/support`, for the dashboard's trends charts (kept visible while off), and for the promotion, broadcast and re-engagement cards on `/emails`.
  - The campaigns layout picks the feature from the path: `/campaigns/templates` (the system email templates, whose API exists) is gated on `emailTemplates` and works; the rest of `/campaigns` on `campaigns`. The templates page has its own sidebar and command palette entry; the sidebar highlights the longest matching link.
- In the command palette, pages of disabled features are listed as disabled buttons with the reason as a `title`; Enter on one does nothing.
- The segments page's own re-engagement button is a `FeatureButton` (`emailSends`).
- The sidebar's support count query runs only if `support` is on. The trends query and the campaign audience preview check their flags.

### API client (`apps/admin/src/lib/api.ts`)
An axios request interceptor throws `FeatureDisabledError` for a URL that belongs to a disabled feature, so the request never leaves the browser. The base URL comes from `NEXT_PUBLIC_API_URL` (default `http://localhost:4000`).

### Realtime (`apps/admin/src/lib/socket.ts`)
- Socket.io's `auth` is a callback that asks Clerk for a fresh token on every connection attempt. The old app sent its first token forever, and Clerk tokens last a minute.
- A connection the worker refuses is retried after 1s, 2s, 5s, 10s, then every 30s. A dropped connection is left to socket.io's own reconnection.
- On connect, the socket joins `join:admin`.
- The URL comes from `NEXT_PUBLIC_SOCKET_URL`, then `NEXT_PUBLIC_API_URL`.

### Auth
- `src/proxy.ts`, Next 16's name for middleware, protects everything except `/sign-in`.
- Admin access is checked by the dashboard layout calling `GET /api/admin/stats` (`useAdminVerify`): 401/403 or no token → "Access Denied"; any other failure (API down, network, CORS, 429, 5xx) → "Can't reach the API" with a Try again button (`src/lib/http-errors.ts`).
- System Health is superadmin only in the API (as in laneta-server): a plain admin sees "available to superadmins only" instead of a blank page, and a 403 isn't retried.
- Clerk 7: `afterSignOutUrl="/sign-in"` moved from `UserButton` to `ClerkProvider`.

### Config (`apps/admin/.env.example`)
- `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `CLERK_SECRET_KEY` come from the same Clerk instance as the other apps.
- `NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in`
- `NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/`
- `NEXT_PUBLIC_API_URL` defaults to `http://localhost:4000`.
- `NEXT_PUBLIC_SOCKET_URL` is set locally (`http://localhost:4100`) and unset in production.
- The worker's `.env.example` now shows `CORS_ORIGINS=http://localhost:3000,http://localhost:3001`.

### Changes from the old app
- Audit log rows with `admin: null` show "API key or deleted admin" instead of crashing the page.
- The user detail's `segment` is typed `string | null`; referred users without points show "—" (the API returns `points: null`).
- The users list shows avatars again: `@laneta/core/admin` `listUsers` selects `imageUrl` (laneta-server did; CSV columns unchanged).
- The segments page's suppression text says what `POST /email/suppress` does (dead users; 5+ unopened is the weekly job).
- The dev server runs on port 3001, the app is named `@laneta/admin`, and `lint` runs `tsc --noEmit`.

## Ops, in order
1. Locally, copy `apps/admin/.env.example` to `.env.local` with the Clerk keys used by the other apps, then run `pnpm dev` in `apps/admin` (or from the root with Turbo).
2. Before deploying, add the admin origin to the worker's `CORS_ORIGINS` (and to the API's `ALLOWED_ORIGINS` if it's set).

## Calls made by Claude
- Feature flags are static in code, not probed at runtime, so the behaviour is predictable and reviewable. The test flags when a disabled feature's routes have all landed (2026-12-17).
- A disabled feature with all its routes present fails `features.test.ts`, as a reminder to turn it on (2026-12-17).
- The reason texts and the "API key or deleted admin" label (2026-12-17).
- The old app's sidebar and command palette are kept as they were. The palette has no campaigns or rewards entries, as in the old app (2026-12-17).
- Tailwind 3, shadcn, axios and React Query are kept. There is no `packages/ui` (2026-12-17).

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #85 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `893036a` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: review fixes, open navigation, PR #85 into `client`
- **Why:** a code review of the branch found one bug and four small issues; the user then asked to open the disabled pages from the menu, make every menu entry look the same, and mention Chatbase on the support page. **Asked by:** the user.
- **Changed:**
  - Command palette: the search could show results of an older query (the debounce timer and in-flight request were never cancelled). Fixed.
  - The admin socket opened for any signed-in user before the access check; it now opens only for a verified admin, and `isConnected` resets on cleanup.
  - The socket URL falls back to the worker port (4100), not the API port.
  - Error toasts show the API's message for a 4xx, a wait hint for a 429, or the reason a feature is off (`errorMessage`); a 5xx body is never shown.
  - Sidebar and Cmd+K entries for disabled features are real links (`FeatureLink navigable`), so Rewards, Reports, Campaigns and Support open, inert under their reason line. Entries are no longer dimmed.
  - The support reason now says it will be replaced by Chatbase.
  - Corrected the stale `segment` note on `GET /api/admin/users`.
  - Merged `client` (with #77) into the branch, and removed 14 unrelated docs files that the merge had added; they went to the `docs` branch.
- **Commits:** `bee53e1`, `abe74a3`, `253de85`, `4c6cc55`.
- **Tests:** admin 48 passed, `tsc --noEmit` clean, full repo `pnpm turbo run lint test` 18/18.
- **Checked:** the app was started locally (API, worker, admin) and the Clerk keys were fixed; a signed-in click-through is still open.

### 2026-12-17: fixes from a full check
- **Why:** the user asked for a comprehensive check and then for all its findings to be fixed. **Asked by:** the user.
- **Changed:**
  - The segments page's re-engagement button (no API) was a plain button whose click showed an error toast; it is a disabled `FeatureButton` now.
  - The system email templates page sits under `/campaigns`, so disabling campaigns had made it unusable although its API exists; the campaigns layout now gates `/campaigns/templates` on `emailTemplates`, with a sidebar and palette entry.
  - The access check said "Access Denied" for any error; it now says so only for 401/403 and offers a retry otherwise.
  - System Health shows a superadmin-only message to plain admins instead of a blank page.
  - The users list returns `imageUrl` (`packages/core`), so avatars show.
  - Referral points show "—" instead of a bare "+".
  - The command palette no longer closes on Enter over a disabled page.
- **Commits:**
  - `c2a6f15` admin-client: admin users list returns imageUrl
  - `389f480` admin-client: email templates usable, re-engagement button on segments disabled
  - `9270002` admin-client: access check tells a refusal from an unreachable API; system page and referral points
  - `3baa667` admin-client: command palette links email templates, Enter on a disabled page does nothing; render tests
  - `b3ce973` admin-client: architecture - access check states, email templates page, system health for superadmins
- **Files:** `packages/core/src/admin/users.ts` (+ test), `apps/admin/src/app/(dashboard)/{layout,segments/page,system/page,users/[id]/page,campaigns/layout,campaigns/templates/page}.tsx`, `apps/admin/src/hooks/useAdminVerify.ts`, `apps/admin/src/lib/http-errors.ts`, Sidebar, CommandPalette, `docs/architecture/current-architecture.md`.
- **Tests:** admin 28 → 47.
  - `feature.test.tsx`: every disabled page server-rendered with no data (inert, reason, no crash), the campaigns layout keeps templates usable, the client sends no disabled request.
  - `http-errors.test.ts`; core `listUsers` returns `imageUrl`.
- **Checked:** full repo `turbo lint test` ✅ (18/18 tasks), admin `tsc`, `vitest` 47 and `next build` ✅.

### 2026-12-17: first version
- **Why:** move the admin frontend into the monorepo. **Asked by:** the user ("transfer all the admin frontend", "when the feature can fall in error make the btn or link as disabled", "the admin can see the feature but can't use it", on a local `admin-client` branch from `client`).
- **Changed:** new app `apps/admin` with every page of `laneta-admin-main`. Features without an API are visible and disabled, and the requests they would make are refused. The socket refreshes its token on each attempt and retries refused connections. Audit log rows can have no admin.
- **Commits:**
  - `0d0d5b2` admin-client: move laneta-admin-main into apps/admin on Next 16, React 19 and Clerk 7
  - `61daaf1` admin-client: show features without an API as disabled
  - `e4423ed` admin-client: audit log rows without an admin, nullable user segment
  - `e173f0c` admin-client: fresh token for every socket connection, retry refused ones
  - `612c884` admin-client: Next 16 agent rules for apps/admin, as in apps/client
  - `9e52f9d` admin-client: architecture - apps/admin with disabled features
  - `22ddfff` admin-client: MIGRATION.md - admin back office in progress
- **Merge:** `b702d8d` merged `client` into `admin-client` after #76. It was made by another session, not by this step's work.
- **Files:** `apps/admin/**`, `docs/architecture/current-architecture.md` (`apps/admin` section, env vars, gaps), `MIGRATION.md` (admin back office → wip), `apps/worker/.env.example` (the admin origin in the `CORS_ORIGINS` example), `pnpm-lock.yaml`.
- **Tests:** admin 0 → 28.
  - `features.test.ts`: routes vs `apps/api`, every API client URL in exactly one feature, blocking.
  - `socket.test.ts`: fresh token per attempt, backoff, stop on disconnect.
- **Checked:** `tsc --noEmit` ✅, `vitest` 28 ✅, and `next build` ✅ (24 routes). Live checks against the running API are listed under Verification.

## Implementation
| Path | Role |
|---|---|
| `apps/admin/src/lib/features.ts` | Feature list, URL → feature matching, `FeatureDisabledError` |
| `apps/admin/src/components/feature.tsx` | `FeatureLink`, `FeatureButton`, `FeatureArea` |
| `apps/admin/src/app/(dashboard)/{campaigns,rewards,reports,support}/layout.tsx` | Wrap disabled sections in `FeatureArea` |
| `apps/admin/src/lib/api.ts` | Admin API client; interceptor refuses disabled features' URLs |
| `apps/admin/src/lib/socket.ts`, `src/hooks/useAdminSocket.ts` | Admin socket with a fresh token per attempt and retries |
| `apps/admin/src/proxy.ts` | Clerk protection (Next 16 proxy) |
| `apps/admin/src/app/(dashboard)/**` | The old app's pages, unchanged except for the gating and the audit-log fix |

- Next 16.4.6, React 19.3.1, @clerk/nextjs 7.15.0, TypeScript 6.0.3, Tailwind 3.4, @tanstack/react-query 5, vitest 5.
- Commits, oldest first:
  - `0d0d5b2` 2026-12-17 admin-client: move laneta-admin-main into apps/admin on Next 16, React 19 and Clerk 7
  - `b702d8d` 2026-12-17 merge: client into admin-client (after #76)
  - `61daaf1` 2026-12-17 admin-client: show features without an API as disabled
  - `e4423ed` 2026-12-17 admin-client: audit log rows without an admin, nullable user segment
  - `e173f0c` 2026-12-17 admin-client: fresh token for every socket connection, retry refused ones
  - `612c884` 2026-12-17 admin-client: Next 16 agent rules for apps/admin, as in apps/client
  - `9e52f9d` 2026-12-17 admin-client: architecture - apps/admin with disabled features
  - `22ddfff` 2026-12-17 admin-client: MIGRATION.md - admin back office in progress
  - `c2a6f15` 2026-12-17 admin-client: admin users list returns imageUrl
  - `389f480` 2026-12-17 admin-client: email templates usable, re-engagement button on segments disabled
  - `9270002` 2026-12-17 admin-client: access check tells a refusal from an unreachable API; system page and referral points
  - `3baa667` 2026-12-17 admin-client: command palette links email templates, Enter on a disabled page does nothing; render tests
  - `b3ce973` 2026-12-17 admin-client: architecture - access check states, email templates page, system health for superadmins

## Verification
- Full repo `pnpm turbo run lint test` ✅ (18/18 tasks).
- `apps/admin`: `tsc --noEmit` ✅, `vitest run` 47 passed, `next build` ✅.
- Every enabled page's reads, params and methods checked against the `apps/api` routes and core functions (2026-12-17): they match, apart from the fixes above.
- Live check on 2026-12-17, with the API on :4000 and the admin app on :3001:
  - `/sign-in` returned 200 with the title "LaNeta Admin".
  - `/`, `/users`, `/campaigns`, `/rewards`, `/reports` and `/support` returned 307 to `/sign-in` when signed out.
  - `GET /api/admin/stats` without a token returned 401.
  - A CORS preflight from `http://localhost:3001` returned 204.

## Open issues & follow-ups
- **Signed-in click-through:** not done yet. It needs an admin account in the browser. To check:
  - every enabled page loads its data
  - ban, role change, moderation, template edit and broadcast each write an audit row
  - disabled links and buttons show their tooltip
  - `/campaigns` opened directly renders inert, with no request in the network tab
- Left as is (cosmetic): the audit-log action filter lists laneta-server's actions (new ones like `user.ban`, `comment.removed`, `email_template.*` show as raw strings); the hot-games scheduler card reads `accumulationConfig`, which the API now returns as `scheduler.accumulation` (hidden, not broken); the user detail lists at most 100 watched items; `watchlist` is an enabled feature no page uses (as in the old app).
- When #71, #64 or #63 lands in this branch, turn on the feature's flag and adapt its page to the new API (the test will fail as a reminder).
- Merge order: this PR targets `client`; `client` (#75) must merge into `main` before this work reaches `main`.
