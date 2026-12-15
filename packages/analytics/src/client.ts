import { PostHog } from "posthog-node";
import {
  INTERNAL_ACTOR_ID,
  internalContext,
  userContext,
  type AnalyticsSource,
  type AnalyticsTarget,
  type AnalyticsUser,
} from "./context";
import type { AdminEventMap, AdminEventName, EventMap, SystemEventMap, SystemEventName, UserEventName } from "./events";

/** distinct_id of system events (no person behind them). */
export const SYSTEM_DISTINCT_ID = "laneta-system";

/** The part of the posthog-node client we use (lets tests pass a fake). */
export interface PostHogLike {
  capture(message: { distinctId: string; event: string; properties?: Record<string, unknown> }): void;
  identify(message: { distinctId: string; properties?: Record<string, unknown> }): void;
  alias(message: { distinctId: string; alias: string }): void;
  captureException(error: unknown, options?: { distinctId?: string; properties?: Record<string, unknown> }): void;
  shutdown(): Promise<void>;
}

export interface Analytics {
  /** False when no API key is configured: every call below does nothing. */
  readonly enabled: boolean;
  /** Which app sends the events ("api", "worker", "bot"); on every event as `server_app`. */
  readonly source: AnalyticsSource;
  /**
   * Sends `event` about `user`, under their id, with the common properties
   * (user_id, user_email, user_full_name, role, plan, …) added. The only way to send
   * a user event, so none can go out without naming its person.
   */
  trackUser<E extends UserEventName>(user: AnalyticsUser, event: E, properties: EventMap[E]): void;
  /**
   * Sends an admin action, under the admin's id (or "internal-api-key" for API key
   * calls), with the admin's common properties plus target_user_id / target_user_email.
   */
  trackAdmin<E extends AdminEventName>(
    admin: AnalyticsUser | null,
    target: AnalyticsTarget | null,
    event: E,
    properties: AdminEventMap[E],
  ): void;
  /** Sends a system event (no person, no email) under SYSTEM_DISTINCT_ID. */
  trackSystem<E extends SystemEventName>(event: E, properties: SystemEventMap[E]): void;
  /** Sets person properties. `set` can change later; `setOnce` is kept from the first call. */
  identify(distinctId: string, set: Record<string, unknown>, setOnce?: Record<string, unknown>): void;
  /** Merges an anonymous (landing page) distinct id into `distinctId`. */
  alias(distinctId: string, anonymousId: string): void;
  captureException(error: unknown, distinctId?: string, properties?: Record<string, unknown>): void;
  /** Sends what is still queued, then stops. Call once at shutdown. */
  shutdown(): Promise<void>;
}

/**
 * Wraps a PostHog client. Analytics must never break a request: every method is
 * synchronous from the caller's side and swallows (logs) any error.
 */
export function createAnalytics(client: PostHogLike | null, source: AnalyticsSource = "api"): Analytics {
  const safe = (what: string, fn: (c: PostHogLike) => void) => {
    if (!client) return;
    try {
      fn(client);
    } catch (error) {
      console.warn(`[analytics] ${what} failed:`, (error as Error).message);
    }
  };
  return {
    enabled: client !== null,
    source,
    trackUser: (user, event, properties) =>
      safe(event, (c) =>
        c.capture({ distinctId: user.id, event, properties: { ...userContext(user, source), ...properties } }),
      ),
    trackSystem: (event, properties) =>
      safe(event, (c) =>
        c.capture({ distinctId: SYSTEM_DISTINCT_ID, event, properties: { ...properties, server_app: source, $process_person_profile: false } }),
      ),
    trackAdmin: (admin, target, event, properties) =>
      safe(event, (c) =>
        c.capture({
          distinctId: admin?.id ?? INTERNAL_ACTOR_ID,
          event,
          properties: {
            ...(admin ? userContext(admin, source) : internalContext(source)),
            target_user_id: target?.id ?? null,
            target_user_email: target?.email ?? null,
            ...properties,
          },
        }),
      ),
    identify: (distinctId, set, setOnce) =>
      safe("identify", (c) =>
        c.identify({ distinctId, properties: { $set: set, ...(setOnce && { $set_once: setOnce }) } }),
      ),
    alias: (distinctId, anonymousId) => safe("alias", (c) => c.alias({ distinctId, alias: anonymousId })),
    captureException: (error, distinctId, properties) =>
      safe("captureException", (c) => c.captureException(error, { distinctId, properties })),
    async shutdown() {
      if (!client) return;
      try {
        await client.shutdown();
      } catch (error) {
        console.warn("[analytics] shutdown failed:", (error as Error).message);
      }
    },
  };
}

let shared: Analytics | undefined;
let sharedSource: AnalyticsSource = "api";

/** Sets the `source` of the process-wide client. Call once at startup, before any event (worker: "worker"). */
export function setAnalyticsSource(source: AnalyticsSource): void {
  sharedSource = source;
  shared = undefined;
}

/**
 * The process-wide client, created on first use from POSTHOG_API_KEY and
 * POSTHOG_HOST (the same variables as laneta-server). No key: a no-op client.
 */
export function getAnalytics(): Analytics {
  if (!shared) {
    const apiKey = process.env.POSTHOG_API_KEY?.trim();
    shared = createAnalytics(
      apiKey
        ? new PostHog(apiKey, {
            host: process.env.POSTHOG_HOST?.trim() || "https://eu.i.posthog.com",
            // Send every second (default 10 s): Next.js exits on SIGTERM without waiting for
            // a final flush, so this is what limits the events lost at a deploy.
            flushInterval: 1_000,
            // Exceptions go to Sentry (the `errors` branch), not here, so each is reported once.
            enableExceptionAutocapture: false,
          })
        : null,
      sharedSource,
    );
  }
  return shared;
}

/** Forgets the shared client (tests). */
export function resetAnalytics(): void {
  shared = undefined;
}
