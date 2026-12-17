# Remove Microsoft Clarity: delete the inline script from the player app

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `remove-clarity` |
| **PR** | [#87](https://github.com/NivSolomon-Socal/LaNeta/pull/87) → `client` |
| **Dates** | started 2026-12-17 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `d6577a2` remove-clarity: remove the inline Microsoft Clarity script from the root layout |
| **Tests** | client 44 passed, `tsc --noEmit` clean, `next build` passes (2026-12-17) |
| **Depends on** | the player app (`client`, #75) |
| **Stacked on** | `client` (#75). The user asked for the branch to be cut from `client`; no PR until #75 is merged and `main` is merged in |

## Why

`apps/client/src/app/layout.tsx` loaded Microsoft Clarity (session recordings and heatmaps) with an inline script, copied from `laneta-client-main`. The page also loads Google Tag Manager, whose container loads Clarity as well, so Clarity ran twice and threw `a[c] is not a function` on every page. The user decided to drop Clarity: PostHog will be used for analytics in the future.

## What we verified (2026-12-17)

- A repo-wide search of every branch: the only code usage is that inline script in `apps/client/src/app/layout.tsx`, on `client` and the branches built on it. Nothing on `main`, no package, no env var. Other mentions are docs.
- Browser check on the dev server, `/sign-in`: with the script removed there is no `script#clarity` in the page and no page errors, but Clarity is still requested through GTM (`clarity.ms/tag/weuau176h3?ref=gtm`).

## Goals

1. The app's own code no longer loads Clarity.
2. The double-load console error is gone.

## Non-goals

- The Clarity tag inside the Google Tag Manager container `GTM-TVWDXGG2`. It lives in the GTM dashboard, not in this repo, so the user has to remove it there.
- The old repos (read-only) and the docs that describe the old system.
- Adding PostHog events: PostHog is already set up and is out of scope here.

## Anti-goals

- Breaking GTM, PostHog or the eshkol redirect script, which sit next to it in the same `<head>` (their lines are unchanged).

## Design

One line deleted: the `<Script id="clarity" ...>` in the root layout. Nothing else references it.

## Calls made by Claude

- Left `docs/architecture/legacy-architecture.md` and the older build-log entries as they are: they describe the old system and history (2026-12-17).
- The UX list `docs/ux/ux-improvements.md` (item B12) is not on `client`, so it is not touched here (2026-12-17).

## Changelog

### 2026-12-17: `client` merged in (#76, #77), PR #87 opened
- **Why:** `client` moved on (#76 onboarding fixes and #77 realtime fixes merged into it), and #87 conflicted with it. **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:** nothing in the code. The only conflict was the build-log index, where both sides added a row; both are kept and this step is row 40, now "PR open, #87".
- **Commits:** merge of `origin/client` into `remove-clarity`.
- **Checked:** `tsc --noEmit`, `vitest run` and `next build` after the merge.

### 2026-12-17: Clarity script removed
- **Why:** the user decided to stop using Clarity and use PostHog later. **Asked by:** the user.
- **Changed:** the root layout no longer injects Clarity, so it loads only through GTM until the tag is removed there. The double-load error no longer appears.
- **Commits:** `d6577a2` remove-clarity: remove the inline Microsoft Clarity script from the root layout
- **Files:** `apps/client/src/app/layout.tsx` (1 line deleted).
- **Tests:** client 44 → 44 (no logic changed).
- **Checked:** `tsc --noEmit`, `vitest run`, `next build`; browser: no inline script, no page errors, Clarity still requested via GTM.

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/app/layout.tsx` | Root layout; the Clarity `<Script>` is removed |

- Commits, oldest first (`git log --no-merges client..HEAD`), plus one merge of `client`: `d6577a2` 2026-12-17 remove-clarity: remove the inline Microsoft Clarity script from the root layout

## Verification

`tsc --noEmit` clean, `vitest run` 44 passed, `next build` passes, browser check as above (2026-12-17).

## Open issues & follow-ups

- **Remove the Clarity tag in the GTM container `GTM-TVWDXGG2`.** Until then Clarity still loads on every page.
- Stacked on `client` (#75): no PR until #75 is merged and `main` is merged in.
- `docs/ux/ux-improvements.md` item B12 can be marked fixed on the `docs` branch.

