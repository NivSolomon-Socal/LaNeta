# La Neta: getting the most out of PostHog's free plan

---

## 1. What the free plan gives us (per month)

| Product | Free each month | What we use it for |
|---|---|---|
| Product analytics | 1,000,000 events | Funnels, retention, paths, lifecycle, SQL. Every event we send, client or server, counts here. |
| Session replay | 5,000 web recordings (2,500 mobile) | Watching real users get stuck in sign-up, onboarding and the dashboard. |
| Feature flags and experiments | 1,000,000 flag requests | Rolling out features to one segment, A/B tests on onboarding and affiliate placements. |
| Surveys | 1,500 responses | Asking users who they are and why they left. |
| Error tracking | 100,000 exceptions | Not needed: Sentry covers errors. Leave it off. |
| Web analytics, heatmaps, toolbar | Included (page views count as events) | Traffic sources, top pages, where people click on landing pages. |

Free plan rules: one project, data kept for one year, unlimited team members, no card needed.

**Option worth knowing:** adding a card and setting a **billing limit of $0 on every product** keeps the bill at zero and keeps the same free allowances. Check on the pricing page which extra features that unlocks at the time. When a product hits its limit, PostHog stops ingesting that product's data until the month resets, so plan the budget below rather than finding out mid-month.

---

## 2. The event budget: 1M events a month

This is the limit we will hit first. A rough rule:

```
events per month ≈ monthly active users × sessions per user × events per session
                 + server events (emails, alerts, postbacks, points)
```

Example: 3,000 active users × 8 sessions × 30 events = 720,000, which leaves about 280,000 for server events. Autocapture alone can multiply the client count by 3 to 5.

### How to save events

