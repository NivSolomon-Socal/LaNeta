import { getEnv } from "../env";

/**
 * Appends the affiliate tracking params (var1 = network, var2 = clickId, area)
 * to a base URL. Pure: no I/O. Same as the client's appendTrackingParams.
 */
export function buildAffiliateUrl(args: {
  base: string;
  clickId?: string | null;
  network?: string | null;
  area?: string | null;
}): string {
  if (!args.base) throw new Error("buildAffiliateUrl: base is required");
  const url = new URL(args.base);
  if (args.network) url.searchParams.set("var1", args.network);
  if (args.clickId) url.searchParams.set("var2", args.clickId);
  if (args.area) url.searchParams.set("area", args.area);
  return url.toString();
}

/**
 * Gets a clickId and network for a user who arrived without a tracked link:
 * ORGANIC_URL answers with a page that redirects to a tracked affiliate URL,
 * whose var1 / var2 are the network and clickId (laneta-server's fetchClickFallback).
 */
export async function fetchClickFallback(): Promise<{ clickId: string; network: string }> {
  const env = getEnv();
  if (!env.ORGANIC_URL) throw new Error("ORGANIC_URL is not set");
  const response = await fetch(env.ORGANIC_URL, {
    signal: AbortSignal.timeout(10_000),
    headers: {
      "User-Agent": `Mozilla/5.0 (compatible; LanetaServer/1.0; +${env.SITE_URL})`,
      Accept: "text/html,*/*",
    },
  });
  if (!response.ok) throw new Error(`Fallback request failed: ${response.status}`);
  const body = await response.text();

  const match = /window\.location\.replace\("([^"]+)"\)/.exec(body);
  if (!match?.[1]) throw new Error("No redirect URL in fallback response");

  const url = new URL(match[1]);
  const network = url.searchParams.get("var1");
  const clickId = url.searchParams.get("var2");
  if (!network || !clickId) throw new Error(`Missing var1/var2 in fallback redirect: ${match[1]}`);
  return { clickId, network };
}
