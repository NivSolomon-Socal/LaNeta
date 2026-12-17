# La Neta: analytics events

The events we track to see where users get stuck and to follow each user from first visit to revenue.

## Ground rules

- **Server events record facts**: a signup, a postback, points awarded, an email delivered. Ad blockers can't block them, so counts and revenue come from them.
- **Client events record intent and friction**: what the user saw, clicked, gave up on, or hit an error on. They show where users get stuck.
- **One identity**: our database `User.id` is the `distinct_id` everywhere (client, API, worker, bot), as in the old code. The client calls `posthog.identify(User.id)` at sign-up and login, so the visitor before sign-up and the user after it are one person. See [Identity](#identity-linking-pre-sign-up-activity-to-the-user) below.
- **One list of names**: event names and property types live in `packages/analytics` (`events.ts`), so every app sends the same events. The full list is [event-catalog.md](event-catalog.md).
- **Every event names its person**: server events carry `user_id`, `user_email` and `user_full_name` as properties, plus the item they acted on. The event name is the action, never the person.
- **Super properties on every event**: `market`, `platform` (web, pwa, telegram), `app_version`, `is_logged_in`, `days_since_signup`. When a P1 number moves, these are the first breakdowns to check: did it change for one market, one platform, or since one release?

Events marked *(exists)* are already sent by the old code. Some old names differ from the names here; the old name is given in the table.

---

## Identity: linking pre-sign-up activity to the user

A visitor browses odds, sees the sign-up popup and reads a few games before signing up. Those events are sent under an **anonymous ID** that PostHog stores in a cookie. `posthog.identify()` tells PostHog "this anonymous visitor is user X", and PostHog then attributes everything the visitor did before sign-up to that user.

Without it, funnels 5 and 5b (visitor → sign-up) can't be built, first-touch attribution (which campaign brought the user) is lost, and questions like "what do people look at before they sign up?" or "how long from first visit to sign-up?" can't be answered.

### How it works

```mermaid
sequenceDiagram
  participant V as Visitor (browser)
  participant PH as PostHog
  participant API as apps/api
  V->>PH: landing_viewed, event_viewed, signup_prompt_shown (anonymous ID: anon-123)
  V->>API: signs up (Clerk)
  API->>PH: user_signed_up (distinct_id: User.id)
  V->>PH: identify(User.id) on first load after sign-up
  PH-->>PH: anon-123 merged into User.id: pre-sign-up events now belong to the user
  V->>PH: onboarding_completed, ... (distinct_id: User.id)
  V->>PH: reset() on sign-out → new anonymous ID
```

### Rules

| # | Rule | Why |
|---|---|---|
| 1 | Call `posthog.identify(User.id, { …person properties })` in the client **as soon as the user is known**: right after sign-up and after every login (when `/api/user/me` returns). Calling it again with the same ID is harmless. | This is the moment PostHog merges the anonymous ID into the user. Calling it on every login also covers a returning user on a new device. |
| 2 | Use our database `User.id` as the ID, **never** the email or an anonymous ID. Server events use the same `User.id`. | Client and server events must land on the same person. Emails change and are personal data; an anonymous ID marks a visitor as an identified user too early (see the old bug below). |
| 3 | Call `posthog.reset()` **only when the user actually signs out**, not on every page load where no one is signed in. | `reset()` throws away the anonymous ID. Called for every logged-out page view, it splits one visitor into many and destroys the pre-sign-up history. On a shared device, skipping it on sign-out would mix two users. |
| 4 | Set person properties with `identify`: `$set_once` for first-touch values (`initial_utm_source`, `initial_var1`, `signup_method`, `signed_up_at`, `market`), `$set` for values that change (`onboarding_completed`, `time_zone`, `alerts_enabled`). | `$set_once` keeps the original acquisition source even if the user later arrives through another campaign. |
| 5 | Landing pages and the app share **one domain and one PostHog instance**. The landing pages move into `apps/client` as a route group, so the anonymous cookie carries over by itself. | Then no hand-off is needed. If the landing pages ever live on another domain again, pass the ID with PostHog's `bootstrap: { distinctID }` option on `posthog.init`, not with `identify`. |
| 6 | Telegram users start with their Telegram ID as the `distinct_id`. When a bot user links their La Neta account (`telegram_linked`), the server calls `posthog.alias({ distinctId: User.id, alias: telegramId })` once. | This merges the bot history into the same person, so funnel 12 (Telegram) and the full life-cycle funnel see one user. This is the only place `alias` is needed. |
| 7 | Every event carries the user's email and name (decided 2026-12-15, see [event-catalog.md](event-catalog.md)), so any event can be filtered to one person. The `distinct_id` stays `User.id` (rule 2). | PostHog then holds personal data on every event. A deleted account deletes its PostHog person and events (event-catalog.md, "Privacy"). |

### Bugs in the old code (don't carry over)

| Where | What it does | Effect |
|---|---|---|
| `laneta-client-main/src/contexts/PostHogContext.tsx` | Calls `posthog.identify(ph_did)` with the landing page's **anonymous** ID. | It marks the visitor as an identified user under an anonymous ID. PostHog won't merge an identified ID into another user later, so the later `identify(User.id)` and the server's `alias(ph_did)` most likely don't link the pre-sign-up history. |
| `laneta-client-main/src/contexts/UserContext.tsx` | Calls `posthog.reset()` whenever no one is signed in, which includes every logged-out page load. | Every logged-out load gets a fresh anonymous ID, so a visitor's browsing before sign-up is scattered over many IDs and can't be merged. |
| `laneta-server/routes/clerkWebhook.js` | Calls `posthog.alias(ph_did → User.id)` from Clerk's `unsafe_metadata` (with a UUID check). | Not needed once rules 1 and 5 hold. Keep the UUID check if a cross-domain hand-off ever comes back. |

Both client bugs together explain why pre-sign-up behavior can't be trusted in today's PostHog data. Check it in PostHog by opening a recent user and looking for `$pageview` events before `user_signed_up`.

### Limits

- The merge works per browser. If a visitor browses on their phone and signs up on their laptop, the phone history stays anonymous until they log in on the phone, when rule 1 merges it too.
- Ad blockers and declined cookies remove the anonymous history. This is one reason revenue counts come from server events.
- `person_profiles: 'identified_only'` (the old setting, worth keeping) doesn't create person profiles for anonymous visitors, which keeps costs down. Their events are still captured and are attached to the user at `identify`.

---

## Priority tiers

| Tier | Name | What it is | How often to look |
|---|---|---|---|
| **P1** | Core | The business KPIs. A change here is a change in the business. Set alerts on these. | Daily |
| **P2** | Diagnostic | Explains *why* a P1 number moved: drop-off steps, channels, errors. | Weekly, and whenever a P1 moves |
| **P3** | Supporting | Feeds product decisions: content, rewards, referrals, community. | Monthly, or per feature |
| **P4** | Nice to have | Detail and edge cases. Useful for deep dives; cheap to skip at first. | On demand |

### P1: Core events and what to watch

| Event | KPI it drives | Watch for |
|---|---|---|
| `user_signed_up` | New users per day, per source | A drop with steady `landing_viewed` → sign-up is broken or a traffic source died. |
| `onboarding_completed` | Onboarding completion rate (÷ `user_signed_up`) | A drop → a step got harder or broke. Check the P2 onboarding step events. |
| `event_viewed` | Activation: share of new users who view an event within 24 h | A drop → the dashboard is empty or slow, or onboarding sends users to the wrong place. |
| `user_activated` | Activation rate, as one event you can alert on | A drop → new users don't reach value. Break it down by sign-up source and onboarding answers. |
| `watchlist_item_added` | Activation depth; the base for alerts | A drop → fewer users will get alerts, so retention falls a week later. |
| `affiliate_link_clicked` | Click-through rate to Caliente (÷ `affiliate_link_shown`) | A drop → revenue falls in the next days. Check placements and odds freshness. |
| `caliente_signup` | Affiliate signups (÷ clicks) | Clicks steady but signups down → attribution broke (check `affiliate_postback_unmatched`) or Caliente's funnel changed. |
| `caliente_first_deposit` | Revenue: first deposits (÷ Caliente signups) | The bottom line. Any sustained drop needs an explanation. |
| `session_started` | Retention: D1 / D7 / D30 return rate, weekly active users | Falling D7 → alerts and emails aren't bringing users back. Check P2 engagement events. |
| `became_inactive` | Churn rate per week | Rising churn in a cohort → compare that cohort's onboarding and activation. |

### Full classification

| Tier | Events |
|---|---|
| **P1** | `user_signed_up`, `onboarding_completed`, `event_viewed`, `user_activated`, `watchlist_item_added`, `affiliate_link_clicked`, `caliente_signup`, `caliente_first_deposit`, `session_started`, `became_inactive` |
| **P2** | `signup_prompt_shown` / `signup_prompt_dismissed`, `signup_started`, `signup_failed`, `signin_failed`, `onboarding_step_viewed`, `onboarding_step_completed`, `onboarding_abandoned`, `dashboard_viewed`, `affiliate_link_shown`, `affiliate_tracking_saved`, `affiliate_postback_unmatched`, `alert_sent`, `alert_opened`, `email_*`, `unsubscribed`, `alerts_toggled`, `bot_blocked`, `feedback_submitted`, `support_ticket_created`, `reactivated`, `api_error`, `odds_feed_failed` / `top_events_empty` |
| **P3** | `landing_viewed`, `cta_clicked`, `offer_email_submitted`, `user_signed_in`, `referral_code_applied`, `referral_link_shared`, `referral_converted`, `sport_tab_viewed`, `odds_compared`, `watchlist_target_odds_set`, `empty_state_seen`, `comment_posted`, `telegram_linked` / `bot_start`, `app_install_prompt_shown` / `app_installed`, `user_profile_updated`, `points_earned`, `station_claim_requested`, `reward_order_status_changed`, `slow_screen`, `user_deleted` |
| **P4** | `onboarding_started`, `onboarding_step_back`, `market_expanded`, `watchlist_item_removed`, `comment_liked`, `comment_reported`, `comment_deleted`, `comment_link_copied`, `comment_blocked`, `bot_command`, `rewards_page_viewed`, `points_award_denied`, `rate_limited`, `socket_disconnected`, `$exception` (Sentry already covers it), `user_banned` |

**Rollout order:** ship P1 and P2 together, because P1 alone tells you *that* something changed but not *why*. Add P3 per feature, and P4 when a deep dive needs it.

---

## 1. Arrival and sign-up

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `landing_viewed` | P3 | client | `utm_*`, `var1`, `var2` | Top of the funnel. Without it we can't work out the conversion rate per traffic source. |
| `cta_clicked` *(exists)* | P3 | client | `cta_id`, `placement` | Shows which landing CTAs and positions bring people to sign-up. |
| `signup_prompt_shown` / `signup_prompt_dismissed` | P2 | client (sign-up slider popup) | `screen`, `seconds_on_page` | Anonymous visitors browse odds before signing up. This prompt is the main way they convert, and dismissals show it is badly timed or ignored. |
| `offer_email_submitted` | P3 | client (offer banner) | `placement` | A lead captured from a visitor who didn't sign up. Measures a second, lighter way in. |
| `signup_started` | P2 | client | `method`, `source` | Together with `user_signed_up`, shows how many people open the sign-up form but don't finish it. |
| `signup_failed` | P2 | client | `reason` (Clerk error code) | Points to the exact Clerk errors (email taken, OTP, OAuth) that block sign-up. |
| `user_signed_up` *(exists)* | **P1** | server (Clerk `user.created`) | `method`, `referred_by`, `has_affiliate_click_id`, `market` | The real count of new users. Every cohort and retention chart starts here. |
| `user_signed_in` *(exists as `user_logged_in`)* | P3 | server | `method` | Login volume per method. Mostly useful next to `signin_failed`. |
| `signin_failed` | P2 | client | `reason` (Clerk error code), `method` | A returning user who can't sign in is lost even though they wanted to come back. Rises after auth changes. |
| `referral_code_applied` | P3 | server | `referrer_id`, `valid` | Measures how much growth referrals bring, and how often invalid codes frustrate users. |

## 2. Onboarding

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `onboarding_started` | P4 | client | — | Separates users who never reached onboarding from users who quit during it. |
| `onboarding_step_viewed` | P2 | client | `step` (1–4: Presupuesto, Cuentas, Tiempo, Alertas) | Together with `step_completed`, gives drop-off per step: the clearest "where are they stuck" signal. |
| `onboarding_step_completed` | P2 | client | `step`, `duration_ms`, answer (`budget`, `accounts`, `time`) | Shows which steps are slow or confusing, and records the answers we use for segmentation. |
| `onboarding_step_back` | P4 | client | `from_step` | Going back often means a step is unclear or the user regrets an answer. |
| `onboarding_abandoned` | P2 | client (`pagehide` before step 4) | `last_step` | Explicit record of the last step a user saw before leaving. |
| `onboarding_completed` *(exists)* | **P1** | server | `budget`, `alerts`, `weekly_digest`, `promotions` | The reliable "finished onboarding" fact, plus the opt-ins that decide which channels can reach the user. |

## 3. First value (activation)

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `dashboard_viewed` | P2 | client | `top_events_count`, `load_ms`, `empty` | The first screen after onboarding. If it is empty or slow, new users leave. |
| `sport_tab_viewed` | P3 | client | `sport` | Shows which sports users care about, for content and alert targeting. |
| `event_viewed` | **P1** | client | `event_id`, `sport`, `source` (dashboard, en-vivo, alert, email, telegram) | The core "got value" action. `source` shows which channels bring users back. |
| `market_expanded` | P4 | client | `event_id`, `market_type` | Shows which markets users dig into: real interest beyond a glance. |
| `odds_compared` | P3 | client | `event_id`, `selection` | Measures use of the product's main promise (odds comparison). |
| `watchlist_item_added` *(exists)* | **P1** | server | `event_id`, `selection`, `sport`, `channel` (web/telegram) | A strong sign of intent to come back. It also feeds the alerts. |
| `watchlist_target_odds_set` *(exists as `watchlist_target_odds_updated`)* | P3 | server | `event_id`, `target_odds`, `current_odds` | The most engaged users set the price they wait for. This is what triggers odds-movement alerts. |
| `watchlist_item_removed` *(exists)* | P4 | server | `event_id`, `selection`, `channel` | Shows lost interest in specific events. Mostly useful next to alert data. |
| `empty_state_seen` | P3 | client | `screen` | Shows dead ends (no events, empty watchlist) where users have nothing to do. |
| `user_activated` | **P1** | server (derived, sent once per user) | `hours_since_signup`, `first_action` | Turns the activation definition below into one event, so it can be charted, alerted on and used for cohorts without rebuilding the funnel each time. |

**Activation definition** (suggested): signed up + `event_viewed` + one watchlist add within 24 hours. When a user meets it, the server sends `user_activated`.

## 4. Money: affiliate conversion

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `affiliate_link_shown` *(exists in the bot)* | P2 | client and bot | `event_id`, `placement`, `sport` | Impressions. Without them a drop in clicks can't be split into "fewer users saw the link" and "fewer users clicked". |
| `affiliate_link_clicked` | **P1** | client and bot | `event_id`, `placement`, `sport`, `odds` | The hand-off to Caliente. Shows which placements and events drive revenue. |
| `affiliate_tracking_saved` *(exists)* | P2 | server | `network`, `click_id` | Confirms the click ID was stored. Without it, conversions can't be attributed. |
| `caliente_signup` | **P1** | server (Genius postback) | `click_id`, `minutes_since_click` | First revenue milestone: the user registered at the bookmaker. |
| `caliente_first_deposit` | **P1** | server (Genius postback) | `amount` if available | The main revenue event. Every funnel should end here. |
| `affiliate_postback_unmatched` | P2 | server | `click_id` | Postbacks we can't tie to a user, which means lost attribution. Shows where tracking breaks. |

## 5. Engagement and retention

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `session_started` | **P1** | client | `days_since_signup`, `return_source` | The basis of retention: who comes back, when, and from where. |
| `alert_sent` | P2 | server | `type` (hot_game, odds_movement), `channel` (socket, email, telegram) | Together with `alert_opened`, measures whether alerts actually bring users back. |
| `alert_opened` | P2 | client | `type`, `event_id` | See above. Low open rates mean alerts are noise. |
| `email_delivered` / `email_opened` / `email_clicked` / `email_bounced` / `email_complained` | P2 | server (Resend webhook) | `template`, `campaign_id`, `step_id` | Per-email and per-campaign performance, tied to the same user as in-app behavior. Spam complaints hurt deliverability for every email we send. |
| `unsubscribed` | P2 | server | `source` (link, Resend), `list` | Shows which emails push users away. |
| `alerts_toggled` *(exists)* | P2 | server | `enabled` | Turning alerts off is an early sign of churn. |
| `user_profile_updated` *(exists)* | P3 | server | changed fields (time zone, `weekly_digest`, `promotions`, …) | Opting out of digest or promotions shrinks the audience campaigns can reach. |
| `app_install_prompt_shown` / `app_installed` | P3 | client (PWA install prompt) | `platform` (android, ios), `outcome` | Users with the app on their home screen come back more. Measures how many install it, and whether the prompt works. |
| `comment_posted` *(exists)* | P3 | server | `event_id`, `is_reply` | Community activity; users who comment usually stay longer. |
| `comment_liked` / `comment_reported` / `comment_deleted` *(exist)* | P4 | server | `event_id` | Community depth and abuse volume. |
| `comment_link_copied` | P4 | client | `comment_id` | Comment links shared outside the app (they have OG images) bring new visitors. |
| `comment_blocked` | P4 | server | `reason` (banned word, AI flag) | Shows whether moderation blocks real users too often, which frustrates them. |
| `telegram_linked` / `bot_start` *(exists)* | P3 | server/bot | `source` | Telegram is a separate retention channel. Shows how many users adopt it. |
| `bot_blocked` *(exists as `bot_message_blocked`)* | P2 | bot | `days_since_bot_start` | A user who blocks the bot has left that channel for good. Telegram's version of an unsubscribe. |
| `bot_command` *(exists)* | P4 | bot | `command` | Which bot commands are used. Useful when changing the bot. |

## 5b. Direct user feedback

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `feedback_submitted` | P2 | server | `rating` (1–5), `screen`, `has_text` | The only place users say in words why they're stuck. A falling average rating is an early warning ahead of churn. |
| `support_ticket_created` | P2 | server (Resend inbound email) | `category` if known, `days_since_signup` | Every ticket is a user who got stuck badly enough to write in. Spikes point to a broken flow. |

## 6. Rewards

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `rewards_page_viewed` | P4 | client | `points_balance` | Shows whether users know about the rewards program. |
| `points_earned` *(exists as `reward_points_earned`)* | P3 | server | `type` (welcome, referral, social_follow, upload_post, feedback, caliente_fd, …), `points` | Shows which tasks users actually do and what the program costs us. |
| `points_award_denied` | P4 | server | `type`, `reason` (cooldown, limit, duplicate) | Users who tried and got nothing are a hidden source of frustration. |
| `station_claim_requested` | P3 | server | `station_id`, `points_cost` | Measures redemption demand: the real payoff of the program. |
| `reward_order_status_changed` | P3 | server (Tremendous webhook) | `status`, `amount_mxn`, `hours_since_claim` | Slow or failed gift-card deliveries hurt trust. This shows delays. |
| `referral_link_shared` | P3 | client | `channel` | Top of the referral funnel. Compare it with `referral_code_applied`. |
| `referral_converted` | P3 | server, sent **to the referrer** | `referred_user_id`, `step` (signed_up, onboarded, caliente_signup) | A referral involves two people, but PostHog funnels follow one. Sending this to the referrer lets their referral funnel finish. |

## 7. Friction and errors

| Event | Priority | Side | Key properties | Why it matters |
|---|---|---|---|---|
| `api_error` | P2 | client | `endpoint`, `status`, `screen` | Links a failed request to the screen the user was on: technical blockers, seen from the user's side. |
| `odds_feed_failed` / `top_events_empty` | P2 | server/worker | `sport`, `cause` | When the feed fails, the product is empty for everyone. Explains sudden drops in usage. |
| `slow_screen` | P3 | client | `screen`, `load_ms` (above a threshold) | Slow screens cause quiet churn that no other event shows. |
| `rate_limited` | P4 | server | `limiter`, `route` | Real users hitting limits means the limits are too tight. |
| `socket_disconnected` | P4 | client | `duration_ms`, `reason` | Live odds and alerts stop silently when the socket drops. |
| `$exception` | P4 | both | — | Crashes tied to the user and session. Sentry already covers this; the PostHog copy is for matching with drop-off. |

## 8. Life-cycle state changes (server only)

| Event | Priority | Why it matters |
|---|---|---|
| `became_inactive` (weekly suppression job) | **P1** | A single, consistent churn signal for retention charts. |
| `reactivated` (first session after being inactive) | P2 | Shows which campaigns or alerts win users back. |
| `user_deleted` (Clerk webhook) *(exists)* | P3 | Explicit churn. Shows how long users stayed and what they did last. |
| `user_banned` | P4 | Separates forced exits from real churn. |

---

## Funnels (PostHog)

The funnels to build in PostHog, from most to least important. The process numbers refer to `docs/app-processes.pdf`.

A funnel only fills once all of its events are sent. Funnels 1–4 need only P1 and P2 events, so they come first.

### Core funnels (build first)

| # | Funnel | Steps | Time limit | Split by | What it answers |
|---|---|---|---|---|---|
| 1 | **Revenue** (process 3) | `event_viewed` → `affiliate_link_shown` → `affiliate_link_clicked` → `caliente_signup` → `caliente_first_deposit` | 30 days | `placement`, `sport`, `platform`, `source` | Where players drop between seeing a bet link and depositing: the income of the business. If clicks hold steady but `caliente_signup` drops, add `affiliate_tracking_saved` after the click to check whether attribution is breaking. |
| 2 | **Full life cycle** (processes 1–4) | `user_signed_up` → `onboarding_completed` → `user_activated` → `affiliate_link_clicked` → `caliente_signup` → `caliente_first_deposit` | 30 days | `utm_*`, `var1`, `market`, `referred_by` | The single biggest drop-off between sign-up and money. Review it every week. |
| 3 | **Onboarding** (process 2) | `user_signed_up` → `onboarding_started` → `onboarding_step_completed` (one step per screen) → `onboarding_completed` | 1 day | `method`, `platform` | Exactly which onboarding screen loses people. The step list must match the screens of the new client: the new onboarding asks for phone, bet amount and time zone, while the old UI had 4 steps. |
| 4 | **Activation** (processes 4, 6) | `onboarding_completed` → `dashboard_viewed` → `event_viewed` → `watchlist_item_added` | 24 hours | `platform`, onboarding answers | Whether new players find value. A drop at `dashboard_viewed` → `event_viewed` usually means an empty or slow dashboard: check `empty_state_seen` and `slow_screen`. |
| 5 | **Visitor → sign-up** (process 1) | `landing_viewed` → `cta_clicked` → `signup_started` → `user_signed_up` | 1 day | `utm_*`, `var1/var2`, `cta_id`, `placement` | Which traffic sources and CTAs bring players. `signup_failed` explains the gap between `signup_started` and `user_signed_up`. |
| 5b | **Logged-out browser → sign-up** (process 1) | `event_viewed` (not logged in) → `signup_prompt_shown` → `signup_started` → `user_signed_up` | 1 day | `screen`, `sport` | Whether visitors who browse odds before signing up convert, and whether the sign-up popup helps. |

### Return-loop funnels (do alerts and emails bring players back?)

| # | Funnel | Steps | Time limit | Split by | What it answers |
|---|---|---|---|---|---|
| 6 | **Hot games** (process 5) | `alert_sent` (type=hot_game) → `email_opened` → `email_clicked` → `event_viewed` → `affiliate_link_clicked` | 2 days | `sport` | Whether the Monday/Thursday hot-games email brings players back and leads to bets. |
| 7 | **Watchlist alerts** (process 6) | `watchlist_item_added` → `alert_sent` (type=odds_movement) → `alert_opened` → `affiliate_link_clicked` | 7 days | `channel` (live notification, email) | Whether odds-movement alerts turn into bets, and which channel works better. |
| 8 | **Email and campaigns** (processes 8, 10) | `email_delivered` → `email_opened` → `email_clicked` → `session_started` | 3 days | `campaign_id`, `template` | Which emails and campaigns work. Watch `unsubscribed` and `email_complained` next to it. |
| 9 | **Win-back** | `became_inactive` → `email_clicked` → `reactivated` | 14 days | `campaign_id`, days inactive | Whether inactive players can be brought back, and by which message. |

### Secondary funnels

| # | Funnel | Steps | Time limit | Split by | What it answers |
|---|---|---|---|---|---|
| 10 | **Rewards** (process 7) | `rewards_page_viewed` → `points_earned` → `station_claim_requested` → `reward_order_status_changed` (status=delivered) | 30 days | `type` of points | Whether players reach a gift card, and where it stalls (pending approval, stuck orders). |
| 11 | **Referrals** (process 7) | `referral_link_shared` → `referral_converted` (step=signed_up) → `referral_converted` (step=caliente_signup) | 30 days | `channel` | Whether sharing brings new players who also make money. All steps are on the referrer, which is why `referral_converted` exists. |
| 12 | **Telegram** (process 12) | `bot_start` → `bot_command` (command=hot) → `affiliate_link_shown` → `affiliate_link_clicked` | 7 days | `source` | Whether the bot channel makes money. |
| 13 | **Comments** (process 11) | `event_viewed` → `comment_posted` | 7 days | `sport` | Whether players join the community. Low priority: the app works without comments. |

### Not a funnel: retention

Whether players come back on day 1, 7 and 30 is a PostHog **Retention** insight on `session_started`, starting from `user_signed_up`. Put it on the same dashboard as funnels 1–4.