| # | Do this | Why |
|---|---|---|
| 1 | **Turn autocapture off**, or limit it to the landing pages (`autocapture: { url_allowlist: [...] }`). Send our named events from `packages/types` instead. | Autocapture sends an event for almost every click and form change. Named events answer the same questions at a fraction of the volume. |
| 2 | Keep `$pageview` and `$pageleave` on. | Web analytics, paths and the "logged-out browser" funnel need them. |
| 3 | Keep `person_profiles: 'identified_only'`. | Anonymous visitors don't create person profiles. Their events still merge into the user at `identify`. |
| 4 | **Don't send every email event.** Send `email_opened`, `email_clicked`, `email_bounced`, `email_complained` and `unsubscribed`. Keep `email_delivered` in our database only. | A campaign to 20,000 users produces 20,000 `email_delivered` events alone. The delivered count is already in Resend and our DB; the opens and clicks are what we tie to behaviour. |
| 5 | Same for `alert_sent`: send it only for alert types we are still evaluating, or sample it. | Odds-movement alerts can fire many times per user per day. |
| 6 | Send P4 events only during a deep dive (see the tiers in analytics-events.md). Put them behind a feature flag or an env var so they can be turned on for a week and off again. | P4 is detail we rarely look at. |
| 7 | Throttle noisy client events: `slow_screen` and `socket_disconnected` at most once per session, `api_error` deduplicated per endpoint per session. | One broken endpoint can send thousands of identical events. |
| 8 | Filter bots and internal traffic: in project settings, filter out internal users (our team's emails or IPs) and enable bot filtering. Don't load PostHog in local dev or on preview deployments. | Test traffic wastes quota and distorts funnels. |
| 9 | Set **billing alerts** at 70% and 90% of each quota (Settings → Billing → usage alerts). | We learn about a runaway event before the month's data stops. |

Check usage every week in Settings → Billing, and in a SQL insight that counts events by name (section 6) so we see which event is eating the budget.

---

## 3. Session replay: 5,000 recordings

5,000 is plenty if we record the right sessions and not all of them.

| Setting | Value | Why |
|---|---|---|
| Minimum duration | 5–10 seconds | Skips bounces that show nothing. |
| URL triggers | `/sign-up`, `/onboarding`, `/dashboard`, the affiliate redirect page | These are the screens of funnels 1–5 in analytics-events.md. |
| Event triggers | Start recording on `signup_prompt_shown`, `onboarding_abandoned`, `api_error`, `empty_state_seen` | Records exactly the sessions where someone got stuck. |
| Sampling | Start at 30–50% on the remaining traffic and adjust after the first week | Keeps the monthly count under 5,000. |
| Linked feature flag | Record only users in a flag, e.g. new users in their first 7 days | New users are where the drop-offs are. |
| Privacy | Mask all inputs (the default); mask phone and email fields explicitly | We don't want personal data in recordings. |

**How to use them:** open a funnel step with a big drop-off, click the users who dropped, and watch their recordings. Ten recordings of the same step usually show the problem faster than any chart.

---

## 4. Surveys: 1,500 responses

Surveys are the only place users tell us in words who they are and why they leave. Ask few questions, to the right people, once.

| Survey | Who sees it | Question | Feeds |
|---|---|---|---|
| Bettor profile | After `onboarding_completed`, once | "How often do you bet?" / "Which sport do you bet on most?" | Self-declared segment (section 5) |
| Why not now | `affiliate_link_clicked` but no `caliente_signup` after 3 days | "What stopped you from opening an account?" | Revenue funnel diagnosis |
| Onboarding exit | `onboarding_abandoned` users when they come back | "What was confusing?" | Onboarding funnel |
| NPS | Users active 30+ days, once a quarter | 0–10 "Would you recommend La Neta?" | Promoter / detractor segments |
| Win-back | `reactivated` users | "What made you come back?" | Win-back campaign content |

Rules: target with cohorts (section 5), show each survey once per user, and set a response limit per survey so one survey can't use the whole 1,500. Survey answers are saved on the person, so they can be used in cohorts and breakdowns like any other property.

---

## 5. Using PostHog to classify users into segments

### The split of responsibilities

| | Our database (`saved segments` + SQL segment filter, admin) | PostHog |
|---|---|---|
| Role | **Source of truth for campaigns.** Decides who gets an email or message. | **Discovery and measurement.** Finds which segments matter and shows whether a segment behaves differently. |
| Data | Users, onboarding answers, watchlist, points, affiliate conversions, suppression | Behaviour: sessions, views, clicks, paths, recordings, survey answers |
| Why | Campaign sending must be reliable, respect weekly suppression and not depend on an outside service or its quota. | It has the behaviour history and the analysis tools; our DB doesn't. |

So the flow is: **discover in PostHog → test the segment in PostHog → write it as a SQL segment in our DB → push the result back to PostHog as a person property → measure.**

### Step 1: Discover which differences matter

| PostHog tool | What to do | What it tells us |
|---|---|---|
| **Funnel correlation analysis** | Open funnel 2 (full life cycle) → "Correlation analysis". | Which events and person properties make conversion more or less likely, e.g. "users who set target odds are 4× more likely to deposit", "budget = high converts 2× better". These are segment candidates. |
| **Lifecycle insight** on `session_started` | Weekly view. | How many users are new, returning, resurrecting and dormant each week: the base life-cycle segments. |
| **Retention broken down by a property** | Retention on `session_started`, break down by `budget`, `initial_utm_source`, `platform`. | Which groups stay. A group that retains well is worth its own campaign. |
| **Stickiness** | On `event_viewed`, per week. | How many days a week users come back: casual (1 day) vs. habitual (4+ days). |
| **Paths** | Start at `onboarding_completed` or end at `caliente_first_deposit`. | The routes depositors take that other users don't. |
| **SQL insights (HogQL)** | Queries like the ones in section 6. | Anything the charts can't do: favourite sport, days between visits, scores. |
| **Surveys** | Bettor profile survey (section 4). | What users say about themselves, to compare with what they do. |

### Step 2: Test the segment as a PostHog cohort

Build the candidate as a **dynamic cohort** (cohorts are free and don't use quota). Cohorts can combine:

- person properties: `budget = high`, `market = mx`, `alerts_enabled = true`
- behaviour: "did `event_viewed` at least 5 times in the last 14 days", "did `affiliate_link_clicked` but not `caliente_signup` in the last 30 days"
- other cohorts: "in *Engaged* and not in *Depositors*"

Then check three things before turning it into a campaign segment:

1. **Size:** big enough to be worth a campaign (shown on the cohort page).
2. **Difference:** break funnel 1 or retention down by the cohort. If its numbers look like everyone else's, it isn't a useful segment.
3. **Stability:** watch the size for 2–3 weeks. Segments that swing wildly are usually noise.

### Step 3: Write it in our database

Turn the cohort's rule into a SQL segment filter on the admin side, using our own tables (users, onboarding answers, watchlist, affiliate tracking, last session). This keeps campaigns working even if PostHog is down or the quota is used up.

Some behaviour exists only in PostHog (e.g. how many events a user viewed). Two ways to get it into the DB:

| Option | How | When |
|---|---|---|
| A. Store a counter ourselves | The API already records many of these facts (watchlist, onboarding, postbacks). Add a field such as `last_seen_at` or `events_viewed_30d` where needed. | Preferred: simple and reliable. |
| B. Pull from PostHog daily | A worker cron job runs a HogQL query through PostHog's query API (with a personal API key, read only) and writes one value per user, such as `favorite_sport` or `engagement_level`. | When the signal only exists client-side. Keep it to one or two queries a day. |

### Step 4: Push the segment back to PostHog

Whenever the DB computes a segment, send it to PostHog as a person property with `$set` from the server, for example `segment_lifecycle`, `segment_value`, `favorite_sport`. Then every funnel, retention chart and recording in PostHog can be broken down by the same segment the campaign used, and the numbers agree on both sides.

Use `$set` (it changes over time), not `$set_once`. Send it only when the value changes, to save events.

### Step 5: Measure the campaign per segment

Campaign emails carry `campaign_id` (analytics-events.md, funnels 8 and 9). Break those funnels down by the segment property to see which segment responds, and compare with a control group: leave 10% of the segment out of the campaign and compare their `session_started` and `caliente_first_deposit` with the 90% who got it.

### Suggested starting segments

| Dimension | Segments | Built from |
|---|---|---|
| Life cycle | New (< 7 days), Activated, Engaged, At risk, Inactive, Reactivated | `user_signed_up`, `user_activated`, `session_started`, `became_inactive`, `reactivated` |
| Value | Never clicked, Clicker, Caliente registered, Depositor | `affiliate_link_clicked`, `caliente_signup`, `caliente_first_deposit` |
| Profile | Budget, number of bookmaker accounts, time available | Onboarding answers (`onboarding_step_completed`) |
| Interest | Favourite sport, live vs. pre-match | `event_viewed.sport`, `source` |
| Channel | Email only, Telegram, PWA installed, alerts on/off | `telegram_linked`, `app_installed`, `alerts_toggled`, opt-ins |
| Attitude | Promoter, Passive, Detractor | NPS survey |

Combinations are where the money is: *Engaged + Never clicked* (likes the product, hasn't tried Caliente), *Clicker + not registered* (stuck at the bookmaker), *Depositor + At risk* (most valuable users about to leave).

---

## 6. Handy SQL insights (HogQL)

Event usage, to find what eats the quota:

```sql
SELECT event, count() AS events
FROM events
WHERE timestamp > now() - INTERVAL 30 DAY
GROUP BY event
ORDER BY events DESC
```

Favourite sport per user:

```sql
SELECT person_id,
       argMax(sport, views) AS favorite_sport
FROM (
  SELECT person_id, properties.sport AS sport, count() AS views
  FROM events
  WHERE event = 'event_viewed' AND timestamp > now() - INTERVAL 30 DAY
  GROUP BY person_id, sport
)
GROUP BY person_id
```

Engagement level (active days in the last 30):

```sql
SELECT person_id,
       count(DISTINCT toDate(timestamp)) AS active_days,
       multiIf(active_days >= 12, 'habitual',
               active_days >= 4,  'regular',
                                  'casual') AS engagement_level
FROM events
WHERE event = 'session_started' AND timestamp > now() - INTERVAL 30 DAY
GROUP BY person_id
```

Engaged but never clicked an affiliate link:

```sql
SELECT person_id
FROM events
WHERE timestamp > now() - INTERVAL 30 DAY
GROUP BY person_id
HAVING countIf(event = 'event_viewed') >= 10
   AND countIf(event = 'affiliate_link_clicked') = 0
```

Each query can be saved as an insight, put on a dashboard, or used by the daily worker job (option B above).

---

## 7. Other free tools worth turning on

| Tool | Use |
|---|---|
| **Dashboards and subscriptions** | One dashboard for P1 events and funnels 1–4, emailed to the team every Monday. |
| **Alerts on insights** | Notify when a P1 number drops past a threshold, e.g. daily `caliente_signup` below its usual range. |
| **Actions** | Group several events under one name (e.g. "Any affiliate click" = web + bot clicks) without changing code. |
| **Annotations** | Mark releases and campaigns on charts, so a jump can be explained later. |
| **Web analytics** | Traffic sources, UTM performance and top landing pages without building insights. |
| **Heatmaps and toolbar** | Where visitors click on the landing pages and the sign-up popup. |
| **Experiments** | A/B test onboarding steps and affiliate placements; they use the feature-flag quota. |
| **Feature flags** | Release a feature to one segment first. Evaluate flags in as few places as possible and bootstrap them from the server, since every client flag request counts. |

---

## 8. Limits and privacy

- **One project:** dev and production can't have separate projects on the free plan. Don't send dev traffic at all, or tag it with an `environment` super property and filter it out.
- **One year of data:** anything we need longer (revenue, conversions) must also live in our database. It already does for server facts.
- **Quota stops ingestion:** if a quota runs out, data for the rest of the month is lost. That is another reason campaign segments come from our DB, not from PostHog.
- **Personal data:** send PostHog the `User.id`, not names or emails, unless support really needs them (see analytics-events.md, Identity rule 7). On `user_deleted`, delete the person in PostHog too.
- **Ad blockers** hide part of the client events. Revenue and conversion counts come from server events.

---

## 9. Setup checklist

- [ ] Autocapture off (or landing pages only); `$pageview` / `$pageleave` on
- [ ] `person_profiles: 'identified_only'`
- [ ] Internal and bot traffic filtered; no PostHog in dev or preview builds
- [ ] `email_delivered` kept out of PostHog; noisy client events throttled
- [ ] Billing alerts at 70% and 90% of each quota (and $0 billing limits if a card is added)
- [ ] Replay: minimum duration, URL and event triggers, sampling, inputs masked
- [ ] Bettor profile survey live after onboarding, with a response limit
- [ ] Lifecycle, retention-by-property and funnel-correlation insights on one "Segments" dashboard
- [ ] Segment properties (`segment_lifecycle`, `segment_value`, `favorite_sport`) set from the server with `$set`
- [ ] Weekly check: event usage query, quota usage, P1 dashboard
