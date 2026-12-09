# Tracker sync: MIGRATION.md and the build log match `main` again

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `tracker-sync` |
| **PR** | [#59](https://github.com/NivSolomon-Socal/LaNeta/pull/59) → `main` |
| **Dates** | started 2026-12-08 |
| **Last updated** | 2026-12-08 |
| **Last logged commit** | `eb165fd` tracker-sync: MIGRATION.md - 11 rows merged (#3, #6, #7, #8, #18, #20, #21, #24, #26, #55) |
| **Tests** | none changed; `main` at `ddd457f`: db 2, redis 38, core 276, api 254 (2026-12-08) |
| **Depends on** | nothing |

## Why
`/verify`'s post-merge step (mark the row `merged`, mark the build-log entry ✅) was skipped for most merges since 2026-12-03. `MIGRATION.md` listed 9 rows as open PRs that were merged, and the build-log index showed 12 merged steps as open or branch-only. `/next` and `/pr-check` (which requires every "Depends on" row to be `merged`) read these files, so they gave wrong answers.

## What we verified (2026-12-08)
- `gh pr list --state all`: every PR's state, base and merge commit.
- Every merge commit GitHub reports for a PR into `main` is an ancestor of `origin/main` (`ddd457f`), except #5 (already recorded as removed by the 2026-12-03 force-push).
- `/verify` on `main` at `ddd457f`: lint ✅, tests ✅ (db 2, redis 38, core 276, api 254), build ✅.

## Design
- `MIGRATION.md`: 11 rows `pr` → `merged`: Schema changes (#18), Claude workflow (#6), Redis (#8), Auth (#3), User soft delete (#21), Clerk webhook order (#24), Onboarding (#20), User profile (#7), Unsubscribe and Resend (#55), signup emails (#26). The Redis and User profile rows are written exactly as on `comments` (#57), so the two PRs merge without a conflict there. Rows of work still in open PRs keep `todo`: each PR updates its own row.
- Build log (`/build-log sync`):
  - 12 step files → ✅ merged, each with a "merged in #N" Changelog entry: onboarding, user-profile, redis, build-log-changelog, build-log-trigger, architecture-docs, clerk-webhook-order, remove-load-tests, email, ResendWebhook&unsubscribeRoute, workflow-stacking, unsubscribeRoute.
  - Index: those 12 rows updated. Rows were added for open PRs whose step files exist only on their branches (#28, #30, #32, #33, #34, #56, #57). Sports (#10) last-updated date refreshed.
  - Timeline: 14 events added (2026-12-06 to 2026-12-08). PRs into the deleted `dev` branch (#35–#52), and #56 (into `worker`), are not events on `main` and are left out.

## Calls made by Claude
- Timeline leaves out the `dev` PRs (#35–#52): `dev` was deleted on 2026-12-07 and none of them is on `main` (2026-12-08).
- Index rows for open PRs link to the file name each will have once merged (2026-12-08).

## Changelog
### 2026-12-08: PR #59 opened
- **Why:** sync verified. **Asked by:** the user ("yes").
- **Changed:** status → 🟡 PR open (#59 → `main`).

### 2026-12-08: first version
- **Why:** trackers out of date with `main`. **Asked by:** the user ("go ahead" with the sync plan).
- **Changed:** see Design.
- **Commits:** `eb165fd` tracker-sync: MIGRATION.md - 11 rows merged (#3, #6, #7, #8, #18, #20, #21, #24, #26, #55)
- **Files:** `MIGRATION.md`, `docs/build-log/README.md`, 12 step files.
- **Checked:** `/verify` on `main`; every PR number, state and date in the index and timeline cross-checked against `gh` and `git`.

## Implementation
- Commits, oldest first:
  - `eb165fd` 2026-12-08 tracker-sync: MIGRATION.md - 11 rows merged (#3, #6, #7, #8, #18, #20, #21, #24, #26, #55)
  - `098728e` 2026-12-08 tracker-sync: build log sync - 12 steps merged, open-PR rows, timeline to #7

## Verification
Docs only. `main` at `ddd457f`: `pnpm lint` ✅, `pnpm test` ✅ (db 2, redis 38, core 276, api 254), `pnpm build` ✅.

## Open issues & follow-ups
- Run `/verify` after every merge from now on, so the trackers don't drift again.
