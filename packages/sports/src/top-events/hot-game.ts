/** A game picked as "hot" (laneta-server's field names). */
export interface HotGame {
  event_name: string;
  event_id: string;
  event_start_time: string;
  league_name?: string;
  sport_code: string;
  rank: number;
  excitement_score: number;
  reason: string;
  recommended_bet?: string;
  bet_reasoning?: string;
  /** Present once enriched; never stored (odds are fetched fresh per request). */
  odds?: GameOdds;
  /** When the scheduler picked it. */
  selected_at?: string;
  _id_refreshed?: boolean;
}

export interface Selection {
  name: string;
  dec_prc: string;
  win_probability: number | null;
  bet_ref: string | null;
  handicap?: string;
  line?: string;
}

export interface MainMarket {
  market_id: string;
  name: string;
  type: string;
  mkt_sort: string;
  mkt_sort_name?: string;
  selections: Selection[];
}

export type GameOdds =
  | { available: true; markets: MainMarket[]; cached: boolean; full_data_available: true }
  | { available: false; error: string; markets: [] };
