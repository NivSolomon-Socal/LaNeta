import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { noopDispatcher, setCampaignDispatcher, type CampaignDispatcher, type CampaignEmailJob } from "./dispatcher";
import {
  cancelCampaign,
  cancelStep,
  computeStepScheduledFor,
  getCampaignStats,
  getCampaignStepStats,
  propagateStepCompletion,
  recordRecipientResult,
  rollUpCampaignStatus,
  sendStep,
} from "./service";
import { auditFor, createFixture, db } from "./test-support";

const fx = createFixture();

/** Records what the dispatcher got; `drainCount` is what drain() claims to have removed. */
function fakeDispatcher(drainCount = 0) {
  const jobs: CampaignEmailJob[] = [];
  const drains: unknown[] = [];
  const dispatcher: CampaignDispatcher = {
    async enqueueRecipients(batch) {
      jobs.push(...batch);
    },
    async drain(scope) {
      drains.push(scope);
      return drainCount;
    },
  };
  return { jobs, drains, dispatcher };
}

beforeAll(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});
beforeEach(() => setCampaignDispatcher());
afterEach(async () => {
  setCampaignDispatcher();
  await fx.cleanup();
});
afterAll(() => db.$disconnect());

type StepSeed = {
  status?: "draft" | "waiting" | "scheduled" | "sending" | "sent" | "failed" | "canceled";
  triggerType?: "absolute" | "relative_to_previous";
  offsetFromStepId?: string;
  offsetMinutes?: number;
  audienceFilter?: object;
  subject?: string;
  html?: string;
  fromEmail?: string;
  completedAt?: Date;
};

/** A campaign whose audience is the given addresses, with `steps` (ordinals 1..n). */
async function seed(emails: string[], steps: StepSeed[] = [{}], audienceExtra: object = {}) {
  const { admin, actor } = await fx.makeAdmin();
  const campaign = await db.campaign.create({
    data: {
      name: `c-${fx.token}`, subject: "s", html: "h", audienceType: "email_list", createdById: admin.id,
      audienceConfig: { emails, ...audienceExtra },
    },
  });
  const created = [];
  for (const [i, s] of steps.entries()) {
    created.push(
      await db.campaignStep.create({
        data: {
          campaignId: campaign.id, ordinal: i + 1, subject: s.subject ?? "Hola {{firstName}}", html: s.html ?? "<p>{{firstName}} {{unsubscribeUrl}}</p>",
          status: s.status ?? "draft", triggerType: s.triggerType ?? "absolute", offsetFromStepId: s.offsetFromStepId,
          offsetMinutes: s.offsetMinutes, audienceFilter: s.audienceFilter ?? {}, fromEmail: s.fromEmail, completedAt: s.completedAt,
        },
      }),
    );
  }
  return { admin, actor, campaign, steps: created };
}

const sendAudit = (actor: Parameters<typeof sendStep>[1]["actor"], targetId: string) => ({
  actor, action: "campaign.send", targetId, targetType: "Campaign", details: (r: { created: number; enqueued: number }) => ({ ...r }),
});

