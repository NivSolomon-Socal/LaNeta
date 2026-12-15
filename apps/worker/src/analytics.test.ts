import { randomUUID } from "node:crypto";
import { createPrismaClient, type PrismaClient } from "@laneta/db";
import { testDatabaseUrl } from "@laneta/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The worker's PostHog events: each one is sent under the user it is about, with
 * user_email and server_app "worker", and names the item (match, selection, comment,
 * email). Needs the test database (set up with TEST_REDIS_URL, like the other database
 * suites); skipped otherwise.
 */

const ph = vi.hoisted(() => ({ capture: vi.fn(), identify: vi.fn(), alias: vi.fn(), captureException: vi.fn(), shutdown: vi.fn() }));
vi.mock("@laneta/analytics", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@laneta/analytics")>();
  const client = actual.createAnalytics(ph, "worker");
  return { ...actual, getAnalytics: () => client };
});

const {
  statusFromError,
  trackEmailJob,
  trackEmailsQueued,
  trackEmailsSkipped,
  trackModerationFlag,
  trackOddsEmail,
  trackOddsNotification,
  withSuppressionEvents,
} = await import("./analytics");
const { hotGameAlertsJob } = await import("./jobs/hot-game-alerts");
const { memoryAlertedGamesStore } = await import("@laneta/core/hot-games");

const d = process.env.TEST_REDIS_URL ? describe : describe.skip;
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));
const named = (name: string) => ph.capture.mock.calls.map(([m]) => m).filter((m) => m.event === name);

const move = {
  eventId: "ev_1",
  selectionName: "América",
  eventName: "América vs Chivas",
  previousOdds: 2.1,
  currentOdds: 2.5,
  change: 0.4,
  changePercent: 19,
  targetOdds: 2.4,
  targetHit: true,
};

describe("feed system events (no person, no email)", () => {
  const env = { API_URL: "http://api.internal:8080", INTERNAL_API_KEY: "k" };
  const answer = (status: number, body: unknown) => (async () => Response.json(body, { status })) as unknown as typeof fetch;
  const job = (fetchImpl: typeof fetch) =>
    hotGameAlertsJob({ env, fetch: fetchImpl, store: () => memoryAlertedGamesStore(), emit: () => undefined, send: async () => ({ recipients: 0, batches: 0, emailLogIds: [] }) });
  beforeEach(() => ph.capture.mockReset());

  it("a failing sports API sends odds_feed_failed with the status, and the run still fails", async () => {
    await expect(job(answer(503, { error: "down" })).run({ trigger: "schedule" })).rejects.toThrow("answered 503");
    expect(named("odds_feed_failed")[0]).toMatchObject({
      distinctId: "laneta-system",
      properties: { job: "hot-game-alerts", status: 503, event_id: null, server_app: "worker" },
    });
    expect(JSON.stringify(named("odds_feed_failed")[0])).not.toContain("user_email");
  });

  it("an empty hot-games list sends top_events_empty", async () => {
    await job(answer(200, { success: true, vendor: "caliente", hotGames: [] })).run({ trigger: "schedule" });
    expect(named("top_events_empty")[0]!.properties).toMatchObject({ job: "hot-game-alerts", vendor: "caliente" });
  });

  it("reads the status out of the sports API error", () => {
    expect(statusFromError(new Error("GET /x answered 502: bad gateway"))).toBe(502);
    expect(statusFromError(new Error("GET /x failed: fetch failed"))).toBeNull();
  });
});

