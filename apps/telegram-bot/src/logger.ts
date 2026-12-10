import winston from "winston";

/** Every entry carries `service: "laneta-bot"`, so the bot's logs can be filtered in the aggregator. */
export const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? "info",
  defaultMeta: { service: "laneta-bot" },
  format: winston.format.combine(winston.format.timestamp(), winston.format.json()),
  transports: [new winston.transports.Console()],
});
