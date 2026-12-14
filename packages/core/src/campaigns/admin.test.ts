import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { EmailSender, OutgoingEmail } from "../email";
import {
  campaignRecipientsCsv,
  campaignsCsv,
  createCampaign,
  createCampaignFromTemplate,
  createStep,
  deleteCampaign,
  deleteStep,
  getCampaign,
  getCampaignStatsView,
  listCampaignRecipients,
  listCampaignTemplates,
  listCampaigns,
  listSteps,
  previewCampaign,
  previewStep,
  reorderSteps,
  scheduleCampaign,
  scheduleStep,
  sendCampaign,
  sendCampaignTest,
  sendStepNow,
  sendStepTest,
  unscheduleCampaign,
  unscheduleStep,
  updateCampaign,
  updateStep,
} from "./admin";
import { setCampaignDispatcher, type CampaignDispatcher } from "./dispatcher";
import { runStepFanOut } from "./service";
import { auditFor, createFixture, db } from "./test-support";

const fx = createFixture();
const NOBODY = "00000000-0000-0000-0000-000000000000";
const future = () => new Date(Date.now() + 86_400_000).toISOString();

beforeAll(() => {
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
});
/** No Redis in these tests: the queues only record. */
const recording: CampaignDispatcher = { startStep: async () => {}, enqueueRecipients: async () => {}, requeueRecipients: async () => {}, removeRecipientJobs: async (ids) => ids.length };
beforeEach(() => setCampaignDispatcher(recording));

/** /send, then what the worker does for it (the fan-out). */
async function sendAndFanOut(actor: Parameters<typeof sendCampaign>[0], campaignId: string) {
  const result = await sendCampaign(actor, campaignId, db);
  const [step1] = await listSteps(campaignId, db);
  await runStepFanOut(step1!.id, db);
  return result;
}
afterEach(() => fx.cleanup());
afterAll(() => db.$disconnect());

const base = (emails: string[], extra: object = {}) => ({
  name: ` Launch ${fx.token} `,
  subject: "Hola {{firstName}}",
  html: "<p>{{firstName}}</p>",
  audienceType: "email_list",
  audienceConfig: { emails },
  ...extra,
});

async function newCampaign(extra: object = {}, emails: string[] = [`x-${fx.token}@example.com`]) {
  const { admin, actor } = await fx.makeAdmin();
  const result = await createCampaign(actor, base(emails, extra), db);
  if (result.status !== "ok") throw new Error(`setup failed: ${JSON.stringify(result)}`);
  return { admin, actor, campaign: result.campaign };
}

function fakeSender(result: { ok: true; id: string } | { ok: false; error: string } = { ok: true, id: "re_1" }) {
  const sent: OutgoingEmail[] = [];
  const sender: EmailSender = { async send(email) { sent.push(email); return result; } };
  return { sent, sender };
}

describe("createCampaign", () => {
  it("creates the campaign and its step 1 with the same send fields, trims the name, audits", async () => {
    const { actor, campaign } = await newCampaign();
    expect(campaign).toMatchObject({ name: `Launch ${fx.token}`, status: "draft", fromName: "LA NETA", createdById: actor.adminId, scheduledFor: null });
    const steps = await listSteps(campaign.id, db);
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ ordinal: 1, subject: "Hola {{firstName}}", status: "draft", triggerType: "absolute", audienceFilter: {} });
    const [row] = await auditFor(campaign.id);
    expect(row).toMatchObject({ action: "campaign.create", targetType: "Campaign", adminId: actor.adminId, ipAddress: "203.0.113.9" });
    expect(row!.details).toEqual({ name: campaign.name });
  });

  it("with scheduledFor, campaign and step 1 start scheduled", async () => {
    const when = future();
    const { campaign } = await newCampaign({ scheduledFor: when });
    expect(campaign.status).toBe("scheduled");
    const [step] = await listSteps(campaign.id, db);
    expect(step).toMatchObject({ status: "scheduled", scheduledFor: new Date(when) });
  });

  it.each([
    [{ name: "" }, "name is required"],
    [{ subject: undefined }, "subject is required"],
    [{ html: undefined }, "html is required"],
    [{ html: "<script>x</script>" }, "html must not contain <script> tags"],
    [{ audienceType: undefined }, "audienceType is required"],
    [{ audienceType: "everyone" }, "audienceType must be segment, filter, or email_list"],
    [{ audienceConfig: { emails: [] } }, "email_list requires at least one address"],
    [{ scheduledFor: "not a date" }, "scheduledFor must be a valid ISO date or null"],
  ])("rejects %j with %s and creates nothing", async (override, message) => {
    const { actor } = await fx.makeAdmin();
    const before = await db.campaign.count({ where: { createdById: actor.adminId! } });
    expect(await createCampaign(actor, { ...base(["a@b.co"]), ...override }, db)).toEqual({ status: "invalid", error: message });
    expect(await db.campaign.count({ where: { createdById: actor.adminId! } })).toBe(before);
  });

  it("needs a user to own it (internal API key has none)", async () => {
    expect(await createCampaign({ adminId: null, ipAddress: null }, base(["a@b.co"]), db)).toEqual({ status: "no_admin" });
  });
});