describe("sendStep", () => {
  it("creates recipients with frozen params, EmailLog rows, queued recipients, and hands rendered jobs to the dispatcher", async () => {
    const u1 = await fx.makeUser({ firstName: "Ana" });
    const u2 = await fx.makeUser({ firstName: "Beto" });
    const { actor, campaign, steps } = await seed([u1.email, u2.email]);
    const { jobs, dispatcher } = fakeDispatcher();
    setCampaignDispatcher(dispatcher);

    const result = await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    expect(result).toEqual({ status: "ok", created: 2, enqueued: 2 });

    const recipients = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id }, include: { emailLog: true } });
    expect(recipients).toHaveLength(2);
    for (const r of recipients) {
      expect(r.status).toBe("queued");
      expect(r.campaignStepId).toBe(steps[0]!.id);
      expect(r.emailLog).toMatchObject({ status: "queued", campaignId: campaign.id, campaignStepId: steps[0]!.id });
      expect(JSON.stringify(r.emailLog)).not.toContain(r.email);
      expect(r.paramsSnapshot).toMatchObject({ email: r.email, userId: r.userId, language: "spanish" });
    }
    expect(jobs).toHaveLength(2);
    const ana = jobs.find((j) => j.to === u1.email)!;
    expect(ana.subject).toBe("Hola Ana");
    expect(ana.html).toContain("Ana");
    expect(ana.html).toContain("unsubscribe");
    expect(ana.from).toContain("LA NETA");
    expect(ana.headers["X-Entity-Ref-ID"]).toBe(ana.emailLogId);
    expect(ana.tags).toContainEqual({ name: "campaign_step_id", value: steps[0]!.id });

    const step = await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } });
    expect(step).toMatchObject({ status: "sending", totalRecipients: 2, queuedCount: 2 });
    expect(step.startedAt).not.toBeNull();
    const reloaded = await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(reloaded.status).toBe("sending"); // rolled up
    expect(reloaded.startedAt).not.toBeNull();

    const [row] = await auditFor(campaign.id);
    expect(row).toMatchObject({ action: "campaign.send", adminId: actor.adminId });
    expect(row!.details).toEqual({ created: 2, enqueued: 2 });
  });

  it("with the default dispatcher nothing is delivered: recipients and EmailLog stay queued", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email]);
    setCampaignDispatcher(noopDispatcher);
    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toMatchObject({ status: "ok", enqueued: 1 });
    const [r] = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id }, include: { emailLog: true } });
    expect(r).toMatchObject({ status: "queued" });
    expect(r!.emailLog).toMatchObject({ status: "queued", sentAt: null, resendMessageId: null });
  });

  it("an address without an account is queued with no EmailLog and a job with emailLogId null", async () => {
    const ghost = `ghost-${fx.token}@example.com`;
    const { actor, campaign, steps } = await seed([ghost], [{}], { allowUnregistered: true });
    const { jobs, dispatcher } = fakeDispatcher();
    setCampaignDispatcher(dispatcher);
    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toMatchObject({ status: "ok", created: 1, enqueued: 1 });
    const [r] = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id } });
    expect(r).toMatchObject({ status: "queued", userId: null, emailLogId: null, email: ghost });
    expect(jobs[0]).toMatchObject({ to: ghost, emailLogId: null, headers: {} });
  });

  it("uses the step's own sender address and the step audience filter", async () => {
    const a = await fx.makeUser({ network: "keep" });
    const b = await fx.makeUser({ network: "drop" });
    const { actor, campaign, steps } = await seed([a.email, b.email], [{ audienceFilter: { network: "keep" }, fromEmail: "promo@example.com" }]);
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { fromName: "Promo" } });
    const { jobs, dispatcher } = fakeDispatcher();
    setCampaignDispatcher(dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    expect(jobs.map((j) => j.to)).toEqual([a.email]);
    expect(jobs[0]!.from).toBe("Promo <promo@example.com>");
  });

  it("refuses a step that isn't draft or scheduled, and an unknown one", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email], [{ status: "waiting" }, { status: "sent" }]);
    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toEqual({ status: "bad_status", current: "waiting" });
    expect(await sendStep(steps[1]!.id, sendAudit(actor, campaign.id), db)).toEqual({ status: "bad_status", current: "sent" });
    expect(await sendStep("00000000-0000-0000-0000-000000000000", sendAudit(actor, campaign.id), db)).toEqual({ status: "not_found" });
  });

  it("only one of two concurrent sends gets the step", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email]);
    const results = await Promise.all([sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db), sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)]);
    expect(results.map((r) => r.status).sort()).toEqual(["bad_status", "ok"]);
    expect(await db.campaignRecipient.count({ where: { campaignId: campaign.id } })).toBe(1);
  });

  it("an empty audience fails the step, rolls the campaign up to failed and is audited", async () => {
    const { actor, campaign, steps } = await seed([`nobody-${fx.token}@example.com`]);
    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toEqual({ status: "no_recipients" });
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("failed");
    const c = await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c.status).toBe("failed");
    expect(c.completedAt).not.toBeNull();
    const [row] = await auditFor(campaign.id);
    expect(row!.details).toMatchObject({ error: "Audience resolved to 0 recipients", created: 0 });
  });

  it("a dispatcher failure propagates and leaves the recipients queued", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email]);
    setCampaignDispatcher({ enqueueRecipients: async () => { throw new Error("queue down"); }, drain: async () => 0 });
    await expect(sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).rejects.toThrow("queue down");
    const [r] = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id } });
    expect(r!.status).toBe("queued");
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("sending");
  });
});

