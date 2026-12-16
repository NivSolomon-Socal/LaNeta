import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailSender, OutgoingEmail, SendOptions } from "../email/sender";
import { deliverabilityAlertBody, deliverabilityAlertSubject, sendDeliverabilityAlert } from "./deliverability-alert";

const rates = { sent: 10_000, bounced: 340, complained: 1, bounceRate: 0.034, complaintRate: 0.0001 };
const input = { rates, alerts: ["Bounce rate 3.40% exceeds 3% threshold"] };
const now = new Date("2026-12-14T15:00:00Z");

function fakeSender(result: Awaited<ReturnType<EmailSender["send"]>> = { ok: true, id: "re_1" }) {
  const sent: { email: OutgoingEmail; options?: SendOptions }[] = [];
  const sender: EmailSender = { send: vi.fn(async (email, options) => (sent.push({ email, options }), result)) };
  return { sender, sent };
}

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("sendDeliverabilityAlert", () => {
  it("emails every ALERT_EMAILS address once, with the rates", async () => {
    vi.stubEnv("ALERT_EMAILS", " ops@example.com, dev@example.com ,");
    vi.stubEnv("EMAIL_FROM", "LA NETA <n@example.com>");
    const { sender, sent } = fakeSender();
    expect(await sendDeliverabilityAlert(input, { sender, now })).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.email).toMatchObject({
      from: "LA NETA <n@example.com>",
      to: ["ops@example.com", "dev@example.com"],
      subject: "Email deliverability alert: bounce 3.40% / complaint 0.010%",
      tags: [{ name: "category", value: "ops_alert" }],
    });
    expect(sent[0]!.email.html).toContain("Bounce rate 3.40% exceeds 3% threshold");
    expect(sent[0]!.email.html).toContain("Sent: 10000");
    expect(sent[0]!.options?.idempotencyKey).toBe("deliverability_alert:2026-12-14");
  });

  it("sends nothing and warns when ALERT_EMAILS is empty", async () => {
    vi.stubEnv("ALERT_EMAILS", "");
    const { sender } = fakeSender();
    expect(await sendDeliverabilityAlert(input, { sender, now })).toBe(false);
    expect(sender.send).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("ALERT_EMAILS is empty"));
  });

  it("returns false and logs, never throws, when Resend refuses or the sender throws", async () => {
    vi.stubEnv("ALERT_EMAILS", "ops@example.com");
    expect(await sendDeliverabilityAlert(input, { sender: fakeSender({ ok: false, error: "domain not verified" }).sender, now })).toBe(false);
    const throwing: EmailSender = { send: async () => { throw new Error("boom"); } };
    expect(await sendDeliverabilityAlert(input, { sender: throwing, now })).toBe(false);
    expect(console.error).toHaveBeenCalledTimes(2);
  });
});

describe("the alert's content", () => {
  it("subject and body carry the rates and thresholds, HTML-escaped", () => {
    expect(deliverabilityAlertSubject(rates)).toBe("Email deliverability alert: bounce 3.40% / complaint 0.010%");
    const { text, html } = deliverabilityAlertBody({ rates, alerts: ["<b>x</b>"] }, now);
    expect(text).toContain("Bounced: 340 (3.40%, threshold 3%)");
    expect(text).toContain("Complained: 1 (0.010%, threshold 0.05%)");
    expect(text).toContain("2026-12-14T15:00:00.000Z");
    expect(html).toContain("&lt;b&gt;x&lt;/b&gt;");
    expect(html).not.toContain("<b>x</b>");
  });
});
