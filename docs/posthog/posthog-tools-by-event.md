# La Neta: which PostHog tool to use on our events

The PostHog tool to use for each kind of question about the events in [analytics-events.md](analytics-events.md). For the free-plan limits and the segment workflow, see [posthog-free-plan.md](posthog-free-plan.md).

## Tool by question

| PostHog tool | Events it reads | Questions it answers |
|---|---|---|
| **Trends** | P1 events: `user_signed_up`, `caliente_signup`, `caliente_first_deposit`, `affiliate_link_clicked` | How many per day? Did it change? Break down by the super properties `market`, `platform`, `app_version`. |
| **Funnels** | Funnels 1–13 in analytics-events.md | Where do users drop off, and how long does each step take? Start with funnels 1–4. |
| **Funnel correlation analysis** | Any funnel, especially 2 (full life cycle) | Which events and properties make conversion more or less likely? This is the starting point for segments. |
| **Retention** | `user_signed_up` → `session_started` | Who comes back on day 1, 7 and 30? Break down by `initial_utm_source`, `budget`, `platform`. |
| **Lifecycle** | `session_started` | How many users are new, returning, resurrecting or dormant each week? |
| **Stickiness** | `event_viewed`, `watchlist_item_added` | How many days a week do users come back? Separates casual users from habitual ones. |
| **Paths** | `$pageview`, `onboarding_completed`, `caliente_first_deposit` | What do users do after onboarding, and before depositing? |
| **Cohorts** | Person properties (onboarding answers, `$set_once` first touch) + behavior | Groups to filter and compare by, e.g. "clicked but didn't register". |
| **Session replay** | Triggered by `signup_prompt_shown`, `onboarding_abandoned`, `api_error`, `empty_state_seen` | *Why* does a step lose users? Open the users who dropped in a funnel and watch them. |
| **Surveys** | After `onboarding_completed`, `affiliate_link_clicked` without `caliente_signup`, `reactivated` | What users say: who they are, what stopped them. |
| **SQL (HogQL)** | Any event | Anything the charts can't show: favorite sport, active days, event volume per event name. |
| **Actions** | `affiliate_link_clicked` from web + bot, all `email_*` | Group several events under one name without changing code. |
| **Web analytics** | `$pageview`, `landing_viewed`, `utm_*` | Traffic sources, top landing pages, bounce rate. |
| **Heatmaps / toolbar** | Clicks on landing pages and the sign-up prompt | Where visitors click and where they don't. |
| **Experiments** | Any funnel as the goal metric | Did a new onboarding step or affiliate placement actually improve conversion? |
| **Dashboards + alerts** | P1 events and funnels 1–4 | Daily check, and an alert when a P1 number falls outside its usual range. |
| **Annotations** | — | Mark releases and campaigns on charts, so jumps can be explained later. |

## Event group → main tool

| Section in analytics-events.md | Main tool | Then |
|---|---|---|
| 1. Arrival and sign-up | Web analytics, Funnel 5 / 5b | Heatmaps on landing pages, replay on `signup_failed` |
| 2. Onboarding | Funnel 3 (one step per screen) | Replay on `onboarding_abandoned`, survey on return |
| 3. First value | Funnel 4, Stickiness | Cohort "activated in 24 h" vs. not |
| 4. Money | Funnels 1 and 2 | Correlation analysis, survey on clicked-but-not-registered |
| 5. Engagement and retention | Retention, Lifecycle | Funnels 6–9 by `campaign_id` and alert `type` |
| 5b. Direct feedback | Surveys, Trends on `rating` | Replay of low-rating sessions |
| 6. Rewards | Funnels 10 and 11 | Trends on `points_earned` by `type` |
| 7. Friction and errors | Trends on `api_error`, `slow_screen` | Replay of the same sessions, break down by `screen` |
| 8. Life-cycle state changes | Lifecycle, Trends on `became_inactive` | Funnel 9 (win-back) |
