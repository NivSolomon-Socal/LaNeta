# Odds alerts fixes: odds switch saves oddsAlerts, email alerts switch

| | |
|---|---|
| **Status** | 🟡 PR open (into `client`) |
| **Branch** | `odds-alerts-fixes` |
| **PR** | #79 |
| **Dates** | started 2026-12-16 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `7fd9037` odds-alerts-fixes: odds emails also need alerts (the email flag) |
| **Tests** | client 46, core 712 (5 skipped), api 516, sports 269, worker 116 (32 skipped), redis 40, db 2 (2026-12-16) |
| **Depends on** | `client` (`apps/client` exists only there) |
| **Stacked on** | `client` (#75) |

## Why

The profile's "Alertas de cuotas" switch wrote `alerts` in laneta-client-main, while the new server checked only `oddsAlerts`, so the two disagreed. The user first decided that `alerts` would be a master switch over `oddsAlerts`; after review (2026-12-17) the user decided that `alerts` is the **email-alerts flag only**: unsubscribe and the email-suppression jobs turn it off, so it must not stop odds alerts.

## Goals

1. The odds switch saves `oddsAlerts` (gap 9).
2. In-app odds alerts (socket) depend on `oddsAlerts` only; the offline odds email also needs `alerts`, so unsubscribe and suppression stop it.
3. The profile shows `alerts` as "Alertas por correo" and greys "Alertas deportivas" (hot-game emails need both `alerts` and `sportsAlerts`), with a Spanish hint, while it is off.

## Non-goals

- No server sender changes its rules: hot-game emails keep `alerts` + `sportsAlerts`; weekly digest and promotions keep their own flags.
- No schema change.

## Anti-goals

- Unsubscribing or being suppressed for email engagement (both set `alerts` off) must never stop in-app odds alerts (MIGRATION.md: "`oddsAlerts` stays on"), and must stop every email alert, odds emails included.
- The profile must never describe a switch as controlling emails it doesn't control.

## Design

### Core (`packages/core/src/odds-watchlist/check.ts`)
`oddsAlertsEnabled(preferences)`: `oddsAlerts !== false` (socket notification); `oddsEmailsEnabled(preferences)`: that and `alerts !== false` (offline email); a missing row or value counts as on (the column defaults). `checkOddsWatchlist` skips a watched selection when it is false. It is the only odds sender: the worker's `odds-watchlist` job calls it, and the per-user email gate only throttles what it emails.

### API
`PATCH /api/user/me` accepts and returns `oddsAlerts` (validation, `updateProfile`, `/me` select and format) next to `alerts`.

### Onboarding
`POST /api/user/onboarding` accepts an optional `oddsAlerts` next to the required `alerts`. The alerts step's big switch is "Alertas de cuotas" (`oddsAlerts`); below it, always shown: "Alertas por correo" (`alerts`), "Alertas deportivas" (greyed with the same hint while email alerts are off), weekly digest, promotions.

### Client (`apps/client/src/app/profile/page.tsx`)
- "Alertas de cuotas" (saves `oddsAlerts`), independent of the other switches.
- "Alertas por correo" (saves `alerts`): "Correos de juegos calientes y novedades de La Neta".
- While "Alertas por correo" is off, "Alertas deportivas" is disabled and greyed (`isSportsAlertsDisabled`, `src/lib/alert-preferences.ts`) and its text becomes the hint `Activa "Alertas por correo" para recibir alertas deportivas`; its saved value is kept.

## Changelog

### 2026-12-17: `client` merged in (build-log index conflict)
- **Why:** `client` moved on (#76, #77 and #87 merged into it) and PR #79 conflicted with it in the build-log index. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was `docs/build-log/README.md`, where both sides added rows; all rows are kept and this step's row was renumbered after `client`'s.
- **Commits:** `7406a9b` Merge client into this branch.
- **Checked:** `tsc --noEmit` and `vitest run` in `apps/client` after the merge.

### 2026-12-17: odds emails also need alerts (third review of #79)
- **Why:** The odds-movement email carries one-click unsubscribe headers, but unsubscribe leaves `oddsAlerts` on, so with odds alerts gated on `oddsAlerts` alone an unsubscribed user kept getting odds emails (same in laneta-server). **Asked by:** the user (chose the recommended fix after reviewing the trade-offs).
- **Changed:** `checkOddsWatchlist` still notifies (socket) on `oddsAlerts` alone, but queues the offline email only when `oddsEmailsEnabled` (`oddsAlerts` and `alerts` not false). Unsubscribe and the email-suppression jobs now stop odds emails; in-app odds alerts continue. Offline users with `alerts` off get no odds alert at all (the socket event isn't stored). Client copy: "Alertas por correo" lists odds emails; "Alertas de cuotas" says emails need "Alertas por correo". MIGRATION.md unsubscribe row updated.
- **Files:** `packages/core/src/odds-watchlist/check.ts`, `.../check.test.ts`, `apps/client/src/lib/alert-preferences.ts`, `apps/client/src/app/profile/page.tsx`, `apps/client/src/app/onboarding/page.tsx`, `docs/architecture/current-architecture.md`, `MIGRATION.md`
- **Commits:** `7fd9037` odds-alerts-fixes: odds emails also need alerts (the email flag)
- **Tests:** core 723 (5 skipped), client 125, worker 116 (32 skipped); `tsc --noEmit` for core and client, `pnpm lint` green (2026-12-17).

### 2026-12-17: onboarding alerts step splits odds and email alerts (second review of #79)
- **Why:** The onboarding step promised odds notifications but saved only `alerts` (now the email flag), and still hid sports, digest and promotions behind it while sending their defaults. **Asked by:** the user ("do the full fix and push").
- **Changed:** `POST /api/user/onboarding` accepts optional `oddsAlerts` (`validateOnboarding`, `completeOnboarding`; not sent → default kept). Client onboarding: the big switch saves `oddsAlerts` with the odds copy; "Alertas por correo" (`alerts`), sports (greyed with the hint while email is off), digest and promotions always shown; all three save paths (POST, single-step and full PATCH) send `oddsAlerts`; `prefillFromUser` carries it.
- **Files:** `packages/core/src/onboarding/validation.ts`, `service.ts`, their tests; `apps/client/src/app/onboarding/page.tsx`, `apps/client/src/lib/onboarding.ts`, `.../onboarding.test.ts`; `docs/architecture/current-architecture.md`
- **Commits:** `ba87593` odds-alerts-fixes: onboarding saves oddsAlerts and alerts separately
- **Tests:** core 720 (5 skipped), api 532, client 86; `tsc --noEmit` for core and client, `pnpm lint` green (2026-12-17).

### 2026-12-17: alerts is the email-alerts flag, not a master switch (review of #79)
- **Why:** Review found that, with `alerts` as master, unsubscribe and the email-suppression jobs (`suppressDeadUsers`, deliverability suppression) silently stopped odds alerts, socket ones included, against the recorded unsubscribe decision; and the profile's "all alerts" switch didn't control sports, digest or promotions. **Asked by:** the user ("email only, fix all three on the branch").
- **Changed:** Odds sender: back to `oddsAlerts` only. Profile: `alerts` relabelled "Alertas por correo", gates "Alertas deportivas" instead of the odds switch; odds switch always enabled.
- **Files:** `packages/core/src/odds-watchlist/check.ts`, `.../check.test.ts`, `apps/client/src/app/profile/page.tsx`, `apps/client/src/lib/alert-preferences.ts`, `.../alert-preferences.test.ts`, `docs/architecture/current-architecture.md`
- **Commits:** `aa90ba5` odds-alerts-fixes: alerts is the email-alerts flag, not a master switch
- **Tests:** core 718 (5 skipped), client 86; `tsc --noEmit` for core and client, `pnpm lint` green (2026-12-17).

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
- `aa90ba5` 2026-12-17 odds-alerts-fixes: alerts is the email-alerts flag, not a master switch
- `ba87593` 2026-12-17 odds-alerts-fixes: onboarding saves oddsAlerts and alerts separately
- `7fd9037` 2026-12-17 odds-alerts-fixes: odds emails also need alerts (the email flag)

## Verification

`pnpm lint` and `pnpm test` pass on the branch (2026-12-16): client 46, core 712 (5 skipped), api 516, sports 269, worker 116 (32 skipped), redis 40, db 2. The worker `odds-email-gate` test and the api `user/me` rate-limit test are timing-sensitive and failed once each under load on an unchanged tree; they passed on re-run.

## Open issues & follow-ups

- The sports switch's saved value is kept while email alerts are off, so turning them back on restores the previous sports choice.
- The 2026-12-16 master-switch entry below is superseded by the 2026-12-17 entry.
