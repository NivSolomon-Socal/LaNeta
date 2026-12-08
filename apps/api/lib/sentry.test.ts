import type { ErrorEvent } from "@sentry/nextjs";
import { describe, expect, it } from "vitest";
import { scrubBreadcrumb, scrubEvent, sentryOptions } from "./sentry";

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
    expect(options!.beforeBreadcrumb).toBe(scrubBreadcrumb);
    expect(options!.dataCollection?.httpHeaders).toMatchObject({
      request: { deny: expect.arrayContaining(["authorization", "x-forwarded-for", "x-real-ip"]) },
    });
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
        headers: {
          Authorization: "Bearer t",
          cookie: "a=b",
          "x-api-key": "k",
          "svix-signature": "s",
          "X-Forwarded-For": "1.2.3.4",
          "x-real-ip": "1.2.3.4",
          "cf-connecting-ip": "1.2.3.4",
          "user-agent": "ua",
        },
        env: { REMOTE_ADDR: "1.2.3.4" },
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

  it("keeps only plain-text console arguments", () => {
    const out = scrubEvent({
      type: undefined,
      logger: "console",
      exception: { values: [{ type: "Error", value: "boom" }] },
      extra: { arguments: ["[user/me] failed for user u1:", { cause: { firstName: "Ana" } }, new Error("x"), 3] },
    } as unknown as ErrorEvent);

    expect(out.extra).toEqual({ arguments: ["[user/me] failed for user u1:", 3] });
  });

  it("groups a console message by its [where] prefix, not its text", () => {
    const a = scrubEvent({ type: undefined, logger: "console", message: "[email] notification for user u1 failed: 500" } as ErrorEvent);
    const b = scrubEvent({ type: undefined, logger: "console", message: "[email] notification for user u2 failed: 500" } as ErrorEvent);

    expect(a.fingerprint).toEqual(["console", "email"]);
    expect(b.fingerprint).toEqual(a.fingerprint);
    expect(a.tags).toEqual({ where: "email" });
  });

  it("leaves grouping of logged errors to their stack trace, and keeps an existing where tag", () => {
    const out = scrubEvent({
      type: undefined,
      logger: "console",
      message: "[user/me] failed",
      exception: { values: [{ type: "Error", value: "boom" }] },
      tags: { where: "user/me/fallback" },
    } as unknown as ErrorEvent);

    expect(out.fingerprint).toBeUndefined();
    expect(out.tags).toEqual({ where: "user/me/fallback" });
  });

  it("scrubs breadcrumbs attached to the event", () => {
    const out = scrubEvent({
      type: undefined,
      breadcrumbs: [{ category: "console", message: "[user/me] x Error: name Ana rejected", data: { arguments: ["[user/me] x", { name: "Ana" }] } }],
    } as unknown as ErrorEvent);

    expect(out.breadcrumbs).toEqual([{ category: "console", message: "[user/me] x", data: {} }]);
  });
});

describe("scrubBreadcrumb", () => {
  it("keeps only a console breadcrumb's first text argument", () => {
    expect(
      scrubBreadcrumb({ category: "console", level: "warning", message: "[a] b {\"email\":\"p@x.com\"}", data: { arguments: ["[a] b", { email: "p@x.com" }], logger: "console" } }),
    ).toEqual({ category: "console", level: "warning", message: "[a] b", data: { logger: "console" } });
    expect(scrubBreadcrumb({ category: "console", message: "Error: p@x.com", data: { arguments: [new Error("p@x.com")] } })).toEqual({
      category: "console",
      message: "[console]",
      data: {},
    });
  });

  it("drops query strings from HTTP breadcrumbs", () => {
    expect(
      scrubBreadcrumb({ category: "http", data: { url: "https://api.clerk.com/v1/users?email_address=p@x.com", method: "GET" } }),
    ).toEqual({ category: "http", data: { url: "https://api.clerk.com/v1/users", method: "GET" } });
  });

  it("leaves other breadcrumbs alone", () => {
    const crumb = { category: "navigation", message: "x" };
    expect(scrubBreadcrumb(crumb)).toBe(crumb);
  });
});
