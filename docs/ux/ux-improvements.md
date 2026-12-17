# UX improvements: `apps/client` (mobile + web)

- **First checked:** 2026-12-16 on the `client` branch (`8529adf`).
- **Rechecked:** 2026-12-17 on `client` (`1c4d567`), with each issue tested on its own against this branch's own client and API.
- **Test setup:** a signed-in test user who has finished onboarding, a Spanish (`es-MX`) browser on Mexico City time.

## Summary

The recheck confirmed **21 issues**: 3 High, 10 Medium and 8 Low. Three earlier findings didn't hold up and were removed (see [Removed after recheck](#removed-after-recheck)). The 4 commits since the first check didn't change any remaining issue.

- **Kickoff times are wrong in lists.** Match cards show the UTC clock as local time, so a visitor in Mexico sees kickoff 6 hours later than on the event page and in the watchlist. This is the most serious issue, because users can miss a match.
- **The two worst phone problems:**
  - The follow button covers the odds percentage on every match card.
  - The bet amount box uses 12px text, which makes iPhones zoom in when it's tapped.
- **Keyboard and screen-reader basics are missing.** The closed side menu takes 18 Tab stops and is announced as an open popup. The odds comparison popup doesn't move or trap focus.
- **Desktop doesn't use its space.** All navigation sits behind the menu button. The league filter has no visible way to scroll. The sport page hero pushes the first match low on the screen.
- **Almost everything comes from the old client unchanged.** For 20 of the 21 issues, the code is the same as in `laneta-client-main`. The exception is B1, which depends on the API and isn't confirmed for the old client.

Severity:
- **High:** wrong information, or a task that can't be completed.
- **Medium:** the task is harder or a user group is blocked.
- **Low:** polish.

"Old" means the same code is in the old client. "?" means not confirmed. IDs are unchanged from the first version, so B5, B13 and W6 are missing from the tables below.

## Both mobile and web

| ID | Severity | Problem and evidence | Where | Old | Suggested fix |
|---|---|---|---|---|---|
| B1 | High | **Kickoff time on match cards (sport pages, dashboard, comparison popup) ignores the visitor's time zone.** `/api/sports/match-markets/*` returns `"start_time":"2027-01-09T01:00:00"` with no `Z`, so the browser reads it as local time. The event endpoint returns the same value with `"timezone":"UTC"`. **Evidence (Mexico City time):** Atlante, card *sáb 9, 01:00 a.m.* vs event page *vie 8, 07:00 p.m.*; Atlas, card *sáb 9, 03:00 a.m.* vs watchlist *vie 8, 09:00 p.m.* The event page and watchlist are correct; the cards are 6 hours late. | API: `packages/sports` (match-markets output). Client parsing: `apps/client/src/services/caliente.ts:185,349`, `apps/client/src/lib/sports-format.ts:159` | ? | Have the API return ISO 8601 with `Z` or an offset. In the client, parse defensively (add `Z` when the string has no zone). Add a test with a non-UTC time zone. |
| B2 | Medium | **Hydration error on the event page whenever the server's and the visitor's time zones differ** (in production, every visitor in Mexico). The date is formatted with `toLocaleString('es-MX')` and no `timeZone`. **Evidence:** 1 hydration error per event page load with the browser on Mexico City time and the server on another zone. | `apps/client/src/app/event/[eventId]/event-markets-client.tsx:450` | Old | Pass `timeZone` from the market config (`America/Mexico_City`), or render the date only after mount. |
| B3 | Medium | **The closed side menu keeps `role="dialog"` and `aria-modal="true"`, and stays in the Tab order.** **Evidence:** from the top of `/futbol`, Tab goes through the header and then 18 stops inside the closed menu before reaching the page. | `apps/client/src/components/organisms/MobileSidebar.tsx:88-90` | Old | When closed, set `inert` (or unmount the panel) and only apply `aria-modal` while open. |
| B4 | Medium | **The odds comparison popup isn't a real dialog.** It has no `role="dialog"`, and focus stays on "Comparar" when it opens. **Evidence:** on desktop, 12 of 12 Tab presses landed on items behind the popup; on a phone, the back gesture went from `/futbol` to `/dashboard` instead of closing it. Bookmaker and team names are cut short ("Cal…", "Atl / Que"), seen in screenshots. | `apps/client/src/components/organisms/OddsComparisonModal.tsx` | Old | Use `role="dialog"`, `aria-modal`, `aria-labelledby`, move focus in, trap it, and restore it on close. Push a history entry while open so back closes it. Show full names, or logos with a tooltip. |
| B6 | Medium | **The notifications dropdown runs off small screens and ignores Esc.** It is 320px wide and anchored right. **Evidence:** left edge at −28px at 360px and −13px at 375px (fits at 393px); Esc didn't close it at any width. | `apps/client/src/components/organisms/NotificationCenter.tsx:76` | Old | Add an Esc handler and close on outside click. Use `w-[calc(100vw-1.5rem)] sm:w-96`, or a full-width sheet on phones. |
| B7 | Medium | **`/privacy-policy`, `/terms-of-use` and `/unsubscribe` require sign-in.** **Evidence:** all three redirect signed-out visitors to `/sign-in`. Email unsubscribe links and footer legal links don't work for them. | `apps/client/src/middleware.ts` (`isPublicRoute`) | Old | Add the three routes to the public list. |
| B8 | Medium | **The "Oferta por tiempo limitado" sign-up popup opens over the sign-in form** 3 seconds after load. **Evidence:** tapping outside it doesn't close it, in portrait or landscape. In landscape (852×393) its close button is half cut off at the top edge. The code has an Esc handler, but Esc didn't close it in testing; it needs a manual check. | `apps/client/src/components/atoms/SignupSliderPopup.tsx` | Old | Don't show it on `/sign-in` or `/sign-up`. Close it on an outside tap. Cap it at `max-h-[100dvh]` with scroll, and keep the close button pinned. |
| B9 | Medium | **The follow button on event-page odds is `opacity-0` until mouse hover.** **Evidence:** on a touch screen all 3 buttons have opacity 0, so they can never be seen. With a keyboard, focus lands on an invisible button. | `apps/client/src/app/event/[eventId]/event-markets-client.tsx:360` | Old | Always show it on touch screens (`@media (hover: none)`), and add `group-focus-within:opacity-100`. |
| B10 | Medium | **Unlabelled controls and low contrast.** **Evidence (axe, 1440px):** <br>• `/futbol`: 139 contrast fails, 12 unlabelled inputs, 1 unnamed button<br>• `/watchlist`: 2 unnamed buttons, 3 unnamed links<br>• `/profile`: 6 contrast fails<br>• `/event`: 5 contrast fails<br>Example: green `#22c55e` on light grey is about 2.1:1, where 4.5:1 is required. | Header, `EventCard.tsx`, comments, `apps/client/src/app/watchlist/page.tsx`, `tailwind.config.ts` text colours | Old | Add `aria-label`s. Label the bet amount input ("Monto a apostar"). Darken the green and `text-tertiary`/`text-muted` to at least 4.5:1, and use a minimum size of 11–12px. |
| B11 | Low | **English market names and missing accents.** **Evidence:** DRAW, Full Time Result, Double Chance and Draw No Bet on the event page; "Draw" in the watchlist; "Mexico", "Terminos", "Menu de navegacion". The first check also found "Espanol", "Saltar guia" and "automaticamente". | Event page, watchlist, sidebar, tour, profile | Old | Translate market names in one shared map, and fix the copy. |
| B12 | Low | **Script error on every page: Clarity is loaded twice.** **Evidence:** two `clarity.ms` script tags (one direct, one through GTM), and 14 `a[c] is not a function` errors on one page. | `apps/client/src/app/layout.tsx:64` | Old | Remove the inline Clarity script and keep it in GTM, or the reverse. |

