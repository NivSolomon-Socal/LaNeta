// k6 load test for the watchlist routes (GET/POST /api/watchlist, PATCH/DELETE /api/watchlist/:eventId/:selectionName).
// Uses the pool of Clerk test users (laneta-load-NNN+clerk_test@example.com) shared with the onboarding test.
// See README.md in this folder.
import http from "k6/http";
import exec from "k6/execution";
import { Counter } from "k6/metrics";
import { check, sleep } from "k6";
import { findUsersByEmail, ensureUser, revokeSession, sessionToken } from "./lib/clerk.js";
import { signedWebhook, userCreatedPayload, userDeletedPayload } from "./lib/webhook.js";

// lib/webhook.js's user.created payload has no email verification, and the webhook only creates users
// with a verified primary email (otherwise it answers 200 and creates nothing), so mark the email verified.
function verifiedUserCreated(clerkId, email) {
  const payload = userCreatedPayload(clerkId, email);
  payload.data.email_addresses[0].verification = { status: "verified" };
  return payload;
}

const BASE_URL = __ENV.BASE_URL || "http://localhost:4000";
const PROFILE = __ENV.PROFILE || "smoke";
const MAX_ITEMS = 10;

// lifecycle: one user per VU, each iteration adds, updates, lists, patches and deletes selections.
// limit: users who already watch 9 selections fire 4 adds at the same moment; the limit is 10.
const PROFILES = {
  smoke: { lifecycleUsers: 3, lifecycleStages: [{ duration: "30s", target: 3 }], limitUsers: 5 },
  load: {
    lifecycleUsers: 20,
    lifecycleStages: [
      { duration: "30s", target: 20 },
      { duration: "2m", target: 20 },
      { duration: "15s", target: 0 },
    ],
    limitUsers: 10,
  },
  // The pool for the limit scenario is laneta-load-101..110, so it caps at 10 users.
  spike: {
    lifecycleUsers: 40,
    lifecycleStages: [
      { duration: "10s", target: 40 },
      { duration: "1m", target: 40 },
      { duration: "10s", target: 0 },
    ],
    limitUsers: 10,
  },
};
const profile = PROFILES[PROFILE];
if (!profile) throw new Error(`Unknown PROFILE "${PROFILE}". Use one of: ${Object.keys(PROFILES).join(", ")}`);

// Pool users: laneta-load-001..040 for the lifecycle scenario, 101..110 for the limit scenario.
const poolEmail = (i) => `laneta-load-${String(i + 1).padStart(3, "0")}+clerk_test@example.com`;

const limitRaceOneWinner = new Counter("limit_race_one_winner");
const limitExceeded = new Counter("limit_exceeded");

export const options = {
  scenarios: {
    lifecycle: {
      executor: "ramping-vus",
      exec: "lifecycle",
      startVUs: 1,
      stages: profile.lifecycleStages,
      gracefulRampDown: "10s",
    },
    limit: {
      executor: "per-vu-iterations",
      exec: "limitRace",
      vus: profile.limitUsers,
      iterations: 1,
      maxDuration: "2m",
    },
  },
  thresholds: {
    "http_req_duration{name:watchlist add}": ["p(95)<300"],
    "http_req_duration{name:watchlist list}": ["p(95)<200"],
    "http_req_duration{name:watchlist patch}": ["p(95)<200"],
    "http_req_duration{name:watchlist delete}": ["p(95)<200"],
    "http_req_duration{name:watchlist invalid}": ["p(95)<200"],
    "http_req_duration{name:watchlist race}": ["p(95)<500"],
    // Of 4 simultaneous adds at 9 items, exactly one wins, for every user in the limit scenario.
    limit_race_one_winner: [`count==${profile.limitUsers}`],
    // No user ever ends up with more than 10 selections.
    limit_exceeded: ["count==0"],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
  },
  // Setup paces Clerk calls (rate limit), ~2 per user.
  setupTimeout: "5m",
  teardownTimeout: "3m",
};

const expect = (...codes) => ({ responseCallback: http.expectedStatuses(...codes) });
const headers = (token) => ({ Authorization: `Bearer ${token}`, "Content-Type": "application/json" });
const startsIn = (hours) => new Date(Date.now() + hours * 3600 * 1000).toISOString();

const addBody = (eventId, extra = {}) => ({
  eventId,
  eventName: `Event ${eventId}`,
  sportCode: "FOOT",
  selectionName: "Más de 50% posesión",
  currentOdds: 2.1,
  startTime: startsIn(3),
  ...extra,
});
const selectionPath = (eventId, selectionName) => `/api/watchlist/${eventId}/${encodeURIComponent(selectionName)}`;

const add = (token, body, name, ...codes) =>
  http.post(`${BASE_URL}/api/watchlist`, JSON.stringify(body), { headers: headers(token), tags: { name }, ...expect(...codes) });

// ---------- setup / teardown ----------