describe("createCampaignFromTemplate", () => {
  it("lists the system templates", () => {
    const items = listCampaignTemplates();
    expect(items.find((i) => i.type === "rewards_program")).toMatchObject({ type: "rewards_program", defaultAudienceType: "segment" });
  });

  it("builds the campaign and its steps from a renderer; scheduledFor schedules step 1", async () => {
    const { actor } = await fx.makeAdmin();
    const when = future();
    const result = await createCampaignFromTemplate(actor, { templateType: "rewards_program", name: "Rewards", scheduledFor: when, subject: "Custom subject" }, db);
    if (result.status !== "ok") throw new Error(JSON.stringify(result));
    expect(result.campaign).toMatchObject({ name: "Rewards", status: "scheduled", subject: "Custom subject", audienceType: "segment", audienceConfig: { segment: "all_subscribers" } });
    const [step] = await listSteps(result.campaign.id, db);
    expect(step).toMatchObject({ ordinal: 1, status: "scheduled", scheduledFor: new Date(when), name: "Announcement" });
    expect(step!.html).toContain("{{unsubscribeUrl}}");
    expect((await auditFor(result.campaign.id))[0]).toMatchObject({ action: "campaign.create_from_template", details: { templateType: "rewards_program", scheduledFor: when } });
  });

  it("validates templateType, name, audience and date", async () => {
    const { actor } = await fx.makeAdmin();
    const unknown = await createCampaignFromTemplate(actor, { templateType: "nope", name: "x" }, db);
    expect(unknown).toMatchObject({ status: "invalid" });
    expect((unknown as { error: string }).error).toMatch(/^Unknown templateType: nope\. Available: .*rewards_program/);
    expect(await createCampaignFromTemplate(actor, { templateType: "rewards_program" }, db)).toEqual({ status: "invalid", error: "name is required" });
    expect(await createCampaignFromTemplate(actor, { templateType: "rewards_program", name: "x", audienceType: "email_list", audienceConfig: {} }, db)).toEqual({ status: "invalid", error: "email_list requires at least one address" });
    expect(await createCampaignFromTemplate(actor, { templateType: "rewards_program", name: "x", scheduledFor: "zzz" }, db)).toEqual({ status: "invalid", error: "scheduledFor must be a valid ISO date or null" });
    expect(await createCampaignFromTemplate({ adminId: null, ipAddress: null }, { templateType: "rewards_program", name: "x" }, db)).toEqual({ status: "no_admin" });
  });
});

describe("list and get", () => {
  it("filters by status, search and creator; sorts; pages; exports CSV", async () => {
    const { actor } = await fx.makeAdmin();
    for (const name of ["Alpha", "Beta", "Gamma"]) await createCampaign(actor, { ...base(["a@b.co"]), name: `${name} ${fx.token}` }, db);
    const beta = await db.campaign.findFirstOrThrow({ where: { createdById: actor.adminId!, name: { startsWith: "Beta" } } });
    await db.campaign.update({ where: { id: beta.id }, data: { status: "canceled" } });

    const q = (s: string) => new URLSearchParams(`createdById=${actor.adminId}&${s}`);
    expect((await listCampaigns(q(""), db)).total).toBe(3);
    expect((await listCampaigns(q("status=canceled"), db)).items.map((c) => c.id)).toEqual([beta.id]);
    expect((await listCampaigns(q("status=canceled,draft,bogus"), db)).total).toBe(3);
    expect((await listCampaigns(q("search=gamma"), db)).items).toHaveLength(1);
    const sorted = await listCampaigns(q("sortBy=name&sortDir=asc&limit=2&page=2"), db);
    expect(sorted).toMatchObject({ page: 2, limit: 2, total: 3, totalPages: 2 });
    expect(sorted.items.map((c) => c.name.split(" ")[0])).toEqual(["Gamma"]);
    expect(sorted.items[0]!.createdBy).toMatchObject({ id: actor.adminId });
    expect((await listCampaigns(q("sentFrom=2999-01-01"), db)).total).toBe(0);

    const csv = campaignsCsv((await listCampaigns(q("sortBy=name&sortDir=asc"), db)).items).split("\n");
    expect(csv[0]).toBe("id,name,subject,status,audienceType,totalRecipients,sentCount,deliveredCount,openedCount,clickedCount,bouncedCount,createdByEmail,createdAt,startedAt,completedAt");
    expect(csv).toHaveLength(4);
  });

  it("getCampaign includes creator and ordered steps; null when unknown", async () => {
    const { campaign } = await newCampaign();
    await createStep((await fx.makeAdmin()).actor, campaign.id, { subject: "two", html: "<p>2</p>" }, db);
    const got = await getCampaign(campaign.id, db);
    expect(got!.steps.map((s) => s.ordinal)).toEqual([1, 2]);
    expect(got!.createdBy).toHaveProperty("email");
    expect(await getCampaign(NOBODY, db)).toBeNull();
  });
});

describe("updateCampaign", () => {
  it("edits a draft, copies send fields to step 1 and audits the fields", async () => {
    const { actor, campaign } = await newCampaign();
    const result = await updateCampaign(actor, campaign.id, { subject: "New", html: "<b>new</b>", staticParams: { a: 1 }, name: " Renamed ", junk: 1 }, db);
    expect(result).toMatchObject({ status: "ok", campaign: { subject: "New", name: "Renamed" } });
    const [step] = await listSteps(campaign.id, db);
    expect(step).toMatchObject({ subject: "New", html: "<b>new</b>", staticParams: { a: 1 }, status: "draft" });
    expect((await auditFor(campaign.id)).at(-1)).toMatchObject({ action: "campaign.update", details: { fields: ["name", "subject", "html", "staticParams"] } });
  });

  it("setting scheduledFor schedules step 1, clearing it returns it to draft; running steps are untouched", async () => {
    const { actor, campaign } = await newCampaign();
    await updateCampaign(actor, campaign.id, { scheduledFor: future() }, db);
    expect((await listSteps(campaign.id, db))[0]!.status).toBe("scheduled");
    await updateCampaign(actor, campaign.id, { scheduledFor: null }, db);
    expect((await listSteps(campaign.id, db))[0]).toMatchObject({ status: "draft", scheduledFor: null });

    const [step] = await listSteps(campaign.id, db);
    await db.campaignStep.update({ where: { id: step!.id }, data: { status: "sending" } });
    await updateCampaign(actor, campaign.id, { subject: "while sending" }, db);
    expect((await listSteps(campaign.id, db))[0]!.subject).toBe("Hola {{firstName}}");
  });

  it("validation and status errors", async () => {
    const { actor, campaign } = await newCampaign();
    expect(await updateCampaign(actor, NOBODY, {}, db)).toEqual({ status: "not_found" });
    expect(await updateCampaign(actor, campaign.id, { html: "<script src=x>" }, db)).toEqual({ status: "invalid", error: "html must not contain <script> tags" });
    expect(await updateCampaign(actor, campaign.id, { audienceType: "segment", audienceConfig: { segment: "x" } }, db)).toEqual({ status: "invalid", error: "Invalid segment: x" });
    expect(await updateCampaign(actor, campaign.id, { scheduledFor: "bad" }, db)).toEqual({ status: "invalid", error: "scheduledFor must be a valid ISO date or null" });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sent" } });
    expect(await updateCampaign(actor, campaign.id, { name: "x" }, db)).toEqual({ status: "conflict", error: "Cannot edit campaign in status sent" });
  });
});

