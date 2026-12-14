import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { CampaignQueueUnavailableError, setCampaignDispatcher, type CampaignDispatcher, type CampaignEmailJob } from "./dispatcher";
import {
  campaignStatusForEvent,
  cancelCampaign,
  cancelStep,
  computeStepScheduledFor,
  countersFor,
  getCampaignStats,
  getCampaignStepStats,
  propagateStepCompletion,
  recordRecipientResult,
  recordRecipientResultById,
  recoverStuckCampaigns,
  rollUpCampaignStatus,
  runDueSteps,
  runStepFanOut,
  sendStep,
  settleWaitingStep,
  STUCK_RECIPIENT_MS,
  STUCK_STEP_MS,
} from "./service";
import { auditFor, createFixture, db } from "./test-support";

const fx = createFixture();

/** Records what the dispatcher got. `removed` lists the recipient ids whose jobs were removed. */
function fakeDispatcher(opts: { failStart?: boolean; failEnqueue?: boolean } = {}) {
  const jobs: CampaignEmailJob[] = [];
  const requeued: CampaignEmailJob[] = [];
  const started: string[] = [];
  const removed: string[] = [];
  const dispatcher: CampaignDispatcher = {
    async startStep(stepId) {
      if (opts.failStart) throw new CampaignQueueUnavailableError();
      started.push(stepId);
    },
    async enqueueRecipients(batch) {
      if (opts.failEnqueue) throw new Error("redis down");
      jobs.push(...batch);
    },
    async requeueRecipients(batch) {
      requeued.push(...batch);
    },
    async removeRecipientJobs(ids) {
      removed.push(...ids);
      return ids.length;
    },
  };
  return { jobs, requeued, started, removed, dispatcher };
}

beforeAll(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});
beforeEach(() => setCampaignDispatcher(fakeDispatcher().dispatcher));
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
  scheduledFor?: Date;
  startedAt?: Date;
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
          scheduledFor: s.scheduledFor, startedAt: s.startedAt,
        },
      }),
    );
  }
  return { admin, actor, campaign, steps: created };
}

const sendAudit = (actor: Parameters<typeof sendStep>[1]["actor"], targetId: string) => ({
  actor, action: "campaign.send", targetId, targetType: "Campaign", details: (r: { audience: number }) => ({ ...r }),
});

/** sendStep, then the worker's fan-out, with a fake dispatcher; returns what it queued. */
async function sendAndFanOut(stepId: string, actor: Parameters<typeof sendStep>[1]["actor"], targetId: string) {
  const fake = fakeDispatcher();
  setCampaignDispatcher(fake.dispatcher);
  const sent = await sendStep(stepId, sendAudit(actor, targetId), db);
  const fanOut = sent.status === "ok" ? await runStepFanOut(stepId, db) : null;
  return { sent, fanOut, ...fake };
}

/** The worker sent every queued email of the step (what processEmailJob reports). */
async function workerSendsAll(stepId: string) {
  const queued = await db.campaignRecipient.findMany({ where: { campaignStepId: stepId, status: "queued" }, select: { emailLogId: true } });
  for (const r of queued) await recordRecipientResult(r.emailLogId!, "sent", null, db);
}

const stepOf = (id: string) => db.campaignStep.findUniqueOrThrow({ where: { id } });
const campaignOf = (id: string) => db.campaign.findUniqueOrThrow({ where: { id } });

