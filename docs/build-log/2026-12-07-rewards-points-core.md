# Rewards points core: the points writer, stations, referrals, social tasks, 11 player routes, Genius postbacks and 14 admin routes

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `rewards-points-core` |
| **PR** | [#32](https://github.com/NivSolomon-Socal/LaNeta/pull/32) → `main` |
| **Dates** | started 2026-12-07 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `98c79db` revert-rewards-points-core: referral only within 7 days of Clerk sign-up; at most 20 referrer payouts a day |
| **Tests** | db 2, redis 40, sports 269, worker 103, core 819, api 519, all passing (2026-12-17, referral window and cap); running API with real Clerk users 9/9, with the #78 player app 5/5 (2026-12-17); db 2, redis 40, sports 269, worker 103, core 809, api 514 (2026-12-13, after merging `main` at `107e207`) |
| **Depends on** | auth (`withAuth`, `@laneta/core/users`), db-changes (`Decimal(12,2)` points, `User.status`), all on `main`. Independent of every open PR |

## Why
Rewards is the largest player flow left in laneta-server. Its points writer is also what comments, the Genius webhooks, social tasks, admin bonus/revoke and the Resend `email_reply` award all need, so it unblocks the most. The old writer could double-award under parallel requests, and the seed reverted admin edits on every deploy.

## What we verified (2026-12-07)
Old code (legacy map plus reading the files):
- `services/rewards/pointsService.js` `awardPoints`: task by type, dedup key, max per user, cooldown (inclusive) checked **outside** the transaction with no lock; a dedup race throws P2002 instead of skipping.
- `stationService.claimStation`: check, then unconditional update, so two claims can both succeed; inactive stations claimable; no money moves (admins approve later).
- `referralService.processReferralSignup`: `signupCount` incremented before, and regardless of, the award; with the referral task inactive (seed default) nothing is recorded and the route answers "Invalid or self-referral code"; codes are 8 uppercase hex characters, matched case-sensitively.
- `prisma/seeds/rewardSeeds.js` runs from `server.js:103` on **every start** and overwrites tasks (name, points, limits, isActive), so admin edits are reverted on each deploy.
- The player app reads `points`, `totalPoints`, `pointsRequired` as numbers and does arithmetic on them.
- On `main`, the Clerk webhook already fills `User.referredBy` from signup metadata without processing it, so `referredBy` can't mark "referral applied".
- Concurrency: with the per-user lock disabled, the cooldown race test fails (two awards); with it, all races pass.

## Goals
1. One function writes earned points, atomically: task active, dedup, max, cooldown, transaction, total, station unlocks.
2. No double award, no double claim, under parallel requests.
3. A new user's referral is recorded once, counted once, and awarded only while the referral task is active.
4. Same routes, bodies and error strings as laneta-server; points are JSON numbers.
5. Seeding never overwrites what admins changed.
6. Social follow claims (one per user and platform) and post submissions (one pending or approved per user) are saved as `pending`, also under parallel requests; the Telegram join is awarded once.
7. A referral code saved at signup is applied once by the Clerk webhook; Genius postbacks award the Caliente signup and first-deposit tasks once per user.

## Non-goals
- Tremendous payouts (11 admin routes, webhook, order service, delivered email; on the `tremendous` branch) and the stuck-order schedule (worker).
- `revokePoints` and `fulfillStation`: laneta-server exported them but nothing called them.
- The `rewards:points_earned` socket event (worker) and PostHog `reward_points_earned`.

## Anti-goals
- Points awarded twice for one dedup key, past `maxPerUser`, or inside a cooldown. Tested, including in parallel.
- A station claimed twice. Tested in parallel.
- A referral counted twice. Tested in parallel.
- Points as strings in a response. Tested.
- A deploy reverting an admin's task or station edit.

## Approaches
**Locking.** A. `SELECT … FOR UPDATE` on the user's `UserPoints` row: missing for a first award. **B. `pg_advisory_xact_lock` on `points:<userId>` (picked):** works with no row, released at commit. Picked by the user (Claude's recommendation).
**Referral marker.** A. Reuse `referredBy`: breaks for users the webhook already filled. B. Keep laneta-server's rule (count only when awarded): referrals lost while the task is inactive. **C. New nullable `User.referralAppliedAt` (picked by the user).**

## Design
### Data
- Migration `20261207120000_add_user_referral_applied_at`: `User.referralAppliedAt TIMESTAMP(3)` nullable, additive, no backfill.
- Seed `packages/db/src/seed/rewards.ts`: 9 tasks and 5 stations with laneta-server's values (referral and telegram_join inactive; stations at 100, 300, 1,000, 5,000, 10,000 points). `createMany … skipDuplicates`: creates what is missing, never updates. Run by `pnpm db:seed` and the test setup.

