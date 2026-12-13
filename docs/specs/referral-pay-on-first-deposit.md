# Spec: referral pays on the referee's first deposit (no time window)

| | |
|---|---|
| **Superseded by** | [`referral-pay-on-onboarding.md`](referral-pay-on-onboarding.md) |
| **Status** | Implemented on `revert-rewards-points-core` (PR #64), 2026-12-10 |
| **Replaces** | the 7-day window from commit `d5f64ab` (`rewards-points-core`) |
| **Touches** | `packages/core/src/rewards/referrals.ts`, `genius.ts`, `apps/api/app/api/rewards/apply-referral/route.ts`, `webhooks/genius/fd`, tests, build log, PR description |

## Problem
`d5f64ab` refuses `POST /apply-referral` for accounts older than 7 days (`expired`). The clock is a poor stand-in for "new user":
- it refuses real, not-yet-deposited users who get a code on day 8 or later;
- it still pays the referrer the moment a code is applied inside the window, even if the referee never deposits.

Applying a code costs nothing, so paying for it invites abuse; the window was the only protection.

## Goal
A referral code can be applied once, at any time. The referrer is paid only when the referee completes a qualifying action: the first deposit (`caliente_fd`, from the Genius postback).

## Non-goals
- Changing the referral task's points value or the `awardPoints` writer.
- Fraud detection beyond what exists (self-referral, one apply per user, dedup keys).
- Changing the signup webhook's flow (`applySignupReferral` still applies the code saved at signup).

## Behaviour

### Apply (`applyReferral`)
1. Remove `REFERRAL_WINDOW_DAYS`, the `expired` status, and the route's 7-day error.
2. Keep: once per user (`referralAppliedAt`), self-referral and unknown code are `invalid`, `mismatch` against a real code saved at signup, `signupCount` incremented once, referred code kept as today.
3. **Stop awarding the referrer here.** Applying records the link only: `referralAppliedAt`, `referredBy` (as today), `signupCount`.
4. Response bodies stay `{ processed: true }` / `{ alreadyProcessed: true }`.

### Pay (on first deposit)
1. `creditGeniusConversion(clickId, "caliente_fd")` already awards `caliente_fd` to the matched user once. After that award (same transaction as the user's `caliente_fd` award, so they commit together), if the user has `referredBy` resolving to another user's real code and `referralAppliedAt` is set:
   - award the referrer through `awardPointsInTx`, `taskType: "referral"`, dedup key `referral:<refereeId>` (same key as today, so it can never pay twice and legacy-awarded referrals are skipped);
   - metadata `{ referredUserId, code, trigger: "caliente_fd" }`; description "Referral first deposit".
2. If the referral task is inactive (seed default) nothing is paid and the link stays recorded, as today.
3. If the code is applied **after** the deposit already happened (user deposited, then applies a code): pay at apply time, since the qualifying action is done. Check for an existing `caliente_fd:<userId>` transaction in the apply transaction.
4. The referrer is paid only when the referee is `ACTIVE`.

### Lifecycle summary
| Step | Records | Pays referrer |
|---|---|---|
| Signup with a code / `POST /apply-referral` | link, `signupCount` | no (unless a deposit already exists) |
| Genius `caliente_fd` postback | referee's `caliente_fd` | **yes**, once |

## Edge cases
- **Postback arrives before the code is applied:** handled by Behaviour > Pay 3.
- **Postback retried:** both awards dedup (`caliente_fd:<id>`, `referral:<id>`); nothing doubles.
- **Referee has no `clickId` (organic signup):** no `caliente_fd` postback matches, so the referrer is never paid. See open question 1.
- **Referrer deleted/inactive at payout time:** `awardPoints` skips (user not `ACTIVE`); link stays.
- **Existing users already applied under the 7-day rules:** they were paid at apply time; the shared dedup key `referral:<id>` stops a second payout.
- **Parallel apply + postback:** both run under the per-user points lock / row update; the dedup key makes the second a no-op.

## Behaviour changes to call out in the PR
- `POST /apply-referral` no longer answers 400 `Referral codes can only be applied within 7 days of signup` (error removed; was never in laneta-server).
- Referrer points arrive on the referee's first deposit instead of on code application. **This differs from laneta-server**, which paid on application. The player app shows no points at apply time.

## Tests
- Core: apply an 8-day-old account's code succeeds and records the link without paying.
- Core: `caliente_fd` postback for a referred user pays the referrer once; a retry pays nothing more.
- Core: code applied after an existing `caliente_fd` pays at apply time.
- Core: referral task inactive records the link, pays nothing; legacy `referral:<id>` transaction is not paid twice.
- Core: referee without a referral is unaffected by `caliente_fd`.
- Race: parallel apply + postback pay the referrer exactly once (fails without the lock/dedup key).
- API: route test replaces the "400 for an account older than the window" case with "200 for an old account".
- Update the existing referral tests that expect points at apply time.

## Docs
- PR #64 description: remove the 7-day lines, add the pay-on-deposit behaviour and the change from laneta-server.
- `docs/build-log/2026-12-07-rewards-points-core.md`: changelog entry; architecture doc and `MIGRATION.md` where they mention the window.

## Rollout
No migration (uses `referralAppliedAt`, `referredBy`, `clickId`, the existing dedup key). Order is irrelevant; deploy as part of the rewards PR.

## Decisions taken (user approved "your recommendation")
Q1: accept that referees without a `clickId` are never paid; Q2: only `caliente_fd`; Q3: no backstop; Q4: `rewards-points-core`. Also: `referredBy` always ends up as the applied code (the 7-day commit kept a junk signup value, which would lose the referrer once nothing pays at apply time).

## Open questions (were open before approval)
1. **Organic referees without a `clickId`:** do referred users reach Caliente through the Genius redirect? If not, they can never trigger a payout. Options: (a) accept it, (b) also pay on another signal (first station claim or another earned task), (c) fall back to the state check, "apply only before the first deposit", and keep paying at apply time.
2. **Which deposit signal:** only `caliente_fd`, or also an admin bonus / other conversion?
3. **Outer backstop:** none (this spec), or reject applies after e.g. 60 days for users with no deposit?
4. **Branch:** implement on `rewards-points-core` (the branch of `d5f64ab`), updating its PR.