describe("sendStep and the fan-out", () => {
  it("send claims the step and queues its fan-out; the fan-out creates recipients, EmailLog rows and rendered jobs", async () => {
    const u1 = await fx.makeUser({ firstName: "Ana" });
    const u2 = await fx.makeUser({ firstName: "Beto" });
    const { actor, campaign, steps } = await seed([u1.email, u2.email], [{ subject: "Tom & {{firstName}}" }]);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);

    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toEqual({ status: "ok", audience: 2 });
    expect(fake.started).toEqual([steps[0]!.id]);
    expect(await db.campaignRecipient.count({ where: { campaignId: campaign.id } })).toBe(0); // nothing in the request
    expect((await stepOf(steps[0]!.id)).status).toBe("sending");
    expect((await campaignOf(campaign.id)).status).toBe("sending");
    expect((await auditFor(campaign.id))[0]).toMatchObject({ action: "campaign.send", details: { audience: 2 } });

    expect(await runStepFanOut(steps[0]!.id, db)).toEqual({ status: "ok", created: 2, enqueued: 2 });
    const recipients = await db.campaignRecipient.findMany({ where: { campaignId: campaign.id }, include: { emailLog: true } });
    expect(recipients.map((r) => r.status)).toEqual(["queued", "queued"]);
    for (const r of recipients) expect(r.emailLog).toMatchObject({ status: "queued", campaignStepId: steps[0]!.id });
    expect(await stepOf(steps[0]!.id)).toMatchObject({ totalRecipients: 2, queuedCount: 2, status: "sending" });

    const ana = fake.jobs.find((j) => j.to === u1.email)!;
    expect(ana.subject).toBe("Tom & Ana"); // not HTML-escaped
    expect(ana.html).toContain("Ana");
    expect(ana.headers).toMatchObject({ "X-Entity-Ref-ID": ana.emailLogId, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" });
    expect(ana.headers!["List-Unsubscribe"]).toMatch(/^<https?:\/\/.+>$/);
    expect(ana.tags).toContainEqual({ name: "email_log_id", value: ana.emailLogId });
  });

  it("the fan-out can run again after a crash: no duplicate recipients or jobs", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const { jobs } = await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { totalRecipients: 0 } }); // as if it died before the end
    expect(await runStepFanOut(steps[0]!.id, db)).toMatchObject({ status: "ok", created: 0, enqueued: 0 });
    expect(await db.campaignRecipient.count({ where: { campaignStepId: steps[0]!.id } })).toBe(1);
    expect(jobs).toHaveLength(1);
  });

  it("step 2 sends to the same people as step 1 (the old campaign-wide unique dropped them)", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email], [{}, {}]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const second = await sendAndFanOut(steps[1]!.id, actor, campaign.id);
    expect(second.fanOut).toMatchObject({ created: 1, enqueued: 1 });
    expect(await db.campaignRecipient.count({ where: { campaignId: campaign.id, email: u1.email } })).toBe(2);
  });

  it("only users who accept marketing email; the step filter narrows the audience; the step's sender is quoted", async () => {
    const yes = await fx.makeUser({ firstName: "Si" });
    const noPromo = await fx.makeUser({ promotions: false });
    const noAlerts = await fx.makeUser({ alerts: false });
    const { actor, campaign, steps } = await seed([yes.email, noPromo.email, noAlerts.email], [{ fromEmail: "news@laneta.mx" }]);
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { fromName: 'La "Neta" <x>' } });
    const { sent, jobs } = await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    expect(sent).toEqual({ status: "ok", audience: 1 });
    expect(jobs.map((j) => j.to)).toEqual([yes.email]);
    expect(jobs[0]!.from).toBe('"La Neta x" <news@laneta.mx>');

    const filtered = await seed([yes.email], [{ audienceFilter: { network: "nobody" } }]);
    expect(await sendStep(filtered.steps[0]!.id, sendAudit(filtered.actor, filtered.campaign.id), db)).toEqual({ status: "no_recipients" });
  });

  it("only one of two concurrent sends gets the step", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const results = await Promise.all([sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db), sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)]);
    expect(results.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(results.filter((r) => r.status === "bad_status")).toHaveLength(1);
  });

  it("an empty audience fails the step, cancels the steps that follow it, rolls the campaign up and is audited", async () => {
    const { actor, campaign, steps } = await seed(["nobody-" + fx.token + "@example.com"], [{}]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 2, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 5 },
    });
    expect(await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).toEqual({ status: "no_recipients" });
    expect((await stepOf(steps[0]!.id)).status).toBe("failed");
    expect((await stepOf(child.id)).status).toBe("canceled");
    expect((await campaignOf(campaign.id)).status).toBe("failed");
    expect((await auditFor(campaign.id))[0]).toMatchObject({ details: { audience: 0, error: "Audience resolved to 0 recipients" } });
  });

  it("without Redis the claim is undone and the error is thrown", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email], [{ status: "scheduled", scheduledFor: new Date(Date.now() + 3_600_000) }]);
    setCampaignDispatcher(fakeDispatcher({ failStart: true }).dispatcher);
    await expect(sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db)).rejects.toBeInstanceOf(CampaignQueueUnavailableError);
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "scheduled", startedAt: null });
    // the claim was audited with it, and so was the undo
    expect((await auditFor(campaign.id)).map((a) => a.action).sort()).toEqual(["campaign.send", "campaign.send.undone"]);
  });

  it("a failing render fails that recipient only; a step where every render fails ends failed instead of staying sending", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { html: "{{x}}" } });
    const render = await import("./templates");
    const spy = (await import("vitest")).vi.spyOn(render, "renderTemplate").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      await runStepFanOut(steps[0]!.id, db);
    } finally {
      spy.mockRestore();
    }
    expect(await db.campaignRecipient.findFirst({ where: { campaignStepId: steps[0]!.id } })).toMatchObject({ status: "failed", errorMessage: "render: boom" });
    expect((await stepOf(steps[0]!.id)).status).toBe("failed");
    expect(fake.jobs).toHaveLength(0);
  });

  it("the fan-out stops when the step is canceled, and never moves a canceled recipient back to queued", async () => {
    const users = await Promise.all(Array.from({ length: 3 }, () => fx.makeUser()));
    const { actor, campaign, steps } = await seed(users.map((u) => u.email));
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    await cancelStep(actor, campaign.id, steps[0]!.id, db);
    expect(await runStepFanOut(steps[0]!.id, db)).toEqual({ status: "skipped", current: "canceled" });
    expect(fake.jobs).toHaveLength(0);
  });
});

