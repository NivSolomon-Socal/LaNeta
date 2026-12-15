// Caliente API Response Types

export interface CalienteApiResponse<T> {
  success: boolean
  data: T
  cache?: {
    cached: boolean
    ttl: number
    ttlMinutes: number
    ttlSeconds: number
  }
}

export interface CalienteSportsResponse {
  xmlns: string
  status: string
  timezone: string
  msg_stamp: string
  version: string
  request: string
  Sport: CalienteSport[]
}

export interface CalienteSport {
  sport_code: string
  name: string
  has_events: 'Y' | 'N'
  disporder: string
}

export interface CalienteEventsResponse {
  Sport: CalienteSportWithEvents
  status?: string
}

export interface CalienteSportWithEvents {
  sport_code: string
  name: string
  disporder: string
  SBClass: CalienteSBClass | CalienteSBClass[]
}

export interface CalienteSBClass {
  sb_class_id: string
  disporder: string
  name: string
  SBType: CalienteSBType | CalienteSBType[]
}

export interface CalienteSBType {
  sb_type_id: string
  name: string
  disporder: string
  Ev: CalienteEvent | CalienteEvent[]
}

export interface CalienteEvent {
  ev_id: string
  name: string
  start_time: string
  status: string
  inplay_allowed: 'Y' | 'N'
  inplay_now: 'Y' | 'N'
  virtual: 'Y' | 'N'
  ev_timezone: string
  mkt_count: string
  disporder: string
  EvDetail?: {
    bg_match_id?: string
    br_match_id?: string
    statscore_id?: string
  }
  Teams?: {
    Team: CalienteTeam | CalienteTeam[]
  }
  Mkt?: CalienteMarket | CalienteMarket[]
}

export interface CalienteTeam {
  team_id: string
  team_order: '0' | '1'
  name: string
  short_name: string
}

export interface CalienteMarket {
  mkt_id: string
  name: string
  status: string
  mkt_sort: string
  mkt_sort_name: string
  disporder: string
  handicap?: string
  inplay_avail: 'Y' | 'N'
  lp_avail: 'Y' | 'N'
  Seln?: CalienteSelection | CalienteSelection[]
}

export interface CalienteSelection {
  seln_id: string
  name: string
  status: string
  disporder: string
  seln_sort?: string
  team_id?: string
  Price?: CalientePrice
}

export interface CalientePrice {
  prc_type: string
  dec_prc: string
  frac_prc: string
  us_prc: string
  bet_ref: string
  last_change: string
}

export interface CalienteMarketTypesResponse {
  xmlns: string
  status: string
  timezone: string
  msg_stamp: string
  version: string
  request: string
  MktSort: CalienteMarketSort[]
}

export interface CalienteMarketSort {
  mkt_sort: string
  mkt_sort_name: string
  ev_sort: string
}

// Sport code mapping
export type CalienteSportCode =
  | 'FOOT'  // Fútbol
  | 'AMFO'  // Fútbol Americano
  | 'BASK'  // Baloncesto
  | 'TENN'  // Tenis
  | 'BOXI'  // Boxeo
  | 'BASE'  // Béisbol

