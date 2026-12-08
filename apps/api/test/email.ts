import type * as Email from "@laneta/core/email";

/** What the fake Resend received. Tests read and reset it. */
export const outbox = {
  sent: [] as { to: string | string[]; subject: string; idempotencyKey?: string; tags?: { name: string; value: string }[] }[],
  /** When set, every send is refused with this error (a non-retryable one, like a bad key). */
  failWith: null as string | null,
  /** When true, every send hangs until its per-attempt timeout aborts it (Resend not answering). */
  hang: false,
  /** The waitMs the route asked sendSignupEmails for, last call. */
  waitMs: undefined as number | undefined,
  reset() {
    this.sent = [];
    this.failWith = null;
    this.hang = false;
    this.waitMs = undefined;
  },
};

const fakeSender: Email.EmailSender = {
  async send(email, options) {
    if (outbox.hang) {
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener("abort", () => reject(options.signal!.reason));
      });
    }
    if (outbox.failWith) return { ok: false, error: outbox.failWith };
    outbox.sent.push({ to: email.to, subject: email.subject, idempotencyKey: options?.idempotencyKey, tags: email.tags });
    return { ok: true, id: `re_test_${outbox.sent.length}` };
  },
};

/** Short limits so retries and timeouts run in milliseconds: 3 attempts of 100ms, no backoff. */
export const TEST_RETRY: Email.RetryOptions = { attempts: 3, attemptTimeoutMs: 100, backoffMs: [0] };
/** Replaces the route's SIGNUP_EMAIL_WAIT_MS (recorded in outbox.waitMs) so a hanging send is cut off fast. */
export const TEST_WAIT_MS = 50;

/**
 * For vi.mock("@laneta/core/email"): the real module, except that signup emails go
 * to the fake sender above instead of Resend, with TEST_RETRY and TEST_WAIT_MS.
 *
 *   vi.mock("@laneta/core/email", async (importOriginal) =>
 *     (await import("@/test/email")).withFakeSender(await importOriginal()));
 */
export function withFakeSender(actual: typeof Email): typeof Email {
  return {
    ...actual,
    sendSignupEmails: (user, deps, options) => {
      outbox.waitMs = options?.waitMs;
      return actual.sendSignupEmails(
        user,
        { ...deps, sender: fakeSender, retry: TEST_RETRY },
        options?.waitMs === undefined ? options : { waitMs: TEST_WAIT_MS },
      );
    },
  };
}

/** Env the signup emails need; ADMIN_NOTIFY_EMAILS turns the team notification on. */
export function setEmailEnv(): void {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  process.env.ADMIN_NOTIFY_EMAILS = "team@example.com";
}
