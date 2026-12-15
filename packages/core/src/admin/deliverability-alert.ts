import { getEmailConfig } from "../email/config";
import { esc } from "../email/html";
import { sendOnce } from "../email/retry";
import { resendSender, type EmailSender } from "../email/sender";
import { BOUNCE_RATE_THRESHOLD, COMPLAINT_RATE_THRESHOLD, type DeliverabilityRates } from "./engagement";

// laneta-server emailed this alert over Gmail SMTP (utils/errorEmail.js) to
// ERROR_RECIPIENTS. Here it goes through Resend (no SMTP in the new code) to
// ALERT_EMAILS. Only the rates: no stack, request data or cookies.

export interface DeliverabilityAlertInput {
  rates: DeliverabilityRates;
  /** The thresholds crossed, e.g. "Bounce rate 3.40% exceeds 3% threshold". */
  alerts: string[];
}

export interface DeliverabilityAlertDeps {
  /** Default: Resend (needs RESEND_API_KEY). */
  sender?: EmailSender;
  timeoutMs?: number;
  now?: Date;
}

const pct = (rate: number, digits: number) => `${(rate * 100).toFixed(digits)}%`;

export function deliverabilityAlertSubject({ bounceRate, complaintRate }: DeliverabilityRates): string {
  return `Email deliverability alert: bounce ${pct(bounceRate, 2)} / complaint ${pct(complaintRate, 3)}`;
}

/** Plain text and HTML of the alert. */
export function deliverabilityAlertBody(input: DeliverabilityAlertInput, now = new Date()) {
  const { rates, alerts } = input;
  const lines = [
    ...alerts,
    "",
    "Last 7 days of email (sent = sent, delivered, bounced or complained):",
    `Sent: ${rates.sent}`,
    `Bounced: ${rates.bounced} (${pct(rates.bounceRate, 2)}, threshold ${pct(BOUNCE_RATE_THRESHOLD, 0)})`,
    `Complained: ${rates.complained} (${pct(rates.complaintRate, 3)}, threshold ${pct(COMPLAINT_RATE_THRESHOLD, 2)})`,
    "",
    `Checked: ${now.toISOString()} by the worker's weekly digest job.`,
    "Resend's hard limits are 4% bounce and 0.08% complaint.",
  ];
  const html = `<div style="font-family: Arial, sans-serif; line-height: 1.6; color: #333;">
<h2 style="color: #d32f2f;">Email deliverability alert</h2>
${lines.map((line) => (line ? `<p style="margin: 4px 0;">${esc(line)}</p>` : "<br>")).join("\n")}
</div>`;
  return { text: lines.join("\n"), html };
}

/**
 * Emails ALERT_EMAILS that a deliverability rate crossed its threshold. One attempt.
 * Returns false when it wasn't sent (no recipients, no RESEND_API_KEY, Resend refused
 * it, or it timed out); errors are logged, never thrown, so a failed email never hides
 * the alert itself. The idempotency key is per day, so a rerun the same day sends once.
 */
export async function sendDeliverabilityAlert(input: DeliverabilityAlertInput, deps: DeliverabilityAlertDeps = {}): Promise<boolean> {
  const { from, alertEmails } = getEmailConfig();
  if (alertEmails.length === 0) {
    console.warn("[deliverability] ALERT_EMAILS is empty; alert email not sent");
    return false;
  }
  try {
    const now = deps.now ?? new Date();
    const { html } = deliverabilityAlertBody(input, now);
    const result = await sendOnce(
      deps.sender ?? resendSender(),
      {
        from,
        to: alertEmails,
        subject: deliverabilityAlertSubject(input.rates),
        html,
        tags: [{ name: "category", value: "ops_alert" }],
      },
      { idempotencyKey: `deliverability_alert:${now.toISOString().slice(0, 10)}`, timeoutMs: deps.timeoutMs },
    );
    if (!result.ok) {
      console.error(`[deliverability] alert email failed: ${result.error}`);
      return false;
    }
    console.info(`[deliverability] alert email sent to ${alertEmails.length} recipient(s) (resend ${result.id})`);
    return true;
  } catch (error) {
    console.error("[deliverability] alert email failed:", error);
    return false;
  }
}