describe("a campaign that started sending", () => {
  it("can't change its audience", async () => {
    const { actor, campaign } = await newCampaign();
    const [step] = await listSteps(campaign.id, db);
    await db.campaignStep.update({ where: { id: step!.id }, data: { status: "sent", completedAt: new Date() } });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "scheduled" } }); // e.g. a later step is scheduled
    expect(await updateCampaign(actor, campaign.id, { audienceType: "segment", audienceConfig: { segment: "active" } }, db)).toEqual({
      status: "conflict", error: "Cannot change the audience after the campaign started sending",
    });
    expect(await updateCampaign(actor, campaign.id, { name: "renamed" }, db)).toMatchObject({ status: "ok" });
  });

  it("can't be deleted once an email went out (its recipients and stats would cascade away)", async () => {
    const u = await fx.makeUser();
    const { actor, campaign } = await newCampaign({}, [u.email]);
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "canceled" } });
    await db.campaignRecipient.create({ data: { campaignId: campaign.id, userId: u.id, email: u.email, status: "delivered" } });
    expect(await deleteCampaign(actor, campaign.id, db)).toEqual({ status: "conflict", error: "Cannot delete a campaign that has sent emails" });
    await db.campaignRecipient.updateMany({ where: { campaignId: campaign.id }, data: { status: "failed" } });
    expect(await deleteCampaign(actor, campaign.id, db)).toEqual({ status: "ok" });
  });
});

describe("schedule and unschedule", () => {
  it("schedules step 1 and the campaign, can be moved, unscheduled back to draft; audits", async () => {
    const { actor, campaign } = await newCampaign();
    const when = future();
    const r = await scheduleCampaign(actor, campaign.id, { runAt: when }, db);
    expect(r).toMatchObject({ status: "ok", campaign: { status: "scheduled", scheduledFor: new Date(when) } });
    expect((await listSteps(campaign.id, db))[0]).toMatchObject({ status: "scheduled", scheduledFor: new Date(when) });
    const later = new Date(Date.now() + 2 * 86_400_000).toISOString();
    expect(await scheduleCampaign(actor, campaign.id, { runAt: later }, db)).toMatchObject({ status: "ok" });

    const u = await unscheduleCampaign(actor, campaign.id, db);
    expect(u).toMatchObject({ status: "ok", campaign: { status: "draft", scheduledFor: null } });
    expect((await listSteps(campaign.id, db))[0]).toMatchObject({ status: "draft", scheduledFor: null });
    expect((await auditFor(campaign.id)).map((a) => a.action)).toEqual(["campaign.create", "campaign.schedule", "campaign.schedule", "campaign.unschedule"]);
  });

  it("errors: runAt rules, status, relative step 1, unknown ids", async () => {
    const { actor, campaign } = await newCampaign();
    expect(await scheduleCampaign(actor, campaign.id, {}, db)).toEqual({ status: "invalid", error: "runAt is required" });
    expect(await scheduleCampaign(actor, campaign.id, { runAt: "nope" }, db)).toEqual({ status: "invalid", error: "scheduledFor must be a valid ISO date or null" });
    expect(await scheduleCampaign(actor, campaign.id, { runAt: new Date(Date.now() - 1000).toISOString() }, db)).toEqual({
      status: "invalid",
      error: "runAt must be in the future; use /send to dispatch immediately",
    });
    expect(await unscheduleCampaign(actor, campaign.id, db)).toEqual({ status: "conflict", error: "Cannot unschedule campaign in status draft" });
    expect(await scheduleCampaign(actor, NOBODY, { runAt: future() }, db)).toEqual({ status: "not_found" });
    expect(await unscheduleCampaign(actor, NOBODY, db)).toEqual({ status: "not_found" });

    const [step1] = await listSteps(campaign.id, db);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { triggerType: "relative_to_previous" } });
    expect(await scheduleCampaign(actor, campaign.id, { runAt: future() }, db)).toEqual({ status: "conflict", error: "Step 1 has a relative trigger; schedule it via /steps/:stepId/schedule" });
    await db.campaignStep.update({ where: { id: step1!.id }, data: { triggerType: "absolute", status: "sent" } });
    expect(await scheduleCampaign(actor, campaign.id, { runAt: future() }, db)).toEqual({ status: "conflict", error: "Cannot schedule step in status sent" });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sending" } });
    expect(await scheduleCampaign(actor, campaign.id, { runAt: future() }, db)).toEqual({ status: "conflict", error: "Cannot schedule campaign in status sending" });
  });
});

describe("delete", () => {
  it("only draft, canceled or failed campaigns, with their steps", async () => {
    const { actor, campaign } = await newCampaign();
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sending" } });
    expect(await deleteCampaign(actor, campaign.id, db)).toEqual({ status: "conflict", error: "Cannot delete campaign in status sending" });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "failed" } });
    expect(await deleteCampaign(actor, campaign.id, db)).toEqual({ status: "ok" });
    expect(await getCampaign(campaign.id, db)).toBeNull();
    expect(await db.campaignStep.count({ where: { campaignId: campaign.id } })).toBe(0);
    expect((await auditFor(campaign.id)).at(-1)).toMatchObject({ action: "campaign.delete", details: { name: campaign.name } });
    expect(await deleteCampaign(actor, campaign.id, db)).toEqual({ status: "not_found" });
  });
});

describe("preview", () => {
  it("renders step 1 with static params and given params, and lists detected variables", async () => {
    const { campaign } = await newCampaign({ staticParams: { firstName: "Static" } });
    expect(await previewCampaign(campaign.id, { params: { firstName: "Zed" } }, db)).toEqual({
      html: "<p>Zed</p>", subject: "Hola Zed", detectedVariables: ["firstName"],
    });
    expect(await previewCampaign(campaign.id, null, db)).toMatchObject({ subject: "Hola Static" });
    expect(await previewCampaign(NOBODY, {}, db)).toBeNull();
  });

  it("previewStep needs the step to belong to the campaign", async () => {
    const { campaign } = await newCampaign();
    const [step] = await listSteps(campaign.id, db);
    expect(await previewStep(campaign.id, step!.id, {}, db)).toMatchObject({ subject: "Hola " });
    expect(await previewStep(NOBODY, step!.id, {}, db)).toBeNull();
  });
});

