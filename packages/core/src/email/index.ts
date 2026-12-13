// Public API. Templates, layout and the token helpers stay internal until another
// feature needs them; the unsubscribe route uses unsubscribeUser.
export { EmailConfigError } from "./config";
export { DEFAULT_RETRY, type RetryOptions } from "./retry";
export type { BatchSendResult, EmailSender, OutgoingEmail, SendFailure, SendOptions, SendResult } from "./sender";
export * from "./service";
export { UNSUBSCRIBE_PREFERENCES, unsubscribeUser, type UnsubscribeResult } from "./unsubscribe-user";
export { resendSender } from "./sender";
export {
  REWARD_DELIVERED_SUBJECT,
  sendRewardDeliveredEmail,
  type RewardDeliveredDeps,
  type RewardDeliveredReward,
  type RewardDeliveredUser,
} from "./reward-delivered";
