import { PostHog } from "posthog-node";

let client: PostHog | null | undefined;

function getClient(): PostHog | null {
  if (client === undefined) {
    const key = process.env.POSTHOG_API_KEY;
    client = key && process.env.NODE_ENV !== "test" ? new PostHog(key, { host: process.env.POSTHOG_HOST }) : null;
  }
  return client;
}

/** Sends an event to PostHog. Does nothing without POSTHOG_API_KEY (local runs, tests). */
export function capture(event: { distinctId: string; event: string; properties?: Record<string, unknown> }): void {
  getClient()?.capture(event);
}

export async function shutdownPosthog(): Promise<void> {
  await getClient()?.shutdown();
}
