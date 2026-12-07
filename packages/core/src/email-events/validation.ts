import { z } from "zod";

// The parts of a Resend webhook event we read (resend 6.42 WebhookEventPayload).
// The payload is already signature-checked; this only guards against shapes we
// don't handle (contact.*, domain.*, inbox.* events have no email_id).
// Unknown fields are allowed: Resend adds fields over time.
export const resendEmailEventSchema = z.looseObject({
  type: z.string(),
  /** When the event happened. (data.created_at is when the email was created.) */
  created_at: z.string().optional(),
  data: z
    .looseObject({
      email_id: z.string().optional(),
      tags: z.record(z.string(), z.string()).optional(),
      /** type: "Permanent" (hard), "Transient" (soft) or "Undetermined". */
      bounce: z.looseObject({ type: z.string().optional(), subType: z.string().optional(), message: z.string().optional() }).optional(),
      failed: z.looseObject({ reason: z.string().optional() }).optional(),
    })
    .optional(),
});

export type ResendEmailEvent = z.infer<typeof resendEmailEventSchema>;