describe("runDueSteps", () => {
  it("starts due scheduled steps only, each once, and rolls their campaigns up", async () => {
    const u1 = await fx.makeUser();
    const past = new Date(Date.now() - 60_000);
    const due = await seed([u1.email], [{ status: "scheduled", scheduledFor: past }]);
    const later = await seed([u1.email], [{ status: "scheduled", scheduledFor: new Date(Date.now() + 3_600_000) }]);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);

    const [a, b] = await Promise.all([runDueSteps(1000, db), runDueSteps(1000, db)]);
    expect(fake.started.filter((id) => id === due.steps[0]!.id)).toHaveLength(1);
    expect(a + b).toBeGreaterThanOrEqual(1);
    expect((await stepOf(due.steps[0]!.id)).status).toBe("sending");
    expect((await campaignOf(due.campaign.id)).status).toBe("sending");
    expect((await stepOf(later.steps[0]!.id)).status).toBe("scheduled");
  });

  it("a step whose fan-out can't be queued goes back to scheduled", async () => {
    const u1 = await fx.makeUser();
    const due = await seed([u1.email], [{ status: "scheduled", scheduledFor: new Date(Date.now() - 60_000) }]);
    setCampaignDispatcher(fakeDispatcher({ failStart: true }).dispatcher);
    await runDueSteps(1000, db);
    expect(await stepOf(due.steps[0]!.id)).toMatchObject({ status: "scheduled", startedAt: null });
  });
});