describe("test send", () => {
  it("sends step 1 straight through the sender with [TEST], default firstName and tags; audits", async () => {
    const { actor, campaign } = await newCampaign();
    const { sent, sender } = fakeSender();
    const r = await sendCampaignTest(actor, campaign.id, { email: "me@example.com" }, { sender }, db);
    expect(r).toEqual({ status: "ok", resendId: "re_1" });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "me@example.com",
      subject: "[TEST] Hola Test",
      html: "<p>Test</p>",
      tags: [{ name: "category", value: "campaign_test" }, { name: "campaign_id", value: campaign.id }],
    });
    expect(sent[0]!.from).toContain("LA NETA");
    expect((await auditFor(campaign.id)).at(-1)).toMatchObject({ action: "campaign.test", details: { email: "me@example.com" } });
    expect(await db.emailLog.count({ where: { campaignId: campaign.id } })).toBe(0);
  });

  it("uses the step's own from address; params override", async () => {
    const { actor, campaign } = await newCampaign({ fromEmail: "promo@lanetamailer.com", fromName: "Promo" });
    const { sent, sender } = fakeSender();
    await sendCampaignTest(actor, campaign.id, { email: "me@example.com", params: { firstName: "Zed & Co" } }, { sender }, db);
    expect(sent[0]).toMatchObject({ from: '"Promo" <promo@lanetamailer.com>', subject: "[TEST] Hola Zed & Co" });
  });

  it("validates the address, reports a refusal and sends nothing for unknown ids", async () => {
    const { actor, campaign } = await newCampaign();
    const { sent, sender } = fakeSender({ ok: false, error: "domain not verified" });
    expect(await sendCampaignTest(actor, campaign.id, {}, { sender }, db)).toEqual({ status: "invalid", error: "email is required" });
    expect(await sendCampaignTest(actor, campaign.id, { email: "nope" }, { sender }, db)).toEqual({ status: "invalid", error: "email is invalid" });
    expect(await sendCampaignTest(actor, campaign.id, { email: "a@b.co" }, { sender }, db)).toEqual({ status: "send_failed", error: "domain not verified" });
    expect(await sendCampaignTest(actor, NOBODY, { email: "a@b.co" }, { sender }, db)).toEqual({ status: "not_found" });
    expect(sent).toHaveLength(1);
    expect(await auditFor(campaign.id)).toHaveLength(1); // only the create row: a failed send isn't audited
  });

  it("step test tags the step", async () => {
    const { actor, campaign } = await newCampaign();
    const [step] = await listSteps(campaign.id, db);
    const { sent, sender } = fakeSender();
    expect(await sendStepTest(actor, campaign.id, step!.id, { email: "me@example.com" }, { sender }, db)).toEqual({ status: "ok", resendId: "re_1" });
    expect(sent[0]!.tags).toContainEqual({ name: "category", value: "campaign_step_test" });
    expect(sent[0]!.tags).toContainEqual({ name: "campaign_step_id", value: step!.id });
    expect((await auditFor(step!.id))[0]).toMatchObject({ action: "campaign_step.test", targetType: "CampaignStep" });
    expect(await sendStepTest(actor, NOBODY, step!.id, { email: "me@example.com" }, { sender }, db)).toEqual({ status: "not_found" });
  });
});

describe("send", () => {
  it("sendCampaign sends step 1: recipients, queue state, audit; a second send conflicts", async () => {
    const u = await fx.makeUser();
    const { actor, campaign } = await newCampaign({}, [u.email]);
    expect(await sendCampaign(actor, campaign.id, db)).toEqual({ status: "ok", recipientsCreated: 1, enqueued: 1 });
    expect((await getCampaign(campaign.id, db))!.status).toBe("sending");
    expect(await sendCampaign(actor, campaign.id, db)).toEqual({ status: "conflict", error: "Cannot send step in status sending" });
    expect(await sendCampaign(actor, NOBODY, db)).toEqual({ status: "not_found", what: "Campaign or step 1" });
    const audit = (await auditFor(campaign.id)).at(-1)!;
    expect(audit).toMatchObject({ action: "campaign.send" });
    expect(audit.details).toMatchObject({ audience: 1 });
  });

  it("an empty audience is a conflict and the campaign fails", async () => {
    const { actor, campaign } = await newCampaign();
    expect(await sendCampaign(actor, campaign.id, db)).toEqual({ status: "conflict", error: "Audience resolved to 0 recipients" });
    expect((await getCampaign(campaign.id, db))!.status).toBe("failed");
  });

  it("sendStepNow refuses waiting steps and sends a draft one", async () => {
    const u = await fx.makeUser();
    const { actor, campaign } = await newCampaign({}, [u.email]);
    const created = await createStep(actor, campaign.id, { subject: "two", html: "<p>2</p>" }, db);
    if (created.status !== "ok") throw new Error("setup");
    const [step1] = await listSteps(campaign.id, db);
    const rel = await createStep(actor, campaign.id, { subject: "three", html: "<p>3</p>", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 10 }, db);
    if (rel.status !== "ok") throw new Error(JSON.stringify(rel));

    expect(await sendStepNow(actor, campaign.id, rel.step.id, db)).toEqual({ status: "conflict", error: "Cannot send step in status waiting" });
    expect(await sendStepNow(actor, campaign.id, created.step.id, db)).toEqual({ status: "ok", created: 1, enqueued: 1 });
    expect(await sendStepNow(actor, campaign.id, created.step.id, db)).toEqual({ status: "conflict", error: "Cannot send step in status sending" });
    expect(await sendStepNow(actor, campaign.id, NOBODY, db)).toEqual({ status: "not_found" });
    expect((await auditFor(created.step.id)).at(-1)).toMatchObject({ action: "campaign_step.send_now", details: { audience: 1 } });
  });
});

