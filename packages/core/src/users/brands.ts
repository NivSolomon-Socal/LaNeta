// Betting brand ids accepted in onboarding (same list as laneta-server/utils/brandConstants.js).
// Keep in lockstep with the client's brand picker.
export const VALID_BETTING_BRANDS = [
  "caliente",
  "winner",
  "bet365",
  "betway",
  "codere",
  "pinnacle",
  "strendus",
  "ganabet",
  "betcris",
  "playdoit",
  "betano",
  "other",
] as const;

export type BettingBrand = (typeof VALID_BETTING_BRANDS)[number];
