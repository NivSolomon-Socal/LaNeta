# Rewards social tasks: social-follow, upload-post and telegram-join

| | |
|---|---|
| **Status** | 🟡 merged into `rewards-points-core` (#32) 2026-12-09; reviewed and merged to `main` with #32 |
| **Branch** | `rewards-social` |
| **PR** | [#58](https://github.com/NivSolomon-Socal/LaNeta/pull/58) → `rewards-points-core`, draft for review only; never merged into the base. Moves to `main` after #32 merges |
| **Dates** | started 2026-12-08 · merged into `rewards-points-core` 2026-12-09 |
| **Last updated** | 2026-12-09 |
| **Last logged commit** | `fc208d0` rewards-social: architecture - social-follow, upload-post and telegram-join routes |
| **Tests** | db 2, redis 38, core 379, api 284 (2026-12-08) |
| **Depends on** | rewards-points-core (`awardPoints`, `toPoints`, rewards validation module), auth (`withAuth`) |
| **Stacked on** | `rewards-points-core` (#32) |

## Why
These four routes are the last of laneta-server's player rewards routes (`routes/rewards.js`). The player app calls `social-follow` and `telegram-join`. `telegram-join` awards points through `awardPoints`, which exists only on `rewards-points-core` (#32), so the branch is stacked on it (approved by the user 2026-12-08).

## What we verified (2026-12-08)
Read in laneta-server `routes/rewards.js` (lines 141–265) and `routes/adminRewards.js`:
- `social-follow` and `upload-post` only save a `pending` row. Points are awarded when an admin verifies or approves it (`adminRewards.js`), which is not part of this step.
- `social-follow`: a find, then a create. Two parallel requests for the same platform hit the `(userId, platform)` unique index and the second answered 500.
- `upload-post` POST: find a pending or approved submission, then create, with no lock and no unique index, so two parallel requests could create two submissions.
- `telegram-join`: `username?.trim()` threw (500) for a non-string username.
- The `SocialFollowClaim` and `UserPostSubmission` tables, their enums and the `telegram_join` / `social_follow` / `upload_post` tasks are already on `main`. `telegram_join` is seeded **inactive**, as in laneta-server.
- In the old player app (`laneta-client-main`), no code calls `upload-post`. It is ported because it was asked for.

## Goals
1. `POST /api/rewards/social-follow`, `GET` and `POST /api/rewards/upload-post`, `POST /api/rewards/telegram-join`, with laneta-server's request shapes, status codes and error strings.
2. One social claim per user and platform, and at most one pending-or-approved post submission per user, also under parallel requests.
3. `telegram-join` awards once, through the single points writer.

## Non-goals
- Admin review of claims and submissions, and the points awarded on approval (admin rewards).
- The `rewards:points_earned` socket and PostHog events (deferred in #32).

## Anti-goals
- Points written anywhere except `awardPoints`.
- A request from a parallel duplicate answered with 500, or creating a second row.

## Design
### Validation (`packages/core/src/rewards/validation.ts`)
- `validateSocialFollow`: `platform` one of twitter, instagram, tiktok, facebook, youtube (else "Invalid platform"); `username` a non-empty string after trimming (else "Username is required"), at most 100 characters.
- `validateTelegramJoin`: `username` optional; missing or null is stored as `""`; any other non-string is 400 "Username must be a string"; at most 100 characters.
- `validatePostSubmission`: fields `instagramUrl`, `facebookUrl`, `tiktokUrl`, `twitterUrl`, `youtubeUrl`; missing, null or `""` is skipped; anything else must be an `http`/`https` URL after trimming ("Invalid URL for <field>"), at most 2048 characters; at least one URL ("At least one social network URL is required"). The first bad field, in that order, is reported.
- A body that isn't JSON is treated as empty.

### Data (`packages/core/src/rewards/social.ts`)
- `claimSocialFollow`: returns the existing claim's status, else creates a pending one. A unique violation on create (a parallel request won) becomes `already_claimed` with the winner's status.
- `submitPost`: in one transaction, takes `pg_advisory_xact_lock` on `post-submission:<userId>`, then checks for a pending or approved submission and creates one. A rejected submission doesn't block a new one.
- `getLatestPostSubmission`: newest by `createdAt`, or null.
- No migration.

### API (`apps/api/app/api/rewards/`)
All four routes use `withAuth` (user only) and answer `{ success, data }` or `{ success: false, error }`.

| Route | 200 | Errors |
|---|---|---|
| `POST /social-follow` `{ platform, username }` | the claim row | 400 validation; 409 "Already claimed for this platform" with `data: { status }`; 500 "Failed to claim social follow" |
| `GET /upload-post` | latest submission or `null` | 500 "Failed to load post submission" |
| `POST /upload-post` `{ <field>Url? }` | the submission row | 400 validation; 409 "Submission pending review" or "Already approved" with `data: <submission>`; 500 "Failed to submit post" |
| `POST /telegram-join` `{ username? }` | `{ points, totalPoints }` as numbers | 400 validation; 409 "Already claimed or task inactive"; 500 "Failed to claim Telegram join" |

`telegram-join` calls `awardPoints` with task `telegram_join`, dedup key `telegram_join:<userId>`, metadata `{ username }` and description "Joined Telegram community". While the task is inactive it always answers 409.

Changes from laneta-server, approved by the user 2026-12-08: a parallel duplicate `social-follow` gets 409 (was 500); `upload-post` check and create under a per-user lock (parallel requests could create two); a non-string Telegram username gets 400 (was 500); username at most 100 characters and each URL at most 2048 (no limits before).

## Ops, in order
1. Merge #32 with a merge commit, then merge `main` into this branch (with approval) and open its PR into `main`.
2. To make `telegram-join` award points, set the `telegram_join` task active (admin or database). The seed is create-only and won't change it.

## Calls made by Claude
- Error strings for the new limits: "Username must be a string", "Username must be at most 100 characters", "URL for <field> must be at most 2048 characters" (2026-12-08).
- The 500 messages for the four routes; laneta-server used its generic error handler (2026-12-08).
- The upload-post lock is a separate advisory lock (`post-submission:<userId>`), not the points lock, since no points are written (2026-12-08).
- A whitespace-only username for `telegram-join` is stored as `""`, as laneta-server did (2026-12-08).

## Changelog

### 2026-12-09: merged into `rewards-points-core` (#32)
- **Why:** review rewards in one PR. **Asked by:** the user.
- **Changed:** `rewards-social` merged into `rewards-points-core` with a merge commit (`6bc1e79`), no conflicts; draft #58 is closed as merged by GitHub once its commits are in the base. #32 now carries these routes; its log, [Rewards points core](2026-12-07-rewards-points-core.md), describes them as part of that step.
- **Checked:** type-check, all tests (core 379, api 284), build: pass on the merged branch.

### 2026-12-08: draft PR #58 opened
- **Why:** early review while #32 is open. **Asked by:** the user.
- **Changed:** branch pushed; draft PR #58 with base `rewards-points-core`. No code change.

### 2026-12-08: first version
- **Why:** port the last four player rewards routes. **Asked by:** the user; changes 1–4 approved by the user.
- **Changed:** the four routes added as described in Design; `MIGRATION.md` row set to `branch`; `docs/architecture/current-architecture.md` lists the four routes and the new core functions.
- **Commits:** `4a4838a` rewards-social: social-follow, upload-post (GET/POST) and telegram-join routes; `638f1a2` rewards-social: MIGRATION.md - social tasks on a branch stacked on rewards-points-core; `fc208d0` rewards-social: architecture - social-follow, upload-post and telegram-join routes
- **Files:** `packages/core/src/rewards/validation.ts` (three validators), `packages/core/src/rewards/social.ts` (claims and submissions), `packages/core/src/rewards/index.ts` (exports), `apps/api/app/api/rewards/{social-follow,upload-post,telegram-join}/route.ts`.
- **Tests:** core 342 → 379 (+37: validators, claims and submissions, parallel requests), api 271 → 284 (+13: the four routes).
- **Checked:** type-check (5 workspaces), all tests, build: all pass.

## Implementation
| Path | Role |
|---|---|
| `packages/core/src/rewards/validation.ts` | `validateSocialFollow`, `validateTelegramJoin`, `validatePostSubmission` |
| `packages/core/src/rewards/social.ts` | `claimSocialFollow`, `submitPost`, `getLatestPostSubmission` |
| `packages/core/src/rewards/social.test.ts` | claims and submissions against the test database, including 5 parallel requests |
| `apps/api/app/api/rewards/social-follow/route.ts` | `POST` |
| `apps/api/app/api/rewards/upload-post/route.ts` | `GET`, `POST` |
| `apps/api/app/api/rewards/telegram-join/route.ts` | `POST` |
| `apps/api/app/api/rewards/routes.test.ts` | route tests for the four routes |

Commits on this branch (after `rewards-points-core`'s `ff65312`), oldest first:
- `4a4838a` 2026-12-08 rewards-social: social-follow, upload-post (GET/POST) and telegram-join routes
- `638f1a2` 2026-12-08 rewards-social: MIGRATION.md - social tasks on a branch stacked on rewards-points-core
- `e222062` 2026-12-08 rewards-social: build log - first version
- `fc208d0` 2026-12-08 rewards-social: architecture - social-follow, upload-post and telegram-join routes

## Verification
2026-12-08: `pnpm install --frozen-lockfile`, `db:generate`, `pnpm lint` (5 workspaces), `pnpm test` (db 2, redis 38, core 379, api 284, all passing) and `pnpm build` (the three new routes built).

## Open issues & follow-ups
- The success path of `telegram-join` (200 with points) has no route test: the seeded task is inactive and tests don't change seeded tasks. `awardPoints` itself is tested in core with active tasks.
- Admin review and approval points for social follows and post submissions come with admin rewards.