export async function setup() {
  if (!__ENV.CLERK_WEBHOOK_SECRET) throw new Error("Set CLERK_WEBHOOK_SECRET (see load-tests/README.md)");
  const health = http.get(`${BASE_URL}/api/health`);
  if (health.status !== 200) throw new Error(`API not healthy at ${BASE_URL}: ${health.status} ${health.body}`);

  const indexes = [
    ...Array(profile.lifecycleUsers).keys(),
    ...[...Array(profile.limitUsers).keys()].map((i) => 100 + i),
  ];
  const emails = indexes.map(poolEmail);

  // 1. Pool users in Clerk: find them, create any missing (only if the pool was never created).
  const ids = findUsersByEmail(emails);
  for (const email of emails) ids[email] ??= ensureUser(email, "Load", email.slice(12, 15));

  const users = [];
  for (const email of emails) {
    const clerkId = ids[email];
    // 2. Fresh row in our DB with an empty watchlist (a soft delete removes what the user owns).
    await signedWebhook(BASE_URL, userDeletedPayload(clerkId));
    const created = await signedWebhook(BASE_URL, verifiedUserCreated(clerkId, email));
    if (created.status !== 200) throw new Error(`reset failed for ${email}: ${created.status} ${created.body}`);
    // 3. A real session token per user.
    users.push({ clerkId, email, ...sessionToken(clerkId) });
  }

  const lifecycleUsers = users.slice(0, profile.lifecycleUsers);
  const limitUsers = users.slice(profile.lifecycleUsers);
  // 4. The limit users start with 9 selections: one more fits, the next ones don't.
  for (const user of limitUsers) {
    for (let n = 0; n < MAX_ITEMS - 1; n++) {
      const res = add(user.token, addBody(`seed-${n}`), "watchlist seed", 201);
      if (res.status !== 201) throw new Error(`seeding failed for ${user.email}: ${res.status} ${res.body}`);
    }
  }
  return { lifecycleUsers, limitUsers };
}

export async function teardown(data) {
  for (const u of [...data.lifecycleUsers, ...data.limitUsers]) {
    revokeSession(u.sessionId);
    // Clerk users stay for the next run; our DB rows go, and with them their watchlists.
    await signedWebhook(BASE_URL, userDeletedPayload(u.clerkId));
  }
}

// ---------- scenarios ----------

// Each VU owns one user, so its own selections never meet the limit unless something is wrong.
// Lifecycle is the first scenario, so its VU ids run 1..N.
export function lifecycle(data) {
  const user = data.lifecycleUsers[(exec.vu.idInTest - 1) % data.lifecycleUsers.length];
  const run = `${exec.vu.idInTest}-${exec.vu.iterationInScenario}`;
  const events = ["a", "b", "c"].map((s) => `lc-${run}-${s}`);

  for (const eventId of events) {
    const res = add(user.token, addBody(eventId), "watchlist add", 201);
    check(res, { "add: 201": (r) => r.status === 201 && r.json().item.eventId === eventId });
  }

  // Adding a watched selection again updates it, with the same row.
  const again = add(user.token, addBody(events[0], { currentOdds: 2.5, targetOdds: 3 }), "watchlist add", 201);
  check(again, { "re-add: updated, target 3": (r) => r.status === 201 && r.json().item.targetOdds === 3 });

  const list = http.get(`${BASE_URL}/api/watchlist`, { headers: headers(user.token), tags: { name: "watchlist list" } });
  check(list, {
    "list: 200, 3 upcoming items": (r) => r.status === 200 && r.json().items.length === 3 && r.json().finished.length === 0,
  });

  // The selection name has a % and accents: it must match after a single decode.
  const patch = http.patch(
    `${BASE_URL}${selectionPath(events[1], "Más de 50% posesión")}`,
    JSON.stringify({ targetOdds: 4 }),
    { headers: headers(user.token), tags: { name: "watchlist patch" } },
  );
  check(patch, { "patch: updated 1": (r) => r.status === 200 && r.json().updated === 1 });

  const invalid = add(user.token, addBody(events[2], { currentOdds: 1 }), "watchlist invalid", 400);
  check(invalid, {
    "invalid: 400 currentOdds": (r) => r.status === 400 && r.json().error === "currentOdds must be a number greater than 1",
  });

  for (const eventId of events) {
    const del = http.del(`${BASE_URL}${selectionPath(eventId, "Más de 50% posesión")}`, null, {
      headers: headers(user.token),
      tags: { name: "watchlist delete" },
    });
    check(del, { "delete: 200": (r) => r.status === 200 && r.json().success === true });
  }
  sleep(0.25 + Math.random() * 0.5);
}

// Each limit user has 9 selections and sends 4 adds at the same instant: exactly one fits.
export function limitRace(data) {
  const user = data.limitUsers[exec.scenario.iterationInTest];
  const responses = http.batch(
    [0, 1, 2, 3].map((n) => [
      "POST",
      `${BASE_URL}/api/watchlist`,
      JSON.stringify(addBody(`race-${n}`)),
      { headers: headers(user.token), tags: { name: "watchlist race" }, ...expect(201, 400) },
    ]),
  );

  const created = responses.filter((r) => r.status === 201).length;
  const refused = responses.filter((r) => r.status === 400 && r.json().error === `Watchlist limit reached (max ${MAX_ITEMS})`).length;
  const ok = check(responses, { "race: one 201, three 'limit reached'": () => created === 1 && refused === 3 });
  if (ok) limitRaceOneWinner.add(1);

  const list = http.get(`${BASE_URL}/api/watchlist`, { headers: headers(user.token), tags: { name: "watchlist list" } });
  const count = list.status === 200 ? list.json().items.length : -1;
  check(list, { "race: exactly 10 items afterwards": () => count === MAX_ITEMS });
  if (count > MAX_ITEMS) limitExceeded.add(1);
}
