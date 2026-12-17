import { MemoryRateLimiter } from "@laneta/redis";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setRateLimiter } from "@/lib/rate-limit";
import { cleanupTestUsers, createTestUser, routeCtx, testDb } from "@/test/helpers";

const verifyToken = vi.fn();
vi.mock("@clerk/backend", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@clerk/backend")>()),
  verifyToken: (...args: unknown[]) => verifyToken(...args),
}));
const resendSend = vi.fn();
vi.mock("@laneta/core/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/core/email")>();
  return { ...actual, resendSender: () => ({ send: resendSend }) };
});

const { runStepFanOut, setCampaignDispatcher } = await import("@laneta/core/campaigns");
/** No Redis here: the campaign queues only record (removing a job "removes" it). */
const recordingQueues = { startStep: async () => {}, enqueueRecipients: async () => {}, requeueRecipients: async () => {}, removeRecipientJobs: async (ids: string[]) => ids.length };
const campaigns = await import("./route");
const templates = await import("./templates/list/route");
const fromTemplate = await import("./from-template/route");
const audiencePreview = await import("./audience/preview/route");
const campaign = await import("./[id]/route");
const preview = await import("./[id]/preview/route");
const test = await import("./[id]/test/route");
const send = await import("./[id]/send/route");
const schedule = await import("./[id]/schedule/route");
const unschedule = await import("./[id]/unschedule/route");
const cancel = await import("./[id]/cancel/route");
const recipients = await import("./[id]/recipients/route");
const stats = await import("./[id]/stats/route");
const steps = await import("./[id]/steps/route");
const reorder = await import("./[id]/steps/reorder/route");
const step = await import("./[id]/steps/[stepId]/route");
const stepPreview = await import("./[id]/steps/[stepId]/preview/route");
const stepTest = await import("./[id]/steps/[stepId]/test/route");
const stepSchedule = await import("./[id]/steps/[stepId]/schedule/route");
const stepUnschedule = await import("./[id]/steps/[stepId]/unschedule/route");
const stepSendNow = await import("./[id]/steps/[stepId]/send-now/route");
const stepCancel = await import("./[id]/steps/[stepId]/cancel/route");