describe("cancel", () => {
  it("cancelStep removes the queued jobs, fails open recipients, cancels the steps that follow it and rolls up", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email, u2.email], [{}, {}]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 3, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 5 },
    });
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);

    const result = await cancelStep(actor, campaign.id, steps[0]!.id, db);
    expect(result).toEqual({ status: "ok", drained: 2 });
    expect(fake.removed).toHaveLength(2);
    expect(await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id }, select: { status: true, errorMessage: true } })).toEqual([
      { status: "failed", errorMessage: "Step canceled" },
      { status: "failed", errorMessage: "Step canceled" },
    ]);
    expect((await stepOf(steps[0]!.id)).status).toBe("canceled");
    expect((await stepOf(child.id)).status).toBe("canceled");
    expect((await stepOf(steps[1]!.id)).status).toBe("draft");
    expect((await auditFor(steps[0]!.id)).map((a) => a.action)).toEqual(["campaign_step.cancel"]);
    expect(await cancelStep(actor, campaign.id, steps[0]!.id, db)).toEqual({ status: "bad_status", current: "canceled" });
  });

  it("cancelCampaign cancels every open step, fails open recipients and is audited", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email], [{}, { status: "scheduled", scheduledFor: new Date(Date.now() + 3_600_000) }]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    expect(await cancelCampaign(actor, campaign.id, db)).toEqual({ status: "ok", drained: 1 });
    expect((await db.campaignStep.findMany({ where: { campaignId: campaign.id } })).map((s) => s.status)).toEqual(["canceled", "canceled"]);
    expect(await db.campaignRecipient.findFirst({ where: { campaignId: campaign.id } })).toMatchObject({ status: "failed", errorMessage: "Campaign canceled" });
    expect((await campaignOf(campaign.id)).status).toBe("canceled");
    expect((await auditFor(campaign.id)).map((a) => a.action)).toContain("campaign.cancel");
  });
});

describe("recordRecipientResult", () => {
  it("counters are a funnel: an open that arrives first also counts as sent and delivered", () => {
    expect(countersFor("queued", "opened")).toEqual(["sent", "delivered", "opened"]);
    expect(countersFor("sent", "clicked")).toEqual(["delivered", "opened", "clicked"]);
    expect(countersFor("queued", "bounced")).toEqual(["sent", "bounced"]);
    expect(countersFor("delivered", "bounced")).toEqual(["bounced"]);
    expect(countersFor("queued", "failed")).toEqual(["failed"]);
    expect(countersFor("opened", "delivered")).toEqual([]);
    expect(countersFor("bounced", "failed")).toEqual([]);
    expect(campaignStatusForEvent("email.complained")).toBe("bounced");
    expect(campaignStatusForEvent("email.delivery_delayed")).toBeNull();
  });

  it("moves forward only, counts once even when results race, and a late event changes nothing", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const r = await db.campaignRecipient.findFirstOrThrow({ where: { campaignStepId: steps[0]!.id } });

    await Promise.all([recordRecipientResult(r.emailLogId!, "sent", null, db), recordRecipientResult(r.emailLogId!, "delivered", null, db)]);
    await recordRecipientResult(r.emailLogId!, "sent", null, db);
    await recordRecipientResult(r.emailLogId!, "delivered", null, db);
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: r.id } })).status).toBe("delivered");
    expect(await stepOf(steps[0]!.id)).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1 });
    expect(await recordRecipientResult("00000000-0000-0000-0000-000000000000", "sent", null, db)).toBeNull();
  });

  it("when every recipient is done the step is sent, the step after it is scheduled and the campaign rolls up", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 2, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 30 },
    });
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    await workerSendsAll(steps[0]!.id);
    const parent = await stepOf(steps[0]!.id);
    expect(parent.status).toBe("sent");
    const released = await stepOf(child.id);
    expect(released.status).toBe("scheduled");
    expect(released.scheduledFor!.getTime()).toBe(parent.completedAt!.getTime() + 30 * 60_000);
    expect((await campaignOf(campaign.id)).status).toBe("scheduled");
  });

  it("a step where everything failed ends failed and cancels the steps that follow it", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 2, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 30 },
    });
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const r = await db.campaignRecipient.findFirstOrThrow({ where: { campaignStepId: steps[0]!.id } });
    await recordRecipientResult(r.emailLogId!, "failed", "bad address", db);
    expect((await stepOf(steps[0]!.id)).status).toBe("failed");
    expect((await stepOf(child.id)).status).toBe("canceled");
    expect((await campaignOf(campaign.id)).status).toBe("failed");
  });
});

