/**
 * Every server-side PostHog event and its own properties, from
 * docs/posthog/event-catalog.md (section numbers below match it).
 *
 * The common properties (`user_id`, `user_email`, `user_full_name`, role, plan, …) are
 * not listed here: `trackUser` and `trackAdmin` add them to every event, so each event
 * names one specific person. The event name is the action, never the person.
 *
 * Names that already exist in PostHog (laneta-server) keep their names, so existing
 * dashboards keep working: user_logged_in, watchlist_target_odds_updated,
 * reward_points_earned, bot_message_blocked.
 */

/** A sports event (match), named so it can be read without a lookup. */
export interface EventRef {
  event_id: string;
  event_name: string | null;
  sport_code: string | null;
}

/** A comment, named so it can be read without a lookup. */
export interface CommentRef {
  comment_id: string;
  comment_author_id: string | null;
  comment_author_email: string | null;
  comment_excerpt: string;
}

/** Old and new values of one changed field. */
export type Change<T> = { from: T; to: T };

export interface AdminEventMap {
  admin_dashboard_viewed: Record<string, never>;
  admin_search_performed: { query: string; results_count: number };
  admin_users_listed: { filters: Record<string, string>; page: number | null; format: "json" | "csv" };
  admin_user_viewed: Record<string, never>;
  admin_user_banned: Record<string, never>;
  admin_user_unbanned: Record<string, never>;
  admin_user_role_changed: { role_from: string; role_to: string };
  admin_user_preferences_changed: { changed_fields: string[]; changes: Record<string, Change<unknown>> };
  admin_user_deleted: Record<string, never>;
  admin_audit_log_viewed: { filters: Record<string, string>; format: "json" | "csv" };
  admin_comments_viewed: { list: "all" | "flagged" | "reports" | "stats"; filters: Record<string, string> };
  admin_comment_status_changed: CommentRef & { status_from: string | null; status_to: string };
  admin_comment_user_banned: { reason: string | null; until: string | null };
  admin_comment_user_unbanned: Record<string, never>;
  admin_banned_word_added: { word: string };
  admin_banned_word_removed: { word: string };
  admin_banned_words_viewed: { count: number };
  admin_email_template_viewed: { template: string };
  admin_email_templates_listed: { count: number };
  admin_email_template_updated: { template: string; changed_fields: string[] };
  admin_email_template_reset: { template: string };
  admin_email_template_deleted: { template: string };
  admin_test_email_sent: { template: string; to_email: string };
  admin_email_suppressed: { suppressed_count: number; job: "dead_users" };
  admin_email_logs_viewed: { filters: Record<string, string>; format: "json" | "csv" };
  admin_email_stats_viewed: Record<string, never>;
  admin_engagement_segments_viewed: { segment: string | null };
  admin_hot_games_viewed: { games_count: number };
  admin_hot_games_triggered: { accepted: boolean };
  admin_broadcast_sent: { title: string; body: string; type: string | null; recipients_count: number | null };
  admin_online_users_viewed: { count: number };
  admin_watchlist_viewed: { list: "stats" | "items" };
  admin_top_events_populated: { status: number };
  admin_system_health_viewed: Record<string, never>;
}

export interface EventMap extends AdminEventMap {
  // 2. Sign-up and sign-in
  user_signed_up: {
    signup_method: string;
    referral_code: string | null;
    created_via: "webhook" | "me_fallback";
    linked_existing: boolean;
  };
  user_logged_in: { session_id: string; days_since_last_login: number | null };
  account_linked_existing: { previous_clerk_id: string | null; new_clerk_id: string };
  auth_rejected_banned: { route: string; method: string };

  // 3. Onboarding
  onboarding_completed: {
    amount_to_bet: number;
    time_to_spend_minutes: number;
    alerts_enabled: boolean;
    existing_accounts: string[];
    time_zone: string | null;
    phone_set: boolean;
    minutes_since_signup: number | null;
  };
  onboarding_failed: { reason: "already_completed" | "validation" | "not_found"; details: string | null };

