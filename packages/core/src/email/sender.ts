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

export type SendResult = { ok: true; id: string } | { ok: false; error: string };

/** Sends email. The real one is Resend; tests pass a fake. */
export interface EmailSender {
  send(email: OutgoingEmail, options?: { idempotencyKey?: string }): Promise<SendResult>;
}

class ResendSender implements EmailSender {
  constructor(private readonly client: Resend) {}

  async send(email: OutgoingEmail, options: { idempotencyKey?: string } = {}): Promise<SendResult> {
    const { scheduledAt, ...rest } = email;
    const { data, error } = await this.client.emails.send(
      { ...rest, ...(scheduledAt && { scheduledAt: scheduledAt.toISOString() }) },
      options,
    );
    if (error || !data) return { ok: false, error: error?.message ?? "Resend returned no data" };
    return { ok: true, id: data.id };
  }
}

let defaultSender: EmailSender | undefined;

/** The Resend sender, created on first use. Throws EmailConfigError if RESEND_API_KEY is missing. */
export function resendSender(): EmailSender {
  defaultSender ??= new ResendSender(new Resend(requireEnv("RESEND_API_KEY")));
  return defaultSender;
}
