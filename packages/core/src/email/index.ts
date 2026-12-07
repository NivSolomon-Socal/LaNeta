// Public API. Templates, layout and unsubscribe helpers stay internal until another
// feature needs them (the unsubscribe route will export ./unsubscribe).
export { EmailConfigError } from "./config";
export type { BatchSendResult, EmailSender, OutgoingEmail, SendResult } from "./sender";
export * from "./service";