  // 4. Profile and settings
  user_profile_updated: { changed_fields: string[]; changes: Record<string, Change<unknown>> };
  user_profile_update_failed: { reason: string; fields: string[] };
  alerts_toggled: { alerts_enabled_from: boolean; alerts_enabled_to: boolean; source: "settings" };
  weekly_digest_toggled: { from: boolean | null; to: boolean };
  promotions_toggled: { from: boolean | null; to: boolean };
  subscription_viewed: { plan_name: string | null; plan_type: string | null };
  user_deleted: { deleted_by: "user" | "admin"; days_since_signup: number | null };

  // 5. Sports browsing (sent once per user and item every 10 minutes)
  top_events_viewed: { event_ids: string[]; count: number; days: number | null };
  sports_list_viewed: { count: number };
  sport_tab_viewed: { sport_code: string };
  league_viewed: { sport_code: string; league_id: string };
  event_odds_viewed: EventRef & { league_name: string | null; market_type: string | null };
  event_markets_viewed: EventRef & { search: string | null };

  // 6. Watchlist
  watchlist_viewed: { items_count: number; finished_count: number; event_ids: string[]; selections: string[] };
  watchlist_item_added: EventRef & {
    selection_name: string;
    current_odds: number;
    target_odds: number | null;
    start_time: string;
    was_already_watched: boolean;
    watchlist_size_after: number;
    channel: "web";
  };
  watchlist_item_add_failed: EventRef & {
    selection_name: string | null;
    reason: "validation" | "limit_reached" | "already_started" | "not_found";
    details: string | null;
  };
  watchlist_item_removed: EventRef & {
    selection_name: string;
    odds_when_added: number | null;
    target_odds: number | null;
    hours_watched: number | null;
    watchlist_size_after: number;
    channel: "web";
  };
  watchlist_item_remove_failed: { event_id: string; selection_name: string; reason: "not_found" };
  watchlist_target_odds_set: EventRef & { selection_name: string; target_odds_to: number; current_odds: number | null };
  watchlist_target_odds_updated: EventRef & {
    selection_name: string;
    target_odds_from: number;
    target_odds_to: number;
    current_odds: number | null;
  };
  watchlist_target_odds_cleared: EventRef & { selection_name: string; target_odds_from: number | null };
  watchlist_target_odds_reached: EventRef & { selection_name: string; target_odds: number; odds_reached: number };
  watchlist_item_expired: EventRef & { selection_name: string; start_time: string };

  // 7. Alerts
  alert_sent: EventRef & {
    type: "hot_game" | "odds_movement" | "target_reached";
    channel: "socket" | "email";
    selection_name: string | null;
    odds_from: number | null;
    odds_to: number | null;
  };
  alert_skipped: EventRef & {
    type: "hot_game" | "odds_movement" | "target_reached";
    reason: string;
    selection_name: string | null;
  };

  // 8. Affiliate
  affiliate_tracking_saved: { click_id: string | null; network: string | null; area: string | null };
  affiliate_tracking_ignored: {
    click_id_existing: string | null;
    click_id_new: string | null;
    network_existing: string | null;
    network_new: string | null;
  };

