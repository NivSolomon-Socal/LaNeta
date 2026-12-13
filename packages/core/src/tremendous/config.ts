import { TremendousError } from "./errors";

// Tremendous settings, read from the environment on each call so tests (and a
// restart with new env) see the current values.

const SANDBOX_URL = "https://testflight.tremendous.com/api/v2";

export interface TremendousConfig {
  apiKey: string;
  baseUrl: string;
  fundingSourceId: string;
  campaignId: string;
  deliveryMethod: string;
  /** Balance below this (in cents) is reported as low. */
  lowBalanceCents: number;
  /** Largest reward, in whole MXN. */
  maxAmount: number;
}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function positiveInt(name: string, fallback: number): number {
  const parsed = Number.parseInt(env(name) ?? "", 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Admin actions and the stuck-order sweep only run when this is exactly
 * "true" ("TRUE", "1" and "yes" don't count), as in laneta-server.
 */
export function isTremendousEnabled(): boolean {
  return process.env.TREMENDOUS_ENABLED === "true";
}

/**
 * The settings needed to call Tremendous. Throws a 500 naming what is missing.
 * laneta-server defaulted the base URL to the sandbox even in production, so
 * a forgotten variable sent real payouts to the sandbox; here production must
 * set TREMENDOUS_BASE_URL.
 */
export function getTremendousConfig(): TremendousConfig {
  const apiKey = env("TREMENDOUS_API_KEY");
  const fundingSourceId = env("TREMENDOUS_FUNDING_SOURCE_ID");
  const campaignId = env("TREMENDOUS_CAMPAIGN_ID");
  const baseUrl = env("TREMENDOUS_BASE_URL") ?? (process.env.NODE_ENV === "production" ? undefined : SANDBOX_URL);

  const missing: string[] = [];
  if (!apiKey) missing.push("TREMENDOUS_API_KEY");
  if (!fundingSourceId) missing.push("TREMENDOUS_FUNDING_SOURCE_ID");
  if (!campaignId) missing.push("TREMENDOUS_CAMPAIGN_ID");
  if (!baseUrl) missing.push("TREMENDOUS_BASE_URL");
  if (missing.length > 0) {
    throw new TremendousError(`Tremendous is not configured: missing ${missing.join(", ")}`, 500);
  }

  return {
    apiKey: apiKey!,
    baseUrl: baseUrl!.replace(/\/+$/, ""),
    fundingSourceId: fundingSourceId!,
    campaignId: campaignId!,
    deliveryMethod: env("TREMENDOUS_DELIVERY_METHOD") ?? "EMAIL",
    lowBalanceCents: positiveInt("TREMENDOUS_LOW_BALANCE_CENTS", 100_000),
    maxAmount: positiveInt("TREMENDOUS_MAX_AMOUNT", 10_000),
  };
}

/** The webhook signing secret. Required: laneta-server's route answered 500 without it, and so does this. */
export function getWebhookSecret(): string {
  const secret = env("TREMENDOUS_WEBHOOK_SECRET");
  if (!secret) throw new TremendousError("Tremendous webhook secret is not configured", 500);
  return secret;
}
