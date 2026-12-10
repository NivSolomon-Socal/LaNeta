# Spec: referral pays when the referee completes onboarding

| | |
|---|---|
| **Status** | Implemented on `revert-rewards-points-core` (PR #64), 2026-12-10 |
| **Supersedes** | [`referral-pay-on-first-deposit.md`](referral-pay-on-first-deposit.md) (implemented in `cea605d` on `revert-rewards-points-core`, PR #64) |
| **Touches** | `packages/core/src/rewards/referrals.ts`, `genius.ts`, `packages/core/src/onboarding/service.ts`, `apps/api/app/api/user/onboarding/route.ts`, tests, build log, architecture doc, PR #64 description |

## Why change it
The first-deposit version pays only when the referee deposits at Caliente. That needs the Genius postback and a `clickId` on the user, so referred users who signed up organically (no click ID) would never trigger a payout, and the wait can be long. Onboarding completion is something every real user does in the app, inside our own system, so the referrer is paid sooner and every referral can qualify.

## Goal
A referral code can be applied once, at any time (no time limit, unchanged). The referrer is paid once, when **both** are true: the referee applied a code (including the code saved at signup) and the referee has completed onboarding. "Signup + onboarding" is one condition: onboarding can only be completed by an existing `ACTIVE` account.

## Non-goals
- Changing the referral task's points (1) or the `awardPoints` writer.
- Phone verification, fraud scoring or per-referrer caps (see Risks and open questions).
- Changing the Genius postbacks' own awards (`caliente_signup`, `caliente_fd`).

## Behaviour

### Qualifying condition
`User.onboardingCompleted = true` (set by `completeOnboarding`, which also stores the phone number) **and** `User.referralAppliedAt` set **and** `referredBy` resolving to another user's real code.

### Pay: one function, two triggers
`awardReferrerInTx(tx, refereeId)` (exists today): change its condition from "applied" to "applied and onboarded", and its metadata trigger from `caliente_fd` to `onboarding`. Everything else stays: referee `ACTIVE`, referrer is another user, `awardPointsInTx` with `taskType: "referral"`, dedup key `referral:<refereeId>` (so it can never pay twice, and a referral laneta-server already paid is skipped), description "Referral onboarding", only while the referral task is active.

Triggers:
1. **Onboarding completes.** `completeOnboarding` calls `awardReferrerInTx` **inside its existing transaction**, right after the claiming `updateMany` succeeds. The onboarding commit and the payout commit together: no half state, and no payout can be lost between two requests. A skipped award (task inactive, no referral, already paid) returns `null` and never fails onboarding.
2. **A code is applied to a user who already finished onboarding.** `applyReferral` calls `awardReferrerInTx` in its transaction after recording the link (replaces the "deposit already happened" check).

Repair path: when onboarding answers `already_completed`, the route calls the payout again (idempotent through the dedup key). This covers a referral applied by the Clerk webhook after a fast onboarding, and any earlier failed payout.

### Genius
`creditGeniusConversion` goes back to only awarding the conversion: remove the `payReferrerForDeposit` call for `caliente_fd`, and remove `payReferrerForDeposit` itself. First deposit no longer matters for referrals.

### Lifecycle
| Step | Records | Pays referrer |
|---|---|---|
| Signup with a code (Clerk webhook) or `POST /apply-referral` | link, `signupCount` | only if the user already completed onboarding |
| `POST /api/user/onboarding` completes | `onboardingCompleted`, phone | **yes**, once, if a code was applied |
| Genius `caliente_fd` | the user's own points | no |

## Edge cases
- **Code applied before onboarding (the usual path):** the signup webhook records the link; onboarding later pays.
- **Onboarding finished, code applied later:** paid at apply time.
- **Both at once:** apply and onboarding each lock the referee row (conditional `updateMany`); whichever commits second sees the other's state. The dedup key makes a double attempt a no-op. A race test covers it.
- **Onboarding retried / already completed:** answers `already_completed`; the repair path pays nothing twice.
- **Referral task inactive (seed default):** link recorded, nothing paid. If the task is turned on later, referees already onboarded are **not** paid retroactively (open question 2).
- **Referrer deleted or inactive at payout time:** `awardPoints` skips; the link stays.
- **Referee later deleted:** the payout already happened; nothing is clawed back (as today).
- **Existing referrals already paid under the first-deposit version:** same dedup key, never paid twice.

## Behaviour changes to call out in the PR
- Referrer points arrive when the referee completes onboarding (laneta-server paid when the code was applied; the first-deposit version paid on `caliente_fd`).
- Genius postbacks no longer affect referrals; referees without a `clickId` now qualify.
- `POST /apply-referral` responses are unchanged (`processed` / `alreadyProcessed`).

## Risks
- **Onboarding is a cheap signal.** The phone number is required but not verified or unique yet, so fake accounts can complete onboarding and farm a referrer's points (the first-deposit version cost real money to fake). Mitigations, if wanted: verified phone once SMS verification exists, unique phone numbers, a per-referrer daily cap in `awardReferrerInTx`, or admin review through the existing `PointTransaction` audit trail.
- Coupling: `onboarding` now depends on `rewards` (a call inside `completeOnboarding`). It is one function call with no new tables.

## Tests
- Core: onboarding completes for a user who applied a code → referrer paid once (task active), metadata `trigger: "onboarding"`, description "Referral onboarding"; onboarding and payout commit together.
- Core: onboarding for a user with no referral pays nobody; with the task inactive, pays nothing and still completes.
- Core: code applied after onboarding pays at apply time; code applied before pays only when onboarding completes.
- Core: onboarding retried (`already_completed`) pays nothing more; the repair call pays a referral whose payout was missed.
- Core: `caliente_fd` / `caliente_signup` postbacks pay the referrer nothing (replaces the first-deposit payout tests).
- Core: a referral already paid by laneta-server (`referral:<id>` transaction) is not paid again.
- Race: apply racing onboarding pays exactly once (fails without the dedup key).
- API: onboarding route test for a referred user (referrer's points, response unchanged); apply-referral route unchanged.
- Update the existing first-deposit tests in `referrals.test.ts`.

## Docs
- PR #64 description: replace the first-deposit lines with pay-on-onboarding; keep "no time limit".
- Build log `2026-12-07-rewards-points-core.md`: changelog entry and the Referrals/Genius design bullets; `docs/architecture/current-architecture.md` (Genius row, onboarding/rewards notes); mark `referral-pay-on-first-deposit.md` as superseded.

## Rollout
No migration (uses `onboardingCompleted`, `referralAppliedAt`, `referredBy`, the existing dedup key). Deploy with the rewards PR; nothing to run.

## Decisions taken (user approved "your recommendations")
Q1: onboarding completion alone; Q2: no retroactive payout; Q3: no per-referrer cap (non-goal, see Risks); Q4: `revert-rewards-points-core`.

## Open questions (were open before approval)
1. **Signal:** onboarding completion alone, or onboarding with a verified phone (not available yet)?
2. **Backfill:** when the referral task is switched on, should referees who already applied a code and finished onboarding be paid by a one-off script? (Recommended: no, unless a launch campaign needs it.)
3. **Cap:** add a per-referrer limit (for example 20 referral payouts per day) as cheap abuse protection?
4. **Branch:** implement on `revert-rewards-points-core` (PR #64), replacing the first-deposit code from `cea605d`.