## Mobile only

| ID | Severity | Problem and evidence | Where | Old | Suggested fix |
|---|---|---|---|---|---|
| M1 | High | **The follow button covers the odds percentage on every match card.** A global rule for touch screens makes every `button` at least 44×44px. **Evidence:** the button is designed `w-6 h-6` (24px) but renders at 44×44 and covers 41% of "45%". | `apps/client/src/app/globals.css:117-122` with `apps/client/src/components/organisms/EventCard.tsx:147-160` | Old | Exempt overlay icons from the global rule (for example a `.tap-target-exempt` class), or move the follow button out of the number area and give it its own 44px area. |
| M2 | High | **The bet amount input will make iPhones zoom when tapped.** **Evidence:** 12px text, 30px tall, no `inputmode`, no label, 12 of them on `/futbol`. iOS zooms any input under 16px. The zoom itself can't be reproduced in test browsers, so confirm it on a real iPhone. | `apps/client/src/components/organisms/EventCard.tsx:254-266`; `apps/client/src/components/organisms/OddsComparisonModal.tsx:376,668` | Old | `text-base` (16px) on mobile, `inputMode="decimal"`, `aria-label`, `min-h-[44px]`. |
| M3 | Low | **The first dashboard visit opens a 14-step tour over the content.** **Evidence:** the tour starts at "1 de 14", and the dashboard carousel card runs 47px past the right edge at 360px, with no peek of the next card. | `apps/client/src/components/organisms/GuidedTour.tsx`, `apps/client/src/contexts/TourContext.tsx`, dashboard carousel | Old | Shorten the tour to 3–4 steps, or start it from a prompt. Use a slide basis of about 90% so the next card peeks in. |
| M4 | Low | **The feedback button covers controls while scrolling.** **Evidence:** it sat over a button or link at 4 of 8 scroll positions on `/futbol`. | `FeedbackModal.tsx` trigger | Old | Offset it above the bottom bar plus the safe area, or move it into the side menu on phones. |

## Web (desktop) only

