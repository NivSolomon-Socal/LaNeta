import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailJobData, EmailJobItem } from "../email-queue";
import { createUserFromClerk } from "../users";
import { hotGameAlertContent, hotGameAlertSubject, sendHotGameAlertBurst, type HotGameForEmail } from "./hot-game-alert";
import { verifyUnsubscribeToken } from "./unsubscribe";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];
const now = new Date("2026-12-09T15:00:00Z");

const games: HotGameForEmail[] = [
  { id: "101", name: "Celtics @ Hawks", start_time: "2026-12-14T00:30:00Z", league: "NBA", excitement_score: 72, reason: "Cup" },
  { id: "202", name: "América vs <Chivas>", start_time: "2026-12-13T02:00:00Z", league: "Liga MX", excitement_score: 91 },
];

async function newUser(over: { sportsAlerts?: boolean; alerts?: boolean; deleted?: boolean } = {}) {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "", signupMethod: "email" }, db);
  if (over.sportsAlerts === false || over.alerts === false) {
    await db.userPreferences.update({ where: { userId: user.id }, data: { sportsAlerts: over.sportsAlerts ?? true, alerts: over.alerts ?? true } });
  }
  if (over.deleted) await db.user.update({ where: { id: user.id }, data: { status: "DELETED", deletedAt: new Date() } });
  return user;
}

