import type { NextFunction } from "grammy";
import { capture } from "../posthog";
import { logger } from "../logger";
import type { BotContext } from "../types";

/** Logs and reports every slash command. */
export async function posthogCommand(ctx: BotContext, next: NextFunction) {
  const text = ctx.message?.text;
  if (text?.startsWith("/")) {
    const command = (text.split(/\s|@/)[0] ?? "").slice(1);
    logger.info(`[cmd] /${command} from ${ctx.from?.id} (new=${ctx.state?.isNewUser ?? false})`);
    capture({
      distinctId: String(ctx.from?.id ?? "unknown"),
      event: "bot_command",
      properties: { command, is_new: ctx.state?.isNewUser ?? false },
    });
  }
  await next();
}
