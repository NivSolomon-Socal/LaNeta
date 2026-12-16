# Odds alerts fixes: alerts master switch, profile switches

| | |
|---|---|
| **Status** | 🔵 branch only (no PR yet; will target `client`) |
| **Branch** | `odds-alerts-fixes` |
| **PR** | none |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-16 |
| **Last logged commit** | `4cec578` odds-alerts-fixes: architecture - client merged in, nothing architectural |
| **Tests** | client 46, core 712 (5 skipped), api 516, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The profile's "Alertas de cuotas" switch wrote `alerts` in laneta-client-main, while the new server checked only `oddsAlerts`, so the two disagreed. The user decided the semantics: `alerts` is the master switch and `oddsAlerts` a sub-switch, so an odds alert goes out only if both are on.

## Goals

1. The odds switch saves `oddsAlerts` (gap 9).
2. An odds alert is sent only when `preferences.alerts !== false` and `preferences.oddsAlerts !== false`.
3. The profile shows the master switch and greys the odds switch, with a Spanish hint, while the master is off.

## Non-goals

- Hot-game and sports alerts keep their own preferences (`sportsAlerts`, `alerts` rules unchanged).
- No schema change.

## Anti-goals

- A user with `alerts` off must never get an odds notification or email, whatever `oddsAlerts` says.
- The profile must never leave a user with no way to turn the master switch back on.

## Design

### Core (`packages/core/src/odds-watchlist/check.ts`)
`oddsAlertsEnabled(preferences)`: `alerts !== false && oddsAlerts !== false`; a missing row or value counts as on (the column defaults). `checkOddsWatchlist` skips a watched selection when it is false. It is the only odds sender: the worker's `odds-watchlist` job calls it, and the per-user email gate only throttles what it emails.

### API
`PATCH /api/user/me` accepts and returns `oddsAlerts` (validation, `updateProfile`, `/me` select and format) next to `alerts`.

### Client (`apps/client/src/app/profile/page.tsx`)
- Master switch "Alertas" (saves `alerts`) and sub-switch "Alertas de cuotas" (saves `oddsAlerts`).
- While the master is off the odds switch is disabled and greyed (`isOddsAlertsDisabled`, `src/lib/alert-preferences.ts`) and its text becomes the hint `Activa "Alertas" para recibir alertas de cuotas`; its saved value is kept.

## Changelog

### 2026-12-16: latest `client` merged in
- **Why:** bring the branch up to date with its base, so it has `client`'s nested-button fix (WatchButton beside the selection button instead of inside it: hydration error on the event page) and the Google Translate guard. **Asked by:** the user ("update all of the branches that checked out from client").
- **Changed:** nothing in this branch's own behaviour. The architecture doc keeps this branch's **Last updated** line and notes the merge.
- **Commits:** `06cc157` Merge branch 'client' into odds-alerts-fixes; `4cec578` odds-alerts-fixes: architecture - client merged in, nothing architectural
- **Tests:** client 46 passed.
- **Checked:** `tsc --noEmit` and tests after the merge.

### 2026-12-16: alerts is the master switch, oddsAlerts the sub-switch (gap 9)
- **Why:** Decision by the user: `alerts` master, `oddsAlerts` sub-switch. **Asked by:** the user (decision), implementation by Claude.
- **Changed:** Odds sender: `oddsAlerts` only → `alerts` and `oddsAlerts`. Profile: master switch added, odds switch disabled with a hint while it is off.
- **Commits:**
  - ``cd1f1e1` odds-alerts-fixes: alerts is the master switch, oddsAlerts a sub-switch (gap 9)
- **Files:** `packages/core/src/odds-watchlist/check.ts`, `.../check.test.ts`, `apps/client/src/app/profile/page.tsx`, `apps/client/src/lib/alert-preferences.ts`
- **Tests:** core 712 after (a DB test with four users: master off, both off, sub off, both on; pure `oddsAlertsEnabled` cases); client 46 after (`alert-preferences` tests)
- **Checked:** `pnpm lint`; `pnpm test` all green

### 2026-12-16: odds switch saves oddsAlerts (gap 9)
- **Why:** Gap list. **Asked by:** the user (gap list).
- **Changed:** `PATCH /me` carries `oddsAlerts`.
- **Commits:**
  - ``a7b65e9` odds-alerts-fixes: odds alert switch saves oddsAlerts (gap 9)
- **Files:** `apps/api/app/api/user/me/route.ts`, `packages/core/src/profile/*`, `packages/core/src/users/*`
- **Tests:** core, api and client tests extended (me route, profile service/validation)
- **Checked:** `pnpm lint`, `pnpm test`

## Implementation

| Path | Role |
|---|---|
| `packages/core/src/odds-watchlist/check.ts` | `oddsAlertsEnabled`, the odds check |
| `packages/core/src/profile/*`, `users/*` | `oddsAlerts` in PATCH/GET `/me` |
| `apps/client/src/app/profile/page.tsx` | Master and odds switches |
| `apps/client/src/lib/alert-preferences.ts` | Disabled state and hint text |

Commits, oldest first (`git log --no-merges client..HEAD`):

- `a7b65e9` 2026-12-16 odds-alerts-fixes: odds alert switch saves oddsAlerts (gap 9)
- `cd1f1e1` 2026-12-16 odds-alerts-fixes: alerts is the master switch, oddsAlerts a sub-switch (gap 9)
- `06cc157` 2026-12-16 Merge branch 'client' into odds-alerts-fixes
- `4cec578` 2026-12-16 odds-alerts-fixes: architecture - client merged in, nothing architectural

## Verification

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 46, core 712 (5 skipped), api 516, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- The odds switch's saved value is kept while the master is off, so turning the master back on restores the previous odds choice.
- Other alert senders (hot-game alerts, sports alerts) were not changed to read the new relation.
