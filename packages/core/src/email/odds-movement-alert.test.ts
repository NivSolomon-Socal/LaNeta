import { randomUUID } from "node:crypto";
import { createPrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailJobData, EmailJobItem } from "../email-queue";
import { createUserFromClerk } from "../users";
import { oddsMovementAlertContent, oddsMovementAlertSubject, oddsToAmount, sendOddsMovementEmail, type OddsMovementForEmail } from "./odds-movement-alert";
import { verifyUnsubscribeToken } from "./unsubscribe";

const db = createPrismaClient(testDatabaseUrl());
const createdClerkIds: string[] = [];

const move = (over: Partial<OddsMovementForEmail> = {}): OddsMovementForEmail => ({
  selectionName: "Home",
  eventName: "América v Chivas",
  previousOdds: 2.1,
  currentOdds: 2.4,
  change: 0.3,
  changePercent: 14.3,
  targetOdds: null,
  targetHit: false,
  ...over,
});

async function newUser() {
  const clerkId = `user_test_${randomUUID()}`;
  createdClerkIds.push(clerkId);
  const { user } = await createUserFromClerk({ clerkId, email: `${clerkId}@example.com`, firstName: "Ana", lastName: "López", imageUrl: "", signupMethod: "email" }, db);
  return user;
}

function fakeEnqueue(fail = false) {
  const jobs: EmailJobData[] = [];
  const enqueue = vi.fn(async (data: EmailJobData) => {
    if (fail) throw new Error("Redis is unreachable; the email was not queued");
    jobs.push(data);
    return { queued: true as const, jobId: String(jobs.length) };
  });
  return { enqueue, jobs };
}

beforeEach(() => {
  vi.stubEnv("UNSUBSCRIBE_SECRET", "test-unsubscribe-secret");
  vi.stubEnv("APP_BASE_URL", "https://app.laneta.test");
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await db.emailTemplate.deleteMany({ where: { type: "odds_movement_alert" } });
  await db.user.deleteMany({ where: { clerkId: { in: createdClerkIds.splice(0) } } });
});
afterAll(async () => {
  await db.$disconnect();
});

describe("oddsToAmount", () => {
  it("shows the win on a $1,000 stake", () => {
    expect(oddsToAmount(2.1)).toBe("$2,100");
    expect(oddsToAmount("1.5")).toBe("$1,500");
    expect(oddsToAmount(12.345)).toBe("$12,345");
  });

  it.each([[0], ["abc"], [null], [undefined], [Number.NaN], [Number.POSITIVE_INFINITY]])("%j is $0", (odds) => {
    expect(oddsToAmount(odds)).toBe("$0");
  });
});

describe("oddsMovementAlertSubject", () => {
  it("names the target reached, a single move, or counts several (laneta-server's subjects)", () => {
    expect(oddsMovementAlertSubject([move({ targetHit: true, targetOdds: 2.4 })])).toBe("🎯 Objetivo alcanzado: Home");
    expect(oddsMovementAlertSubject([move(), move({ selectionName: "Away", targetHit: true })])).toBe("🎯 Objetivo alcanzado: Home");
    expect(oddsMovementAlertSubject([move()])).toBe("Cuota en movimiento: Home");
    expect(oddsMovementAlertSubject([move(), move({ selectionName: "Away" })])).toBe("2 cuotas en movimiento");
  });
});

describe("oddsMovementAlertContent", () => {
  const url = "https://app.laneta.test/profile";

  it("shows before and after as win amounts, the percent, the event, and links to the profile", () => {
    const html = oddsMovementAlertContent({ movements: [move()], ctaUrl: url });
    expect(html).toContain("$2,100");
    expect(html).toContain("$2,400");
    expect(html).toContain("+14.3%");
    expect(html).toContain("&uarr; CUOTA EN MOVIMIENTO");
    expect(html).toContain("CUOTAS EN");
    expect(html).toContain("1 cuota actualizada");
    expect(html).toContain(`href="${url}"`);
  });

  it("a fall shows a down arrow and no plus sign", () => {
    const html = oddsMovementAlertContent({ movements: [move({ previousOdds: 2.4, currentOdds: 2, change: -0.4, changePercent: -16.7 })], ctaUrl: url });
    expect(html).toContain("&darr; CUOTA EN MOVIMIENTO");
    expect(html).toContain("-16.7%");
    expect(html).not.toContain("+-16.7%");
  });

  it("a target hit says so, with the target's amount", () => {
    const html = oddsMovementAlertContent({ movements: [move({ targetHit: true, targetOdds: 2.4 })], ctaUrl: url });
    expect(html).toContain("OBJETIVO ALCANZADO");
    expect(html).toContain("ALCANZADO</span>");
    expect(html).toContain("Tu objetivo de <strong>$2,400</strong> ha sido alcanzado");
  });

  it("lists every move and counts them in the plural", () => {
    const html = oddsMovementAlertContent({ movements: [move(), move({ selectionName: "Away", eventName: "Pumas v Toluca" })], ctaUrl: url });
    expect(html).toContain("2 cuotas actualizadas");
    expect(html).toContain("Pumas v Toluca");
  });

  it("escapes names", () => {
    const html = oddsMovementAlertContent({ movements: [move({ selectionName: "<b>Home</b>", eventName: 'A "v" B & C' })], ctaUrl: url });
    expect(html).toContain("&lt;b&gt;Home&lt;/b&gt;");
    expect(html).not.toContain("<b>Home</b>");
    expect(html).toContain("&amp; C");
  });

  it("never renders an empty alert", () => {
    expect(oddsMovementAlertContent({ movements: [], ctaUrl: url })).toContain("No hay movimientos de cuotas");
  });
});