describe("cancel", () => {
  it("cancelStep fails its open recipients, drains its jobs, cancels only that step and rolls up", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email], [{}, { status: "scheduled" }]);
    const { drains, dispatcher } = fakeDispatcher(3);
    setCampaignDispatcher(dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);

    expect(await cancelStep(actor, campaign.id, steps[0]!.id, db)).toEqual({ status: "ok", drained: 3 });
    expect(drains).toEqual([{ stepId: steps[0]!.id }]);
    const [r] = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id } });
    expect(r).toMatchObject({ status: "failed", errorMessage: "Step canceled" });
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("canceled");
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[1]!.id } })).status).toBe("scheduled");
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("scheduled");
    expect((await auditFor(steps[0]!.id))[0]).toMatchObject({ action: "campaign_step.cancel", targetType: "CampaignStep" });

    expect(await cancelStep(actor, campaign.id, steps[0]!.id, db)).toEqual({ status: "bad_status", current: "canceled" });
    expect(await cancelStep(actor, campaign.id, "00000000-0000-0000-0000-000000000000", db)).toEqual({ status: "not_found" });
    expect(await cancelStep(actor, "00000000-0000-0000-0000-000000000000", steps[1]!.id, db)).toEqual({ status: "not_found" });
  });

  it("cancelCampaign cancels every open step, fails open recipients (also those without a step) and is audited", async () => {
    const u = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u.email], [{}, { status: "waiting" }, { status: "sent" }]);
    const { drains, dispatcher } = fakeDispatcher(2);
    setCampaignDispatcher(dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    await db.campaignRecipient.create({ data: { campaignId: campaign.id, email: `legacy-${fx.token}@example.com`, status: "pending" } });

    // two open steps + the campaign-level drain
    expect(await cancelCampaign(actor, campaign.id, db)).toEqual({ status: "ok", drained: 6 });
    expect(drains).toHaveLength(3);
    const states = await db.campaignStep.findMany({ where: { campaignId: campaign.id }, orderBy: { ordinal: "asc" } });
    expect(states.map((s) => s.status)).toEqual(["canceled", "canceled", "sent"]);
    const recipients = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id }, orderBy: { createdAt: "asc" } });
    expect(recipients.map((r) => [r.status, r.errorMessage])).toEqual([["failed", "Step canceled"], ["failed", "Campaign canceled"]]);
    const c = await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } });
    expect(c.status).toBe("canceled");
    expect(c.completedAt).not.toBeNull();
    expect((await auditFor(campaign.id)).map((a) => a.action)).toEqual(["campaign.send", "campaign.cancel"]);

    expect(await cancelCampaign(actor, campaign.id, db)).toEqual({ status: "bad_status", current: "canceled" });
    expect(await cancelCampaign(actor, "00000000-0000-0000-0000-000000000000", db)).toEqual({ status: "not_found" });
  });
});