describe("steps", () => {
  it("createStep appends with the right initial status and rolls the campaign up", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);

    const abs = await createStep(actor, campaign.id, { subject: "s2", html: "h", scheduledFor: future(), name: "Second" }, db);
    expect(abs).toMatchObject({ status: "ok", step: { ordinal: 2, status: "scheduled", triggerType: "absolute", name: "Second", fromName: "LA NETA" } });
    const rel = await createStep(actor, campaign.id, { subject: "s3", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 30, scheduledFor: future() }, db);
    expect(rel).toMatchObject({ status: "ok", step: { ordinal: 3, status: "waiting", scheduledFor: null, offsetFromStepId: step1!.id, offsetMinutes: 30 } });
    expect((await getCampaign(campaign.id, db))!.status).toBe("scheduled");
    expect((await auditFor((rel as { step: { id: string } }).step.id))[0]).toMatchObject({ action: "campaign_step.create", details: { campaignId: campaign.id, ordinal: 3, triggerType: "relative_to_previous" } });
  });

  it("createStep validation", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const rel = { triggerType: "relative_to_previous", subject: "s", html: "h" };
    const cases: [object, string][] = [
      [{ html: "h" }, "subject is required"],
      [{ subject: "s" }, "html is required"],
      [{ subject: "s", html: "<script>" }, "html must not contain <script> tags"],
      // Active content the old `<script[\s>]` check let through.
      [{ subject: "s", html: "<script/src=//x.example>" }, "html must not contain <script> tags"],
      [{ subject: "s", html: '<img src=x onerror="alert(1)">' }, "html must not contain inline event handlers (on…=)"],
      [{ subject: "s", html: "<IFRAME srcdoc=x>" }, "html must not contain <iframe> tags"],
      [{ subject: "s", html: '<a href=" javascript:alert(1)">x</a>' }, "html must not contain javascript: URLs"],
      [{ subject: "", html: "h" }, "subject is required"],
      [{ subject: "s", html: "h", scheduledFor: "bad" }, "scheduledFor must be a valid ISO date or null"],
      // Without a time zone it would be read in the server's.
      [{ subject: "s", html: "h", scheduledFor: "2099-01-01T10:00" }, "scheduledFor must be an ISO date-time with a time zone (e.g. 2026-12-15T18:00:00Z) or null"],
      [{ subject: "s", html: "h", audienceFilter: { language: 1 } }, "language must be a string"],
      [{ subject: "s", html: "h", triggerType: "weekly" }, "triggerType must be one of: absolute, relative_to_previous"],
      [rel, "relative_to_previous requires offsetFromStepId"],
      [{ ...rel, offsetFromStepId: step1!.id, offsetMinutes: 0 }, "relative_to_previous requires offsetMinutes > 0"],
      // Not an Int (or past a year): Prisma would fail with a 500.
      [{ ...rel, offsetFromStepId: step1!.id, offsetMinutes: 1.5 }, "offsetMinutes must be a whole number of minutes from 1 to 525600"],
      [{ ...rel, offsetFromStepId: step1!.id, offsetMinutes: 1e10 }, "offsetMinutes must be a whole number of minutes from 1 to 525600"],
      [{ ...rel, offsetFromStepId: NOBODY, offsetMinutes: 5 }, `offsetFromStepId ${NOBODY} not found in this campaign`],
      [{ subject: "s", html: "h", offsetFromStepId: step1!.id, triggerType: "absolute" }, "offsetFromStepId is only valid when triggerType=relative_to_previous"],
    ];
    for (const [body, error] of cases) expect(await createStep(actor, campaign.id, body, db)).toEqual({ status: "invalid", error });
    expect(await listSteps(campaign.id, db)).toHaveLength(1);

    expect(await createStep(actor, NOBODY, { subject: "s", html: "h" }, db)).toEqual({ status: "not_found" });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "canceled" } });
    expect(await createStep(actor, campaign.id, { subject: "s", html: "h" }, db)).toEqual({ status: "conflict", error: "Cannot add steps to a canceled campaign" });
  });

  it("a finished campaign takes no new steps (laneta-server put it back to draft)", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent", completedAt: new Date() } });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sent" } });
    expect(await createStep(actor, campaign.id, { subject: "follow-up", html: "h" }, db)).toEqual({ status: "conflict", error: "Cannot add steps to a sent campaign" });
    expect((await getCampaign(campaign.id, db))!.status).toBe("sent");
  });

  it("a step following one that was already sent is scheduled right away; one following a failed step is canceled", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const done = new Date(Date.now() - 60_000);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent", completedAt: done } });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "sending" } });
    const made = await createStep(actor, campaign.id, { subject: "f", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 30 }, db);
    expect(made).toMatchObject({ status: "ok", step: { status: "scheduled" } });
    expect((made as { step: { scheduledFor: Date } }).step.scheduledFor.getTime()).toBe(done.getTime() + 30 * 60_000);

    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "failed" } });
    const after = await createStep(actor, campaign.id, { subject: "g", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 30 }, db);
    expect(after).toMatchObject({ status: "ok", step: { status: "canceled" } });
  });

  it("schedule times must be in the future and the sender on the sending domain", async () => {
    const { actor, campaign } = await newCampaign();
    const past = new Date(Date.now() - 60_000).toISOString();
    expect(await updateCampaign(actor, campaign.id, { scheduledFor: past }, db)).toEqual({ status: "invalid", error: "scheduledFor must be in the future" });
    expect(await createStep(actor, campaign.id, { subject: "s", html: "h", scheduledFor: past }, db)).toEqual({ status: "invalid", error: "scheduledFor must be in the future" });
    expect(await createStep(actor, campaign.id, { subject: "s", html: "h", fromEmail: "x@gmail.com" }, db)).toEqual({
      status: "invalid", error: "fromEmail must use the sending domain @lanetamailer.com",
    });
    expect(await updateCampaign(actor, campaign.id, { fromEmail: "not-an-email" }, db)).toEqual({ status: "invalid", error: "fromEmail is not a valid email address" });
  });

  it("an absolute step's status follows its time when edited", async () => {
    const { actor, campaign } = await newCampaign();
    const made = await createStep(actor, campaign.id, { subject: "s2", html: "h" }, db);
    const id = (made as { step: { id: string } }).step.id;
    expect(await updateStep(actor, campaign.id, id, { scheduledFor: future() }, db)).toMatchObject({ step: { status: "scheduled" } });
    expect(await updateStep(actor, campaign.id, id, { scheduledFor: null }, db)).toMatchObject({ step: { status: "draft", scheduledFor: null } });
    expect(await updateStep(actor, campaign.id, id, { subject: "only the subject" }, db)).toMatchObject({ step: { status: "draft" } });
  });

  it("updateStep: edits, trigger flips and status rules", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const made = await createStep(actor, campaign.id, { subject: "s2", html: "h" }, db);
    if (made.status !== "ok") throw new Error("setup");
    const id = made.step.id;

    const toRel = await updateStep(actor, campaign.id, id, { triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 15 }, db);
    expect(toRel).toMatchObject({ status: "ok", step: { status: "waiting", scheduledFor: null, offsetMinutes: 15 } });
    const toAbs = await updateStep(actor, campaign.id, id, { triggerType: "absolute", scheduledFor: future() }, db);
    expect(toAbs).toMatchObject({ status: "ok", step: { status: "scheduled", offsetFromStepId: null, offsetMinutes: null } });
    await updateStep(actor, campaign.id, id, { triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 15 }, db);
    expect(await updateStep(actor, campaign.id, id, { triggerType: "absolute" }, db)).toMatchObject({ step: { status: "draft" } });

    expect(await updateStep(actor, campaign.id, id, { subject: "renamed", name: null }, db)).toMatchObject({ step: { subject: "renamed", name: null } });
    expect(await updateStep(actor, campaign.id, id, { html: "<script>" }, db)).toEqual({ status: "invalid", error: "html must not contain <script> tags" });
    // a relative step may only point at an earlier step
    expect(await updateStep(actor, campaign.id, step1!.id, { triggerType: "relative_to_previous", offsetFromStepId: id, offsetMinutes: 5 }, db)).toEqual({
      status: "invalid", error: "offsetFromStepId must reference a step with a smaller ordinal",
    });
    expect(await updateStep(actor, campaign.id, id, { triggerType: "relative_to_previous", offsetFromStepId: id, offsetMinutes: 5 }, db)).toEqual({ status: "invalid", error: "A step cannot reference itself" });

    await db.campaignStep.update({ where: { id }, data: { status: "sent" } });
    expect(await updateStep(actor, campaign.id, id, { subject: "x" }, db)).toEqual({ status: "conflict", error: "Cannot edit step in status sent" });
    expect(await updateStep(actor, campaign.id, NOBODY, {}, db)).toEqual({ status: "not_found" });
    expect(await updateStep(actor, NOBODY, id, {}, db)).toEqual({ status: "not_found" });
  });

  it("deleteStep: draft only, renumbers, children lose their parent", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const two = await createStep(actor, campaign.id, { subject: "2", html: "h" }, db);
    const three = await createStep(actor, campaign.id, { subject: "3", html: "h" }, db);
    const child = await createStep(actor, campaign.id, { subject: "c", html: "h", triggerType: "relative_to_previous", offsetFromStepId: (two as { step: { id: string } }).step.id, offsetMinutes: 5 }, db);
    void step1; void three;

    const twoId = (two as { step: { id: string } }).step.id;
    const childId = (child as { step: { id: string } }).step.id;
    // a step others follow can't be deleted (laneta-server left them waiting forever)
    expect(await deleteStep(actor, campaign.id, twoId, db)).toEqual({ status: "conflict", error: "1 step(s) follow this step; change or delete them first" });
    await db.campaignStep.update({ where: { id: childId }, data: { status: "draft" } });
    expect(await deleteStep(actor, campaign.id, childId, db)).toEqual({ status: "ok" });
    expect(await deleteStep(actor, campaign.id, twoId, db)).toEqual({ status: "ok" });
    const steps = await listSteps(campaign.id, db);
    expect(steps.map((s) => s.ordinal)).toEqual([1, 2]);
    expect((await auditFor(twoId)).at(-1)).toMatchObject({ action: "campaign_step.delete", details: { campaignId: campaign.id, ordinal: 2 } });

    await db.campaignStep.update({ where: { id: steps[1]!.id }, data: { status: "scheduled" } });
    expect(await deleteStep(actor, campaign.id, steps[1]!.id, db)).toEqual({ status: "conflict", error: "Cannot delete step in status scheduled" });
    expect(await deleteStep(actor, campaign.id, NOBODY, db)).toEqual({ status: "not_found" });
  });

  it("reorderSteps validates and renumbers in one go", async () => {
    const { actor, campaign } = await newCampaign();
    const [s1] = await listSteps(campaign.id, db);
    const s2 = (await createStep(actor, campaign.id, { subject: "2", html: "h" }, db)) as { step: { id: string } };
    const s3 = (await createStep(actor, campaign.id, { subject: "3", html: "h" }, db)) as { step: { id: string } };

    expect(await reorderSteps(actor, campaign.id, {}, db)).toEqual({ status: "invalid", error: "stepIds array is required" });
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s1!.id] }, db)).toEqual({ status: "invalid", error: "stepIds must contain all 3 step(s) of the campaign" });
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s1!.id, s2.step.id, NOBODY] }, db)).toEqual({ status: "invalid", error: `Unknown stepId: ${NOBODY}` });
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s1!.id, s1!.id, s2.step.id] }, db)).toEqual({ status: "invalid", error: "stepIds must not repeat a step" });
    expect(await reorderSteps(actor, NOBODY, { stepIds: [] }, db)).toEqual({ status: "not_found" });

    expect(await reorderSteps(actor, campaign.id, { stepIds: [s3.step.id, s1!.id, s2.step.id] }, db)).toEqual({ status: "ok" });
    expect((await listSteps(campaign.id, db)).map((s) => [s.id, s.ordinal])).toEqual([[s3.step.id, 1], [s1!.id, 2], [s2.step.id, 3]]);
    expect((await auditFor(campaign.id)).at(-1)).toMatchObject({ action: "campaign_step.reorder", details: { stepIds: [s3.step.id, s1!.id, s2.step.id] } });

    // a step that follows another can't move before it, and step 1 must be absolute
    await updateStep(actor, campaign.id, s2.step.id, { triggerType: "relative_to_previous", offsetFromStepId: s1!.id, offsetMinutes: 5 }, db);
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s2.step.id, s3.step.id, s1!.id] }, db)).toEqual({ status: "invalid", error: "Step 1 must have an absolute trigger" });
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s3.step.id, s2.step.id, s1!.id] }, db)).toEqual({ status: "invalid", error: "Step 2 follows step 3, so it must come after it" });

    await db.campaignStep.update({ where: { id: s2.step.id }, data: { status: "failed" } });
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s1!.id, s2.step.id, s3.step.id] }, db)).toEqual({
      status: "conflict", error: "Cannot reorder once any step has run; clone the campaign instead",
    });
  });

  it("scheduleStep / unscheduleStep", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const rel = (await createStep(actor, campaign.id, { subject: "r", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 5 }, db)) as { step: { id: string } };
    const when = future();

    expect(await scheduleStep(actor, campaign.id, rel.step.id, { runAt: when }, db)).toEqual({ status: "conflict", error: "Only absolute-trigger steps can be scheduled directly" });
    expect(await scheduleStep(actor, campaign.id, step1!.id, { runAt: "bad" }, db)).toEqual({ status: "invalid", error: "scheduledFor must be a valid ISO date or null" });
    expect(await scheduleStep(actor, campaign.id, step1!.id, {}, db)).toEqual({ status: "invalid", error: "runAt is required" });
    expect(await scheduleStep(actor, campaign.id, step1!.id, { runAt: new Date(Date.now() - 5).toISOString() }, db)).toEqual({
      status: "invalid", error: "runAt must be in the future; use /send-now to dispatch immediately",
    });
    expect(await scheduleStep(actor, campaign.id, step1!.id, { runAt: when }, db)).toMatchObject({ status: "ok", step: { status: "scheduled", scheduledFor: new Date(when) } });
    expect((await getCampaign(campaign.id, db))!.status).toBe("scheduled");

    expect(await unscheduleStep(actor, campaign.id, step1!.id, db)).toMatchObject({ status: "ok", step: { status: "draft", scheduledFor: null } });
    expect(await unscheduleStep(actor, campaign.id, step1!.id, db)).toEqual({ status: "conflict", error: "Cannot unschedule step in status draft" });
    // a scheduled relative step is held (draft): nothing would release it from "waiting" again
    await db.campaignStep.update({ where: { id: rel.step.id }, data: { status: "scheduled", scheduledFor: new Date(when) } });
    expect(await unscheduleStep(actor, campaign.id, rel.step.id, db)).toMatchObject({ step: { status: "draft", scheduledFor: null } });
    // re-armed by /schedule (no runAt): its parent hasn't run, so it waits for it again
    expect(await scheduleStep(actor, campaign.id, rel.step.id, {}, db)).toMatchObject({ status: "ok", step: { status: "waiting", scheduledFor: null } });
    expect(await unscheduleStep(actor, campaign.id, NOBODY, db)).toEqual({ status: "not_found" });
    expect((await auditFor(step1!.id)).map((a) => a.action)).toEqual(["campaign_step.schedule", "campaign_step.unschedule"]);
  });

  it("a held relative step whose parent was sent: an edit keeps it held, /schedule times it from the parent", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const rel = (await createStep(actor, campaign.id, { subject: "r", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 5 }, db)) as { step: { id: string } };
    const completedAt = new Date(Date.now() - 60_000);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent", completedAt } });
    await db.campaignStep.update({ where: { id: rel.step.id }, data: { status: "scheduled", scheduledFor: new Date(completedAt.getTime() + 5 * 60_000) } });

    expect(await unscheduleStep(actor, campaign.id, rel.step.id, db)).toMatchObject({ step: { status: "draft" } });
    // an edit doesn't send it (it used to be re-timed from the old completedAt and go out at once)
    expect(await updateStep(actor, campaign.id, rel.step.id, { subject: "edited" }, db)).toMatchObject({ status: "ok", step: { status: "draft", scheduledFor: null } });
    expect(await scheduleStep(actor, campaign.id, rel.step.id, {}, db)).toMatchObject({
      status: "ok",
      step: { status: "scheduled", scheduledFor: new Date(completedAt.getTime() + 5 * 60_000) },
    });
  });

  it("editing a scheduled relative step re-times it from its (new) offset", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    const rel = (await createStep(actor, campaign.id, { subject: "r", html: "h", triggerType: "relative_to_previous", offsetFromStepId: step1!.id, offsetMinutes: 5 }, db)) as { step: { id: string } };
    const completedAt = new Date(Date.now() - 60_000);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent", completedAt } });
    await db.campaignStep.update({ where: { id: rel.step.id }, data: { status: "scheduled", scheduledFor: new Date(completedAt.getTime() + 5 * 60_000) } });

    expect(await updateStep(actor, campaign.id, rel.step.id, { offsetMinutes: 120 }, db)).toMatchObject({
      status: "ok",
      step: { status: "scheduled", scheduledFor: new Date(completedAt.getTime() + 120 * 60_000) },
    });
  });
});