d("worker analytics", () => {
  let db: PrismaClient;
  const clerkId = `user_test_${randomUUID()}`;
  let user: { id: string; email: string };

  beforeAll(async () => {
    db = createPrismaClient(testDatabaseUrl());
    user = await db.user.create({ data: { clerkId, email: `${clerkId}@example.com`, firstName: "María", lastName: "López" } });
  });
  afterAll(async () => {
    await db.user.deleteMany({ where: { clerkId } });
    await db.$disconnect();
  });
  beforeEach(() => ph.capture.mockReset());

  it("an odds notification sends alert_sent (socket) and watchlist_target_odds_reached, naming the user", async () => {
    trackOddsNotification(clerkId, { type: "odds_movement", title: "t", message: "m", data: move }, db);
    await settle();
    expect(named("alert_sent")[0]).toMatchObject({
      distinctId: user.id,
      properties: {
        user_email: user.email,
        user_full_name: "María López",
        server_app: "worker",
        type: "target_reached",
        channel: "socket",
        event_name: "América vs Chivas",
        selection_name: "América",
        odds_from: 2.1,
        odds_to: 2.5,
      },
    });
    expect(named("watchlist_target_odds_reached")[0]!.properties).toMatchObject({ target_odds: 2.4, odds_reached: 2.5 });
  });

  it("an odds email held back sends alert_skipped with the reason", async () => {
    trackOddsEmail(user.id, [{ ...move, targetHit: false }], "throttled", db);
    await settle();
    expect(named("alert_skipped")[0]!.properties).toMatchObject({ user_email: user.email, type: "odds_movement", reason: "throttled" });
  });

  it("an odds email held back also sends email_skipped naming the selections", async () => {
    trackOddsEmail(user.id, [move], "netted_out", db);
    await settle();
    expect(named("email_skipped")[0]!.properties).toMatchObject({
      user_email: user.email,
      template: "odds_movement_alert",
      reason: "netted_out",
      details: "América vs Chivas — América",
    });
  });

  it("email_queued names the recipient, template and subject", async () => {
    const log = await db.emailLog.create({
      data: { userId: user.id, subject: "Tus cuotas se movieron", status: "queued", contentJson: { type: "odds_movement_alert" } },
    });
    trackEmailsQueued([log.id], db);
    await settle();
    expect(named("email_queued")[0]).toMatchObject({
      distinctId: user.id,
      properties: { to_email: user.email, template: "odds_movement_alert", subject: "Tus cuotas se movieron", email_log_id: log.id },
    });
  });

  it("email_skipped is sent under each skipped user", async () => {
    trackEmailsSkipped([user.id], "hot_game_alert", "already_emailed", null, db);
    await settle();
    expect(named("email_skipped")[0]!.properties).toMatchObject({ user_email: user.email, template: "hot_game_alert", reason: "already_emailed" });
  });

  it("a handled email job sends email_sent per email, and hot_games_sent for a hot-game alert", async () => {
    const log = await db.emailLog.create({
      data: {
        userId: user.id,
        subject: "Partidos calientes",
        status: "sent",
        resendMessageId: "re_1",
        contentJson: { type: "hot_game_alert", gameIds: ["g1", "g2"], games: [{ name: "Juego 1" }, { name: "Juego 2" }] },
      },
    });
    trackEmailJob({ emailLogId: log.id, to: user.email, subject: log.subject, html: "" }, { attempt: 1, final: true }, db);
    await settle();
    expect(named("email_sent")[0]!.properties).toMatchObject({ user_email: user.email, template: "hot_game_alert", resend_id: "re_1" });
    expect(named("hot_games_sent")[0]!.properties).toMatchObject({ event_ids: ["g1", "g2"], games_count: 2 });
    expect(named("alert_sent").map((m) => m.properties.event_name)).toEqual(["Juego 1", "Juego 2"]);
  });

  it("a failed email job sends email_send_failed with the reason", async () => {
    const log = await db.emailLog.create({
      data: { userId: user.id, subject: "Hola", status: "failed", errorMessage: "invalid_to", contentJson: { type: "welcome" } },
    });
    trackEmailJob({ emailLogId: log.id, to: user.email, subject: "Hola", html: "" }, { attempt: 3, final: true, error: new Error("x") }, db);
    await settle();
    expect(named("email_send_failed")[0]!.properties).toMatchObject({ template: "welcome", reason: "invalid_to", attempt: 3, final: true });
  });

  it("a flagged comment sends comment_flagged_by_ai under its author", async () => {
    const comment = await db.comment.create({
      data: { eventId: "ev_1", userId: user.id, content: "texto ofensivo", status: "flagged", moderationNote: "insult" },
    });
    trackModerationFlag(comment.id, db);
    await settle();
    expect(named("comment_flagged_by_ai")[0]).toMatchObject({
      distinctId: user.id,
      properties: { comment_id: comment.id, comment_author_email: user.email, ai_reason: "insult", status: "flagged" },
    });
  });

  it("a suppression step sends became_inactive for each user it turned alerts off for", async () => {
    await db.userPreferences.upsert({ where: { userId: user.id }, update: { alerts: true }, create: { userId: user.id, alerts: true } });
    const result = await withSuppressionEvents(
      "dead",
      async () => {
        await db.userPreferences.update({ where: { userId: user.id }, data: { alerts: false } });
        return 1;
      },
      db,
    );
    expect(result).toBe(1);
    await settle();
    expect(named("became_inactive").filter((m) => m.distinctId === user.id)[0]!.properties).toMatchObject({
      user_email: user.email,
      reason: "dead",
    });
  });
});
