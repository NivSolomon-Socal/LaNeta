import type { ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { scrubEvent, sentryOptions } from "./sentry";

describe("sentryOptions", () => {
  it("is off without SENTRY_DSN", () => {
    expect(sentryOptions({ NODE_ENV: "production" })).toBeNull();
    expect(sentryOptions({ SENTRY_DSN: "  " } as unknown as NodeJS.ProcessEnv)).toBeNull();
  });

  it("reports errors only, without PII, through the console integration", () => {
    const options = sentryOptions({ SENTRY_DSN: "https://k@o1.ingest.sentry.io/1", NODE_ENV: "production" });

    expect(options).not.toBeNull();
    expect(options!.dataCollection).toMatchObject({ userInfo: false, cookies: false, httpBodies: [], urlQueryParams: false });
    expect(options!.tracesSampleRate).toBeUndefined();
    expect(options!.integrations).toEqual(expect.arrayContaining([expect.objectContaining({ name: "CaptureConsole" })]));
    expect(options!.beforeSend).toBe(scrubEvent);
  });

  it("takes environment and release from Sentry vars, then Railway's", () => {
    const dsn = "https://k@o1.ingest.sentry.io/1";
    expect(
      sentryOptions({ SENTRY_DSN: dsn, NODE_ENV: "production", RAILWAY_ENVIRONMENT_NAME: "staging", RAILWAY_GIT_COMMIT_SHA: "abc" }),
    ).toMatchObject({ environment: "staging", release: "abc" });
    expect(
      sentryOptions({ SENTRY_DSN: dsn, SENTRY_ENVIRONMENT: "prod", SENTRY_RELEASE: "v1", RAILWAY_ENVIRONMENT_NAME: "staging" } as unknown as NodeJS.ProcessEnv),
    ).toMatchObject({ environment: "prod", release: "v1" });
  });
});

describe("scrubEvent", () => {
  it("drops body, cookies and secret headers, and keeps only the user id", () => {
    const event = {
      type: undefined,
      request: {
        url: "https://api.laneta.ai/api/user/me",
        data: '{"phoneNumber":"+52..."}',
        query_string: "uid=u1&token=secret",
        cookies: { __session: "x" },
        headers: { Authorization: "Bearer t", cookie: "a=b", "x-api-key": "k", "svix-signature": "s", "user-agent": "ua" },
      },
      user: { id: "u1", email: "player@example.com", ip_address: "1.2.3.4" },
    } as unknown as ErrorEvent;

    const out = scrubEvent(event);

    expect(out.request).toEqual({ url: "https://api.laneta.ai/api/user/me", headers: { "user-agent": "ua" } });
    expect(out.user).toEqual({ id: "u1" });
  });

  it("drops a user that has no id", () => {
    const out = scrubEvent({ type: undefined, user: { email: "player@example.com" } } as unknown as ErrorEvent);
    expect(out.user).toEqual({});
  });
});