describe("recipients and stats views", () => {
  it("lists recipients with filters, sorting, paging, email log times and CSV", async () => {
    const u = await fx.makeUser();
    const { actor, campaign } = await newCampaign({}, [u.email]);
    await sendAndFanOut(actor, campaign.id);
    await db.campaignRecipient.create({ data: { campaignId: campaign.id, email: `zeta-${fx.token}@example.com`, status: "failed", errorMessage: "bad" } });

    const list = async (query = "", opts: { csv?: boolean } = {}) => (await listCampaignRecipients(campaign.id, new URLSearchParams(query), db, opts))!;
    const all = await list();
    expect(all).toMatchObject({ total: 2, page: 1, limit: 50, totalPages: 1 });
    expect(all.items[0]!.emailLog).toMatchObject({ status: "queued" });
    expect(all.items[0]).not.toHaveProperty("paramsSnapshot"); // holds the personal unsubscribe link
    expect((await list("status=failed")).items.map((r) => r.errorMessage)).toEqual(["bad"]);
    expect((await list("search=ZETA")).total).toBe(1);
    expect((await list("sortBy=email&sortDir=desc&limit=1")).items[0]!.email).toContain("zeta");
    const [step] = await listSteps(campaign.id, db);
    expect((await list(`stepId=${step!.id}`)).total).toBe(1);
    expect((await list("limit=9999")).limit).toBe(200);
    // A CSV export holds every matching row, not the page.
    expect((await list("limit=1")).items).toHaveLength(1);
    expect((await list("limit=1", { csv: true })).items).toHaveLength(2);
    // An unknown campaign is not an empty list.
    expect(await listCampaignRecipients("no-such-campaign", new URLSearchParams(), db)).toBeNull();

    const csv = campaignRecipientsCsv(all.items).split("\n");
    expect(csv[0]).toBe("email,status,errorMessage,sentAt,deliveredAt,openedAt,clickedAt,createdAt");
    expect(csv).toHaveLength(3);
  });

  it("stats view: campaign, fresh counts, steps, aggregate, hourly opens within 24h of start", async () => {
    const u = await fx.makeUser();
    const { actor, campaign } = await newCampaign({}, [u.email]);
    expect(await getCampaignStatsView(NOBODY, db)).toBeNull();
    const before = await getCampaignStatsView(campaign.id, db);
    expect(before).toMatchObject({ timeseries: [], stats: { total: 0 }, stepAggregate: { totalRecipients: 0 } });

    await sendAndFanOut(actor, campaign.id);
    const started = (await getCampaign(campaign.id, db))!.startedAt!;
    const log = await db.emailLog.findFirstOrThrow({ where: { campaignId: campaign.id } });
    const at = new Date(started.getTime() + 60_000);
    await db.emailLog.update({ where: { id: log.id }, data: { openedAt: at, clickedAt: at } });
    const view = await getCampaignStatsView(campaign.id, db);
    expect(view!.stats).toMatchObject({ total: 1, queued: 1 });
    expect(view!.steps).toHaveLength(1);
    expect(view!.stepAggregate).toMatchObject({ totalRecipients: 1, queuedCount: 1 });
    expect(view!.timeseries).toHaveLength(1);
    expect(view!.timeseries[0]).toMatchObject({ opened: 1, clicked: 1 });
  });
});


