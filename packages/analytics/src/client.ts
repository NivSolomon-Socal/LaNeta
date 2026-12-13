import { PostHog } from "posthog-node";
import type { EventMap, EventName } from "./events";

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
  track<E extends EventName>(distinctId: string, event: E, properties: EventMap[E]): void;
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
export function createAnalytics(client: PostHogLike | null): Analytics {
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
    track: (distinctId, event, properties) => safe(event, (c) => c.capture({ distinctId, event, properties })),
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
    );
  }
  return shared;
}

/** Forgets the shared client (tests). */
export function resetAnalytics(): void {
  shared = undefined;
}