function fakeEnqueue(options: { failFrom?: number } = {}) {
  const jobs: EmailJobData[] = [];
  const enqueue = vi.fn(async (data: EmailJobData) => {
    if (options.failFrom !== undefined && jobs.length >= options.failFrom) throw new Error("Redis is unreachable; the email was not queued");
    jobs.push(data);
    return { queued: true as const, jobId: String(jobs.length) };
  });
  const items = () => jobs.flatMap((job) => ("batch" in job ? job.batch : [job as EmailJobItem]));
  return { enqueue, jobs, items };
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
  vi.stubEnv("CLIENT_URL", "https://laneta.test");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.emailTemplate.deleteMany({ where: { type: "hot_game_alert" } });
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("hotGameAlertSubject", () => {
  it("names a single game, counts several (laneta-server's Spanish subjects)", () => {
    expect(hotGameAlertSubject([games[0]!])).toBe("Alerta: Celtics @ Hawks");
    expect(hotGameAlertSubject(games)).toBe("2 Juegos Calientes");
  });
});

describe("hotGameAlertContent", () => {
  it("features the highest score, lists the rest, links each game, and escapes names", () => {
    const html = hotGameAlertContent(games, { now });
    const featured = html.indexOf("SE&Ntilde;AL DESTACADA");
    expect(featured).toBeGreaterThan(-1);
    // The 91 game comes first even though it's listed second.
    expect(html.indexOf("América vs &lt;Chivas&gt;")).toBeGreaterThan(featured);
    expect(html.indexOf("América vs &lt;Chivas&gt;")).toBeLessThan(html.indexOf("Celtics @ Hawks"));
    expect(html).not.toContain("<Chivas>");
    expect(html).toContain("91.0% CONF.");
    expect(html).toContain('href="https://laneta.test/event/202"');
    expect(html).toContain('href="https://laneta.test/event/101"');
    expect(html).toContain("2 Se&ntilde;ales");
    expect(html).toContain("09 DIC 2026");
    // Mexico City time of 2026-12-13T02:00Z.
    expect(html).toMatch(/08:00\s*p/i);
  });

  it("shows the recommended bet only when there is one", () => {
    expect(hotGameAlertContent(games, { now })).not.toContain("SE&Ntilde;AL ALPHA");
    const withBet = hotGameAlertContent([{ ...games[0]!, recommended_bet: "Over 220.5", bet_reasoning: "Fast pace" }], { now });
    expect(withBet).toContain("SE&Ntilde;AL ALPHA");
    expect(withBet).toContain("Over 220.5");
    expect(withBet).toContain("1 Se&ntilde;al<");
  });

  it("never renders an empty alert", () => {
    expect(hotGameAlertContent([], { now })).toContain("No hay se&ntilde;ales activas");
  });
});

describe("sendHotGameAlertBurst", () => {
  it("queues one email per subscribed active user, with an EmailLog row each", async () => {
    const subscribed = [await newUser(), await newUser()];
    const noSports = await newUser({ sportsAlerts: false });
    const noAlerts = await newUser({ alerts: false });
    const deleted = await newUser({ deleted: true });
    const { enqueue, items } = fakeEnqueue();

    const result = await sendHotGameAlertBurst(games, { db, enqueue, now });

    const ours = items().filter((item) => createdClerkIds.some((id) => item.to === `${id}@example.com`));
    expect(ours.map((item) => item.to).sort()).toEqual(subscribed.map((u) => u.email).sort());
    for (const excluded of [noSports, noAlerts, deleted]) expect(items().some((item) => item.to === excluded.email)).toBe(false);
    expect(result.recipients).toBe(items().length);

    const item = ours[0]!;
    const user = subscribed.find((u) => u.email === item.to)!;
    expect(item.subject).toBe("2 Juegos Calientes");
    expect(item.tags).toEqual([
      { name: "category", value: "hot_game_alert" },
      { name: "email_log_id", value: item.emailLogId },
    ]);
    const unsubscribe = new URL(/<(.+)>/.exec(item.headers!["List-Unsubscribe"]!)![1]!);
    expect(unsubscribe.origin + unsubscribe.pathname).toBe("https://laneta.test/unsubscribe");
    expect(unsubscribe.searchParams.get("uid")).toBe(user.id);
    expect(verifyUnsubscribeToken(user.id, unsubscribe.searchParams.get("token")!)).toBe(true);
    expect(item.headers).toMatchObject({ "X-Entity-Ref-ID": item.emailLogId, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(item.html).toContain("<!DOCTYPE html>");
    expect(item.html).toContain(user.email);
    // Preheader: the game names.
    expect(item.html).toContain("Celtics @ Hawks, América vs &lt;Chivas&gt;");

    const log = await db.emailLog.findUniqueOrThrow({ where: { id: item.emailLogId } });
    expect(log).toMatchObject({ userId: user.id, subject: "2 Juegos Calientes", status: "queued" });
    expect(log.contentJson).toEqual({
      type: "hot_game_alert",
      games: [
        { name: "Celtics @ Hawks", league: "NBA", score: 72 },
        { name: "América vs <Chivas>", league: "Liga MX", score: 91 },
      ],
      gameIds: ["101", "202"],
    });
  });

  it("leaves out users in the dead engagement segment (laneta-server's burst exclusion), keeps cooling and active ones", async () => {
    const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const mail = (userId: string, data: { createdAt: Date; deliveredAt?: Date; openedAt?: Date; status?: "queued" | "failed" }) =>
      db.emailLog.create({ data: { userId, subject: "s", status: "sent" as const, ...data } });

    const neverEmailed = await newUser(); // active: no emails in the last 7 days
    const opened = await newUser(); // active: opened in the last 3 days
    await mail(opened.id, { createdAt: hoursAgo(30), deliveredAt: hoursAgo(30), openedAt: hoursAgo(20) });
    const cooling = await newUser(); // delivered in the last 3 days, not opened
    await mail(cooling.id, { createdAt: hoursAgo(30), deliveredAt: hoursAgo(30) });
    const dead = await newUser(); // emailed 5 days ago, never delivered or opened
    await mail(dead.id, { createdAt: hoursAgo(5 * 24) });
    const oldDead = await newUser(); // only emails older than 7 days: active again
    await mail(oldDead.id, { createdAt: hoursAgo(8 * 24) });
    // Emails that never left don't count (laneta-server counted them; the admin segments still do).
    const unsent = await newUser();
    await mail(unsent.id, { createdAt: hoursAgo(5 * 24), status: "failed" });
    await mail(unsent.id, { createdAt: hoursAgo(4 * 24), status: "queued" });
    const { enqueue, items } = fakeEnqueue();

    await sendHotGameAlertBurst(games, { db, enqueue, now });

    const sentTo = new Set(items().map((item) => item.to));
    for (const user of [neverEmailed, opened, cooling, oldDead, unsent]) expect(sentTo.has(user.email)).toBe(true);
    expect(sentTo.has(dead.email)).toBe(false);
  });

  it("uses the admin's subject override when it is active", async () => {
    await newUser();
    await db.emailTemplate.create({ data: { type: "hot_game_alert", name: "Hot game", subject: "¡Partidos calientes!", htmlContent: "", isActive: true } });
    const { enqueue, items } = fakeEnqueue();
    await sendHotGameAlertBurst(games, { db, enqueue, now });
    expect(new Set(items().map((item) => item.subject))).toEqual(new Set(["¡Partidos calientes!"]));
  });

  it("splits recipients into batches of batchSize", async () => {
    for (let i = 0; i < 3; i += 1) await newUser();
    const { enqueue, jobs, items } = fakeEnqueue();
    const result = await sendHotGameAlertBurst(games, { db, enqueue, now, batchSize: 2 });
    expect(jobs.every((job) => "batch" in job && job.batch.length <= 2)).toBe(true);
    expect(result.batches).toBe(jobs.length);
    expect(result.batches).toBe(Math.ceil(items().length / 2));
    expect(new Set(result.emailLogIds)).toEqual(new Set(items().map((item) => item.emailLogId)));
  });

  it("marks the rows of batches it couldn't queue as failed, and throws", async () => {
    for (let i = 0; i < 3; i += 1) await newUser();
    const { enqueue, items } = fakeEnqueue({ failFrom: 1 });
    let thrown: unknown;
    const before = await db.emailLog.count();
    await sendHotGameAlertBurst(games, { db, enqueue, now, batchSize: 2 }).catch((error) => (thrown = error));
    expect(String(thrown)).toContain("Redis is unreachable");
    const created = await db.emailLog.findMany({ orderBy: { createdAt: "desc" }, take: (await db.emailLog.count()) - before });
    const queuedIds = new Set(items().map((item) => item.emailLogId));
    for (const row of created) {
      if (queuedIds.has(row.id)) expect(row.status).toBe("queued");
      else expect(row).toMatchObject({ status: "failed", errorMessage: "not queued: Redis is unreachable; the email was not queued" });
    }
    expect(created.some((row) => row.status === "failed")).toBe(true);
  });

  it("a repeat after a partly failed run emails only the users who didn't get it", async () => {
    const mine = [await newUser(), await newUser(), await newUser()];
    const first = fakeEnqueue({ failFrom: 1 });
    await sendHotGameAlertBurst(games, { db, enqueue: first.enqueue, now, batchSize: 2 }).catch(() => {});
    const second = fakeEnqueue();
    await sendHotGameAlertBurst(games, { db, enqueue: second.enqueue, now, batchSize: 2 });

    const mineEmails = new Set(mine.map((u) => u.email));
    const received = [...first.items(), ...second.items()].filter((item) => mineEmails.has(String(item.to))).map((item) => item.to);
    expect(received.sort()).toEqual(mine.map((u) => u.email).sort()); // each of my users exactly once, across both runs
  });

  it("emails again when the earlier email failed, or was about other games", async () => {
    const [user] = [await newUser()];
    const first = fakeEnqueue();
    await sendHotGameAlertBurst(games, { db, enqueue: first.enqueue, now });
    await db.emailLog.updateMany({ where: { userId: user.id }, data: { status: "failed" } });
    const again = fakeEnqueue();
    await sendHotGameAlertBurst(games, { db, enqueue: again.enqueue, now });
    expect(again.items().some((item) => item.to === user.email)).toBe(true);

    const other = fakeEnqueue();
    await sendHotGameAlertBurst([...games, { id: "303", name: "Lakers @ Suns", start_time: "2026-12-14T03:00:00Z" }], { db, enqueue: other.enqueue, now });
    expect(other.items().some((item) => item.to === user.email)).toBe(true); // a new game, so a new email

    const same = fakeEnqueue();
    const skipped: string[] = [];
    await sendHotGameAlertBurst(games, { db, enqueue: same.enqueue, now, onSkipped: (ids, reason) => reason === "already_emailed" && skipped.push(...ids) });
    expect(same.items().some((item) => item.to === user.email)).toBe(false); // already has one for these games
    expect(skipped).toContain(user.id); // and onSkipped names them (analytics: email_skipped)
  });

  it("does nothing for an empty list", async () => {
    const { enqueue } = fakeEnqueue();
    expect(await sendHotGameAlertBurst([], { db, enqueue })).toEqual({ recipients: 0, batches: 0, emailLogIds: [] });
    expect(enqueue).not.toHaveBeenCalled();
  });
});