describe("second review fixes", () => {
  it("PATCH scheduledFor moves the campaign's status with step 1, so /unschedule works", async () => {
    const { actor, campaign } = await newCampaign();
    const scheduled = await updateCampaign(actor, campaign.id, { scheduledFor: future() }, db);
    expect(scheduled).toMatchObject({ status: "ok", campaign: { status: "scheduled" } });
    expect(await unscheduleCampaign(actor, campaign.id, db)).toMatchObject({ status: "ok", campaign: { status: "draft", scheduledFor: null } });

    await updateCampaign(actor, campaign.id, { scheduledFor: future() }, db);
    expect(await updateCampaign(actor, campaign.id, { scheduledFor: null }, db)).toMatchObject({ status: "ok", campaign: { status: "draft", scheduledFor: null } });
  });

  it("PATCH scheduledFor is refused once step 1 ran (it would schedule nothing)", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    await createStep(actor, campaign.id, { subject: "2", html: "h", scheduledFor: future() }, db);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent" } });
    expect(await updateCampaign(actor, campaign.id, { scheduledFor: future() }, db)).toEqual({
      status: "conflict", error: "Cannot change scheduledFor: step 1 is sent; schedule the later steps instead",
    });
  });

  it("/unschedule is refused when only a later step is scheduled, instead of a 200 that changes nothing", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    await createStep(actor, campaign.id, { subject: "2", html: "h", scheduledFor: future() }, db);
    await db.campaignStep.update({ where: { id: step1!.id }, data: { status: "sent" } });
    await db.campaign.update({ where: { id: campaign.id }, data: { status: "scheduled" } });
    expect(await unscheduleCampaign(actor, campaign.id, db)).toEqual({
      status: "conflict", error: "Step 1 is sent, not scheduled; unschedule the scheduled step via /steps/:stepId/unschedule",
    });
    expect((await auditFor(campaign.id)).map((a) => a.action)).not.toContain("campaign.unschedule");
  });

  it("PATCH can't empty the name, subject or html", async () => {
    const { actor, campaign } = await newCampaign();
    expect(await updateCampaign(actor, campaign.id, { subject: "" }, db)).toEqual({ status: "invalid", error: "subject can't be empty" });
    expect(await updateCampaign(actor, campaign.id, { html: "  " }, db)).toEqual({ status: "invalid", error: "html can't be empty" });
    expect(await updateCampaign(actor, campaign.id, { name: " " }, db)).toEqual({ status: "invalid", error: "name can't be empty" });
    expect(await updateCampaign(actor, campaign.id, { html: '<p onclick="x()">hi</p>' }, db)).toEqual({ status: "invalid", error: "html must not contain inline event handlers (on…=)" });
  });

  it("a fromEmail that would break the From header is refused", async () => {
    const { actor, campaign } = await newCampaign();
    const domain = (process.env.EMAIL_FROM ?? "").match(/@([^>\s]+)/)?.[1] ?? "laneta.com";
    expect(await updateCampaign(actor, campaign.id, { fromEmail: `a>,<b@${domain}` }, db)).toEqual({ status: "invalid", error: "fromEmail is not a valid email address" });
  });

  it("step 1 can't be deleted (the campaign's own email; a step-less campaign can't be sent)", async () => {
    const { actor, campaign } = await newCampaign();
    const [step1] = await listSteps(campaign.id, db);
    expect(await deleteStep(actor, campaign.id, step1!.id, db)).toEqual({
      status: "conflict", error: "Step 1 is the campaign's own email and can't be deleted; edit it, reorder the steps, or delete the campaign",
    });
    expect(await listSteps(campaign.id, db)).toHaveLength(1);
  });

  it("reorder copies the new step 1's send fields and time onto the campaign", async () => {
    const { actor, campaign } = await newCampaign();
    const [s1] = await listSteps(campaign.id, db);
    const runAt = future();
    const s2 = (await createStep(actor, campaign.id, { subject: "Second", html: "<p>2</p>", scheduledFor: runAt }, db)) as { step: { id: string } };
    expect(await reorderSteps(actor, campaign.id, { stepIds: [s2.step.id, s1!.id] }, db)).toEqual({ status: "ok" });
    expect(await getCampaign(campaign.id, db)).toMatchObject({ subject: "Second", html: "<p>2</p>", scheduledFor: new Date(runAt), status: "scheduled" });
  });

  it("from-template refuses wrongly typed fields (400, not a 500 with Prisma's message)", async () => {
    const { actor } = await fx.makeAdmin();
    const body = { templateType: "rewards_program", name: "x" };
    expect(await createCampaignFromTemplate(actor, { ...body, name: "  " }, db)).toEqual({ status: "invalid", error: "name is required" });
    expect(await createCampaignFromTemplate(actor, { ...body, fromName: {} }, db)).toEqual({ status: "invalid", error: "fromName must be a string" });
    expect(await createCampaignFromTemplate(actor, { ...body, staticParams: "x" }, db)).toEqual({ status: "invalid", error: "staticParams must be an object" });
    expect(await createCampaignFromTemplate(actor, { ...body, audienceConfig: [1] }, db)).toEqual({ status: "invalid", error: "audienceConfig must be an object" });
  });

  it("list CSV holds every matching campaign, not the page", async () => {
    await newCampaign();
    await newCampaign();
    const params = new URLSearchParams(`search=${fx.token}&limit=1`);
    expect((await listCampaigns(params, db)).items).toHaveLength(1);
    expect((await listCampaigns(params, db, { csv: true })).items).toHaveLength(2);
  });
});