describe("relative steps", () => {
  it("settleWaitingStep schedules a step whose parent was already sent, cancels one whose parent failed", async () => {
    const done = new Date(Date.now() - 10 * 60_000);
    const { campaign, steps } = await seed([], [{ status: "sent", completedAt: done }, { status: "failed", completedAt: done }]);
    const mk = (parent: string, ordinal: number) =>
      db.campaignStep.create({ data: { campaignId: campaign.id, ordinal, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: parent, offsetMinutes: 60 } });
    const afterSent = await mk(steps[0]!.id, 3);
    const afterFailed = await mk(steps[1]!.id, 4);
    expect(await settleWaitingStep(afterSent.id, db)).toBe("scheduled");
    expect((await stepOf(afterSent.id)).scheduledFor!.getTime()).toBe(done.getTime() + 60 * 60_000);
    expect(await settleWaitingStep(afterFailed.id, db)).toBe("canceled");
    expect(await computeStepScheduledFor(afterSent.id, db)).toEqual(new Date(done.getTime() + 60 * 60_000));
  });

  it("propagateStepCompletion only releases waiting children of a sent step", async () => {
    const { campaign, steps } = await seed([], [{ status: "sent", completedAt: new Date() }]);
    const child = await db.campaignStep.create({
      data: { campaignId: campaign.id, ordinal: 2, subject: "s", html: "h", status: "waiting", triggerType: "relative_to_previous", offsetFromStepId: steps[0]!.id, offsetMinutes: 1 },
    });
    expect(await propagateStepCompletion(steps[0]!.id, db)).toBe(1);
    expect(await propagateStepCompletion(steps[0]!.id, db)).toBe(0);
    expect((await stepOf(child.id)).status).toBe("scheduled");
  });

  it("rollUpCampaignStatus follows the steps", async () => {
    const { campaign } = await seed([], [{ status: "sent" }, { status: "canceled" }]);
    expect(await rollUpCampaignStatus(campaign.id, db)).toBe("sent");
    expect((await campaignOf(campaign.id)).completedAt).not.toBeNull();
  });
});

describe("recoverStuckCampaigns", () => {
  it("re-queues a step stuck while creating recipients, and recipients stuck queued; records results the worker sent but couldn't record", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email, u2.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const [r1, r2] = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id }, orderBy: { email: "asc" } });
    await db.emailLog.update({ where: { id: r1!.emailLogId! }, data: { status: "sent" } }); // sent, result lost
    const old = new Date(Date.now() - STUCK_RECIPIENT_MS - 60_000);
    await db.campaignRecipient.updateMany({ where: { campaignStepId: steps[0]!.id }, data: { updatedAt: old } });

    const stuckStep = await seed([u1.email], [{ status: "sending", startedAt: new Date(Date.now() - STUCK_STEP_MS - 60_000) }]);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);
    const result = await recoverStuckCampaigns(db);
    expect(fake.started).toContain(stuckStep.steps[0]!.id);
    expect(fake.requeued.map((j) => j.campaignRecipientId)).toEqual([r2!.id]);
    expect(fake.requeued[0]!.emailLogId).toBe(r2!.emailLogId);
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: r1!.id } })).status).toBe("sent");
    expect(result).toMatchObject({ recipients: 1 });
  });
});

describe("stats", () => {
  it("rates count everyone who got at least that far; step stats sum the steps", async () => {
    const { campaign, steps } = await seed([], [{}]);
    const statuses = ["delivered", "opened", "clicked", "bounced"] as const;
    for (const [i, status] of statuses.entries()) {
      await db.campaignRecipient.create({ data: { campaignId: campaign.id, campaignStepId: steps[0]!.id, email: `s${i}-${fx.token}@example.com`, status } });
    }
    const stats = await getCampaignStats(campaign.id, db);
    expect(stats).toMatchObject({ total: 4, delivered: 1, opened: 1, clicked: 1, bounced: 1 });
    expect(stats.deliveryRate).toBeCloseTo(3 / 4);
    expect(stats.openRate).toBeCloseTo(2 / 3); // opened + clicked of those reached
    expect(stats.clickRate).toBeCloseTo(1 / 3);
    const stepStats = await getCampaignStepStats(campaign.id, db);
    expect(stepStats.steps).toHaveLength(1);
    expect(stepStats.aggregate).toHaveProperty("sentCount", 0);
  });
});