| ID | Severity | Problem and evidence | Where | Old | Suggested fix |
|---|---|---|---|---|---|
| W1 | Medium | **No visible main navigation on desktop.** **Evidence:** the header shows only the menu button, logo, theme, rewards, bell and avatar. Sports, En Vivo and Recompensas are only in the drawer. | `apps/client/src/components/organisms/Header.tsx` | Old | From `lg` up, show inline links (sports, En Vivo, Recompensas) in the header and keep the drawer for phones. |
| W2 | Medium | **No visible way to scroll the league filter.** **Evidence:** 3,926px of chips in a 1,256px row, with a hidden scrollbar, no arrows, and a mouse wheel that doesn't move it. The live strip has the same pattern. | `apps/client/src/components/organisms/SportPage.tsx:223` (`no-scrollbar`) | Old | Add left/right arrow buttons and an edge fade, or wrap the chips onto multiple lines on desktop. |
| W3 | Low | **The sport page hero pushes the first match low on the screen.** **Evidence:** at 1440×900 the first card starts at 695px, so only its top shows. | `apps/client/src/components/organisms/SportPage.tsx` hero | Old | Make the hero compact on desktop (a title row plus sport chips). |
| W4 | Low | **Tiny text in the 3-column card grid.** **Evidence:** 6 text elements under 10px per card; the smallest is 8px. The bookmaker selector is cut short ("Cal…", "Wi…"), seen in screenshots. | `apps/client/src/components/organisms/EventCard.tsx` | Old | Use 2 columns at `lg` and 3 at `2xl`, with a minimum font size of 11px. |
| W5 | Low | **The event page stays narrow on wide screens.** **Evidence:** the content is 682px wide on a 1920px screen. | `apps/client/src/app/event/[eventId]/event-markets-client.tsx` (`max-w-3xl`) | Old | From `xl` up, use two columns: markets on the left, comments or comparison on the right. |
| W7 | Low | **`prefers-reduced-motion` is ignored.** **Evidence:** two decorative "bounce" animations (the floating balls on the sport page hero) keep running with reduced motion turned on. | Sport page decorations, `AdCarousel.tsx`, framer-motion use | Old | Wrap the decorative animations in `motion-safe:` or `useReducedMotion()`. |

## Removed after recheck

| ID | Was | Why it was removed |
|---|---|---|
| B5 | Match cards can't be opened with the keyboard | Each card contains a "Mercados" link to the event page that can be reached with Tab. The card itself not being focusable is fine. |
| B13 | Profile card shows no name | The name now shows, and Clerk has it. It was test data at the time. |
| W6 | Weak focus indicator | The focus ring is a clearly visible 3px outline. |

## What works

- **No sideways scrolling** on any tested size, from 360px to 2560px.
- **200% browser zoom** reflows cleanly into the mobile layout.
- **Ultrawide screens:** content is capped at about 1,248px.
- **Comparison popup on desktop:** it is centred and easy to read.
- **Popups and drawers** lock the page behind them while open.
- **Side menu** closes with Esc.
- **Dark mode** renders correctly.
- **WebKit (Safari engine)** at 1440 matches Chromium.

## Suggested fix order

1. **Correct times:** B1 and B2. Users see the wrong kickoff time.
2. **Phone blockers:** M1, M2 and B8.
3. **Public routes:** B7 (one-line middleware change).
4. **Keyboard and screen reader:** B3, B4, B6, B9, and the labels from B10.
5. **Desktop layout:** W1, W2, W3, W4 and W5.
6. **Polish:** contrast (B10), copy (B11), Clarity (B12), the tour and feedback button (M3, M4), and motion (W7).

Groups 1–4 are small and can ship separately. Group 5 needs a design decision on the desktop header and grid first.

## How it was checked

**First pass (2026-12-16):**
- Playwright with axe-core, against the client running in `next dev`.
- Mobile: WebKit at 375×667 and 393×852; Chromium at 360×800, 852×393 and 768×1024.
- Desktop: Chromium at 1024–2560 wide, WebKit at 1440, and 200% zoom.

**Recheck (2026-12-17):**
- This branch's client (port 3001) and this branch's API (port 4001), not the `test-all-fixes` servers.
- One targeted test per issue, recording the measurement listed as **Evidence** above.
- The sign-up popup was tested in fresh browser sessions, because dismissing it is saved in localStorage.
- The first-visit tour was tested after clearing `laneta_tour_completed`.

**Old or new:** decided by comparing source files with `../La Neta- Old/laneta-client-main`. The old app wasn't run.

### Not covered

- **iPhone focus zoom (M2):** needs a real iPhone, for example through an ngrok URL.
- **Esc on the sign-up popup (B8):** needs a quick manual check.
- **Cut-off names (B4, W4):** seen in screenshots, not measured.
- **Firefox:** it couldn't start in the test sandbox.
- **Performance:** Lighthouse and the layout-shift figure need a production build. Dev-mode numbers aren't meaningful, so the earlier 0.09 layout-shift figure was dropped. The same run should confirm whether the "Entrando…" splash (`apps/client/src/app/dashboard/loading.tsx`) only lingers in dev.
- **Unreliable test data:** the match feed was briefly empty during an API restart in the first pass, "Error al cargar comentarios" appeared once, and `/api/rewards/progress` returns 500, which is expected on this branch. None of these are counted above.
