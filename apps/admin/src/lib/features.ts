/**
 * Which admin features can be used on this branch.
 *
 * Every page and button from laneta-admin-main is here. A feature whose API
 * isn't in apps/api yet is `enabled: false`: admins still see it, but its links
 * and buttons are disabled with `reason` as the tooltip, and no request to its
 * routes leaves the browser (see `blockedFeatureForUrl`, used by lib/api.ts).
 *
 * `routes` are the apps/api admin routes the feature calls, written as their
 * folders under apps/api/app/api/admin (`[id]` for a dynamic segment).
 * features.test.ts checks them against apps/api: an enabled feature must have all
 * of its routes, and a disabled one whose routes have all landed fails the test,
 * as a reminder to turn it on (and to adapt its page to the new API).
 */

export type FeatureId =
  | "dashboardStats"
  | "statsTrends"
  | "users"
  | "segments"
  | "emailLogs"
  | "emailSends"
  | "emailTemplates"
  | "hotGames"
  | "watchlist"
  | "system"
  | "notifications"
  | "auditLog"
  | "search"
  | "comments"
  | "campaigns"
  | "rewards"
  | "tremendous"
  | "reports"
  | "support";

export interface Feature {
  enabled: boolean;
  /** Why it's off, shown to admins. Required when `enabled` is false. */
  reason?: string;
  routes: string[];
}

export const FEATURES: Record<FeatureId, Feature> = {
  dashboardStats: { enabled: true, routes: ["stats"] },
  statsTrends: {
    enabled: false,
    reason: "Not available: daily stats were removed from the new La Neta",
    routes: ["stats/trends"],
  },
  users: {
    enabled: true,
    routes: ["users", "users/[id]", "users/[id]/role", "users/[id]/preferences", "users/[id]/ban"],
  },
  segments: { enabled: true, routes: ["segments", "segments/[id]"] },
  emailLogs: { enabled: true, routes: ["email/stats", "email/logs", "email/suppress"] },
  emailSends: {
    enabled: false,
    reason: "Not available: promotion, broadcast and re-engagement emails have no API in the new La Neta",
    routes: ["email/promotion", "email/broadcast", "email/re-engagement"],
  },
  emailTemplates: {
    enabled: true,
    routes: ["email-templates", "email-templates/[type]", "email-templates/[type]/reset"],
  },
  hotGames: { enabled: true, routes: ["hot-games", "hot-games/trigger"] },
  watchlist: { enabled: true, routes: ["watchlist/stats", "watchlist/items"] },
  system: { enabled: true, routes: ["system/health"] },
  notifications: {
    enabled: true,
    routes: ["notifications/online-users", "notifications/broadcast"],
  },
  auditLog: { enabled: true, routes: ["audit-log"] },
  search: { enabled: true, routes: ["search"] },
  comments: {
    enabled: true,
    routes: [
      "comments/stats",
      "comments/flagged",
      "comments/all",
      "comments/reports",
      "comments/[id]/status",
      "comments/ban",
      "comments/ban/[userId]",
      "banned-words",
      "banned-words/[id]",
    ],
  },
  campaigns: {
    enabled: false,
    reason: "Not available yet: needs the campaigns API (PR #71)",
    routes: [
      "campaigns",
      "campaigns/[id]",
      "campaigns/[id]/preview",
      "campaigns/[id]/test",
      "campaigns/[id]/send",
      "campaigns/[id]/cancel",
      "campaigns/[id]/recipients",
      "campaigns/[id]/stats",
      "campaigns/audience/preview",
    ],
  },
  rewards: {
    enabled: false,
    reason: "Not available yet: needs the rewards API (PR #64)",
    routes: [
      "rewards/tasks",
      "rewards/tasks/[id]",
      "rewards/stations",
      "rewards/stations/[id]",
      "rewards/claims",
      "rewards/social-claims",
      "rewards/social-claims/[id]",
      "rewards/bonus",
      "rewards/stats",
      "rewards/users",
    ],
  },
  tremendous: {
    enabled: false,
    reason: "Not available yet: needs the Tremendous payouts API (PR #63)",
    routes: [
      "rewards/claims/[id]/approve-claim",
      "rewards/claims/[id]/approve-send",
      "rewards/claims/[id]/reject",
      "rewards/claims/[id]/order",
      "rewards/tremendous/balance",
    ],
  },
  reports: {
    enabled: false,
    reason: "Not available: reports were removed from the new La Neta",
    routes: [
      "reports",
      "reports/[id]",
      "reports/generate",
      "reports/custom",
      "reports/custom/schema",
      "reports/custom/nl",
      "reports/custom/export",
      "reports/custom/saved",
      "reports/custom/saved/[id]",
      "reports/custom/saved/[id]/run",
    ],
  },
  support: {
    enabled: false,
    reason: "Not available: support tickets were removed from the new La Neta -> soon will replace with Chatbase",
    routes: [
      "support/tickets",
      "support/tickets/[id]",
      "support/tickets/[id]/reply",
      "support/tickets/[id]/status",
      "support/count",
    ],
  },
};

export function isFeatureEnabled(id: FeatureId): boolean {
  return FEATURES[id].enabled;
}

export function featureReason(id: FeatureId): string {
  return FEATURES[id].reason ?? "Not available";
}

const ADMIN_PREFIX = "/api/admin/";

function routeMatches(route: string, path: string): boolean {
  const want = route.split("/");
  const got = path.split("/");
  return want.length === got.length && want.every((seg, i) => /^\[.+\]$/.test(seg) || seg === got[i]);
}

/** The features whose routes match this request URL (path, or full URL; query ignored). */
export function featuresForUrl(url: string): FeatureId[] {
  let path = url.split(/[?#]/)[0];
  const at = path.indexOf(ADMIN_PREFIX);
  if (at === -1) return [];
  path = path.slice(at + ADMIN_PREFIX.length).replace(/\/+$/, "");
  return (Object.keys(FEATURES) as FeatureId[]).filter((id) =>
    FEATURES[id].routes.some((route) => routeMatches(route, path)),
  );
}

/** The disabled feature a request URL belongs to, or null when the request may go out. */
export function blockedFeatureForUrl(url: string): FeatureId | null {
  return featuresForUrl(url).find((id) => !FEATURES[id].enabled) ?? null;
}

export class FeatureDisabledError extends Error {
  constructor(public readonly feature: FeatureId) {
    super(featureReason(feature));
    this.name = "FeatureDisabledError";
  }
}
