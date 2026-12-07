import type * as Email from "@laneta/core/email";

/** What the fake Resend received. Tests read and reset it. */
export const outbox = {
  sent: [] as { to: string | string[]; subject: string; idempotencyKey?: string; tags?: { name: string; value: string }[] }[],
  /** When set, every send is refused with this error (Resend down, bad key...). */
  failWith: null as string | null,
  reset() {
    this.sent = [];
    this.failWith = null;
  },
};

const fakeSender: Email.EmailSender = {
  async send(email, options) {
    if (outbox.failWith) return { ok: false, error: outbox.failWith };
    outbox.sent.push({ to: email.to, subject: email.subject, idempotencyKey: options?.idempotencyKey, tags: email.tags });
    return { ok: true, id: `re_test_${outbox.sent.length}` };
  },
};

/**
 * For vi.mock("@laneta/core/email"): the real module, except that signup emails go
 * to the fake sender above instead of Resend.
 *
 *   vi.mock("@laneta/core/email", async (importOriginal) =>
 *     (await import("@/test/email")).withFakeSender(await importOriginal()));
 */
export function withFakeSender(actual: typeof Email): typeof Email {
  return {
    ...actual,
    sendSignupEmails: (user, deps) => actual.sendSignupEmails(user, { ...deps, sender: fakeSender }),
  };
}

/** Env the signup emails need; ADMIN_NOTIFY_EMAILS turns the team notification on. */
export function setEmailEnv(): void {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  process.env.ADMIN_NOTIFY_EMAILS = "team@example.com";
}
