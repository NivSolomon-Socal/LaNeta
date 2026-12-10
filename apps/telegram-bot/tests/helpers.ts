import { randomInt } from "node:crypto";
import { prisma } from "@laneta/db";
import type { TelegramUser } from "@laneta/db";
import type { EventMarketsBody, NeutralHotGame, NeutralTopEvent, SportsGateway, TopEventsBody } from "../src/lib/sports";

// Guard: never let the bot's tests touch a non-test database.
if (!process.env.DATABASE_URL?.includes("test")) {
  throw new Error(`Bot tests must run against the test database, got: ${process.env.DATABASE_URL}`);
}

const created: bigint[] = [];

/** A TelegramUser with a unique telegram id, removed by cleanupTestUsers. */
export async function createTelegramUser(data: Partial<Pick<TelegramUser, "area" | "clickId" | "network" | "firstName">> = {}) {
  const telegramId = BigInt(900_000_000 + randomInt(0, 99_000_000));
  created.push(telegramId);
  return prisma.telegramUser.create({ data: { telegramId, firstName: "T", ...data } });
}

export async function cleanupTestUsers(): Promise<void> {
  await prisma.telegramUser.deleteMany({ where: { telegramId: { in: created.splice(0) } } });
}

export interface SentMessage {
  text: string;
  options: Record<string, unknown> | undefined;
}

/** A grammY-like context that records what the handler sends. */
export function makeCtx(user: TelegramUser, extra: Record<string, unknown> = {}) {
  const sent: SentMessage[] = [];
  const answers: Array<{ text?: string } | undefined> = [];
  const ctx = {
    from: { id: Number(user.telegramId) },
    state: { user, isNewUser: false },
    reply: async (text: string, options?: Record<string, unknown>) => {
      sent.push({ text, options });
      return { message_id: sent.length };
    },
    answerCallbackQuery: async (options?: { text?: string }) => {
      answers.push(options);
    },
    ...extra,
  };
  return { ctx: ctx as never, sent, answers };
}

export function topEvent(i: number, overrides: Partial<NeutralTopEvent> = {}): NeutralTopEvent {
  return {
    id: `e${i}`,
    name: `Game ${i}`,
    start_time: `2026-12-${String(14 + i).padStart(2, "0")}T03:00:00Z`,
    sport: "football",
    league: "Liga MX",
    ...overrides,
  };
}

export function hotGame(i: number, odds: [number, number, number] | null = [2.1, 3.4, 3.2]): NeutralHotGame {
  return {
    ...topEvent(i),
    markets: odds
      ? [
          {
            type: "match_result",
            selections: [
              { name: "Home FC", odds: odds[0] },
              { name: "Draw", odds: odds[1] },
              { name: "Away FC", odds: odds[2] },
            ],
          },
        ]
      : [],
  };
}

/** A sports gateway answering fixed bodies, and recording what it was asked. */
export function fakeSports(bodies: { top?: TopEventsBody; markets?: EventMarketsBody; fail?: boolean } = {}) {
  const calls: string[] = [];
  const gateway: SportsGateway = {
    topEvents: async (q) => {
      calls.push(`top:${q.days}:${q.odds}:${q.ai}`);
      if (bodies.fail) throw new Error("api down");
      return bodies.top ?? {};
    },
    eventMarkets: async (id) => {
      calls.push(`markets:${id}`);
      if (bodies.fail) throw new Error("api down");
      return bodies.markets ?? {};
    },
  };
  return { gateway, calls };
}
