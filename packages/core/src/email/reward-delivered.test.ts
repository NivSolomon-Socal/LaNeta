import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanupUsers, db, newUser } from "../tremendous/test-utils";
import type { RetryOptions } from "./retry";
import type { EmailSender, OutgoingEmail, SendResult } from "./sender";
import { REWARD_DELIVERED_SUBJECT, sendRewardDeliveredEmail } from "./reward-delivered";
import { rewardDeliveredContent } from "./reward-delivered";
import { buildUnsubscribeUrl } from "./unsubscribe";

afterEach(async () => {
  vi.restoreAllMocks();
  await cleanupUsers();
});
afterAll(() => db.$disconnect());
beforeEach(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});

function fakeSender(next: (attempt: number) => SendResult | Promise<SendResult> = () => ({ ok: true, id: `re_${randomUUID()}` })) {
  const calls: { email: OutgoingEmail; idempotencyKey?: string }[] = [];
  const sender: EmailSender = {
    async send(email, options) {
      calls.push({ email, idempotencyKey: options?.idempotencyKey });
      return next(calls.length);
    },
  };
  return { sender, calls };
}
const retry: RetryOptions = { backoffMs: [0], attemptTimeoutMs: 200 };
const reward = (orderId = randomUUID()) => ({ orderId, stationName: "Estación 100", prizeName: "Tarjeta 100", amount: 1500, currency: "MXN", recipientEmail: "pay@example.com" });

describe("sendRewardDeliveredEmail", () => {
  it("sends the email once per order, logs it, and marks it sent", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender();
    const orderId = randomUUID();

    const ok = await sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: "Lu" }, reward(orderId), { db, sender, retry });

    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    const { email, idempotencyKey } = calls[0]!;
    expect(idempotencyKey).toBe(`reward_delivered:${orderId}`);
    expect(email.to).toBe(user.email);
    expect(email.subject).toBe(REWARD_DELIVERED_SUBJECT);
    expect(email.subject).not.toContain("&aacute;");
    expect(email.headers).toMatchObject({ "List-Unsubscribe": `<${buildUnsubscribeUrl(user.id)}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(email.tags).toContainEqual({ name: "category", value: "reward_delivered" });
    expect(email.html).toContain("¡Felicidades, Lu!");
    expect(email.html).toContain("1,500 MXN");
    expect(email.html).toContain("pay@example.com");

    const log = await db.emailLog.findFirstOrThrow({ where: { userId: user.id } });
    expect(log).toMatchObject({ status: "sent", recipient: user.email, subject: REWARD_DELIVERED_SUBJECT });
    expect(log.resendMessageId).toMatch(/^re_/);
    expect(log.contentJson).toMatchObject({ type: "reward_delivered", stationName: "Estación 100", amount: 1500, currency: "MXN" });
    expect(email.tags).toContainEqual({ name: "email_log_id", value: log.id });
  });

  it("uses an active subject override from the admin template", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender();
    const spy = vi.spyOn(db.emailTemplate, "findUnique").mockResolvedValue({ subject: "Tu premio", isActive: true } as never);
    await sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: null }, reward(), { db, sender, retry });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({ where: { type: "promotion" } }));
    expect(calls[0]!.email.subject).toBe("Tu premio");
  });

  it("retries a failure a retry can fix and still sends once", async () => {
    const user = await newUser();
    const { sender, calls } = fakeSender((n) => (n < 3 ? { ok: false, error: "503", retryable: true } : { ok: true, id: "re_ok" }));
    const ok = await sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: null }, reward(), { db, sender, retry });
    expect(ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((c) => c.idempotencyKey)).size).toBe(1);
    expect(await db.emailLog.count({ where: { userId: user.id } })).toBe(1);
  });

  it("a refused email returns false, is logged as failed, and doesn't throw", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newUser();
    const { sender } = fakeSender(() => ({ ok: false, error: "invalid key" }));
    const ok = await sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: null }, reward(), { db, sender, retry });
    expect(ok).toBe(false);
    expect(await db.emailLog.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({ status: "failed", errorMessage: "invalid key" });
  });

  it("never throws, even when the sender does or the secret is missing", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const user = await newUser();
    const { sender } = fakeSender(() => {
      throw new Error("boom");
    });
    await expect(sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: null }, reward(), { db, sender, retry })).resolves.toBe(false);
    delete process.env.UNSUBSCRIBE_SECRET;
    await expect(sendRewardDeliveredEmail({ id: user.id, email: user.email, firstName: null }, reward(), { db, sender })).resolves.toBe(false);
  });

  it("does nothing for a user without an email", async () => {
    const { sender, calls } = fakeSender();
    expect(await sendRewardDeliveredEmail({ id: "x", email: "", firstName: null }, reward(), { db, sender })).toBe(false);
    expect(calls).toHaveLength(0);
  });
});

describe("rewardDeliveredContent", () => {
  it("falls back to the prize name and a plain greeting, and escapes every value", () => {
    const html = rewardDeliveredContent({ firstName: null, stationName: "<b>x</b>", prizeName: "Tarjeta <i>", amount: null, currency: null, recipientEmail: "a&b@example.com", ctaUrl: "https://app.laneta.ai/profile" });
    expect(html).toContain("¡Tu recompensa está en camino!");
    expect(html).toContain("Tarjeta &lt;i&gt;");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).toContain("a&amp;b@example.com");
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain('href="https://app.laneta.ai/profile"');
  });

  it("without a prize name or amount it says 'Tu recompensa', and the station is optional", () => {
    const html = rewardDeliveredContent({ ctaUrl: "https://x/y" });
    expect(html).toContain("Tu recompensa</strong>");
    expect(html).not.toContain("de la estación");
  });
});
