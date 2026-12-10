import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createUserFromClerk } from "../users";
import { oddsMovementAlertContent, oddsMovementSubject, oddsToAmount, sendOddsMovementEmail, type OddsMovement, type QueuedEmailItem } from "./odds-movement";
import { verifyUnsubscribeToken } from "./unsubscribe";

const db = createPrismaClient(testDatabaseUrl());
const clerkIds: string[] = [];

const movement = (over: Partial<OddsMovement> = {}): OddsMovement => ({
  eventId: "e1",
  selectionName: "Chivas",
  eventName: "Chivas vs América",
  previousOdds: 1.8,
  currentOdds: 2.1,
  change: 0.3,
  changePercent: 16.7,
  targetOdds: null,
  targetHit: false,
  ...over,
});

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  clerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "", signupMethod: "email" }, db);
  return user;
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
  vi.stubEnv("CLIENT_URL", "https://laneta.test");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.emailTemplate.deleteMany({ where: { type: "odds_movement_alert" } });
  await db.user.deleteMany({ where: { clerkId: { in: clerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("oddsToAmount", () => {
  it("shows what a $1,000 stake returns", () => {
    expect(oddsToAmount(2.1)).toBe("$2,100");
    expect(oddsToAmount("1.80")).toBe("$1,800");
    expect(oddsToAmount(12.345)).toBe("$12,345");
    for (const bad of [0, "x", null, undefined, Number.NaN, Number.POSITIVE_INFINITY]) expect(oddsToAmount(bad)).toBe("$0");
  });
});

describe("oddsMovementSubject", () => {
  it("names a hit target first, a single movement, or counts several", () => {
    expect(oddsMovementSubject([movement({ targetHit: true, selectionName: "Lakers" }), movement()])).toBe("🎯 Objetivo alcanzado: Lakers");
    expect(oddsMovementSubject([movement()])).toBe("Cuota en movimiento: Chivas");
    expect(oddsMovementSubject([movement(), movement()])).toBe("2 cuotas en movimiento");
  });
});

describe("oddsMovementAlertContent", () => {
  it("shows before and after as stake amounts, the direction and the percentage; escapes names", () => {
    const html = oddsMovementAlertContent([movement({ selectionName: "<b>Chivas</b>", eventName: "A & B" })], { ctaUrl: "https://laneta.test/profile" });
    expect(html).toContain("$1,800");
    expect(html).toContain("$2,100");
    expect(html).toContain("+16.7%");
    expect(html).toContain("&uarr; CUOTA EN MOVIMIENTO");
    expect(html).toContain("&lt;b&gt;Chivas&lt;/b&gt;");
    expect(html).toContain("A &amp; B");
    expect(html).toContain("CUOTAS EN<br>");
    expect(html).toContain("1 cuota actualizada");
    expect(html).toContain('href="https://laneta.test/profile"');
  });

  it("a falling price points down without a plus sign; a hit target changes the heading and adds the target line", () => {
    const down = oddsMovementAlertContent([movement({ previousOdds: 2.0, currentOdds: 1.75, change: -0.25, changePercent: -12.5 })]);
    expect(down).toContain("&darr; CUOTA EN MOVIMIENTO");
    expect(down).toContain("-12.5%");
    expect(down).not.toContain("+-12.5%");

    const target = oddsMovementAlertContent([movement({ targetHit: true, targetOdds: 2.05 }), movement({ eventId: "e2" })]);
    expect(target).toContain("OBJETIVO ALCANZADO");
    expect(target).toContain("OBJETIVO<br>");
    expect(target).toContain("Tu objetivo de <strong>$2,050</strong> ha sido alcanzado");
    expect(target).toContain("2 cuotas actualizadas");
  });

  it("never renders an empty email, and the link defaults to the client URL", () => {
    expect(oddsMovementAlertContent([])).toContain("No hay movimientos de cuotas");
    expect(oddsMovementAlertContent([movement()])).toContain('href="https://laneta.test"');
  });
});

describe("sendOddsMovementEmail", () => {
  const capture = () => {
    const jobs: { batch: QueuedEmailItem[] }[] = [];
    return { jobs, enqueue: vi.fn(async (job: { batch: QueuedEmailItem[] }) => void jobs.push(job)) };
  };

  it("writes a queued EmailLog and queues one email with the usual tags, headers and a profile link", async () => {
    const user = await newUser();
    const { jobs, enqueue } = capture();
    const id = await sendOddsMovementEmail(user, [movement(), movement({ selectionName: "América", targetHit: true, targetOdds: 3 })], { db, enqueue });

    expect(jobs).toHaveLength(1);
    const [item] = jobs[0]!.batch;
    expect(jobs[0]!.batch).toHaveLength(1);
    expect(item).toMatchObject({ emailLogId: id, to: user.email, subject: "🎯 Objetivo alcanzado: Chivas" });
    expect(item!.tags).toEqual([
      { name: "category", value: "odds_movement_alert" },
      { name: "email_log_id", value: id },
    ]);
    const unsubscribe = new URL(/<(.+)>/.exec(item!.headers["List-Unsubscribe"]!)![1]!);
    expect(unsubscribe.searchParams.get("uid")).toBe(user.id);
    expect(verifyUnsubscribeToken(user.id, unsubscribe.searchParams.get("token")!)).toBe(true);
    expect(item!.headers).toMatchObject({ "X-Entity-Ref-ID": id, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(item!.html).toContain('href="https://laneta.test/profile"');
    // The hidden inbox preview lists each movement as stake amounts.
    expect(item!.html).toContain("Chivas: $1,800 → $2,100, América: $1,800 → $2,100");

    const log = await db.emailLog.findUniqueOrThrow({ where: { id: id! } });
    expect(log).toMatchObject({ userId: user.id, status: "queued", subject: "🎯 Objetivo alcanzado: Chivas" });
    expect(JSON.stringify(log)).not.toContain(user.email); // no address in the log row
    expect(log.contentJson).toEqual({
      type: "odds_movement_alert",
      movements: [
        { selection: "Chivas", event: "Chivas vs América", from: 1.8, to: 2.1 },
        { selection: "América", event: "Chivas vs América", from: 1.8, to: 2.1 },
      ],
    });
  });

  it("drops movements with an unreadable price, and sends nothing when none are left", async () => {
    const user = await newUser();
    const { jobs, enqueue } = capture();
    expect(await sendOddsMovementEmail(user, [movement({ currentOdds: Number.NaN })], { db, enqueue })).toBeNull();
    expect(await sendOddsMovementEmail(user, [], { db, enqueue })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
    await sendOddsMovementEmail(user, [movement({ previousOdds: Number.POSITIVE_INFINITY }), movement({ selectionName: "Kept" })], { db, enqueue });
    expect(jobs[0]!.batch[0]!.subject).toBe("Cuota en movimiento: Kept");
    expect(await db.emailLog.count({ where: { userId: user.id } })).toBe(1);
  });

  it("uses the admin's subject override when it is active", async () => {
    const user = await newUser();
    await db.emailTemplate.create({ data: { type: "odds_movement_alert", name: "Odds movement", subject: "¡Tus cuotas se movieron!", htmlContent: "", isActive: true } });
    const { jobs, enqueue } = capture();
    await sendOddsMovementEmail(user, [movement()], { db, enqueue });
    expect(jobs[0]!.batch[0]!.subject).toBe("¡Tus cuotas se movieron!");
  });

  it("marks the EmailLog failed and rethrows when the queue is unavailable", async () => {
    const user = await newUser();
    const enqueue = vi.fn(async () => Promise.reject(new Error("Redis is unreachable")));
    await expect(sendOddsMovementEmail(user, [movement()], { db, enqueue })).rejects.toThrow("Redis is unreachable");
    expect(await db.emailLog.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({ status: "failed", errorMessage: "not queued: Redis is unreachable" });
  });
});