describe("rollUpCampaignStatus", () => {
  async function rollUp(statuses: NonNullable<StepSeed["status"]>[]) {
    const { campaign } = await seed([], statuses.map((status) => ({ status })));
    const result = await rollUpCampaignStatus(campaign.id, db);
    return { result, campaign: await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } }) };
  }

  it.each([
    [["sent", "failed"], "sent"],
    [["canceled", "canceled"], "canceled"],
    [["failed", "canceled"], "failed"],
    [["sent", "sending"], "sending"],
    [["sent", "scheduled"], "scheduled"],
    [["sent", "waiting"], "scheduled"],
    [["draft", "draft"], "draft"],
    [["sent", "draft"], "draft"],
  ] as const)("%j -> %s", async (statuses, expected) => {
    const { result, campaign } = await rollUp([...statuses]);
    expect(result).toBe(expected);
    expect(campaign.status).toBe(expected);
    if (["sent", "failed", "canceled"].includes(expected)) expect(campaign.completedAt).not.toBeNull();
    if (expected === "sending") expect(campaign.startedAt).not.toBeNull();
  });

  it("returns null for a campaign without steps and leaves it alone", async () => {
    const { campaign } = await seed([], []);
    expect(await rollUpCampaignStatus(campaign.id, db)).toBeNull();
  });
});

describe("step chain", () => {
  it("propagateStepCompletion schedules waiting children at completedAt + offset, only after success", async () => {
    const completedAt = new Date("2030-01-01T10:00:00Z");
    const { campaign, steps } = await seed([], [{ status: "sent", completedAt }]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 2, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 90 },
    });
    expect(await computeStepScheduledFor(child.id, db)).toEqual(new Date("2030-01-01T11:30:00Z"));
    expect(await propagateStepCompletion(steps[0]!.id, db)).toBe(1);
    const after = await db.campaignStep.findUniqueOrThrow({ where: { id: child.id } });
    expect(after).toMatchObject({ status: "scheduled", scheduledFor: new Date("2030-01-01T11:30:00Z") });
    expect(await propagateStepCompletion(steps[0]!.id, db)).toBe(0); // idempotent

    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { status: "failed" } });
    await db.campaignStep.update({ where: { id: child.id }, data: { status: "waiting", scheduledFor: null } });
    expect(await propagateStepCompletion(steps[0]!.id, db)).toBe(0);
    expect(await computeStepScheduledFor(child.id, db)).toBeNull(); // parent not sent
    expect(await computeStepScheduledFor("00000000-0000-0000-0000-000000000000", db)).toBeNull();
  });

  it("computeStepScheduledFor returns scheduledFor for absolute steps", async () => {
    const when = new Date("2031-05-05T05:00:00Z");
    const { steps } = await seed([], [{}]);
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { scheduledFor: when } });
    expect(await computeStepScheduledFor(steps[0]!.id, db)).toEqual(when);
  });
});

