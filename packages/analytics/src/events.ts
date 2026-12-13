/**
 * Every server-side PostHog event and its properties, named exactly as in
 * laneta-server so existing dashboards and funnels keep working.
 *
 * Deliberate differences from laneta-server (personal data):
 * - No `email` on events (it stays on the person profile, set by identify).
 * - user_profile_updated sends the names of the changed fields, plus the values
 *   of the non-personal ones, not first name, last name, phone or accounts.
 */
export interface EventMap {
  user_signed_up: { signup_method: string };
  user_deleted: Record<string, never>;
  user_logged_in: { subscription: string };
  user_profile_updated: {
    changed_fields: string[];
    time_zone?: string;
    language?: string;
    amount_to_bet?: number;
    time_to_spend_minutes?: number;
    alerts_enabled?: boolean;
  };
  onboarding_completed: {
    amount_to_bet: number;
    time_to_spend_minutes: number;
    alerts_enabled: boolean;
    existing_accounts: string[];
  };
  alerts_toggled: { alerts_enabled: boolean };
  affiliate_tracking_saved: { click_id: string | null; network: string | null; area: string | null };

  watchlist_item_added: {
    event_id: string;
    event_name: string;
    sport_code: string;
    selection_name: string;
    current_odds: number;
    target_odds: number | null;
  };
  watchlist_item_removed: { event_id: string; selection_name: string };
  watchlist_target_odds_updated: { event_id: string; selection_name: string; target_odds: number | null };

  comment_posted: { event_id: string; event_name: string; is_reply: boolean; content_length: number };
  comment_deleted: { comment_id: string; event_id: string; deleted_by_admin: boolean };
  comment_liked: { comment_id: string; liked: boolean };
  comment_reported: { comment_id: string; reason: string };

  reward_points_earned: { task_type: string; points: number; total_points: number; stations_unlocked: number };
}

export type EventName = keyof EventMap;
