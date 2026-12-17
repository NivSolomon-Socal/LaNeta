# Landing pages: marketing home page inside `apps/client`

| | |
|---|---|
| **Status** | 🟡 PR open |
| **Branch** | `landing-pages` |
| **PR** | [#84](https://github.com/NivSolomon-Socal/LaNeta/pull/84) → `client` |
| **Dates** | started 2026-12-17 |
| **Last updated** | 2026-12-17 |
| **Last logged commit** | `cc684c2` Merge client into landing-pages |
| **Tests** | client 139 passed (14 files; of these `betting-math.test.ts` 10 and `proxy.test.ts` 9 are this branch's), `tsc --noEmit` clean, `next build` passes (2026-12-17) |
| **Depends on** | the player app (`client`, #75) |
| **Stacked on** | `client` (#75). The user asked for the branch to be cut from `client`; per CLAUDE.md the PR cannot be opened until #75 is merged and `main` is merged in |

## Why

`MIGRATION.md` listed "Landing pages" (`laneta-lp-dev`, 3,406 lines) as `todo`: "route group inside `apps/client`". On `client`, `/` only redirected to `/sign-in`, so a signed-out visitor never saw a marketing page. The user wanted to see what the old landing site is, then have it built on `client`.

## What we verified (2026-12-17)

- `laneta-lp-dev` has one real page (`src/app/page.tsx`, 282 lines) plus Clerk sign-in and sign-up wrappers of about 25 lines each. The rest of the 3,406 lines is components (calculator, testimonials, pricing table, header, footer) and contexts. Checked by reading the repo and running it locally.
- `client` already has the sign-in and sign-up routes, theme, PostHog, `QueryParamCapture` and `SignupSliderPopup` in the root layout, so none of those are copied.
- The old site's `Header`, `MobileSidebar` and the `/` redirect logic are not used by its home page (it has its own nav), so they are not copied either.

## Goals

1. `/` shows a marketing page to signed-out visitors, rendered without waiting for Clerk.
2. Signed-in visitors never see it: `/` redirects to `/dashboard`, keeping the query string.
3. The CTAs go to `/sign-in` and `/sign-up` on the same site and carry the stored `var1`, `var2` and `area`.
4. The calculator never shows a result for invalid input.
5. Nothing on the page states a fact the project cannot back.

## Non-goals

- The old testimonials, tweets, pricing table and stats section. See Calls made by Claude.
- Copying the old site's own sign-in and sign-up pages, header, theme and PostHog setup.
- An arbitrage calculator (the old file had an unused mode name for it).

## Anti-goals

- A signed-in user landing on `/` and getting stuck there (checked by the redirect in `proxy.ts`).
- Losing affiliate attribution on the redirect (the redirect keeps `?var1=&var2=&area=&ph_did=`).
- A `<button>` inside a link.
- A result of `Infinity`, `NaN`, 1.00 odds or a probability above 100% on screen (covered by `betting-math.test.ts`).

## Design

### Route
`src/app/(landing)/page.tsx` is a server component and replaces `src/app/page.tsx` (the redirect). The route group adds no layout, so it uses the root layout. `/` was already public in `proxy.ts`.

### Redirect
`src/proxy.ts`: for `/`, if Clerk has a `userId`, `NextResponse.redirect` to `/dashboard` on a clone of the request URL, so the query string stays. A user who has not finished onboarding is sent on to `/onboarding` by `UserContext`, as on every other page.

### Page
Nav (sign-in, sign-up, section links; a second row of section links on small screens), hero, the calculator, three "how it works" steps, a final CTA and `LandingFooter`.

### Calculator
`src/lib/betting-math.ts` holds the math: `calcSimpleBet` and `calcParlay`. Both return `null` for a stake that is not above 0, odds below 1.01, non-numeric input, fewer than 2 legs, or an overflowing result. `Calculator.tsx` shows "—" for `null`. Labels are tied to their inputs, remove-leg buttons and mode buttons have accessible names.

### CTAs
`CtaLink` (client component) renders `<Link>` with the plain `href` first, then adds the stored params after mount (`useQueryParams`), and sends `trackCta` on click. `buttonClasses()` in `components/atoms/button-styles.ts` gives a link the look of a `Button`, so a CTA is one `<a>`. `Button.tsx` now uses the same helper, with no visual change.

### Other
`useQueryParams.appendQueryParams` returns the URL unchanged on the server. The hero ball uses `.spin-slow`, which stops under `prefers-reduced-motion`. The footer lost the dead `/cookies` link and a TikTok icon that pointed to YouTube.

## Calls made by Claude

- Removed every claim that could not be verified (the income promise, "10,000+ usuarios", "$2M+", "4.9/5", "#1", "99.9%"), the testimonials and tweets (invented, stock avatars) and the pricing table (no paid plan exists), and wrote plain hero and step copy from features the app has (2026-12-17). The user asked to fix the review finding; the choice of removing over keeping was Claude's.
- Redirect for signed-in users done in the proxy, not in the page (2026-12-17).
- Removed the TikTok icon instead of guessing a profile URL (2026-12-17).
- Odds minimum 1.01 (2026-12-17).

## Changelog

### 2026-12-17: `client` merged in (#76, #77), PR #84 opened
- **Why:** `client` moved on (#76 and #77 merged into it) and #84 conflicted with it. #77 moved affiliate attribution to 1-year cookies set in `proxy.ts` (first click wins). **Asked by:** the user, who approved merging `client` into this branch.
- **Changed:**
  - `src/app/page.tsx`: #77 had changed the old `/` redirect to keep the affiliate params. This branch replaces that redirect with the landing page, so the file stays deleted, and its test `page.test.ts` (it tested that redirect) is removed.
  - `src/proxy.ts`: both changes kept. The proxy saves the affiliate cookies on every request, and the signed-in redirect from `/` to `/dashboard` now sets them on the redirect response too, so a signed-in click on an affiliate link is still recorded.
  - Sign-up and sign-in links: no change needed. `useQueryParams`, which `CtaLink` uses, already reads #77's cookie tracking, and the server guard added earlier merged in cleanly.
  - `docs/build-log/README.md`: both sides added a row; both kept, this step is row 41 (`client`'s Remove Clarity row took 40).
- **Commits:** `cc684c2` Merge client into landing-pages
- **Tests:** `proxy.test.ts` 5 → 9: stand-in for Clerk now returns the proxy's real responses, plus tests that cookies are set for a signed-out visitor on `/`, also on the signed-in redirect, and that a stored partner is not replaced (first click wins). `page.test.ts` removed (3 tests of a redirect that no longer exists).
- **Checked:** `tsc --noEmit`, `vitest run` (139), `next build`, and the 59 browser checks plus 2 new ones (affiliate cookies are set; a second partner link is ignored): 61 of 61 pass.

### 2026-12-17: browser test, fixes
- **Why:** the PR description listed the page in a browser, phone widths and the signed-in redirect as not checked. The user asked for them to be tested.
- **Asked by:** the user.
- **Changed:** the section anchors landed 9px under the two-row mobile nav, so `scroll-mt-28` became `scroll-mt-32`. The footer still said "comparador de cuotas deportivas #1 de México", one of the claims the branch removed, so "#1" is gone.
- **Commits:** `ccd7492` landing-pages: anchor offset on phones, no "#1" claim in the footer, tests for the signed-in redirect
- **Files:** `apps/client/src/app/(landing)/page.tsx`, `src/components/landing/LandingFooter.tsx`, `src/proxy.test.ts` (new).
- **Tests:** client 54 → 59 (`proxy.test.ts`: signed-out sees `/`, signed-in goes to `/dashboard`, query string kept, no redirect on `/sign-up` and `/sign-in`, private pages still protected).
- **Checked:** Playwright (Chromium) against the dev server at 1280x800, 390x844 touch and 390x844 reduced motion: 59 checks, all pass after the fixes. They cover status 200, one `<h1>`, no `<button>` in a link, no horizontal overflow, removed claims, calculator valid and invalid input, anchor position, ball animation (spins, stops under reduced motion), CTA links with `var1`/`var2`/`area`, params used on a later visit, and the first-visit popup. The Clerk redirect itself is tested with a stand-in for Clerk, not a real session. Microsoft Clarity throws `a[c] is not a function` on this page and on `/sign-in`; it comes from the root layout, not this branch.

### 2026-12-17: landing page built on `client`
- **Why:** the user asked to see the old landing pages, then to build them as a local branch cut from `client`, then to fix a code review's findings (bugs 1-8, then the nested buttons).
- **Asked by:** the user. Review findings fixed from two `/code-review` runs.
- **Changed:** `/` goes from a redirect to `/sign-in` to a marketing page; signed-in visitors go to `/dashboard`. Old-site problems fixed on the way: blank page until Clerk loaded, `router.push` back trap, `/cookies` 404, TikTok link to YouTube, calculator accepting bad input, two `<h1>`, `localStorage` read during render, hidden mobile nav, spinning ball ignoring reduced motion, missing Spanish accents, buttons inside links.
- **Commits:** `837659e` landing-pages: marketing home page at / (calculator, how it works, CTAs), signed-in users go to /dashboard
- **Files:** `apps/client/src/app/(landing)/page.tsx`, `src/components/landing/{Calculator,CtaLink,LandingFooter}.tsx`, `src/lib/betting-math.ts` (+ test), `src/lib/track.ts`, `src/proxy.ts`, `src/hooks/useQueryParams.ts`, `src/components/atoms/{Button.tsx,button-styles.ts}`, `src/app/globals.css`, `public/football.png`; `src/app/page.tsx` deleted.
- **Tests:** client 44 → 54 (`betting-math.test.ts`: odds and stake validation, blank and short parlays, overflow).
- **Checked:** `tsc --noEmit`, `vitest run`, `next build`. Dev server on a spare port returned 200 for `/` and `/sign-up`. The redirect, the page in a browser and the mobile layout were not run.

## Implementation

| Path | Role |
|---|---|
| `apps/client/src/app/(landing)/page.tsx` | The marketing page (server component) |
| `apps/client/src/components/landing/Calculator.tsx` | Simple and combined bet calculator |
| `apps/client/src/components/landing/CtaLink.tsx` | CTA link with stored params and click tracking |
| `apps/client/src/components/landing/LandingFooter.tsx` | Footer with social links and legal links |
| `apps/client/src/components/atoms/button-styles.ts` | `buttonClasses()` shared by `Button` and link CTAs |
| `apps/client/src/lib/betting-math.ts` | Calculator math, returns `null` on invalid input |
| `apps/client/src/lib/track.ts` | `trackCta` PostHog event `cta_clicked` |
| `apps/client/src/proxy.ts` | Redirect signed-in visitors from `/` to `/dashboard` |

- Same stack as `client`: Next 16, React 19, `@clerk/nextjs` 7. The old site was on Next 14 and Clerk 6.
- Commits, oldest first (`git log --no-merges client..HEAD`):
  - `837659e` 2026-12-17 landing-pages: marketing home page at / (calculator, how it works, CTAs), signed-in users go to /dashboard
  - `b450233` 2026-12-17 landing-pages: build log
  - `ccd7492` 2026-12-17 landing-pages: anchor offset on phones, no "#1" claim in the footer, tests for the signed-in redirect

## Verification

`tsc --noEmit` clean, `vitest run` 139 passed, `next build` passes, 61 browser checks pass (2026-12-17). Not run: the redirect with a real Clerk session.

## Open issues & follow-ups

- Stacked on `client` (#75): no merge into `main` until #75 is merged and `main` is merged in (CLAUDE.md, `/pr-check` part D).
- The home page and its "how it works" copy are new text, written by Claude. The user should read it before a PR.
- No privacy or cookie page exists for the analytics stack (GTM, Clarity, PostHog). Only terms and privacy pages exist.
- `docs/architecture/current-architecture.md` and the `MIGRATION.md` row (`todo`) are not updated yet.
