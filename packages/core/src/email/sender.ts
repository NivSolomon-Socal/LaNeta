import { Resend } from "resend";
import { requireEnv } from "./config";

/** One email to send. `scheduledAt` makes Resend hold it and deliver it later. */
export interface OutgoingEmail {
  from: string;
  to: string | string[];
  subject: string;
  html: string;
  replyTo?: string;
  tags?: { name: string; value: string }[];
  headers?: Record<string, string>;
  scheduledAt?: Date;
}

/** `statusCode` is Resend's HTTP status when it refused the email (429 = rate limited). */
export type SendResult = { ok: true; id: string } | { ok: false; error: string; statusCode?: number };

/** One Resend id per email, in the order sent. */
export type BatchSendResult = { ok: true; ids: (string | null)[] } | { ok: false; error: string; statusCode?: number };

/** Sends email. The real one is Resend; tests pass a fake. */
export interface EmailSender {
  send(email: OutgoingEmail, options?: { idempotencyKey?: string }): Promise<SendResult>;
  /**
   * Several emails in one API call (Resend's batch API, max 100, no scheduledAt).
   * Optional: without it the email queue sends a batch one email at a time.
   */
  sendBatch?(emails: OutgoingEmail[], options?: { idempotencyKey?: string }): Promise<BatchSendResult>;
}

class ResendSender implements EmailSender {
  constructor(private readonly client: Resend) {}

  async send(email: OutgoingEmail, options: { idempotencyKey?: string } = {}): Promise<SendResult> {
    const { scheduledAt, ...rest } = email;
    const { data, error } = await this.client.emails.send(
      { ...rest, ...(scheduledAt && { scheduledAt: scheduledAt.toISOString() }) },
      options,
    );
    if (error || !data) return failure(error);
    return { ok: true, id: data.id };
  }

  async sendBatch(emails: OutgoingEmail[], options: { idempotencyKey?: string } = {}): Promise<BatchSendResult> {
    const payload = emails.map(({ scheduledAt: _scheduledAt, ...rest }) => rest);
    const { data, error } = await this.client.batch.send(payload, options);
    if (error || !data) return failure(error);
    // Ids are null if Resend's answer has an unexpected shape (laneta-server still marked them sent).
    const sent: { id?: string }[] = Array.isArray(data.data) ? data.data : [];
    return { ok: true, ids: emails.map((_, i) => sent[i]?.id ?? null) };
  }
}

function failure(error: { message: string; statusCode: number | null } | null): { ok: false; error: string; statusCode?: number } {
  return {
    ok: false,
    error: error?.message || "Resend returned no data",
    ...(error?.statusCode != null && { statusCode: error.statusCode }),
  };
}

let defaultSender: EmailSender | undefined;

/** The Resend sender, created on first use. Throws EmailConfigError if RESEND_API_KEY is missing. */
export function resendSender(): EmailSender {
  defaultSender ??= new ResendSender(new Resend(requireEnv("RESEND_API_KEY")));
  return defaultSender;
}
