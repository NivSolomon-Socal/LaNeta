# La Neta: PostHog event catalog

Every event La Neta tracks, and what each one records. Use it to build an event, or to find which event answers a question about a user.

[analytics-events.md](analytics-events.md) explains why we track and which funnels to build. This file lists **what** each event records.

---

## Rules for every event

1. **Each event names one specific person.** Every event carries the [common properties](#common-properties-on-every-event), including `user_email` and `user_id`. Filter any event in PostHog with `user_email = …` to see everything that user did.
2. **The event name is the action, never the person.** It is `watchlist_item_added`, not `watchlist_item_added_maria@gmail.com`. The user and the item go in properties, so a single event name works for every user and charts, funnels and alerts still work.
3. **Each event names the item it acted on.** An event that touches an item carries enough to identify it without a database lookup: id plus a readable label (event name, selection, comment excerpt, template, …).
4. **A change records both values.** Every update sends `<field>_from` and `<field>_to`.
5. **Admin actions record who did it and to whom.** The admin is the actor (common properties). The affected user goes in `target_user_id` and `target_user_email`.
6. **View events are sent once per item per window.** Pages that poll (odds, top events) send their view event at most once per user and item every 10 minutes (Redis `claimOnce`).
7. **Failures are events too.** Every action that can fail has a `_failed` event with `reason`, so we can see where users get stuck.
8. **Naming:** `object_action`, snake_case, past tense (`comment_posted`, `reward_claimed`). Admin events start with `admin_`, bot events with `bot_`, email events with `email_`.

### Common properties (on every event)

Added automatically by `trackUser(user, event, props)` on the server and by the identify super properties on the client.

| Property | Example | Notes |
|---|---|---|
| `user_id` | `8f3c…` | Our `User.id`; also the `distinct_id` |
| `user_email` | `maria@gmail.com` | Unique; the main filter. `null` for anonymous visitors |
| `user_full_name` | `María López` | For reading only; not unique |
| `user_role` | `user` / `admin` / `superadmin` | |
| `user_subscription` | `free` | |
| `user_signup_method` | `google` / `email` | |
| `days_since_signup` | `12` | |
| `onboarding_completed` | `true` | |
| `market` | `mx` | |
| `platform` | `web` / `pwa` / `telegram` / `email` / `server` | Where the action happened (`server` for every API and worker event) |
| `server_app` | `api` / `worker` / `bot` | Server events: which app sent it. Not called `source`, because several events have their own `source` |
| `app_version` | `2026.12.15` | |
| `is_logged_in` | `true` | |
| `anon_id` | `0193…` | Client only, before sign-up |
| `session_id` | Clerk `sid` | When known |

Admin events also carry:

| Property | Notes |
|---|---|
| `target_user_id` | The user the admin acted on |
| `target_user_email` | |

Abbreviations in the tables below:

- **Side:** S = server (apps/api), C = client (browser), W = worker, B = Telegram bot.
- **Event fields:** "event" means a sports event (match). `event_ref` stands for the four properties `event_id`, `event_name`, `sport_code` and `league_name`.

---

## Built so far

On the `analytics` branch, the API (`apps/api`) and the worker (`apps/worker`) send these events. Each one goes through `trackUser`, `trackAdmin` or `trackSystem` in `@laneta/analytics`, and TypeScript refuses an event without its user. The client, Telegram bot, Genius and rewards events come with their own branches.

| Section | Events sent now |
|---|---|
| 2 Sign-up and sign-in | `user_signed_up`, `user_logged_in`, `account_linked_existing`, `auth_rejected_banned` |
| 3 Onboarding | `onboarding_completed`, `onboarding_failed` |
| 4 Profile | `user_profile_updated`, `user_profile_update_failed`, `alerts_toggled`, `weekly_digest_toggled`, `promotions_toggled`, `subscription_viewed`, `user_deleted` (or `person_deleted`, see Privacy) |
| 5 Sports | `top_events_viewed`, `sports_list_viewed`, `sport_tab_viewed`, `league_viewed`, `event_odds_viewed`, `event_markets_viewed` |
| 6 Watchlist | `watchlist_viewed`, `watchlist_item_added`, `watchlist_item_add_failed`, `watchlist_item_removed`, `watchlist_item_remove_failed`, `watchlist_target_odds_set` / `_updated` / `_cleared`, `watchlist_target_odds_reached`, `watchlist_item_expired` |
| 7 Alerts | `alert_sent`, `alert_skipped` |
| 8 Affiliate | `affiliate_tracking_saved`, `affiliate_tracking_ignored` |
| 9 Comments | `comment_thread_viewed`, `comment_page_viewed`, `comment_replies_viewed`, `comment_posted`, `comment_post_failed`, `comment_blocked`, `comment_flagged_by_ai`, `comment_liked`, `comment_unliked`, `comment_like_received`, `comment_reply_received`, `comment_reported`, `comment_report_failed`, `comment_deleted`, `comment_delete_failed`, `user_comment_banned`, `user_comment_unbanned` |
| 10 Email | `email_queued`, `email_sent`, `email_send_failed`, `email_skipped`, `email_delivered`, `email_delivery_delayed`, `email_opened`, `email_clicked`, `email_bounced`, `email_complained`, `unsubscribed`, `welcome_email_sent`, `user_suppressed` |
| 11 Hot games | `hot_games_sent` |
| 16 Life cycle | `became_inactive`, `user_unsuppressed` (an admin turned alerts back on) |
| 17 Errors | `api_error`, `rate_limited`, `validation_failed`, `slow_request` (any signed-in request, from `withAuth`); `odds_feed_failed`, `top_events_empty` (system events from the worker: no person, no email) |
| 18 Admin | `admin_dashboard_viewed`, `admin_search_performed`, `admin_users_listed`, `admin_user_viewed`, `admin_user_banned` / `_unbanned`, `admin_user_role_changed`, `admin_user_preferences_changed`, `admin_user_deleted`, `admin_audit_log_viewed`, `admin_comments_viewed`, `admin_comment_status_changed`, `admin_comment_user_banned` / `_unbanned`, `admin_banned_words_viewed`, `admin_banned_word_added` / `_removed`, `admin_email_templates_listed`, `admin_email_template_viewed` / `_updated` / `_reset` / `_deleted`, `admin_test_email_sent`, `admin_email_suppressed`, `admin_email_logs_viewed`, `admin_email_stats_viewed`, `admin_engagement_segments_viewed`, `admin_hot_games_viewed`, `admin_hot_games_triggered`, `admin_broadcast_sent`, `admin_online_users_viewed`, `admin_watchlist_viewed`, `admin_top_events_populated`, `admin_system_health_viewed` |

Everything the code on `main` can send is built. The rest of the catalog needs code that isn't on `main` yet: the client app, the Telegram bot, Genius, rewards, campaigns, feedback and support.

Differences from the tables below, found while building:

- Admin events made with the internal API key are sent under `distinct_id` `internal-api-key`, with `user_email: null` and `user_role: "internal"`.
- `admin_email_suppressed` is the admin's bulk "suppress dead users" action: `suppressed_count`, not one address.
- `admin_broadcast_sent` carries `title`, `body`, `type` and `recipients_count`.
- Server events can't see the odds of an event at removal time, so `watchlist_item_removed` has `odds_when_added` and `target_odds`, not `current_odds`.
- Sports view events read the event name from the answer; when the feed doesn't name it, `event_name` is `null` and `event_id` identifies it.
- `odds_feed_failed` and `top_events_empty` are system events (`distinct_id` `laneta-system`): they are about the feed, not a person. `odds_feed_failed` has `job`, `event_id` (odds-watchlist), `cause` and `status`.
- `email_skipped` is sent for hot-game emails skipped because the user already got one for the same games (`already_emailed`), and for odds emails held back (`throttled`, `netted_out`, `emails_off`, with the selections in `details`).
- `user_unsuppressed` is sent when an admin turns a user's alerts back on (`by_user_id`, `by_email`); the user's own switch is `alerts_toggled`.

---

## 1. Visitors and landing pages

| Event | Side | When | Properties |
|---|---|---|---|
| `landing_viewed` | C | A landing page loads | `page`, `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `var1`, `var2`, `referrer`, `landing_variant` |
| `landing_section_viewed` | C | A section scrolls into view | `page`, `section` |
| `landing_scrolled` | C | Scroll depth 25 / 50 / 75 / 100 % | `page`, `depth_pct` |
| `cta_clicked` | C | A CTA is clicked | `page`, `cta_id`, `cta_text`, `placement` |
| `offer_banner_shown` | C | The offer banner appears | `placement` |
| `offer_email_submitted` | C | A visitor leaves an email | `placement`, `submitted_email` |
| `offer_banner_dismissed` | C | The visitor closes the banner | `placement`, `seconds_shown` |
| `language_switched` | C | Language changed | `language_from`, `language_to` |
| `external_link_clicked` | C | A link that leaves the site | `url`, `placement` |

## 2. Sign-up, sign-in and sign-out

| Event | Side | When | Properties |
|---|---|---|---|
| `signup_prompt_shown` | C | The sign-up popup shows to a visitor | `screen`, `seconds_on_page`, `trigger` (timer, gated action) |
| `signup_prompt_dismissed` | C | The visitor closes it | `screen`, `seconds_shown` |
| `signup_started` | C | The sign-up form opens | `method`, `source_screen`, `cta_id` |
| `signup_method_selected` | C | Google / email chosen | `method` |
| `signup_otp_sent` | C | The email code is requested | `email_entered` |
| `signup_otp_resent` | C | The code is resent | `email_entered`, `attempt` |
| `signup_failed` | C | Clerk rejects the sign-up | `method`, `reason` (Clerk code), `email_entered` |
| `user_signed_up` | S | The user row is created | `signup_method`, `referred_by`, `referral_code`, `click_id`, `network`, `area`, `created_via` (webhook, me_fallback), `initial_utm_*`, `minutes_from_first_visit` |
| `signin_started` | C | The sign-in form opens | `method`, `source_screen` |
| `signin_failed` | C | Clerk rejects the sign-in | `method`, `reason`, `email_entered` |
| `user_logged_in` | S | First request of a Clerk session | `session_id`, `method`, `days_since_last_login` |
| `password_reset_requested` | C | Forgot password | `email_entered` |
| `user_signed_out` | C | Sign-out button | `session_length_min` |
| `session_expired` | C | Clerk session ended without sign-out | `session_length_min` |
| `account_linked_existing` | S | `/me` links a Clerk id to an existing row with the same email | `previous_clerk_id`, `new_clerk_id` |
| `auth_rejected_banned` | S | A banned user makes a request | `route`, `banned_at`, `ban_reason` |

## 3. Onboarding

| Event | Side | When | Properties |
|---|---|---|---|
| `onboarding_started` | C | First onboarding screen | `entry` (after_signup, resumed) |
| `onboarding_step_viewed` | C | Each step shows | `step`, `step_name` |
| `onboarding_step_completed` | C | Each step is answered | `step`, `step_name`, `duration_ms`, `answer` (the value chosen) |
| `onboarding_step_back` | C | Back button | `step_from`, `step_to` |
| `onboarding_step_skipped` | C | Skip | `step`, `step_name` |
| `onboarding_phone_entered` | C | Phone field filled | `country_code`, `is_valid` |
| `onboarding_validation_failed` | C | A field is rejected | `step`, `field`, `reason` |
| `onboarding_abandoned` | C | `pagehide` before the last step | `last_step`, `seconds_in_onboarding` |
| `onboarding_completed` | S | Saved | `amount_to_bet`, `time_to_spend_minutes`, `alerts_enabled`, `weekly_digest`, `promotions`, `existing_accounts`, `time_zone`, `phone_set`, `minutes_since_signup` |
| `onboarding_failed` | S | Save rejected | `reason` (already_completed, validation), `details` |

## 4. Profile and settings

| Event | Side | When | Properties |
|---|---|---|---|
| `profile_viewed` | C | Profile page opens | — |
| `user_profile_updated` | S | PATCH `/me` succeeds | `changed_fields`, plus `<field>_from` / `<field>_to` for each one (`first_name`, `last_name`, `phone`, `time_zone`, `language`, `amount_to_bet`, `time_to_spend_minutes`, `existing_accounts`, `weekly_digest`, `promotions`) |
| `user_profile_update_failed` | S | Rejected | `reason` (validation, clerk_rejected, email_in_use), `fields` |
| `alerts_toggled` | S | Alerts switched | `alerts_enabled_from`, `alerts_enabled_to`, `source` (settings, email_link, bot) |
| `weekly_digest_toggled` | S | Digest switched | `from`, `to` |
| `promotions_toggled` | S | Promotions switched | `from`, `to` |
| `time_zone_auto_detected` | C | The browser's zone differs from the saved one | `saved_time_zone`, `detected_time_zone` |
| `subscription_viewed` | S | GET `/user/subscription` | `plan_name`, `plan_type` |
| `account_deletion_requested` | C | Delete account button | `reason` (if asked) |
| `user_deleted` | S | Clerk `user.deleted` | `days_since_signup`, `watchlist_items`, `comments_count`, `points_balance`, `had_caliente_signup` |

## 5. Sports browsing and odds

| Event | Side | When | Properties |
|---|---|---|---|
| `dashboard_viewed` | C | Home / dashboard loads | `top_events_count`, `load_ms`, `empty` |
| `top_events_viewed` | S | GET `/top-events` (deduped) | `event_ids`, `count`, `sport_codes` |
| `sports_list_viewed` | S | GET `/sports/list` | `count` |
| `sport_tab_viewed` | C/S | A sport opens | `sport_code`, `sport_name`, `source` |
| `league_viewed` | S | GET `/sports/:sport/:league` | `sport_code`, `league_id`, `league_name`, `events_count` |
| `event_viewed` | C | An event page opens | `event_ref`, `start_time`, `is_live`, `source` (dashboard, en_vivo, alert, email, telegram, comment_link, search) |
| `event_odds_viewed` | S | GET `/sports/event/:id/odds` (deduped) | `event_ref`, `bookmakers_count`, `best_odds` |
| `event_markets_viewed` | S | GET `/sports/event/:id/markets` (deduped) | `event_ref`, `markets_count` |
| `market_expanded` | C | A market opens | `event_ref`, `market_type`, `market_name` |
| `market_collapsed` | C | A market closes | `event_ref`, `market_type` |
| `odds_compared` | C | The comparison view opens | `event_ref`, `selection_name`, `bookmakers`, `best_bookmaker`, `best_odds` |
| `odds_type_switched` | C | Decimal / American switch | `odds_type_from`, `odds_type_to` |
| `live_tab_viewed` | C | En vivo opens | `live_events_count` |
| `live_odds_updated_seen` | C | A live odds change flashes on screen | `event_ref`, `selection_name`, `odds_from`, `odds_to` |
| `event_search_performed` | C | Search | `query`, `results_count` |
| `event_search_result_clicked` | C | A result is clicked | `query`, `event_ref`, `position` |
| `filter_applied` | C | Date / league filter | `filter`, `value` |
| `event_shared` | C | Share button on an event | `event_ref`, `channel` |
| `empty_state_seen` | C | A screen with nothing to show | `screen`, `reason` |

## 6. Watchlist

| Event | Side | When | Properties |
|---|---|---|---|
| `watchlist_viewed` | S | GET `/watchlist` (deduped) | `items_count`, `event_ids`, `selections` |
| `watchlist_item_added` | S | POST `/watchlist` | `event_ref`, `selection_name`, `market_type`, `current_odds`, `target_odds`, `watchlist_size_after`, `source` (event_page, alert, bot), `channel` (web, telegram) |
| `watchlist_item_add_failed` | S | Rejected | `event_ref`, `selection_name`, `reason` (duplicate, validation, limit) |
| `watchlist_item_removed` | S | DELETE | `event_ref`, `selection_name`, `odds_when_added`, `current_odds`, `target_odds`, `hours_watched`, `watchlist_size_after`, `channel` |
| `watchlist_target_odds_set` | S | Target set where none was | `event_ref`, `selection_name`, `target_odds_to`, `current_odds` |
| `watchlist_target_odds_updated` | S | Target changed | `event_ref`, `selection_name`, `target_odds_from`, `target_odds_to`, `current_odds` |
| `watchlist_target_odds_cleared` | S | Target removed | `event_ref`, `selection_name`, `target_odds_from` |
| `watchlist_target_odds_reached` | W | Odds hit the user's target | `event_ref`, `selection_name`, `target_odds`, `odds_reached`, `hours_since_set` |
| `watchlist_item_expired` | W | The event started or ended and the item left | `event_ref`, `selection_name`, `final_odds`, `was_alerted` |
| `watchlist_empty_seen` | C | The watchlist is empty | — |

## 7. Alerts and live notifications

| Event | Side | When | Properties |
|---|---|---|---|
| `alert_sent` | W | An alert goes out | `alert_id`, `type` (hot_game, odds_movement, target_reached, broadcast), `channel` (socket, email, telegram), `event_ref`, `selection_name`, `odds_from`, `odds_to` |
| `alert_skipped` | W | An alert was due but not sent | `type`, `reason` (alerts_off, suppressed, inactive, cooldown, no_channel), `event_ref` |
| `alert_shown` | C | An in-app toast appears | `alert_id`, `type`, `event_ref` |
| `alert_opened` | C | Clicked | `alert_id`, `type`, `event_ref`, `seconds_after_sent` |
| `alert_dismissed` | C | Closed | `alert_id`, `type` |
| `broadcast_received` | C | An admin broadcast reaches the socket | `broadcast_id`, `title` |
| `broadcast_clicked` | C | Clicked | `broadcast_id`, `title`, `url` |
| `push_permission_prompted` | C | The browser asks for permission | `screen` |
| `push_permission_result` | C | Answered | `result` (granted, denied, dismissed) |
| `socket_connected` | C | Socket up | `transport` |
| `socket_disconnected` | C | Socket down | `duration_ms`, `reason` |

## 8. Affiliate (Caliente) and revenue

| Event | Side | When | Properties |
|---|---|---|---|
| `affiliate_link_shown` | C/B | A bet link appears | `event_ref`, `selection_name`, `odds`, `placement`, `bookmaker` |
| `affiliate_link_clicked` | C/B | Clicked | `event_ref`, `selection_name`, `odds`, `placement`, `bookmaker`, `url`, `click_id` |
| `affiliate_tracking_saved` | S | PATCH `/user/tracking` | `click_id`, `network`, `area` |
| `affiliate_tracking_ignored` | S | Tracking already set (first touch wins) | `click_id_existing`, `click_id_new` |
| `organic_click_assigned` | S | The organic fallback gives a click id | `click_id`, `source_url` |
| `caliente_signup` | S | Genius postback: registered | `click_id`, `player_id`, `minutes_since_click`, `network` |
| `caliente_first_deposit` | S | Genius postback: first deposit | `click_id`, `player_id`, `amount`, `currency`, `days_since_signup` |
| `caliente_deposit` | S | Any later deposit postback | `click_id`, `player_id`, `amount`, `deposit_number` |
| `caliente_bet_placed` | S | Bet postback, if Genius sends it | `click_id`, `player_id`, `amount` |
| `affiliate_postback_received` | S | Any postback, raw | `type`, `click_id`, `payload_keys` |
| `affiliate_postback_unmatched` | S | Postback with no matching user | `type`, `click_id`, `network` |
| `affiliate_postback_duplicate` | S | Same postback twice | `type`, `click_id` |

## 9. Comments and community

| Event | Side | When | Properties |
|---|---|---|---|
| `comment_thread_viewed` | S | GET `/events/:id/comments` (deduped) | `event_ref`, `comments_count`, `page` |
| `comment_page_viewed` | S | GET `/comments/:id` (shared link) | `comment_id`, `comment_author_id`, `comment_author_email`, `comment_excerpt`, `event_ref` |
| `comment_replies_viewed` | S | GET `/comments/:id/replies` | `parent_comment_id`, `replies_count` |
| `comment_composer_opened` | C | The text box is focused | `event_ref`, `is_reply` |
| `comment_posted` | S | POST `/comments` | `comment_id`, `event_ref`, `content` (≤500 chars), `content_length`, `is_reply`, `parent_comment_id`, `parent_author_email`, `mentions` |
| `comment_post_failed` | S | Rejected | `event_ref`, `reason` (validation, rate_limited, banned, event_closed), `content_length` |
| `comment_blocked` | S | Banned word or AI flag | `event_ref`, `reason`, `matched_word`, `ai_score`, `content` |
| `comment_flagged_by_ai` | W | Moderation job flags it after posting | `comment_id`, `ai_categories`, `ai_score`, `comment_excerpt` |
| `comment_liked` | S | Like | `comment_id`, `comment_author_id`, `comment_author_email`, `comment_excerpt`, `event_ref`, `likes_after` |
| `comment_unliked` | S | Like removed | `comment_id`, `comment_author_email`, `comment_excerpt`, `likes_after` |
| `comment_like_received` | S | Sent **to the author** of the liked comment | `comment_id`, `liked_by_user_id`, `liked_by_email` |
| `comment_reply_received` | S | Sent **to the author** of the parent comment | `parent_comment_id`, `reply_comment_id`, `replied_by_email` |
| `comment_reported` | S | Report | `comment_id`, `reason`, `details`, `comment_author_email`, `comment_excerpt`, `reports_count_after` |
| `comment_report_failed` | S | Rejected | `comment_id`, `reason` (already_reported, own_comment) |
| `comment_deleted` | S | DELETE | `comment_id`, `deleted_by` (author, admin, superadmin), `comment_author_email`, `comment_excerpt`, `comment_age_hours`, `likes`, `replies` |
| `comment_link_copied` | C | Copy link | `comment_id`, `comment_author_email` |
| `comment_shared` | C | Share sheet | `comment_id`, `channel` |
| `user_comment_banned` | S | Sent **to the banned user** | `banned_by_email`, `reason`, `until` |

## 10. Email

All email events are sent under the recipient's `user_id`. The webhook finds the user by recipient email.

| Event | Side | When | Properties |
|---|---|---|---|
| `email_queued` | S/W | Put on the send queue | `email_id`, `template`, `subject`, `campaign_id`, `step_id` |
| `email_sent` | S/W | Accepted by Resend | `email_id`, `resend_id`, `template`, `subject`, `campaign_id` |
| `email_send_failed` | S/W | Resend rejected | `template`, `reason`, `attempt` |
| `email_skipped` | S/W | Not sent | `template`, `reason` (suppressed, unsubscribed, bounced_before, inactive) |
| `email_delivered` | S | Resend webhook | `resend_id`, `template`, `subject`, `campaign_id` |
| `email_delivery_delayed` | S | Resend webhook | `resend_id`, `template` |
| `email_opened` | S | Resend webhook | `resend_id`, `template`, `subject`, `campaign_id`, `open_number`, `minutes_after_sent` |
| `email_clicked` | S | Resend webhook | `resend_id`, `template`, `campaign_id`, `link_url`, `link_label` |
| `email_bounced` | S | Resend webhook | `resend_id`, `template`, `bounce_type`, `bounce_reason` |
| `email_complained` | S | Marked as spam | `resend_id`, `template`, `campaign_id` |
| `unsubscribed` | S | POST `/unsubscribe` | `source` (link, resend, settings), `list`, `template_that_led`, `campaign_id` |
| `resubscribed` | S | Opt back in | `list`, `source` |
| `welcome_email_sent` | S | Sign-up welcome | `attempt` |
| `testimonial_email_sent` | S | Testimonial request | `days_since_signup` |
| `support_email_received` | S | Resend inbound | `subject`, `category`, `days_since_signup` |

## 11. Hot games, digests and campaigns

| Event | Side | When | Properties |
|---|---|---|---|
| `hot_games_sent` | W | The Mon/Thu email to this user | `event_ids`, `sport_codes`, `games_count`, `run_id` |
| `hot_game_clicked` | C/S | A game inside it is opened | `event_ref`, `position`, `run_id` |
| `weekly_digest_sent` | W | Digest to this user | `items_count`, `run_id` |
| `campaign_entered` | W | The user enters a campaign | `campaign_id`, `campaign_name`, `segment_id`, `segment_name` |
| `campaign_step_sent` | W | A step is sent | `campaign_id`, `step_id`, `step_number`, `channel` |
| `campaign_step_skipped` | W | A step is skipped | `campaign_id`, `step_id`, `reason` |
| `campaign_converted` | S | The campaign goal is reached | `campaign_id`, `goal`, `days_in_campaign` |
| `campaign_exited` | W | Left the campaign | `campaign_id`, `reason` (completed, unsubscribed, goal_met, removed) |
| `segment_entered` / `segment_left` | W | Membership changes in a saved segment | `segment_id`, `segment_name` |

## 12. Rewards, points and referrals

| Event | Side | When | Properties |
|---|---|---|---|
| `rewards_page_viewed` | C | Rewards page | `points_balance`, `stations_unlocked` |
| `reward_task_viewed` | C | A task card is opened | `task_type`, `points` |
| `reward_points_earned` | S | Points awarded | `task_type`, `points`, `total_points_after`, `stations_unlocked`, `source_ref` (comment id, referral id, …) |
| `points_award_denied` | S | Not awarded | `task_type`, `reason` (cooldown, limit, duplicate), `next_available_at` |
| `points_deducted` | S | Points removed (admin or reversal) | `points`, `reason`, `total_points_after` |
| `station_unlocked` | S | A new station is reached | `station_id`, `station_name`, `points_required` |
| `station_claim_requested` | S | The user claims a reward | `station_id`, `station_name`, `points_cost`, `amount_mxn`, `claim_id` |
| `station_claim_failed` | S | Rejected | `station_id`, `reason` |
| `reward_order_status_changed` | S | Tremendous webhook | `claim_id`, `order_id`, `status_from`, `status_to`, `amount_mxn`, `hours_since_claim` |
| `reward_delivered` | S | Gift card delivered | `claim_id`, `amount_mxn`, `hours_since_claim` |
| `social_follow_claimed` | S | Social task | `network` (instagram, x, tiktok) |
| `upload_post_submitted` | S | Post-upload task | `post_url` |
| `referral_page_viewed` | C | Referral page | `referral_code` |
| `referral_link_copied` | C | Copied | `referral_code` |
| `referral_link_shared` | C | Shared | `referral_code`, `channel` |
| `referral_code_applied` | S | A new user uses a code | `referral_code`, `referrer_id`, `referrer_email`, `valid` |
| `referral_converted` | S | Sent **to the referrer** | `referred_user_id`, `referred_user_email`, `step` (signed_up, onboarded, caliente_signup, caliente_first_deposit) |

## 13. Feedback and support

| Event | Side | When | Properties |
|---|---|---|---|
| `feedback_prompt_shown` | C | The rating prompt appears | `screen`, `trigger` |
| `feedback_prompt_dismissed` | C | Closed | `screen` |
| `feedback_submitted` | S | Saved | `rating`, `screen`, `text` (≤500), `has_text` |
| `support_ticket_created` | S | From inbound email or form | `ticket_id`, `subject`, `category`, `days_since_signup` |
| `help_link_clicked` | C | FAQ / WhatsApp / email link | `target`, `screen` |

## 14. Telegram bot

Before the user links their account, the `distinct_id` is the Telegram id and `user_email` is `null`. After `telegram_linked`, they are aliased to `User.id`.

| Event | Side | When | Properties |
|---|---|---|---|
| `bot_start` | B | `/start` | `telegram_id`, `telegram_username`, `start_param`, `language_code` |
| `bot_command` | B | Any command | `telegram_id`, `command`, `args` |
| `bot_button_clicked` | B | Inline button | `telegram_id`, `button`, `event_ref` |
| `bot_message_sent` | B | Bot → user | `telegram_id`, `message_type`, `event_ref` |
| `bot_message_failed` | B | Send failed | `telegram_id`, `message_type`, `reason` |
| `bot_message_blocked` | B | The user blocked the bot | `telegram_id`, `days_since_bot_start` |
| `telegram_link_started` | B | Linking flow opened | `telegram_id` |
| `telegram_linked` | S | Account linked | `telegram_id`, `telegram_username` |
| `telegram_unlinked` | S | Unlinked | `telegram_id` |
| `bot_hot_games_viewed` | B | `/hot` result | `event_ids` |
| `bot_watchlist_viewed` | B | Watchlist in the bot | `items_count` |

## 15. App install (PWA)

| Event | Side | When | Properties |
|---|---|---|---|
| `app_install_prompt_shown` | C | Install prompt | `platform` (android, ios), `screen` |
| `app_install_prompt_result` | C | Answered | `outcome` (accepted, dismissed) |
| `app_installed` | C | `appinstalled` fired | `platform` |
| `app_opened_standalone` | C | Opened from the home screen | `platform` |
| `app_updated` | C | A new service worker took over | `version_from`, `version_to` |

## 16. Sessions and life cycle

| Event | Side | When | Properties |
|---|---|---|---|
| `session_started` | C | First page of a session | `return_source` (direct, email, alert, telegram, utm), `days_since_last_session`, `landing_screen` |
| `session_ended` | C | `pagehide` / 30 min idle | `duration_min`, `screens_viewed`, `events_viewed` |
| `screen_viewed` | C | Each route change (`$pageview`) | `screen`, `path`, `from_screen` |
| `tab_hidden` / `tab_visible` | C | Visibility change | `screen`, `seconds_hidden` |
| `user_activated` | S | First time the activation rule is met | `hours_since_signup`, `first_action` |
| `became_inactive` | W | Weekly suppression job marks the user inactive | `days_since_last_session`, `last_action`, `last_action_at` |
| `reactivated` | S | First session after being inactive | `days_inactive`, `return_source`, `campaign_id` |
| `user_suppressed` | W | Removed from sends by suppression | `reason`, `list` |
| `user_unsuppressed` | W | Back on sends | `reason` |
| `milestone_reached` | S | 10th event viewed, 5th watchlist item, 30 days active, … | `milestone`, `value` |

## 17. Errors and friction

| Event | Side | When | Properties |
|---|---|---|---|
| `api_error` | C/S | A request fails (4xx/5xx) | `route`, `method`, `status`, `error_code`, `message`, `screen` |
| `rate_limited` | S | A limiter rejects | `limiter`, `route`, `limit`, `window_s` |
| `validation_failed` | S | Any 400 validation error | `route`, `fields` |
| `slow_screen` | C | A screen loads over the threshold | `screen`, `load_ms` |
| `slow_request` | S | A request over the threshold | `route`, `duration_ms` |
| `odds_feed_failed` | W | The odds provider fails | `sport_code`, `cause`, `status` |
| `top_events_empty` | W | No top events to show | `sport_code` |
| `client_exception` | C | Uncaught error (Sentry has the stack) | `screen`, `message`, `sentry_event_id` |
| `rage_click` | C | ≥3 clicks on the same element in 1 s | `screen`, `element` |
| `dead_click` | C | A click that does nothing | `screen`, `element` |
| `form_abandoned` | C | A form left half-filled | `form`, `fields_filled` |
| `offline_detected` | C | The browser goes offline | `screen`, `duration_s` |

## 18. Admin actions

The actor is the admin. Every event that touches a user carries `target_user_id` and `target_user_email`.

| Event | When | Properties |
|---|---|---|
| `admin_dashboard_viewed` | GET `/admin/stats` | — |
| `admin_search_performed` | GET `/admin/search` | `query`, `results_count` |
| `admin_users_listed` | GET `/admin/users` | `filters`, `page` |
| `admin_user_viewed` | GET `/admin/users/:id` | target |
| `admin_user_banned` | Ban | target, `reason` |
| `admin_user_unbanned` | Unban | target |
| `admin_user_role_changed` | PATCH role | target, `role_from`, `role_to` |
| `admin_user_preferences_changed` | PATCH preferences | target, `changed_fields`, `<field>_from` / `<field>_to` |
| `admin_user_deleted` | Delete | target |
| `admin_audit_log_viewed` | GET audit log | `filters` |
| `admin_comments_viewed` | All / flagged / reports lists | `list` (all, flagged, reports), `filters` |
| `admin_comment_status_changed` | PATCH status | `comment_id`, `status_from`, `status_to`, `comment_author_email`, `comment_excerpt` |
| `admin_comment_user_banned` | Comment ban | target, `reason`, `until` |
| `admin_comment_user_unbanned` | Lift comment ban | target |
| `admin_banned_word_added` | POST | `word` |
| `admin_banned_word_removed` | DELETE | `word` |
| `admin_email_template_viewed` | GET a template | `template` |
| `admin_email_template_updated` | PUT | `template`, `changed_fields` |
| `admin_email_template_reset` | Reset | `template` |
| `admin_test_email_sent` | Test send | `template`, `to_email` |
| `admin_email_suppressed` | Suppress | `suppressed_email`, `reason` |
| `admin_email_logs_viewed` | Logs / stats | `filters` |
| `admin_hot_games_updated` | Edit hot games | `event_ids` |
| `admin_hot_games_triggered` | Manual send | `recipients_count` |
| `admin_broadcast_sent` | Broadcast | `broadcast_id`, `title`, `body`, `recipients_count`, `online_count` |
| `admin_online_users_viewed` | Online users | `count` |
| `admin_segment_created` | Saved segment | `segment_id`, `segment_name`, `filters`, `size` |
| `admin_segment_updated` | Edited | `segment_id`, `segment_name`, `filters_from`, `filters_to` |
| `admin_segment_deleted` | Deleted | `segment_id`, `segment_name` |
| `admin_campaign_created` / `_updated` / `_paused` / `_resumed` / `_deleted` | Campaign changes | `campaign_id`, `campaign_name`, `segment_id`, changed fields |
| `admin_watchlist_stats_viewed` | Watchlist stats | — |
| `admin_top_events_populated` | POST `/top-events/populate` | `events_count` |
| `admin_system_health_viewed` | Health page | `status` |
| `admin_points_adjusted` | Manual points | target, `points`, `reason` |
| `admin_reward_claim_approved` / `_rejected` | Claim review | target, `claim_id`, `amount_mxn`, `reason` |

---

## Person properties (set with `identify`)

Not events: these sit on the person and are always current.

| `$set_once` (first value kept) | `$set` (latest value) |
|---|---|
| `email`, `signup_method`, `signed_up_at`, `initial_utm_source`, `initial_utm_campaign`, `initial_var1`, `initial_referrer`, `referred_by`, `first_click_id`, `market` | `first_name`, `last_name`, `role`, `subscription`, `time_zone`, `language`, `alerts_enabled`, `weekly_digest`, `promotions`, `onboarding_completed`, `watchlist_count`, `points_balance`, `telegram_linked`, `is_banned`, `is_inactive`, `caliente_signed_up`, `caliente_deposited`, `last_seen_at` |

---

## Privacy

Every event now carries `user_email`, so PostHog holds personal data on each event. Never send passwords, OTP codes or full card or payment data, even when a form contains them.

When an account is deleted (by the user through Clerk, or by a superadmin), the API deletes the PostHog person **with all their events**, if `POSTHOG_PERSONAL_API_KEY` and `POSTHOG_PROJECT_ID` are set. Since `user_deleted` would be erased with the rest, it then sends `person_deleted` instead: a system event (`distinct_id` `laneta-system`, no email, no person profile) with only `user_id`, `deleted_by` and `days_since_signup`, so deletions can still be counted. Without the key, `user_deleted` is sent under the user and nothing is erased.