describe("review fixes", () => {
  it("a campaign that has sent never rolls back to draft while a later step is still a draft", async () => {
    const u1 = await fx.makeUser();
    const { campaign } = await seed([u1.email], [{ status: "sent", completedAt: new Date() }, { status: "draft" }]);
    expect(await rollUpCampaignStatus(campaign.id, db)).toBe("sent");
    expect((await campaignOf(campaign.id)).completedAt).not.toBeNull();
    // before any step ran, drafts still make a draft campaign
    const other = await seed([u1.email], [{ status: "draft" }, { status: "draft" }]);
    expect(await rollUpCampaignStatus(other.campaign.id, db)).toBe("draft");
  });

  it("a finished campaign that sends again is 'sending' with completedAt cleared", async () => {
    const u1 = await fx.makeUser();
    const { campaign } = await seed([u1.email], [{ status: "sent", completedAt: new Date() }, { status: "sending" }]);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sent", completedAt: new Date() } });
    expect(await rollUpCampaignStatus(campaign.id, db)).toBe("sending");
    expect((await campaignOf(campaign.id)).completedAt).toBeNull();
  });

  it("a canceled campaign stays canceled when a step result rolls the status up later", async () => {
    const u1 = await fx.makeUser();
    const { campaign } = await seed([u1.email], [{ status: "sent", completedAt: new Date() }]);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "canceled" } });
    expect(await rollUpCampaignStatus(campaign.id, db)).toBe("canceled");
    expect((await campaignOf(campaign.id)).status).toBe("canceled");
  });

  it("cancelCampaign refuses a campaign that already finished", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign } = await seed([u1.email], [{ status: "sent", completedAt: new Date() }]);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sent" } });
    expect(await cancelCampaign(actor, campaign.id, db)).toEqual({ status: "bad_status", current: "sent" });
    expect((await campaignOf(campaign.id)).status).toBe("sent");
  });

  it("a late Resend email.failed doesn't undo a sent or delivered email", async () => {
    expect(countersFor("delivered", "failed")).toEqual([]);
    expect(countersFor("sent", "failed")).toEqual([]);
    expect(countersFor("queued", "failed")).toEqual(["failed"]);

    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const recipient = await db.campaignRecipient.findFirstOrThrow({ where: { campaignStepId: steps[0]!.id } });
    await recordRecipientResult(recipient.emailLogId!, "sent", null, db);
    await recordRecipientResult(recipient.emailLogId!, "delivered", null, db);
    await recordRecipientResult(recipient.emailLogId!, "failed", "late failure", db);
    expect((await db.campaignRecipient.findUniqueOrThrow({ where: { id: recipient.id } })).status).toBe("delivered");
    expect(await campaignOf(campaign.id)).toMatchObject({ sentCount: 1, deliveredCount: 1, failedCount: 0 });
  });

  it("queuedCount is counted with the move, so it is right even when queueing the jobs fails", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email, u2.email]);
    setCampaignDispatcher(fakeDispatcher().dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    setCampaignDispatcher(fakeDispatcher({ failEnqueue: true }).dispatcher);
    await expect(runStepFanOut(steps[0]!.id, db)).rejects.toThrow("redis down");
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "sending", queuedCount: 2 });
    expect(await db.campaignRecipient.count({ where: { campaignStepId: steps[0]!.id, status: "queued" } })).toBe(2);
  });

  it("the fan-out of a step canceled while its recipients were being added fails them and stops", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    // the cancel lands between the last page and totalRecipients
    const audience = await import("./audience");
    const real = audience.forEachAudiencePage;
    const spy = (await import("vitest")).vi.spyOn(audience, "forEachAudiencePage").mockImplementation(async (where, onPage, opts) => {
      await real(where, onPage, opts);
      await cancelStep(actor, campaign.id, steps[0]!.id, db);
    });
    try {
      expect(await runStepFanOut(steps[0]!.id, db)).toEqual({ status: "skipped", current: "canceled" });
    } finally {
      spy.mockRestore();
    }
    expect(await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id }, select: { status: true } })).toEqual([{ status: "failed" }]);
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "canceled", totalRecipients: 0 });
    expect(fake.jobs).toHaveLength(0);
  });
});

