import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { blockedFeatureForUrl, FEATURES, featuresForUrl, type FeatureId } from "./features";

const ADMIN_ROUTES = fileURLToPath(new URL("../../../api/app/api/admin/", import.meta.url));
const API_CLIENT = fileURLToPath(new URL("./api.ts", import.meta.url));

const ids = Object.keys(FEATURES) as FeatureId[];
const routeExists = (route: string) => existsSync(`${ADMIN_ROUTES}${route}/route.ts`);

/** Every "/api/admin/..." URL lib/api.ts calls, with `${...}` filled in as "x". */
function apiClientUrls(): string[] {
  const source = readFileSync(API_CLIENT, "utf8");
  const urls = [...source.matchAll(/["`](\/api\/admin\/[^"`?]*)["`]/g)].map((m) => m[1]);
  return [...new Set(urls.map((url) => url.replace(/\$\{[^}]+\}/g, "x")))];
}

describe("admin features", () => {
  it("finds the apps/api admin routes", () => {
    expect(existsSync(ADMIN_ROUTES)).toBe(true);
  });

  it.each(ids.filter((id) => FEATURES[id].enabled))("enabled feature %s has all its routes in apps/api", (id) => {
    expect(FEATURES[id].routes.filter((route) => !routeExists(route))).toEqual([]);
  });

  it.each(ids.filter((id) => !FEATURES[id].enabled))(
    "disabled feature %s gives a reason and still misses a route (turn it on once they all exist)",
    (id) => {
      expect(FEATURES[id].reason).toBeTruthy();
      expect(FEATURES[id].routes.some((route) => !routeExists(route))).toBe(true);
    },
  );

  it("every URL the API client calls belongs to exactly one feature", () => {
    const urls = apiClientUrls();
    expect(urls.length).toBeGreaterThan(50);
    const unmatched = urls.filter((url) => featuresForUrl(url).length !== 1);
    expect(unmatched).toEqual([]);
  });
});

describe("blockedFeatureForUrl", () => {
  it("blocks a disabled feature's routes, with params and a query string", () => {
    expect(blockedFeatureForUrl("/api/admin/campaigns")).toBe("campaigns");
    expect(blockedFeatureForUrl("/api/admin/campaigns/abc/send")).toBe("campaigns");
    expect(blockedFeatureForUrl("/api/admin/support/count")).toBe("support");
    expect(blockedFeatureForUrl("/api/admin/stats/trends?days=30")).toBe("statsTrends");
    expect(blockedFeatureForUrl("http://localhost:4000/api/admin/rewards/claims/c1/reject")).toBe("tremendous");
  });

  it("lets an enabled feature's routes through", () => {
    expect(blockedFeatureForUrl("/api/admin/stats")).toBeNull();
    expect(blockedFeatureForUrl("/api/admin/users/u1/role")).toBeNull();
    expect(blockedFeatureForUrl("/api/admin/email/logs?page=2")).toBeNull();
    expect(blockedFeatureForUrl("/api/admin/comments/ban/u1")).toBeNull();
  });

  it("ignores URLs outside the admin API", () => {
    expect(blockedFeatureForUrl("/api/user/me")).toBeNull();
    expect(blockedFeatureForUrl("")).toBeNull();
  });
});
