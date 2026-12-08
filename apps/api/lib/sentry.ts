import {
  captureConsoleIntegration,
  type Breadcrumb,
  type ErrorEvent,
  type NodeOptions,
} from "@sentry/nextjs";

/** Never sent: credentials, and client IPs (personal data). */
const DENIED_HEADERS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "svix-signature",
  "x-forwarded-for",
  "x-real-ip",
  "forwarded",
  "cf-connecting-ip",
  "true-client-ip",
  "x-client-ip",
]);

/** "[user/me] fallback failed for user_1:" → "user/me". The prefix every log line in this repo starts with. */
const WHERE_PREFIX = /^\[([^\]\s]+)\]/;

/**
 * Sentry settings for apps/api. Replaces laneta-server's SMTP error emails
 * (utils/errorEmail.js) and its PostHog captureException.
 *
 * - Off unless SENTRY_DSN is set, so local dev and tests send nothing.
 * - Errors only: no performance tracing (tracesSampleRate unset).
 * - console.error calls become events (captureConsoleIntegration), so every
 *   route's existing catch-and-log is reported without changing the route.
 * - No PII: request bodies, query strings, cookies, auth headers and client
 *   IPs are dropped; the user is sent by id only; console arguments other than
 *   plain text (error causes, objects) are dropped from events and breadcrumbs.
 */
export function sentryOptions(env: NodeJS.ProcessEnv = process.env): NodeOptions | null {
  const dsn = env.SENTRY_DSN?.trim();
  if (!dsn) return null;
  return {
    dsn,
    environment: env.SENTRY_ENVIRONMENT || env.RAILWAY_ENVIRONMENT_NAME || env.NODE_ENV,
    release: env.SENTRY_RELEASE || env.RAILWAY_GIT_COMMIT_SHA || undefined,
    // No automatic user info, cookies, bodies or query strings (an unsubscribe link carries a token);
    // request headers minus secrets and IPs. scrubEvent below is the second line of defence.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
      urlQueryParams: false,
      httpHeaders: { request: { deny: [...DENIED_HEADERS] }, response: false },
    },
    integrations: [captureConsoleIntegration({ levels: ["error"] })],
    beforeSend: scrubEvent,
    beforeBreadcrumb: scrubBreadcrumb,
  };
}

/** Plain text only: a string, number or boolean console argument. Errors and objects may carry user data. */
function isPlain(value: unknown): boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function eventMessage(event: ErrorEvent): string | undefined {
  if (typeof event.message === "string") return event.message;
  return event.logentry?.message;
}

/**
 * Removes what must never leave the server (bodies, cookies, secrets, IPs,
 * any user field but the id, non-text console arguments), and groups
 * console.error messages by their "[where]" prefix instead of their full text,
 * so a log line with a user id in it is one issue, not one per user.
 */
export function scrubEvent(event: ErrorEvent): ErrorEvent {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;
    delete event.request.env;
    if (event.request.headers) {
      event.request.headers = Object.fromEntries(
        Object.entries(event.request.headers).filter(([name]) => !DENIED_HEADERS.has(name.toLowerCase())),
      );
    }
  }
  if (event.user) event.user = event.user.id === undefined ? {} : { id: event.user.id };

  if (event.extra && "arguments" in event.extra) {
    const args = event.extra.arguments;
    event.extra.arguments = Array.isArray(args) ? args.filter(isPlain) : undefined;
  }

  if (event.breadcrumbs) event.breadcrumbs = event.breadcrumbs.map(scrubBreadcrumb);

  if (event.logger === "console") {
    const where = eventMessage(event)?.match(WHERE_PREFIX)?.[1];
    if (where) {
      event.tags = { where, ...event.tags };
      // Errors already group by stack trace; a message (no Error logged) would group by its full text.
      if (!event.exception?.values?.length) event.fingerprint = ["console", where];
    }
  }
  return event;
}

/**
 * Console breadcrumbs keep only their first argument when it is text (our
 * "[where] …" line); the formatted message would include error causes and
 * objects. HTTP breadcrumbs lose their query strings.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  if (breadcrumb.category === "console") {
    const args = breadcrumb.data?.arguments;
    const first = Array.isArray(args) ? args[0] : undefined;
    const { arguments: _dropped, ...data } = breadcrumb.data ?? {};
    return { ...breadcrumb, message: typeof first === "string" ? first : "[console]", data };
  }
  if (typeof breadcrumb.data?.url === "string") {
    return { ...breadcrumb, data: { ...breadcrumb.data, url: breadcrumb.data.url.split("?")[0] } };
  }
  return breadcrumb;
}