describe("second review fixes", () => {
  it("a user who deletes their account mid-send: the worker's result (by recipient id) still ends the step", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email, u2.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const [r1, r2] = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id }, orderBy: { email: "asc" } });
    await recordRecipientResult(r1!.emailLogId!, "sent", null, db);
    // deleteUser removes the user's EmailLogs: the recipient's emailLogId becomes null
    await db.emailLog.deleteMany({ where: { id: r2!.emailLogId! } });
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: r2!.id } })).toMatchObject({ status: "queued", emailLogId: null });

    expect(await recordRecipientResultById(r2!.id, "failed", "Not sent: opted out", db)).toBe(campaign.id);
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: r2!.id } })).toMatchObject({ status: "failed", errorMessage: "Not sent: opted out" });
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "sent", sentCount: 1, failedCount: 1 });
  });

  it("recovery fails a queued recipient whose EmailLog went with a deleted account, so the step ends", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const [r1] = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id } });
    await db.emailLog.deleteMany({ where: { id: r1!.emailLogId! } });
    await db.campaignRecipient.update({ where: { id: r1!.id }, data: { updatedAt: new Date(Date.now() - STUCK_RECIPIENT_MS - 60_000) } });

    await recoverStuckCampaigns(db);
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: r1!.id } })).toMatchObject({ status: "failed", errorMessage: "Not sent: account deleted" });
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "failed" });
  });

  it("recovery fails queued recipients it can't re-queue (step ended), instead of skipping them in every sweep", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const [r1] = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id } });
    // a step that ended with a recipient still queued (e.g. an older bug or a manual fix)
    await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { status: "canceled" } });
    await db.campaignRecipient.update({ where: { id: r1!.id }, data: { updatedAt: new Date(Date.now() - STUCK_RECIPIENT_MS - 60_000) } });
    const fake = fakeDispatcher();
    setCampaignDispatcher(fake.dispatcher);

    await recoverStuckCampaigns(db);
    expect(fake.requeued).toHaveLength(0);
    expect(await db.campaignRecipient.findUniqueOrThrow({ where: { id: r1!.id } })).toMatchObject({ status: "failed", errorMessage: "Not sent: step is canceled" });
    expect(await db.emailLog.findUniqueOrThrow({ where: { id: r1!.emailLogId! } })).toMatchObject({ status: "failed" });
  });

  it("the fan-out and results on the same step run at once without deadlocking", async () => {
    const users = [];
    for (let i = 0; i < 260; i += 1) users.push(await fx.makeUser());
    const { actor, campaign, steps } = await seed(users.map((u) => u.email));
    setCampaignDispatcher(fakeDispatcher().dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);

    // Results for every queued recipient while the fan-out is still queueing the next batches.
    let fanOutDone = false;
    const recorded = new Set<string>();
    const results = (async () => {
      while (!fanOutDone || recorded.size < 260) {
        const queued = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id, status: "queued" }, select: { id: true, emailLogId: true } });
        const fresh = queued.filter((r) => !recorded.has(r.id));
        if (fresh.length === 0 && fanOutDone) break;
        await Promise.all(fresh.map(async (r) => {
          recorded.add(r.id);
          await recordRecipientResult(r.emailLogId!, "sent", null, db);
        }));
      }
    })();
    await runStepFanOut(steps[0]!.id, db).finally(() => (fanOutDone = true));
    await results;
    expect(await stepOf(steps[0]!.id)).toMatchObject({ status: "sent", totalRecipients: 260, queuedCount: 260, sentCount: 260 });
  }, 60_000);

  it("the campaign keeps the sum of its steps' totalRecipients, queuedCount and failedCount (render failures included)", async () => {
    const u1 = await fx.makeUser();
    const u2 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email, u2.email], [{}, {}]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const render = await import("./templates");
    const spy = (await import("vitest")).vi.spyOn(render, "renderTemplate").mockImplementation(() => {
      throw new Error("boom");
    });
    try {
      await sendAndFanOut(steps[1]!.id, actor, campaign.id); // every render fails
    } finally {
      spy.mockRestore();
    }
    expect(await stepOf(steps[1]!.id)).toMatchObject({ status: "failed", totalRecipients: 2, failedCount: 2, queuedCount: 0 });
    expect(await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).toMatchObject({ totalRecipients: 4, queuedCount: 2, failedCount: 2 });
  });

  it("a fan-out whose send was undone (step back to scheduled) removes the rows it added, so the next send reaches everyone", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    setCampaignDispatcher(fakeDispatcher().dispatcher);
    await sendStep(steps[0]!.id, sendAudit(actor, campaign.id), db);
    // the undo (queue error after the job was in fact added) lands while the fan-out runs
    const audience = await import("./audience");
    const real = audience.forEachAudiencePage;
    const spy = (await import("vitest")).vi.spyOn(audience, "forEachAudiencePage").mockImplementation(async (where, onPage, opts) => {
      await real(where, onPage, opts);
      await db.campaignStep.update({ where: { id: steps[0]!.id }, data: { status: "scheduled" } });
    });
    try {
      expect(await runStepFanOut(steps[0]!.id, db)).toEqual({ status: "skipped", current: "scheduled" });
    } finally {
      spy.mockRestore();
    }
    expect(await db.campaignRecipient.count({ where: { campaignStepId: steps[0]!.id } })).toBe(0);

    const again = await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    expect(again.jobs.map((j) => j.to)).toEqual([u1.email]);
  });

  it("a roll-up never overwrites a status another transaction wrote after it read", async () => {
    const u1 = await fx.makeUser();
    const { campaign, steps } = await seed([u1.email], [{ status: "sending" }]);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "scheduled" } });
    // the roll-up reads "scheduled"; a cancel commits before its write
    const read = db.campaign.findUnique.bind(db.campaign);
    const spy = (await import("vitest")).vi.spyOn(db.campaign, "findUnique").mockImplementationOnce((async (args: unknown) => {
      const row = await read(args as never);
      await db.campaign.update({ where: { id: campaign.id }, data: { status: "canceled" } });
      return row;
    }) as never);
    try {
      expect(await rollUpCampaignStatus(campaign.id, db)).toBeNull();
    } finally {
      spy.mockRestore();
    }
    expect((await db.campaign.findUniqueOrThrow({ where: { id: campaign.id } })).status).toBe("canceled");
    expect(steps).toHaveLength(1);
  });

  it("cancel removes the queued jobs only after it committed", async () => {
    const u1 = await fx.makeUser();
    const { actor, campaign, steps } = await seed([u1.email]);
    await sendAndFanOut(steps[0]!.id, actor, campaign.id);
    const [r1] = await db.campaignRecipient.findMany({ where: { campaignStepId: steps[0]!.id } });
    let statusWhenDrained: string | undefined;
    const fake = fakeDispatcher();
    setCampaignDispatcher({
      ...fake.dispatcher,
      async removeRecipientJobs(ids) {
        statusWhenDrained = (await db.campaignRecipient.findUniqueOrThrow({ where: { id: r1!.id } })).status;
        return fake.dispatcher.removeRecipientJobs(ids);
      },
    });
    expect(await cancelCampaign(actor, campaign.id, db)).toEqual({ status: "ok", drained: 1 });
    expect(statusWhenDrained).toBe("failed");
    expect(fake.removed).toEqual([r1!.id]);
  });
});