describe("recordRecipientResult", () => {
  async function sentCampaign(emails: string[], steps: StepSeed[] = [{}]) {
    const s = await seed(emails, steps);
    setCampaignDispatcher(fakeDispatcher().dispatcher);
    await sendStep(s.steps[0]!.id, sendAudit(s.actor, s.campaign.id), db);
    const recipients = await db.campaignRecipient.findMany({ where: { campaignId: s.campaign.id }, orderBy: { email: "asc" } });
    return { ...s, recipients };
  }

  it("moves forward only and bumps campaign and step counters once", async () => {
    const u = await fx.makeUser();
    const { campaign, steps, recipients } = await sentCampaign([u.email]);
    const logId = recipients[0]!.emailLogId!;

    expect(await recordRecipientResult(logId, "sent", null, db)).toBe(campaign.id);
    await recordRecipientResult(logId, "delivered", null, db);
    await recordRecipientResult(logId, "sent", null, db); // backwards: ignored
    await recordRecipientResult(logId, "delivered", null, db); // same rank: ignored

    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipients[0]!.id } })).status).toBe("delivered");
    expect(await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await recordRecipientResult("00000000-0000-0000-0000-000000000000", "sent", null, db)).toBeNull();
  });

  it("when every recipient is done the step is sent, its waiting child is scheduled and the campaign rolls up", async () => {
    const u = await fx.makeUser();
    const { campaign, steps, recipients } = await sentCampaign([u.email], [{}, { status: "waiting", triggerType: "relative_to_previous", offsetMinutes: 60 }]);
    await db.campaignStep.update({ where: { id: steps[1]!.id }, data: { offsetFromStepId: steps[0]!.id } });

    await recordRecipientResult(recipients[0]!.emailLogId!, "sent", null, db);
    const step1 = await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } });
    expect(step1.status).toBe("sent");
    expect(step1.completedAt).not.toBeNull();
    const child = await db.campaignStep.findUniqueOrThrow({ where: { id: steps[1]!.id } });
    expect(child.status).toBe("scheduled");
    expect(child.scheduledFor!.getTime()).toBe(step1.completedAt!.getTime() + 60 * 60_000);
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("scheduled");
  });

  it("a step where everything failed ends failed and does not release its children", async () => {
    const u = await fx.makeUser();
    const { campaign, steps, recipients } = await sentCampaign([u.email], [{}, { status: "waiting", triggerType: "relative_to_previous", offsetMinutes: 5 }]);
    await db.campaignStep.update({ where: { id: steps[1]!.id }, data: { offsetFromStepId: steps[0]!.id } });
    await recordRecipientResult(recipients[0]!.emailLogId!, "failed", "boom", db);
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipients[0]!.id } }))).toMatchObject({ status: "failed", errorMessage: "boom" });
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("failed");
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[1]!.id } })).status).toBe("waiting");
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).failedCount).toBe(1);
  });

  it("a campaign finishes only when its last recipient does", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { campaign, steps, recipients } = await sentCampaign([u1.email, u2.email]);
    await recordRecipientResult(recipients[0]!.emailLogId!, "sent", null, db);
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("sending");
    await recordRecipientResult(recipients[1]!.emailLogId!, "bounced", null, db);
    expect((await db.campaignStep.findUniqueOrThrow({ where: { id: steps[0]!.id } })).status).toBe("sent"); // one was sent
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("sent");
  });

  it("legacy recipients without a step finish the campaign when none are open", async () => {
    const u = await fx.makeUser();
    const { campaign } = await seed([u.email], []);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sending" } });
    const log = await db.emailLog.create({ data: { userId: u.id, subject: "s", campaignId: campaign.id } });
    await db.campaignRecipient.create({ data: { campaignId: campaign.id, email: u.email, userId: u.id, emailLogId: log.id, status: "queued" } });
    await recordRecipientResult(log.id, "sent", null, db);
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("sent");
  });
});

describe("stats", () => {
  it("getCampaignStats counts by status and computes rates; getCampaignStepStats sums the steps", async () => {
    const { campaign, steps } = await seed([], [{}, {}]);
    const mk = (n: number, status: "delivered" | "opened" | "clicked" | "bounced" | "pending") =>
      db.campaignRecipient.createMany({ data: Array.from({ length: n }, (_, i) => ({ campaignId: campaign.id, campaignStepId: steps[0]!.id, email: `${status}${i}-${fx.token}@example.com`, status })) });
    await mk(2, "delivered");
    await mk(1, "opened");
    await mk(1, "clicked");
    await mk(1, "bounced");
    await mk(1, "pending");
    const stats = await getCampaignStats(campaign.id, db);
    expect(stats).toMatchObject({ total: 6, delivered: 2, opened: 1, clicked: 1, bounced: 1, pending: 1, sent: 0 });
    expect(stats.deliveryRate).toBeCloseTo(4 / 6);
    expect(stats.openRate).toBeCloseTo(1 / 4);
    expect(stats.clickRate).toBeCloseTo(1 / 4);
    expect(await getCampaignStats("00000000-0000-0000-0000-000000000000", db)).toMatchObject({ total: 0, deliveryRate: 0, openRate: 0 });

    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { sentCount: 3, openedCount: 1 } });
    await db.campaignStep.update({ where: { id: steps[1]!.id }, data: { sentCount: 2 } });
    const stepStats = await getCampaignStepStats(campaign.id, db);
    expect(stepStats.steps.map((s) => s.ordinal)).toEqual([1, 2]);
    expect(stepStats.aggregate).toMatchObject({ sentCount: 5, openedCount: 1, failedCount: 0 });
  });
});