### Points writer (`@laneta/core/rewards`)
`awardPoints({ userId, taskType, dedupKey?, metadata?, description? })` → `{ transaction, totalPoints, unlockedStations }` or `null`. One transaction:
1. `pg_advisory_xact_lock(hashtextextended('points:<userId>', 0))`.
2. Skip (`null`) if the user isn't `ACTIVE`, the task is missing or inactive, the dedup key exists, `maxPerUser` earned rows exist, or an earned row is within `cooldownHours` (inclusive, as before).
3. Create the `PointTransaction` (`earned`, task points, description defaults to the task name), increment `UserPoints.totalPoints` (upsert), create `UserStation (available)` for every **active** station the new total reaches that the user doesn't have.
- A P2002 on the dedup key (two users, same key, different locks) returns `null`; any other unique violation throws (`isDedupKeyConflict`: with Prisma 7's driver adapter the index name is in `meta.driverAdapterError.cause.constraint.index`, not `meta.target`).
- `awardPointsInTx` is the same inside a caller's transaction (used by `applyReferral`).

### Stations
- `getUserProgress`: active stations by points; `unlocked` from the live total; `status` = UserStation status, else `available` / `locked`; `nextStation` with `pointsRemaining`.
- `claimStation`, in one transaction under the user's points lock: no row → if the station is active and the user's total reaches it, create the `UserStation (available)` (a station added or reactivated after the user's last award), else `not_unlocked`; `already` (claimed/rejected/fulfilled); `not_available` (station deactivated, new); else `updateMany where status = available` → `claimed`.

### Referrals
- `getOrCreateReferralCode`: 8 uppercase hex, retries on collisions, parallel first calls return the same code.
- `applyReferral(newUserId, code)`, one transaction: already applied (`referralAppliedAt`, or laneta-server's `referral:<newUserId>` transaction) → `already_processed`; unknown or own code → `invalid`; `referredBy` (set at signup from Clerk metadata) normalizes to another user's existing code and differs from this one → `mismatch` (a stored code that matches no referral code, or the user's own, isn't enforced, and is kept as stored); else conditional update sets `referralAppliedAt` and `referredBy` (always the normalized applied code, replacing a non-matching stored value, so the payout knows the referrer) and `signupCount + 1`. No time limit. The referrer is awarded (`awardReferrerInTx`, `referral:<newUserId>` dedup, metadata `trigger: "onboarding"`, description "Referral onboarding", only while the referral task is active) once the referee applied a code **and** completed onboarding: `completeOnboarding` calls it inside its own transaction, `applyReferral` calls it when the referee already finished onboarding, and `POST /api/user/onboarding` repeats it (`payReferrerForOnboarding`) when onboarding was already complete. Genius postbacks do not pay referrers. Spec: `docs/specs/referral-pay-on-onboarding.md`.
- **Window (2026-12-17):** `POST /apply-referral` passes the account's age to `applyReferral` (`accountCreatedAt`): Clerk's sign-up time (`currentClerkUser`), the database row's `createdAt` only when Clerk no longer has the user (a row re-linked to a new Clerk sign-up keeps its old date). More than 7 days (`REFERRAL_WINDOW_MS`, `referralWindowOpen`) → `expired`, nothing recorded; checked after `already_processed`, so a code already applied keeps answering `alreadyProcessed`. Clerk unreachable → 503, the client keeps the code. The signup path doesn't pass it: it only runs when the account row is created.
- **Daily cap (2026-12-17):** `awardReferrerInTx` takes `pg_advisory_xact_lock(hashtext('referral-cap:<referrerId>'))`, counts the referrer's `earned` referral transactions in the last 24 hours and pays nothing at 20 (`REFERRAL_DAILY_CAP`), with a warning log; the referral stays recorded. The lock is needed: applying a code also updates the code's row, which serializes applies, but onboarding payouts don't touch it (without the lock, 6 parallel onboardings at 18 paid 24).
- `applySignupReferral(userId)`: applies the `referredBy` code saved at signup through `applyReferral` when there is one and no referral was recorded yet (`no_code` / `already_processed` otherwise). The Clerk webhook calls it on `user.created` (whether or not that call created the row, so a row `/me` created first is covered) and on a `user.updated` that creates the row. Unknown or own code: logged, 200. A database error: 500, so Svix retries; applying is once only, and the signup emails aren't repeated.

### Genius postbacks (`packages/core/src/rewards/genius.ts`, `apps/api/lib/genius.ts`)
- `GET /api/webhooks/genius/signup` → `caliente_signup` (3 points), `GET /api/webhooks/genius/fd` → `caliente_fd` (5 points); both tasks are active in the seed. Exempt from the general rate limit (all `/api/webhooks/*`).
- `?secret=` must equal `GENIUS_POSTBACK_SECRET` (SHA-256 of both, compared with `timingSafeEqual`). Unset → 500 `Webhook secret not configured`, nothing awarded.
- Click id: the first of `clickid`, `clickId`, `click_id`, `cid`, `subid` present, trimmed. `creditGeniusConversion` matches the oldest `ACTIVE` user with that `clickId` and calls `awardPoints` (dedup `<task>:<userId>`, metadata `{ clickId, source: "genius_postback" }`, description `Caliente signup` / `Caliente first deposit`).
- Answers (200, as laneta-server, so Genius doesn't retry what can't change): `{ success: false, error: "unauthorized" }`, `{ success: false, error: "clickid is required" }`, `{ success: true, matched: false }`, `{ success: true, matched: true, awarded }`. A database error: 500 (laneta-server's error handler answered 500 too).

### API (`apps/api/app/api/rewards/`, all `withAuth`)
| Route | Response | Errors |
|---|---|---|
| `GET /tasks` | `data: [{ id, type, name, description, rules, points, isActive, maxPerUser, cooldownHours, completedCount, isMaxed }]` | 500 `Failed to load reward tasks` |
| `GET /my-points` | `data: { totalPoints, transactions[{ id, type, points, description, createdAt, task{type,name} }], total, page, limit, totalPages }` | 500 `Failed to load points` |
| `GET /progress` | `data: { totalPoints, stations[…], nextStation }` | 500 `Failed to load progress` |
| `GET /referral` | `data: { code, signupCount, pointsEarned }` | 500 `Failed to load referral` |
| `POST /apply-referral` | `data: { processed: true }` or `{ alreadyProcessed: true }` | 400 `Referral code is required`, 400 `Invalid or self-referral code`, 400 `Referral code does not match the one used at signup`, 400 `Referral code can only be applied by a new account` (more than 7 days after the Clerk sign-up), 503 (Clerk unreachable), 500 |
| `POST /feedback` | `data: { pointsAwarded: true, points, totalPoints }` or `{ pointsAwarded: false, points: 0 }` | 400 at least 10 / at most 2000 characters, 400 rating, 500 |
| `POST /stations/:id/claim` | `data: UserStation + station` | 400 `Station not unlocked yet`, `Station already <status>`, `Station not available`, 429 after 2 attempts per hour per user, 500 |
| `POST /social-follow` `{ platform, username }` | `data:` the `pending` claim | 400 `Invalid platform`, `Username is required`, `Username must be at most 100 characters`; 409 `Already claimed for this platform` with `data: { status }`; 500 |
| `GET /upload-post` | `data:` the latest submission or `null` | 500 |
| `POST /upload-post` `{ instagramUrl?, facebookUrl?, tiktokUrl?, twitterUrl?, youtubeUrl? }` | `data:` the `pending` submission | 400 `Invalid URL for <field>`, `URL for <field> must be at most 2048 characters`, `At least one social network URL is required`; 409 `Submission pending review` / `Already approved` with `data: <submission>`; 500 |
| `POST /telegram-join` `{ username? }` | `data: { points, totalPoints }` | 400 `Username must be a string`, `Username must be at most 100 characters`; 409 `Already claimed or task inactive`; 500 |

### Social tasks (`packages/core/src/rewards/social.ts`)
- `claimSocialFollow`: returns the existing claim's status, else creates a `pending` claim; a unique violation from a parallel request becomes `already_claimed`.
- `submitPost`: one transaction under `pg_advisory_xact_lock` on `post-submission:<userId>`: refuses while a `pending` or `approved` submission exists (a `rejected` one doesn't block), else creates one. `getLatestPostSubmission`: newest or `null`.
- `telegram-join` calls `awardPoints` (task `telegram_join`, dedup key `telegram_join:<userId>`, username in metadata). The seeded task is inactive, so it answers 409 until turned on.
- Follow claims and post submissions write no points; an admin verifies or approves them later (admin rewards).

### Admin rewards (`packages/core/src/rewards/admin.ts`, `apps/api/app/api/admin/rewards/`)
- 14 routes, admin or superadmin only (`withRole`; no internal API key: laneta-server answered 401 for it). `lib/rewards-admin.ts` wraps each with the role check and a logged 500.
- Tasks: list (inactive too, `_count.transactions`); `PATCH` updates only the fields sent.
- Stations: list with `stats` (one grouped count); create 201; update; delete refused while any claim is `claimed` or `fulfilled` (409 `Cannot delete station with N existing claims`), the check and delete in one transaction with the station row locked.
- Claims: list by status (default `claimed`), station, user, `claimedAt` range, sort and pages (≤ 200), with station, user and the raw Tremendous order.
- Social claims: `verified` awards `social_follow` (dedup `social_follow:<userId>:<platform>`, description `Followed on <platform>`) through `awardPointsInTx`, in the same transaction as the status change.
- Post submissions: only a still-`pending` row is reviewed (conditional update); `approved` awards `upload_post` (dedup `upload_post:<userId>`, the URLs in metadata, `Post about Laneta approved`).
- Bonus: `awardBonusPoints` writes a `bonus` transaction (`metadata.awardedBy`), raises the total and unlocks stations, under `lockUserPoints`; only for an `ACTIVE` user. The reason (`description`) is required and one bonus is at most 10,000 points. With the `Idempotency-Key` header (or `idempotencyKey` in the body; 1-100 letters, digits or `_.:-`) the transaction's `dedupKey` is `bonus:<userId>:<key>`: a repeat of the same bonus answers 200 with the first one (header `Idempotent-Replayed: true`) and adds nothing; the same key with other points or another reason is 409.
- Stats and users: as laneta-server, points as numbers.
- Audit: every write calls a `RewardsAudit` inside its transaction, with laneta-server's action names (`rewards.task.update`, `rewards.station.create|update|delete`, `rewards.social_claim.<status>`, `rewards.post_submission.<status>`, `rewards.bonus`). The API passes `auditLogWriter`, which writes one `AuditLog` row (admin id, request IP from `X-Real-IP`, action, target, details) in the same transaction: the change and its row commit or roll back together. Same table and columns as admin-core's `recordAdminAction`, so the admin audit log shows these rows once admin-core (#33) is back.
- Rate limit: writes (every method except GET and HEAD) are limited to 10 a minute per admin (`sensitive` policy, key `user:<id>`, shared with the other admin actions), answered 429 with `Retry-After`; reads keep the general limit.

### Changes from laneta-server
- Awards and claims are race-free; a dedup collision is a skip.
- Deleted users earn nothing.
- Referrals are recorded even while the task is inactive; `signupCount` counts each new user once; codes match case-insensitively.
- A code that differs from the signup `referredBy` is refused when that stored value is another user's real code (laneta-server accepted any code and overwrote nothing; `referredBy` was never compared).
- Claim: inactive stations refused; unexpected errors are 500 with a generic message (was 400 with the raw message).
- `/my-points`: bad `page`/`limit` fall back to defaults (was 500 / `Infinity`); transactions carry only display fields (laneta-server sent every column, including `metadata` with the referred user's id or the feedback text, and `dedupKey`; the player app reads none of them).
- Claim rate limit counted per user, not per IP (2/hour as before), so users behind one carrier IP don't block each other.
- Claiming a station the user's points reach but with no `UserStation` row unlocks it (laneta-server answered `Station not unlocked yet` while `/progress` showed it available).
- Feedback `rating` must be 1–5 (was unchecked).
- Seeds create, never overwrite.
- Feedback awards are described "Submitted feedback", as laneta-server wrote them (fixed 2026-12-09; it showed the task name).
- The `email_reply` task is off (data migration): it was earned through inbound email, which was dropped, so nothing can award it.
- Admin rewards: bad input is 400 with the field's name, unknown ids 404, a duplicate station `pointsRequired` 409 (laneta-server answered 500 or stored NaN); a follow review's status and award commit together; two post reviews at once can't both succeed; bonus refused for an unknown or deleted user; list pages capped at 200 and bad paging falls back to defaults; an unknown social-claims status means `pending`. (Approved by the user 2026-12-09.)
- Signup referral: applied by the webhook with retries on database errors (laneta-server applied it fire-and-forget and lost it on an error); also when `/me` created the row first.
- Genius: `GENIUS_POSTBACK_SECRET` is required (laneta-server skipped the check when it wasn't set, so anyone could award points) and compared in constant time; a deleted user's click id doesn't match. (Approved by the user 2026-12-09.)
- `social-follow`: a parallel duplicate gets 409 (was 500). `upload-post`: check and insert under a per-user lock (parallel requests could create two). `telegram-join`: a non-string `username` is 400 (was 500). New limits: username at most 100 characters, each URL at most 2048. (Approved by the user 2026-12-08.)

## Ops, in order
1. `pnpm --filter @laneta/db db:deploy` (adds `User.referralAppliedAt`).
2. `pnpm --filter @laneta/db db:seed` once per environment (creates missing tasks and stations; existing rows untouched).
3. To make `telegram-join` award points, set the `telegram_join` task active (it is seeded inactive): now possible with `PATCH /api/admin/rewards/tasks/:id { isActive: true }`.
4. `db:deploy` also runs `20261209130000_deactivate_email_reply_task`, which turns `email_reply` off in every environment.
5. Set `GENIUS_POSTBACK_SECRET` on the API to laneta-server's value before Genius postbacks move to the new API (unset: they answer 500). Then point Genius at `/api/webhooks/genius/signup` and `/fd` on the new host, with the same query.

## Calls made by Claude
- Deleted (non-`ACTIVE`) users are skipped by `awardPoints` (2026-12-07).
- A referral laneta-server already awarded (its `referral:<newUserId>` transaction exists) counts as already processed (2026-12-07).
- `Station not available` for a station deactivated after it was unlocked (2026-12-07).
- Generic 500 messages per route (`Failed to load …`) (2026-12-07).
- Public exports trimmed to what callers use (2026-12-07).
- Social tasks left out of this branch for a later one (2026-12-07). Undone by the user on 2026-12-09: they were built on `rewards-social` and merged in, for one review.
- Genius: the oldest `ACTIVE` user wins when two share a click id (laneta-server took any); the secret is hashed before comparing so its length doesn't leak (2026-12-09).
- Admin rewards: the new 400/404/409 messages; the audit rows (a first version left it a no-op until #33); claims `?format=csv` left for #33's CSV helper; a separate `lib/rewards-admin.ts` so it doesn't conflict with admin-core's `lib/admin.ts`; points accepted as numbers or numeric strings, rounded to 2 decimals, at most 1,000,000 (2026-12-09).
- Error strings for the new social limits, 500 messages for the four social routes, and a separate advisory lock for post submissions (no points are written there) (2026-12-08).

## Changelog

### 2026-12-17: referral only within 7 days of the Clerk sign-up; at most 20 referrer payouts a day
- **Why:** with pay-on-onboarding, an established account that never used a code could apply a friend's code and get them paid at once, an abuse path the client's check (#78) didn't cover for direct API calls; and nothing limited payouts from fake accounts (the phone is not verified). **Asked by:** the user, after comparing options with the usual referral-program practice (new accounts only with a short grace period, rewards on a hard-to-fake action, caps, server-side rules): "yes, go ahead with 7 days and 20 per day", using Clerk's date. This reverses the 2026-12-10 "no 7-day window" decision for codes applied later than 7 days after sign-up.
- **Changed:** before → after: `POST /apply-referral` accepted a code from an account of any age → only within 7 days of the Clerk sign-up (400 `Referral code can only be applied by a new account`; 503 when Clerk can't be reached); a referrer could be paid without limit → at most 20 times in 24 hours (later referees recorded, not paid). The route comment that said the referrer is paid on the first deposit now says onboarding. The signup path is unchanged.
- **Commits:** `98c79db` revert-rewards-points-core: referral only within 7 days of Clerk sign-up; at most 20 referrer payouts a day
- **Files:** `packages/core/src/rewards/referrals.ts`, `index.ts`, `referrals.test.ts`, `apps/api/app/api/rewards/apply-referral/route.ts`, `routes.test.ts`, `docs/architecture/current-architecture.md`
- **Tests:** core 809 → 819 (window: helper, within, after, already applied; cap: 20th paid and 21st not, older than 24h and other tasks don't count, a parallel burst of onboardings stops at 20, onboarding payouts capped), api 514 → 519 (route: within 7 days, Clerk older than 7 days with a new row, Clerk date over an old re-linked row, database fallback, 503 when Clerk fails, already applied after 7 days; the old "accepts a code from an account older than a week" test now expects 400).
- **Checked:** `pnpm lint` (8 workspaces), `pnpm test` (all workspaces; the timing-sensitive worker `odds-email-gate` test failed once under load and passed on re-run, the worker is unchanged), `pnpm build`. The burst test fails without the lock (24 payouts) and passes with it, 3 runs each.

### 2026-12-13: admin rewards - audit rows, write rate limit, idempotent bonus, bonus limits
- **Why:** a review of the 14 admin routes against best practice found four gaps: the audit hook was a no-op, writes had only the general rate limit while the other admin actions use the `sensitive` one, `POST /bonus` could award twice on a double click or retry, and a bonus needed no reason and could be up to 1,000,000 points. **Asked by:** the user ("fix all of the gaps").
- **Changed:** (1) every admin rewards write records an `AuditLog` row in its transaction (`auditLogWriter`); (2) writes are limited to 10 a minute per admin; (3) `POST /bonus` accepts an idempotency key; (4) `POST /bonus` requires `description` (400 "description is required"; the old admin app always sent one) and allows at most 10,000 points per bonus (400 "points must be at most 10000 per bonus"; the biggest station asks for 10,000). Design rewritten.
- **Commits:** `46cf12d` rewards-points-core: admin rewards - audit log rows, write rate limit, idempotent bonus, bonus limits
- **Files:** `packages/core/src/rewards/audit.ts`, `admin.ts` (`awardBonusPoints`), `admin-validation.ts` (`validateBonus`, `MAX_BONUS_POINTS`), `apps/api/lib/rewards-admin.ts`, `apps/api/app/api/admin/rewards/bonus/route.ts`, tests.
- **Tests:** core 455 → 488 and api 428 → 444 on the merged branch (+ the audit writer, idempotent bonus including 5 in parallel, the key conflict, the validators, the audit rows through the routes, the 429 after 10 writes with reads and other admins unaffected).
- **Checked:** type-check, build and all tests pass (sports 269, db 2, redis 38, core 488, api 444).

### 2026-12-10: referral pays on onboarding completion instead of the first deposit
- **Why:** a first deposit needs the Genius postback and a `clickId`, so organic referees never qualified and the wait was long. **Asked by:** the user ("pay after signup + onboarding completion", then "go ahead with your recommendations"); spec `docs/specs/referral-pay-on-onboarding.md` supersedes `referral-pay-on-first-deposit.md`.
- **Changed:** `awardReferrerInTx` requires `onboardingCompleted` and pays with `trigger: "onboarding"`; `completeOnboarding` calls it in its transaction; `payReferrerForDeposit` removed from `creditGeniusConversion`; the onboarding route repeats the payout on an already-completed retry. Decisions: onboarding alone is the signal, no retroactive payout when the task is switched on, no per-referrer cap (an abuse risk: the phone is not verified).
- **Commits:** `rewards-points-core: referral pays the referrer when the referee completes onboarding` (this entry).

### 2026-12-10: referral pays on the first deposit, no 7-day window
- **Why:** the 7-day window refused real users who got a code late and still paid the referrer for a code applied by someone who never deposited. **Asked by:** the user ("go ahead with your recommendation and implement it"), after the spec in `docs/specs/referral-pay-on-first-deposit.md`.
- **Changed:** `REFERRAL_WINDOW_DAYS` and the `expired` status/route error removed; `applyReferral` records the link and pays only when a `caliente_fd` transaction already exists; `creditGeniusConversion` pays the referrer after a `caliente_fd` (also on a retried postback, so a failed payout is finished); `referredBy` always holds the applied code. **Behaviour change from laneta-server:** referrer points arrive on the first deposit, not on application. A referee with no `clickId` never triggers a payout.
- **Commits:** `rewards-points-core: referral pays the referrer on the first deposit, no 7-day window` (this entry).

### 2026-12-09: admin rewards, email_reply off, feedback description
- **Why:** the parity check against laneta-server found these missing from #32. **Asked by:** the user ("transfer all the missing parts", then "go ahead with your recommendations": admin routes now with an audit hook, turn `email_reply` off with a migration).
- **Changed:** 14 `/api/admin/rewards` routes (new Admin rewards design section); `email_reply` turned off (migration + seed); feedback description "Submitted feedback"; stale notes fixed (apply-referral route comment, `MIGRATION.md` rewards row). Non-goals, Ops, Changes and Calls updated.
- **Commits:** `8c0827f` rewards-points-core: feedback description 'Submitted feedback' as in laneta-server; order-independent Genius test; `325f401` rewards-points-core: turn off the email_reply task (nothing can award it); `d4123af` rewards-points-core: admin rewards - tasks, stations, claims list, social claims, post submissions, bonus, stats, users; `977a796` rewards-points-core: architecture and MIGRATION.md - admin rewards, email_reply off, feedback description
- **Files:** `packages/core/src/rewards/admin.ts`, `admin-validation.ts` (+ tests), `apps/api/lib/rewards-admin.ts`, `apps/api/app/api/admin/rewards/**` (12 files, 14 handlers, `routes.test.ts`), `packages/db/prisma/migrations/20261209130000_deactivate_email_reply_task`, `packages/db/src/seed/rewards.ts`.
- **Tests:** core 398 → 433 (+14 admin service against the test database, incl. parallel post reviews; +21 input checks), api 296 → 305 (+9 admin routes: access, each route, error codes). Two tests made order-independent: rows created in the same millisecond tie on `createdAt` (one failed once in a full run).
- **Checked:** type-check (5 workspaces), all tests (db 2, redis 38, core 433, api 305), build: all pass; core suite run 6 more times alone and 3 times alongside api: all pass.

### 2026-12-09: main merged in again (remove-daily-stats)
- **Why:** `remove-daily-stats` merged into `main`, so this branch showed a conflict on GitHub. **Asked by:** the user ("resolve conflicts in #32", while preparing the Tremendous test branch).
- **Changed:** nothing in this step's code. One conflict, in `docs/architecture/current-architecture.md` (five places): kept both sides. The branch's rewards additions stay; `main`'s removal of `DailyStats` and `TelegramDailyStats` comes in, so the counts are 32 models, 25 enums, 33 migrations (new migration `20261209120000_remove_daily_stats`), and the in-flight row for the admin-core PR uses `main`'s wording (no trends).
- **Commits:** `9d15efe` Merge origin/main into rewards-points-core
- **Checked:** type-check (all workspaces) and all tests (db 2, redis 38, core 398, api 296) pass; no code references to the dropped models remain.

### 2026-12-09: main merged in again (#61)
- **Why:** #61 (onboarding Postman collection) merged into `main`, so #32 showed a conflict. **Asked by:** the user ("yes" to merging `main` in and fixing the conflict).
- **Changed:** nothing in this step's code. One conflict in `docs/build-log/README.md`: both branches added row 33; kept both, rewards social tasks 33 (2026-12-08), onboarding Postman 34 (2026-12-09).
- **Commits:** `a607cd4` Merge origin/main into rewards-points-core (#61)
- **Checked:** type-check (5 workspaces), all tests (db 2, redis 38, core 398, api 296), build: all pass.

### 2026-12-09: signup referral in the Clerk webhook, Genius postbacks
- **Why:** finish the ways players earn points that don't depend on another feature, in this PR. **Asked by:** the user (items 1 and 2 of the remaining rewards parts; changes A and B approved).
- **Changed:** the Clerk webhook applies the signup referral code (`applySignupReferral`); new `GET /api/webhooks/genius/signup` and `/fd` with a required `GENIUS_POSTBACK_SECRET`. Referrals and Design sections extended, new Genius section; Changes, Ops and Calls updated; the Clerk-webhook follow-up removed from Open issues.
- **Commits:** `f240f8c` rewards-points-core: Clerk webhook applies the signup referral code; `0d03d49` rewards-points-core: Genius postbacks award caliente_signup and caliente_fd; `51b9680` rewards-points-core: architecture and MIGRATION.md - signup referral in the Clerk webhook, Genius postbacks
- **Files:** `packages/core/src/rewards/referrals.ts`, `packages/core/src/rewards/genius.ts`, `apps/api/lib/genius.ts`, `apps/api/app/api/webhooks/clerk/route.ts`, `apps/api/app/api/webhooks/genius/{signup,fd}/route.ts`, `apps/api/.env.example`.
- **Tests:** core 379 → 398 (+4 signup referral incl. parallel, +15 Genius: click id parsing, awards once, parallel, deleted user), api 284 → 296 (+5 webhook referral: once, `/me` first, `user.updated`, unknown code, 500 then retry; +7 Genius routes).
- **Checked:** type-check (5 workspaces), all tests (db 2, redis 38, core 398, api 296), build: all pass.

### 2026-12-09: main merged in again (#59)
- **Why:** bring the branch up to date with `main` after #59 (tracker sync). **Asked by:** the user (merged from another session, not this one).
- **Changed:** nothing in this step's code; `MIGRATION.md`, build-log files and index from `main`.
- **Commits:** `e7e9f3a` Merge origin/main into rewards-points-core

### 2026-12-09: social tasks merged in from `rewards-social`
- **Why:** review rewards in one PR instead of a stacked second one. **Asked by:** the user ("merge rewards-social to rewards-core").
- **Changed:** `POST /social-follow`, `GET` and `POST /upload-post`, `POST /telegram-join` added (11 routes now); Goals, Non-goals, API, Social tasks, Changes and Ops sections updated. The `rewards-social` branch (draft #58) was merged in with a merge commit; its own log, [Rewards social tasks](2026-12-08-rewards-social.md), keeps the details. `MIGRATION.md` now has one rewards row.
- **Commits:** `4a4838a` rewards-social: social-follow, upload-post (GET/POST) and telegram-join routes; `638f1a2`, `e222062`, `fc208d0`, `556739a`, `b31ed33` (MIGRATION.md, build log and architecture on `rewards-social`); `6bc1e79` merge; `19e8413` rewards-points-core: MIGRATION.md and architecture - social tasks merged in, one rewards row
- **Files:** `packages/core/src/rewards/social.ts`, `packages/core/src/rewards/validation.ts`, `apps/api/app/api/rewards/{social-follow,upload-post,telegram-join}/route.ts`, tests.
- **Tests:** core 342 → 379, api 271 → 284.
- **Checked:** after the merge: type-check (5 workspaces), all tests (db 2, redis 38, core 379, api 284), build: all pass. No conflicts (the base had no new commits).

### 2026-12-08: reject a referral code that differs from the signup referredBy
- **Why:** a user who signed up through one referrer's link shouldn't be able to credit a different referrer later. **Asked by:** the user ("reject a code that differs from an existing referredBy"; chose a new 400 message, and enforcing only real codes).
- **Changed:** `applyReferral` returns `mismatch` when `referredBy` (normalized) is another user's existing code and the applied code differs; nothing is recorded. A stored value that matches no code (typo, junk: the browser writes that metadata) or is the user's own code isn't enforced, and the applied code replaces it. `POST /apply-referral` answers 400 `Referral code does not match the one used at signup`.
- **Commits:** `d77a626` rewards-points-core: reject a referral code that differs from the signup referredBy
- **Tests:** core 338 → 342 (mismatch records nothing and the signup code still works, case/space-insensitive compare, unknown and own stored codes not enforced), api 270 → 271 (the 400 message).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 342, api 271), `pnpm build` ✅.

### 2026-12-08: main merged in again (#7)
- **Why:** PR #7 (`user-profile`) merged into `main`, so PR #32 showed conflicts. **Asked by:** the user ("resolve merge conflicts").
- **Changed:** conflicts only where both sides added lines: `packages/core/package.json` (exports `./profile` and `./rewards`), `MIGRATION.md` (main's user-profile and affiliate rows, this branch's rewards rows instead of the old rewards `todo` row), `current-architecture.md` (profile routes, the `sensitive` per-user limit on `PATCH /me` and the rewards `strict` claim limit, both deferred lists; based on `main` at `ddd457f`). No code conflicts.
- **Commits:** `130c477` Merge origin/main into rewards-points-core (#7)
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 338, api 270), `pnpm build` ✅.

### 2026-12-08: main merged in again (#55)
- **Why:** PR #55 (Resend webhook and unsubscribe route) merged into `main` right after the last merge, so PR #32 showed conflicts. **Asked by:** the user ("pull the last main version and resolve conflicts").
- **Changed:** conflicts only where both sides added lines: `packages/core/package.json` (exports `./rewards`, `./email`, `./email-events`), the build-log index (rewards row renumbered to 25), `current-architecture.md` (email-events, unsubscribe and Resend webhook listed beside rewards; based on `main` at `f739990`). No code conflicts.
- **Commits:** `6827260` Merge origin/main into rewards-points-core (#55)
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 262, api 226), `pnpm build` ✅.

### 2026-12-08: claim rate limit, claim unlocks reached stations, narrower dedup skip, slimmer /my-points
- **Why:** review of rate limits, retries and potential issues; `redis` is on `main`, so the deferred claim limit can move. **Asked by:** the user ("check rate limit & retries management if needed and look for potentional issues", then "yes go ahead, include #3 too").
- **Changed:** `POST /stations/:id/claim` 2 attempts per hour per user (`strict`); `claimStation` runs under the points lock and unlocks a reached active station that has no row; `awardPoints` skips only a `dedupKey` violation; `/my-points` sends display fields only. No retries added: a failed award or claim writes nothing.
- **Commits:** `d70598f` rewards-points-core: claim rate limit per user, claim unlocks reached stations, narrower dedup skip, slimmer /my-points
  `c05a832` rewards-points-core: architecture and MIGRATION.md - claim rate limit, claim unlock, /my-points fields
- **Tests:** core 225 → 231 (claim of a reached station with no row, refusals without a row, parallel claims with no row, `isDedupKeyConflict` on real errors), api 186 → 188 (429 after 2 claims, counted per user).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 231, api 188), `pnpm build` ✅; the parallel no-row claim test fails without the lock (1 of 3 runs) and passes with it.

### 2026-12-08: main merged in (#24, #26, #53)
- **Why:** bring the branch up to date with `main` before review. **Asked by:** the user ("pull the last version of main to the branch and fix conflicts").
- **Changed:** conflicts only where both sides added lines: `packages/core/package.json` (exports `./rewards` and `./email`), the build-log index (rewards row renumbered to 23), `current-architecture.md` (both `email` and `rewards` listed; based on `main` at `9aac99d`). No code conflicts.
- **Commits:** `fb0924b` Merge origin/main into rewards-points-core
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 225, api 186), `pnpm build` ✅.

### 2026-12-07: PR #32 opened
- **Why:** dependency check passed. **Asked by:** the user ("yes, open the PR").
- **Changed:** status 🔵 branch only → 🟡 PR open (#32 → `main`); `MIGRATION.md` row `branch` → `pr`.
- **Commits:** `9299630` rewards-points-core: MIGRATION.md - PR #32 open

### 2026-12-07: points writer, stations, referrals and 7 player routes
- **Why:** move player rewards from laneta-server with a single, race-free points writer. **Asked by:** the user ("plan rewards-points-core transfer", "approve"; "Add a column" for the referral marker).
- **Changed:** `/api/rewards/{tasks,my-points,progress,referral,apply-referral,feedback,stations/:id/claim}` now exist on the new API; `User.referralAppliedAt`; rewards seed.
- **Commits:** `e4863b7` rewards-points-core: points writer, stations, referrals and 7 player routes
  `c0f2a0b` rewards-points-core: architecture - rewards routes, @laneta/core/rewards, referralAppliedAt, rewards seed
  `b7e2604` rewards-points-core: MIGRATION.md - player rewards core on branch, social tasks split out
- **Files:** `packages/core/src/rewards/*` (new), `packages/core/package.json` (`./rewards`), `apps/api/app/api/rewards/**` (new), `packages/db/prisma/{schema.prisma, migrations/20261207120000_add_user_referral_applied_at, seed.ts}`, `packages/db/src/{seed/rewards.ts, index.ts, testing/global-setup.ts}`, `docs/architecture/current-architecture.md`, `MIGRATION.md`.
- **Tests:** core 122 → 178 (points, stations, referrals, tasks, validation), api 84 → 98 (`app/api/rewards/routes.test.ts`).
- **Checked:** `pnpm lint` ✅, `pnpm test` ✅ (db 2, core 178, api 98), `pnpm build` ✅; `prisma migrate diff` from the migrated test DB to `schema.prisma` is empty; the cooldown race test fails with the lock removed and passes with it.

### 2026-12-13: `main` merged in (sports #10)
- **What:** `origin/main` (`37269e8`, sports #10) merged into the branch. **Who asked:** the user ("update main version & resolve conflicts in all of the branches").
- **Conflicts:** `packages/core/package.json` (`./rewards` and `./odds-watchlist` exports both kept), `docs/architecture/current-architecture.md` (sports and rewards rows combined; 35 migrations), `docs/build-log/README.md` (main's rows kept, rewards social tasks renumbered 35).
- **Commits:** `3c56733` (merge).
- **Checked:** `pnpm lint`, `test`, `build` for the whole repo: db 2, redis 38, sports 269, core 455, api 428, all passing.

### 2026-12-13: `main` merged in again (worker #34, watchlist #28); admin rewards like the old admin app expects
- **What:** `origin/main` (`4c64f0f`) merged in (`7ea2c8d`); conflicts only in the architecture doc and the build-log index (rows kept from both sides). Then three gaps a check against the old admin app (`laneta-admin-main`) found (`1284d7e`). **Who asked:** the user ("merge the last main version into 63 & 64 and then make the relevant changes"; the choices below are the user's, 2026-12-13).
- **No per-admin write limit:** `adminRewardsRoute` no longer applies the `sensitive` 10-a-minute limit to writes. laneta-server limited only the Tremendous payout routes, and reviewing social claims or toggling tasks in bulk answered 429. The global `/api/*` limit still applies.
- **Bonus reason:** a missing or empty `description` is "Admin bonus" again, as in laneta-server (the admin dialog allows an empty reason). The 10,000-point cap per bonus stays, as a guard against typos.
- **`maxPerUser: 0`** is accepted again (the task can't be earned any more); laneta-server accepted it, the new validation required at least 1.
- **Not here:** `audit:action` for these writes and `recordAdminAction` instead of `auditLogWriter`: `admin` #68 wires it after this branch is on `main` (user's decision, 2026-12-13). `referredUsers[].points` in the admin user detail and the `rewards_program` template reset are `admin` #68 code too.
- **Tests:** core +1 (`maxPerUser` 0, bonus default), api: the rate-limit tests replaced by "12 writes in a row all succeed and are audited"; the bonus test checks the default reason. `pnpm lint`, `test`, `build` ✅.

### 2026-12-13: `main` merged in (comments #57)
- **What:** `origin/main` (`107e207`) merged in (`c015ab5`). **Who asked:** the user ("resolve conflicts").
- **Conflicts:** `packages/db/prisma/seed.ts` and `packages/db/src/index.ts` (both seeds kept: `seedBannedWords` from `comments`, `seedRewards` from this branch, called in that order after the subscriptions), and the architecture doc (rows combined; db is now 33 models, 25 enums, 37 migrations).
- **Checked:** `pnpm lint`, `test`, `build` ✅ (core 809, api 514, worker 103).

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/rewards/points.ts` | `awardPoints`, `awardPointsInTx`, lock, station unlocks, totals, history |
| `packages/core/src/rewards/stations.ts` | `getUserProgress`, `claimStation` |
| `packages/core/src/rewards/referrals.ts` | codes, stats, `applyReferral` |
| `packages/core/src/rewards/tasks.ts` | tasks with the user's counts |
| `packages/core/src/rewards/validation.ts` | referral body, feedback, paging, social follow, post submission, Telegram join |
| `packages/core/src/rewards/social.ts` | follow claims and post submissions |
| `packages/core/src/rewards/genius.ts` | Genius click id and conversion award |
| `apps/api/lib/genius.ts` | shared postback handler (secret, answers) |
| `packages/core/src/rewards/admin.ts`, `admin-validation.ts` | admin rewards service and input checks |
| `apps/api/lib/rewards-admin.ts` | admin route wrapper, audit hook |
| `apps/api/app/api/admin/rewards/**` | the 14 admin routes |
| `apps/api/app/api/webhooks/genius/{signup,fd}/route.ts` | the two postback routes |
| `apps/api/app/api/webhooks/clerk/route.ts` | calls `applySignupReferral` |
| `packages/core/src/rewards/format.ts` | Decimal → number responses |
| `packages/core/src/rewards/test-utils.ts` | test helpers (per-user data only; seeded rows are shared with other workspaces' tests) |
| `apps/api/app/api/rewards/**/route.ts` | the 11 routes |
| `packages/db/src/seed/rewards.ts` | create-only seed |
| `3c56733` | Merge of `main` (sports #10): conflict resolution |

- No new dependencies.
- Commits (oldest first):
  - `e4863b7` 2026-12-07 rewards-points-core: points writer, stations, referrals and 7 player routes
  - `c0f2a0b` 2026-12-07 rewards-points-core: architecture - rewards routes, @laneta/core/rewards, referralAppliedAt, rewards seed
  - `b7e2604` 2026-12-07 rewards-points-core: MIGRATION.md - player rewards core on branch, social tasks split out
  - `9299630` 2026-12-07 rewards-points-core: MIGRATION.md - PR #32 open
  - `fb0924b` 2026-12-08 Merge origin/main into rewards-points-core
  - `a20d641` 2026-12-08 rewards-points-core: build log - main merged in (#24, #26, #53)
  - `d70598f` 2026-12-08 rewards-points-core: claim rate limit per user, claim unlocks reached stations, narrower dedup skip, slimmer /my-points
  - `c05a832` 2026-12-08 rewards-points-core: architecture and MIGRATION.md - claim rate limit, claim unlock, /my-points fields
  - `9d5cb98` 2026-12-08 rewards-points-core: build log - claim rate limit, claim unlock, dedup skip, /my-points fields
  - `6827260` 2026-12-08 Merge origin/main into rewards-points-core (#55)
  - `5d6123e` 2026-12-08 rewards-points-core: build log - main merged in (#55)
  - `130c477` 2026-12-08 Merge origin/main into rewards-points-core (#7)
  - `3b8e41a` 2026-12-08 rewards-points-core: build log - main merged in (#7)
  - `d77a626` 2026-12-08 rewards-points-core: reject a referral code that differs from the signup referredBy
  - `ff65312` 2026-12-08 rewards-points-core: architecture, MIGRATION.md and build log - referral code must match the signup referredBy
  - `4a4838a` 2026-12-08 rewards-social: social-follow, upload-post (GET/POST) and telegram-join routes
  - `638f1a2` 2026-12-08 rewards-social: MIGRATION.md - social tasks on a branch stacked on rewards-points-core
  - `e222062` 2026-12-08 rewards-social: build log - first version
  - `fc208d0` 2026-12-08 rewards-social: architecture - social-follow, upload-post and telegram-join routes
  - `556739a` 2026-12-08 rewards-social: build log - architecture commit recorded
  - `b31ed33` 2026-12-08 rewards-social: build log and MIGRATION.md - draft PR opened
  - `6bc1e79` 2026-12-09 merge: rewards-social into rewards-points-core
  - `19e8413` 2026-12-09 rewards-points-core: MIGRATION.md and architecture - social tasks merged in, one rewards row
  - `93084d5` 2026-12-09 rewards-points-core: build log - social tasks merged in from rewards-social
  - `e7e9f3a` 2026-12-09 merge: origin/main into rewards-points-core (#59)
  - `f240f8c` 2026-12-09 rewards-points-core: Clerk webhook applies the signup referral code
  - `0d03d49` 2026-12-09 rewards-points-core: Genius postbacks award caliente_signup and caliente_fd
  - `51b9680` 2026-12-09 rewards-points-core: architecture and MIGRATION.md - signup referral in the Clerk webhook, Genius postbacks
  - `d9e760e` 2026-12-09 rewards-points-core: build log - signup referral in the Clerk webhook, Genius postbacks, main merged in (#59)
  - `a607cd4` 2026-12-09 merge: origin/main into rewards-points-core (#61)
  - `b83640a` 2026-12-09 rewards-points-core: build log - main merged in (#61)
  - `9d15efe` 2026-12-09 merge: origin/main into rewards-points-core (#60)
  - `b0464e7` 2026-12-09 rewards-points-core: build log - main merged in (remove-daily-stats)
  - `8c0827f` 2026-12-09 rewards-points-core: feedback description 'Submitted feedback' as in laneta-server; order-independent Genius test
  - `325f401` 2026-12-09 rewards-points-core: turn off the email_reply task (nothing can award it)
  - `d4123af` 2026-12-09 rewards-points-core: admin rewards - tasks, stations, claims list, social claims, post submissions, bonus, stats, users
  - `977a796` 2026-12-09 rewards-points-core: architecture and MIGRATION.md - admin rewards, email_reply off, feedback description

## Verification
- 2026-12-17, referral window and cap against the running API (`89988ee`): `apps/api` (`next dev`) on a throwaway database migrated and seeded from this branch (referral task switched on there only), 6 real Clerk dev users with temporary sessions (revoked after), 9/9:
  - a 16-day-old Clerk account with a database row created that minute → 400 `Referral code can only be applied by a new account`, nothing recorded (Clerk's date wins over the row's);
  - a 2-day-old account → processed, referrer not paid; its onboarding pays the referrer once; applying again → `alreadyProcessed`;
  - a referrer with 20 referral payouts in the last 24 hours: a new referee is recorded, not paid, with the cap warning in the log (checked twice);
  - once those payouts are older than 24 hours, the referee's onboarding retry (the repair path) pays the referrer;
  - Clerk user lookup failing (API restarted with an invalid secret key; sign-in still works through `CLERK_JWT_KEY`) → 503, nothing recorded;
  - an old account sending its own code gets the window error, not `Invalid or self-referral code` (the window is checked first; harmless).
- 2026-12-17, with the player app from `rewards-fixes` (#78, `efe98e6`) in front of this API, through the client's routes, 5/5: a new user's cookie code is applied and stored in `referredBy`, cookie cleared; a 16-day-old account is refused by the API and the client clears the cookie; already applied → `alreadyProcessed`, cleared; Clerk failing → 503 passed through, cookie kept; `PATCH /api/user/tracking` saves the cookie's `var1`/`var2` (the browser's body ignored).
- Found while testing (not from this change): `area` and the referral code share `User.referredBy`, so whichever is saved first wins (a later `area` is dropped; a later referral code replaces an earlier `area`).
- 2026-12-09, with admin rewards: `pnpm lint` (5 workspaces), `pnpm test` (db 2, redis 38, core 433, api 305) and `pnpm build` pass.
- Race tests (parallel awards, claims, referral applies) pass; the cooldown one fails without the lock.
- Not checked against the real player app yet (needs a deployed API).

## Open issues & follow-ups
- Two new users can still refer each other, and fake accounts are new accounts: the window doesn't stop them, only the daily cap (20) limits them. The real fix is SMS phone verification before a referral pays (the phone is not verified). The referral task ships inactive; decide whether to switch it on before that exists.
- A referee over the daily cap is recorded but never paid; `payReferrerForOnboarding` can pay them later (no admin route calls it yet).
- `docs/specs/referral-pay-on-onboarding.md` (untracked, in the main checkout) still says a code applied any time after onboarding is paid.
- `area` (affiliate) and the referral code both use `User.referredBy`: one of the two can be lost. Decide whether `area` needs its own column.
- Feedback is stored only in the first award's metadata: later submissions, or any while the feedback task is inactive, are dropped (as in laneta-server; product decision).
- Transient DB errors in an award (`P2034` deadlock, `P2028` transaction wait) answer 500; a failed award writes nothing, so the callers still to come (comments, webhooks) can retry once if needed.
- `rewards:points_earned` socket event with the worker; PostHog with analytics.
- Points scale: tasks give 0.01–50 points while the first station needs 100 (kept from laneta-server).
- `telegram-join` success (200 with points) has no route test: the seeded task is inactive and tests don't change seeded tasks; `awardPoints` itself is tested in core.
- Genius postbacks still go to laneta-server until the switch-over (Ops 4); not tried with a real Genius postback yet.
- Admin rewards follow-ups: use admin-core's `recordAdminAction` instead of `auditLogWriter` when #33 is back (optional: same table); claims `?format=csv` with #33's CSV helper; Tremendous order display fields and the 11 payout routes (`tremendous` branch, built on an older #32); the `rewards:post_submission_reviewed` socket (worker).
- Shared-file overlap with open PRs: `packages/core/package.json` (#28), `MIGRATION.md`, the architecture doc and the build-log index.
