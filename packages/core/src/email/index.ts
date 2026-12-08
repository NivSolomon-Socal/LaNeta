// Public API. Templates, layout and unsubscribe helpers stay internal until another
// feature needs them (the unsubscribe route will export ./unsubscribe).
export { EmailConfigError } from "./config";
export { DEFAULT_RETRY, type RetryOptions } from "./retry";
export type { EmailSender, OutgoingEmail, SendOptions, SendResult } from "./sender";
export * from "./service";
