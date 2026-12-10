import type { Context } from "grammy";
import type { TelegramUser } from "@laneta/db";

export interface BotState {
  user: TelegramUser;
  isNewUser: boolean;
}

export type BotContext = Context & { state: BotState };