describe("sendOddsMovementEmail", () => {
  it("creates a queued EmailLog and queues one single job with the unsubscribe headers", async () => {
    const user = await newUser();
    const { enqueue, jobs } = fakeEnqueue();

    const result = await sendOddsMovementEmail(user, [move()], { db, enqueue });

    const log = await db.emailLog.findUniqueOrThrow({ where: { id: result!.emailLogId } });
    expect(log).toMatchObject({
      userId: user.id,
      subject: "Cuota en movimiento: Home",
      recipient: user.email,
      status: "queued",
      contentJson: { type: "odds_movement_alert", movements: [{ selection: "Home", event: "América v Chivas", from: 2.1, to: 2.4 }] },
    });
    expect(jobs).toHaveLength(1);
    const job = jobs[0] as EmailJobItem;
    expect(job).not.toHaveProperty("batch");
    expect(job).toMatchObject({
      emailLogId: log.id,
      to: user.email,
      subject: "Cuota en movimiento: Home",
      tags: [
        { name: "category", value: "odds_movement_alert" },
        { name: "email_log_id", value: log.id },
      ],
    });
    expect(job.html).toContain("https://app.laneta.test/profile");
    expect(job.html).toContain("CUOTA EN MOVIMIENTO");
    const unsubscribeUrl = job.headers!["List-Unsubscribe"]!.slice(1, -1);
    expect(verifyUnsubscribeToken(user.id, new URL(unsubscribeUrl).searchParams.get("token") ?? "")).toBe(true);
    expect(job.headers).toMatchObject({ "X-Entity-Ref-ID": log.id, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
  });

  it("uses an active subject override from the template editor", async () => {
    const user = await newUser();
    await db.emailTemplate.create({ data: { type: "odds_movement_alert", name: "Odds", subject: "Tus cuotas se movieron", isActive: true } });
    const { enqueue, jobs } = fakeEnqueue();

    await sendOddsMovementEmail(user, [move()], { db, enqueue });

    expect((jobs[0] as EmailJobItem).subject).toBe("Tus cuotas se movieron");
  });

  it("leaves out moves with unreadable prices, and queues nothing when none is left", async () => {
    const user = await newUser();
    const { enqueue, jobs } = fakeEnqueue();

    await sendOddsMovementEmail(user, [move({ previousOdds: Number.NaN }), move({ selectionName: "Away" }), move({ currentOdds: Number.POSITIVE_INFINITY })], { db, enqueue });
    expect((jobs[0] as EmailJobItem).subject).toBe("Cuota en movimiento: Away");

    expect(await sendOddsMovementEmail(user, [move({ previousOdds: Number.NaN })], { db, enqueue })).toBeNull();
    expect(await sendOddsMovementEmail(user, [], { db, enqueue })).toBeNull();
    expect(jobs).toHaveLength(1);
    expect(await db.emailLog.count({ where: { userId: user.id } })).toBe(1);
  });

  it("marks the EmailLog failed and throws when the email can't be queued", async () => {
    const user = await newUser();
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(sendOddsMovementEmail(user, [move()], { db, enqueue: fakeEnqueue(true).enqueue })).rejects.toThrow("Redis is unreachable");

    expect(await db.emailLog.findFirstOrThrow({ where: { userId: user.id } })).toMatchObject({ status: "failed", errorMessage: "Redis is unreachable; the email was not queued" });
  });
});