const KEY = "test-internal-key-0123456789";
type Init = { method?: string; body?: unknown; headers?: Record<string, string> };
const req = (path: string, init: Init = {}) =>
  new Request(`http://localhost/api${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: "Bearer valid", "content-type": "application/json", ...init.headers },
    ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
  });
const post = (path: string, body?: unknown) => req(path, { method: "POST", body: body ?? {} });
const idCtx = (id: string, stepId?: string) => ({ params: Promise.resolve({ id, ...(stepId && { stepId }) }) });
const future = () => new Date(Date.now() + 86_400_000).toISOString();
const NOBODY = "00000000-0000-0000-0000-000000000000";

const adminIds: string[] = [];
async function signIn(role: "user" | "admin" | "superadmin" = "admin") {
  const u = await createTestUser({ role });
  adminIds.push(u.id);
  verifyToken.mockResolvedValue({ sub: u.clerkId });
  return u;
}

beforeEach(() => {
  process.env.CLERK_SECRET_KEY = "sk_test_dummy";
  process.env.INTERNAL_API_KEY = KEY;
  process.env.UNSUBSCRIBE_SECRET = "test-unsubscribe-secret";
  verifyToken.mockReset();
  resendSend.mockReset();
  setRateLimiter(new MemoryRateLimiter());
  setCampaignDispatcher(recordingQueues);
});
afterEach(async () => {
  setRateLimiter(undefined);
  setCampaignDispatcher();
  const ids = adminIds.splice(0);
  await testDb.auditLog.deleteMany({ where: { adminId: { in: ids } } });
  await testDb.campaign.deleteMany({ where: { createdById: { in: ids } } });
  await cleanupTestUsers();
});
afterAll(() => testDb.$disconnect());

const json = async (res: Response) => res.json();

async function makeCampaign(emails: string[] = [`nobody-${Date.now()}@example.com`], extra: object = {}) {
  const res = await campaigns.POST(
    post("/admin/campaigns", { name: "Route test", subject: "Hola {{firstName}}", html: "<p>{{firstName}}</p>", audienceType: "email_list", audienceConfig: { emails }, ...extra }),
    routeCtx,
  );
  expect(res.status).toBe(201);
  return (await json(res)) as { id: string; status: string };
}

describe("access", () => {
  it("401 without a token, 403 for a plain user, on every method", async () => {
    expect((await campaigns.GET(new Request("http://localhost/api/admin/campaigns"), routeCtx)).status).toBe(401);
    await signIn("user");
    for (const res of [
      await campaigns.GET(req("/admin/campaigns"), routeCtx),
      await campaigns.POST(post("/admin/campaigns"), routeCtx),
      await campaign.DELETE(req("/admin/campaigns/x", { method: "DELETE" }), idCtx("x")),
      await send.POST(post("/admin/campaigns/x/send"), idCtx("x")),
      await stepSendNow.POST(post("/x"), idCtx("x", "y")),
    ]) {
      expect(res.status).toBe(403);
      expect(await json(res)).toEqual({ success: false, error: "Forbidden - insufficient role" });
    }
  });

  it("the internal API key can read and act, but can't own a new campaign", async () => {
    const headers = { "x-api-key": KEY, authorization: "" };
    const list = await campaigns.GET(req("/admin/campaigns", { headers }), routeCtx);
    expect(list.status).toBe(200);
    const created = await campaigns.POST(
      req("/admin/campaigns", { method: "POST", headers, body: { name: "n", subject: "s", html: "h", audienceType: "email_list", audienceConfig: { emails: ["a@b.co"] } } }),
      routeCtx,
    );
    expect(created.status).toBe(400);
    expect((await json(created)).error).toMatch(/signed-in admin is required/);
  });

  it("admin actions are rate limited (10 a minute per admin)", async () => {
    await signIn();
    for (let i = 0; i < 10; i++) expect((await campaigns.POST(post("/admin/campaigns"), routeCtx)).status).toBe(400);
    const limited = await campaigns.POST(post("/admin/campaigns"), routeCtx);
    expect(limited.status).toBe(429);
  });
});

describe("campaigns CRUD", () => {
  it("create 201 / list / get with steps / patch / delete, with audit rows", async () => {
    const admin = await signIn();
    const created = await makeCampaign();
    expect(created.status).toBe("draft");

    const list = await json(await campaigns.GET(req(`/admin/campaigns?createdById=${admin.id}`), routeCtx));
    expect(list).toMatchObject({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(list.items[0].createdBy).toMatchObject({ id: admin.id });

    const csv = await campaigns.GET(req(`/admin/campaigns?createdById=${admin.id}&format=csv`), routeCtx);
    expect(csv.headers.get("content-type")).toContain("text/csv");
    expect(csv.headers.get("content-disposition")).toMatch(/campaigns-\d{4}-\d{2}-\d{2}\.csv/);

    const got = await json(await campaign.GET(req(`/admin/campaigns/${created.id}`), idCtx(created.id)));
    expect(got.steps).toHaveLength(1);
    expect((await campaign.GET(req(`/admin/campaigns/${NOBODY}`), idCtx(NOBODY))).status).toBe(404);

    const patched = await campaign.PATCH(req(`/admin/campaigns/${created.id}`, { method: "PATCH", body: { subject: "New" } }), idCtx(created.id));
    expect(await json(patched)).toMatchObject({ subject: "New" });

    const del = await campaign.DELETE(req(`/admin/campaigns/${created.id}`, { method: "DELETE" }), idCtx(created.id));
    expect(await json(del)).toEqual({ success: true });
    expect((await campaign.DELETE(req("/x", { method: "DELETE" }), idCtx(created.id))).status).toBe(404);

    const actions = (await testDb.auditLog.findMany({ where: { targetId: created.id }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(["campaign.create", "campaign.update", "campaign.delete"]);
  });

  it("errors keep laneta-server's strings with the success:false envelope", async () => {
    await signIn();
    const bad = await campaigns.POST(post("/admin/campaigns", { name: "n" }), routeCtx);
    expect(bad.status).toBe(400);
    expect(await json(bad)).toEqual({ success: false, error: "subject is required" });

    const c = await makeCampaign();
    await testDb.campaign.update({ where: { id: c.id }, data: { status: "sent" } });
    const edit = await campaign.PATCH(req("/x", { method: "PATCH", body: { name: "x" } }), idCtx(c.id));
    expect(edit.status).toBe(409);
    expect(await json(edit)).toEqual({ success: false, error: "Cannot edit campaign in status sent" });
    const del = await campaign.DELETE(req("/x", { method: "DELETE" }), idCtx(c.id));
    expect(await json(del)).toEqual({ success: false, error: "Cannot delete campaign in status sent" });
  });

  it("templates list and from-template", async () => {
    await signIn();
    const list = await json(await templates.GET(req("/admin/campaigns/templates/list"), routeCtx));
    expect(list.items.some((i: { type: string }) => i.type === "rewards_program")).toBe(true);

    const res = await fromTemplate.POST(post("/admin/campaigns/from-template", { templateType: "rewards_program", name: "Rewards" }), routeCtx);
    expect(res.status).toBe(201);
    const created = await json(res);
    expect(created).toMatchObject({ name: "Rewards", status: "draft" });

    const bad = await fromTemplate.POST(post("/admin/campaigns/from-template", { templateType: "zzz", name: "x" }), routeCtx);
    expect(bad.status).toBe(400);
    expect((await json(bad)).error).toMatch(/^Unknown templateType: zzz\. Available: rewards_program/);
  });

  it("audience preview", async () => {
    await signIn();
    const target = await createTestUser();
    const ok = await audiencePreview.POST(post("/admin/campaigns/audience/preview", { audienceType: "email_list", audienceConfig: { emails: [target.email] } }), routeCtx);
    expect(await json(ok)).toMatchObject({ count: 1, sample: [{ email: target.email, userId: target.id }] });
    const missing = await audiencePreview.POST(post("/admin/campaigns/audience/preview", {}), routeCtx);
    expect(await json(missing)).toEqual({ success: false, error: "audienceType is required" });
    const invalid = await audiencePreview.POST(post("/admin/campaigns/audience/preview", { audienceType: "segment", audienceConfig: { segment: "q" } }), routeCtx);
    expect(await json(invalid)).toEqual({ success: false, error: "Invalid segment: q" });
  });
});

describe("preview and test", () => {
  it("preview renders; test goes through the sender with [TEST]", async () => {
    await signIn();
    const c = await makeCampaign();
    const p = await preview.POST(post("/x", { params: { firstName: "Zed" } }), idCtx(c.id));
    expect(await json(p)).toEqual({ html: "<p>Zed</p>", subject: "Hola Zed", detectedVariables: ["firstName"] });
    expect((await preview.POST(post("/x"), idCtx(NOBODY))).status).toBe(404);

    resendSend.mockResolvedValue({ ok: true, id: "re_42" });
    const t = await test.POST(post("/x", { email: "me@example.com" }), idCtx(c.id));
    expect(await json(t)).toEqual({ success: true, resendId: "re_42" });
    expect(resendSend).toHaveBeenCalledWith(expect.objectContaining({ to: "me@example.com", subject: "[TEST] Hola Test" }));

    expect(await json(await test.POST(post("/x", { email: "nope" }), idCtx(c.id)))).toEqual({ success: false, error: "email is invalid" });
    resendSend.mockResolvedValue({ ok: false, error: "rejected" });
    const refused = await test.POST(post("/x", { email: "me@example.com" }), idCtx(c.id));
    expect(refused.status).toBe(502);
    expect(await json(refused)).toEqual({ success: false, error: "rejected" });
  });
});

describe("send, schedule, cancel", () => {
  it("without Redis, send answers 503 and the campaign stays a draft", async () => {
    await signIn();
    const target = await createTestUser();
    const c = await makeCampaign([target.email]);
    setCampaignDispatcher(); // the default: BullMQ on REDIS_URL, which tests don't set
    const res = await send.POST(post("/x"), idCtx(c.id));
    expect(res.status).toBe(503);
    expect(await json(res)).toEqual({ success: false, error: "Campaign sending needs Redis (REDIS_URL is not set)" });
    expect(await json(await campaign.GET(req("/x"), idCtx(c.id)))).toMatchObject({ status: "draft" });
  });

  it("send claims the step (the worker's fan-out creates queued recipients), then cancel closes it", async () => {
    await signIn();
    const target = await createTestUser();
    const c = await makeCampaign([target.email]);

    const sent = await send.POST(post("/x"), idCtx(c.id));
    expect(await json(sent)).toEqual({ success: true, recipientsCreated: 1, enqueued: 1 });
    const [first] = (await json(await steps.GET(req("/x"), idCtx(c.id)))).items;
    await runStepFanOut(first.id);
    const again = await send.POST(post("/x"), idCtx(c.id));
    expect(again.status).toBe(409);
    expect(await json(again)).toEqual({ success: false, error: "Cannot send step in status sending" });

    const list = await json(await recipients.GET(req(`/x?status=queued`), idCtx(c.id)));
    expect(list).toMatchObject({ total: 1, items: [{ email: target.email, status: "queued" }] });
    const csv = await recipients.GET(req("/x?format=csv"), idCtx(c.id));
    expect(csv.headers.get("content-disposition")).toContain(`campaign-${c.id}-recipients.csv`);

    const view = await json(await stats.GET(req("/x"), idCtx(c.id)));
    expect(view).toMatchObject({ campaign: { id: c.id, status: "sending" }, stats: { total: 1, queued: 1 }, timeseries: [], stepAggregate: { queuedCount: 1 } });
    expect((await stats.GET(req("/x"), idCtx(NOBODY))).status).toBe(404);

    const cancelled = await cancel.POST(post("/x"), idCtx(c.id));
    expect(await json(cancelled)).toEqual({ success: true, drained: 1 });
    const again2 = await cancel.POST(post("/x"), idCtx(c.id));
    expect(again2.status).toBe(409);
    expect(await json(again2)).toEqual({ success: false, error: "Cannot cancel campaign in status canceled" });
    expect((await cancel.POST(post("/x"), idCtx(NOBODY))).status).toBe(404);

    const actions = (await testDb.auditLog.findMany({ where: { targetId: c.id }, orderBy: { createdAt: "asc" } })).map((a) => a.action);
    expect(actions).toEqual(["campaign.create", "campaign.send", "campaign.cancel"]);
  });

  it("an empty audience: 409 and the campaign fails", async () => {
    await signIn();
    const c = await makeCampaign();
    const res = await send.POST(post("/x"), idCtx(c.id));
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({ success: false, error: "Audience resolved to 0 recipients" });
    expect(await json(await campaign.GET(req("/x"), idCtx(c.id)))).toMatchObject({ status: "failed" });
    expect((await send.POST(post("/x"), idCtx(NOBODY))).status).toBe(404);
    expect(await json(await send.POST(post("/x"), idCtx(NOBODY)))).toEqual({ success: false, error: "Campaign or step 1 not found" });
  });

  it("schedule and unschedule", async () => {
    await signIn();
    const c = await makeCampaign();
    const when = future();
    const s = await schedule.POST(post("/x", { runAt: when }), idCtx(c.id));
    expect(await json(s)).toMatchObject({ status: "scheduled", scheduledFor: when });
    const u = await unschedule.POST(post("/x"), idCtx(c.id));
    expect(await json(u)).toMatchObject({ status: "draft", scheduledFor: null });

    const past = await schedule.POST(post("/x", { runAt: new Date(Date.now() - 1000).toISOString() }), idCtx(c.id));
    expect(await json(past)).toEqual({ success: false, error: "runAt must be in the future; use /send to dispatch immediately" });
    const notScheduled = await unschedule.POST(post("/x"), idCtx(c.id));
    expect(notScheduled.status).toBe(409);
    expect((await schedule.POST(post("/x", { runAt: when }), idCtx(NOBODY))).status).toBe(404);
  });
});

describe("steps", () => {
  it("create, list, get, patch, schedule, unschedule, reorder, preview, test, delete", async () => {
    await signIn();
    const c = await makeCampaign();
    const [first] = (await json(await steps.GET(req("/x"), idCtx(c.id)))).items;

    const created = await steps.POST(post("/x", { subject: "Two", html: "<p>2 {{firstName}}</p>", name: "Second" }), idCtx(c.id));
    expect(created.status).toBe(201);
    const second = await json(created);
    expect(second).toMatchObject({ ordinal: 2, status: "draft", name: "Second" });

    const relative = await steps.POST(post("/x", { subject: "Three", html: "h", triggerType: "relative_to_previous", offsetFromStepId: second.id, offsetMinutes: 60 }), idCtx(c.id));
    const third = await json(relative);
    expect(third).toMatchObject({ ordinal: 3, status: "waiting" });
    const badStep = await steps.POST(post("/x", { subject: "x" }), idCtx(c.id));
    expect(await json(badStep)).toEqual({ success: false, error: "html is required" });
    expect((await steps.POST(post("/x", { subject: "x", html: "h" }), idCtx(NOBODY))).status).toBe(404);

    expect(await json(await step.GET(req("/x"), idCtx(c.id, second.id)))).toMatchObject({ id: second.id });
    expect((await step.GET(req("/x"), idCtx(NOBODY, second.id))).status).toBe(404);

    const patched = await step.PATCH(req("/x", { method: "PATCH", body: { subject: "Two!" } }), idCtx(c.id, second.id));
    expect(await json(patched)).toMatchObject({ subject: "Two!" });

    const when = future();
    expect(await json(await stepSchedule.POST(post("/x", { runAt: when }), idCtx(c.id, second.id)))).toMatchObject({ status: "scheduled", scheduledFor: when });
    expect(await json(await stepUnschedule.POST(post("/x"), idCtx(c.id, second.id)))).toMatchObject({ status: "draft" });
    const relSched = await stepSchedule.POST(post("/x", { runAt: when }), idCtx(c.id, third.id));
    expect(relSched.status).toBe(409);
    expect(await json(relSched)).toEqual({ success: false, error: "Only absolute-trigger steps can be scheduled directly" });

    setRateLimiter(new MemoryRateLimiter()); // the admin limit is 10 changes a minute
    const order = [second.id, first.id, third.id];
    const relFirst = await reorder.POST(post("/x", { stepIds: [third.id, second.id, first.id] }), idCtx(c.id));
    expect(await json(relFirst)).toEqual({ success: false, error: "Step 1 must have an absolute trigger" });
    const bad = await reorder.POST(post("/x", { stepIds: [first.id] }), idCtx(c.id));
    expect(await json(bad)).toEqual({ success: false, error: "stepIds must contain all 3 step(s) of the campaign" });
    expect(await json(await reorder.POST(post("/x", { stepIds: order }), idCtx(c.id)))).toEqual({ success: true });
    expect((await json(await steps.GET(req("/x"), idCtx(c.id)))).items.map((s: { id: string }) => s.id)).toEqual(order);

    const pv = await stepPreview.POST(post("/x", { params: { firstName: "Q" } }), idCtx(c.id, second.id));
    expect(await json(pv)).toEqual({ html: "<p>2 Q</p>", subject: "Two!", detectedVariables: ["firstName"] });
    resendSend.mockResolvedValue({ ok: true, id: "re_s" });
    const tst = await stepTest.POST(post("/x", { email: "me@example.com" }), idCtx(c.id, second.id));
    expect(await json(tst)).toEqual({ success: true, resendId: "re_s" });
    expect(resendSend.mock.calls[0]![0].tags).toContainEqual({ name: "campaign_step_id", value: second.id });

    // `second` is step 1 now: the campaign's own email can't be deleted
    const stepOne = await step.DELETE(req("/x", { method: "DELETE" }), idCtx(c.id, second.id));
    expect(stepOne.status).toBe(409);
    expect(await json(stepOne)).toEqual({ success: false, error: "Step 1 is the campaign's own email and can't be deleted; edit it, reorder the steps, or delete the campaign" });
    const del = await step.DELETE(req("/x", { method: "DELETE" }), idCtx(c.id, first.id));
    expect(await json(del)).toEqual({ success: true });
    expect((await json(await steps.GET(req("/x"), idCtx(c.id)))).items.map((s: { ordinal: number }) => s.ordinal)).toEqual([1, 2]);
    expect((await step.DELETE(req("/x", { method: "DELETE" }), idCtx(c.id, NOBODY))).status).toBe(404);
  });

  it("send-now, cancel one step, and 409 for a waiting step", async () => {
    await signIn();
    const target = await createTestUser();
    const c = await makeCampaign([target.email]);
    const [first] = (await json(await steps.GET(req("/x"), idCtx(c.id)))).items;
    const rel = await json(await steps.POST(post("/x", { subject: "r", html: "h", triggerType: "relative_to_previous", offsetFromStepId: first.id, offsetMinutes: 5 }), idCtx(c.id)));

    const waiting = await stepSendNow.POST(post("/x"), idCtx(c.id, rel.id));
    expect(waiting.status).toBe(409);
    expect(await json(waiting)).toEqual({ success: false, error: "Cannot send step in status waiting" });

    expect(await json(await stepSendNow.POST(post("/x"), idCtx(c.id, first.id)))).toEqual({ success: true, created: 1, enqueued: 1 });
    expect((await stepSendNow.POST(post("/x"), idCtx(c.id, NOBODY))).status).toBe(404);

    expect(await json(await stepCancel.POST(post("/x"), idCtx(c.id, first.id)))).toEqual({ success: true, drained: 0 }); // fan-out not run: nothing queued
    expect(await json(await step.GET(req("/x"), idCtx(c.id, rel.id)))).toMatchObject({ status: "canceled" }); // it followed the canceled step
    const twice = await stepCancel.POST(post("/x"), idCtx(c.id, first.id));
    expect(twice.status).toBe(409);
    expect(await json(twice)).toEqual({ success: false, error: "Cannot cancel step in status canceled" });
    expect((await stepCancel.POST(post("/x"), idCtx(c.id, NOBODY))).status).toBe(404);
  });
});
