// Public API. Templates and layout stay internal until another feature needs them.
export { EmailConfigError } from "./config";
export type { EmailSender, OutgoingEmail, SendResult } from "./sender";
export * from "./service";
export {
  UNSUBSCRIBED_PREFERENCES,
  unsubscribeWithToken,
  verifyUnsubscribeToken,
  type UnsubscribeResult,
} from "./unsubscribe";