  // 9. Comments
  comment_thread_viewed: { event_id: string; comments_count: number; page: number | null };
  comment_page_viewed: CommentRef & { event_id: string; event_name: string | null };
  comment_replies_viewed: { parent_comment_id: string; replies_count: number };
  comment_posted: EventRef & {
    comment_id: string;
    content: string;
    content_length: number;
    is_reply: boolean;
    parent_comment_id: string | null;
    parent_author_id: string | null;
    parent_author_email: string | null;
  };
  comment_post_failed: { event_id: string | null; reason: string; content_length: number };
  comment_blocked: { event_id: string | null; reason: string; content: string };
  comment_flagged_by_ai: CommentRef & { event_id: string; status: string; ai_reason: string | null };
  comment_liked: CommentRef & { event_id: string; likes_after: number | null };
  comment_unliked: CommentRef & { event_id: string; likes_after: number | null };
  comment_like_received: { comment_id: string; comment_excerpt: string; liked_by_user_id: string; liked_by_email: string };
  comment_reply_received: {
    parent_comment_id: string;
    reply_comment_id: string;
    reply_excerpt: string;
    replied_by_user_id: string;
    replied_by_email: string;
  };
  comment_reported: CommentRef & { event_id: string; reason: string; details: string | null };
  comment_report_failed: { comment_id: string; reason: string };
  comment_deleted: CommentRef & {
    event_id: string;
    deleted_by: "author" | "admin" | "superadmin";
    comment_age_hours: number | null;
  };
  comment_delete_failed: { comment_id: string; reason: string };
  user_comment_banned: { banned_by_user_id: string | null; banned_by_email: string | null; reason: string | null };
  user_comment_unbanned: { unbanned_by_user_id: string | null; unbanned_by_email: string | null };

  // 10. Email
  email_queued: { template: string; subject: string | null; to_email: string; email_log_id: string };
  email_sent: { template: string; subject: string | null; resend_id: string | null };
  email_send_failed: { template: string; reason: string; attempt: number; final: boolean };
  email_skipped: { template: string; reason: string; details: string | null };
  email_delivered: EmailWebhookProperties;
  email_delivery_delayed: EmailWebhookProperties;
  email_opened: EmailWebhookProperties;
  email_clicked: EmailWebhookProperties & { link_url: string | null };
  email_bounced: EmailWebhookProperties & { bounce_type: string | null; bounce_reason: string | null };
  email_complained: EmailWebhookProperties;
  unsubscribed: { source: "link"; list: "all" };
  welcome_email_sent: { signup_method: string };

  // 11. Hot games
  hot_games_sent: { event_ids: string[]; games_count: number };

  // 16. Life cycle
  became_inactive: { reason: "dead" | "consecutive_unopened"; list: "all" };
  user_suppressed: { reason: string; list: "all" };
  /** Alerts turned back on for a user, by an admin (the user's own toggle is alerts_toggled). */
  user_unsuppressed: { reason: "admin"; list: "all"; by_user_id: string | null; by_email: string | null };

  // 17. Errors and friction
  api_error: { route: string; method: string; status: number; message: string | null };
  rate_limited: { limiter: string; route: string; limit: number; window_s: number };
  validation_failed: { route: string; method: string; message: string };
  slow_request: { route: string; method: string; duration_ms: number };
}

/** Resend webhook events: one per email, sent under the recipient. */
export interface EmailWebhookProperties {
  resend_id: string | null;
  template: string | null;
  subject: string | null;
  to_email: string;
  campaign_id: string | null;
}

/**
 * Events about the system, not a person: sent under SYSTEM_DISTINCT_ID with no email.
 * person_deleted is how a deleted account is counted once its person and events are
 * erased from PostHog (catalog, "Privacy"); the feed events explain sudden drops for everyone.
 */
export interface SystemEventMap {
  person_deleted: { user_id: string; deleted_by: "user" | "admin"; days_since_signup: number | null };
  /** The odds feed (our sports API) failed for a job: the product shows nothing new for everyone. */
  odds_feed_failed: { job: "hot-game-alerts" | "odds-watchlist"; event_id: string | null; cause: string; status: number | null };
  /** The sports API answered, but listed no hot games. */
  top_events_empty: { job: "hot-game-alerts"; vendor: string | null };
}

export type SystemEventName = keyof SystemEventMap;
export type EventName = keyof EventMap;
export type AdminEventName = keyof AdminEventMap;
export type UserEventName = Exclude<EventName, AdminEventName>;
