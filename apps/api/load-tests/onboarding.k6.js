// k6 load test for POST /api/user/onboarding.
// Onboarding happens once per user, so this uses a pool of Clerk test users
// (laneta-load-NNN+clerk_test@example.com), created once and reused every run.
// See README.md in this folder.
import http from "k6/http";
import exec from "k6/execution";
import { Counter } from "k6/metrics";
import { check, sleep } from "k6";
import { findUsersByEmail, ensureUser, revokeSession, sessionToken } from "./lib/clerk.js";
import { signedWebhook, userCreatedPayload, userDeletedPayload } from "./lib/webhook.js";

const BASE_URL = __ENV.BASE_URL || "http://localhost:4000";
const PROFILE = __ENV.PROFILE || "smoke";

// burst: users completing onboarding at the same moment (a signup wave), one user per VU.
// invalid: VUs sending invalid submissions continuously (validation path).
const PROFILES = {
  smoke: { burst: 10, invalidStages: [{ duration: "30s", target: 2 }] },
  load: {
    burst: 50,
    invalidStages: [
      { duration: "30s", target: 20 },
      { duration: "2m", target: 20 },
      { duration: "15s", target: 0 },
    ],
  },
  // Clerk development instances allow 100 users in total, which caps the pool.
  spike: {
    burst: 80,
    invalidStages: [
      { duration: "10s", target: 50 },
      { duration: "1m", target: 50 },
      { duration: "10s", target: 0 },
    ],
  },
};
const profile = PROFILES[PROFILE];
if (!profile) throw new Error(`Unknown PROFILE "${PROFILE}". Use one of: ${Object.keys(PROFILES).join(", ")}`);

// Users never onboarded during the run, so invalid submissions reach validation
// (an onboarded user would get "already completed" before validation runs).
// Pool users: laneta-load-001..080 for bursts, 101..110 for invalid submissions.
const INVALID_POOL = 10;
const poolEmail = (i) => `laneta-load-${String(i + 1).padStart(3, "0")}+clerk_test@example.com`;

const onboardingCompleted = new Counter("onboarding_completed");

export const options = {
  scenarios: {
    burst: {
      executor: "per-vu-iterations",
      exec: "completeOnboarding",
      vus: profile.burst,
      iterations: 1,
      maxDuration: "2m",
    },
    invalid: {
      executor: "ramping-vus",
      exec: "invalidSubmissions",
      startVUs: 1,
      stages: profile.invalidStages,
      gracefulRampDown: "10s",
    },
  },
  thresholds: {
    "http_req_duration{name:onboarding complete}": ["p(95)<500"],
    "http_req_duration{name:onboarding resubmit}": ["p(95)<300"],
    "http_req_duration{name:onboarding invalid}": ["p(95)<200"],
    // Every user in the burst completed exactly once.
    onboarding_completed: [`count==${profile.burst}`],
    http_req_failed: ["rate<0.01"],
    checks: ["rate>0.99"],
  },
  // Setup paces Clerk calls (rate limit), ~2 per user.
  setupTimeout: "5m",
  teardownTimeout: "3m",
};

const expect = (...codes) => ({ responseCallback: http.expectedStatuses(...codes) });
const onboardingRequest = (token, body, name, ...codes) =>
  http.post(`${BASE_URL}/api/user/onboarding`, JSON.stringify(body), {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    tags: { name },
    ...expect(...codes),
  });

// ---------- setup / teardown ----------

export async function setup() {
  if (!__ENV.CLERK_WEBHOOK_SECRET) throw new Error("Set CLERK_WEBHOOK_SECRET (see load-tests/README.md)");
  const health = http.get(`${BASE_URL}/api/health`);
  if (health.status !== 200) throw new Error(`API not healthy at ${BASE_URL}: ${health.status} ${health.body}`);

  // Only the users this profile needs: the burst plus the invalid pool.
  const indexes = [...Array(profile.burst).keys(), ...[...Array(INVALID_POOL).keys()].map((i) => 100 + i)];
  const emails = indexes.map(poolEmail);

  // 1. Pool users in Clerk: find them, create any missing (first run only).
  const ids = findUsersByEmail(emails);
  for (const email of emails) ids[email] ??= ensureUser(email, "Load", email.slice(12, 15));

  const users = [];
  for (const email of emails) {
    const clerkId = ids[email];
    // 2. Fresh, not-onboarded row in our DB (signed webhooks; no Clerk calls needed).
    await signedWebhook(BASE_URL, userDeletedPayload(clerkId));
    const created = await signedWebhook(BASE_URL, userCreatedPayload(clerkId, email));
    if (created.status !== 200) throw new Error(`reset failed for ${email}: ${created.status} ${created.body}`);
    // 3. A real session token per user.
    users.push({ clerkId, email, ...sessionToken(clerkId) });
  }
  return { burstUsers: users.slice(0, profile.burst), invalidUsers: users.slice(profile.burst) };
}

export async function teardown(data) {
  for (const u of [...data.burstUsers, ...data.invalidUsers]) {
    revokeSession(u.sessionId);
    // Clerk users stay for the next run; our DB rows go.
    await signedWebhook(BASE_URL, userDeletedPayload(u.clerkId));
  }
}

// ---------- scenarios ----------

const validBody = (i) => ({
  // Distinct valid Mexican mobile numbers, typed the legacy way to exercise normalization.
  phoneNumber: `+52 1 55 ${String(10000000 + i).slice(0, 4)} ${String(10000000 + i).slice(4)}`,
  amountToBet: 100 + i,
  timeToSpendMinutes: 60,
  alerts: true,
  timeZone: "America/Mexico_City",
  existingAccounts: ["caliente"],
  emailPreferences: { weeklyDigest: true },
});

// Each burst VU owns one user: complete onboarding once, then try again.
export function completeOnboarding(data) {
  // Unique 0..burst-1 within this scenario (VU ids are shared across scenarios, so not usable).
  const i = exec.scenario.iterationInTest;
  const user = data.burstUsers[i];

  const res = onboardingRequest(user.token, validBody(i), "onboarding complete", 200);
  const ok = check(res, {
    "complete: 200": (r) => r.status === 200,
    "complete: phone normalized": (r) => r.status === 200 && /^\+5255\d{8}$/.test(r.json().user.phoneNumber),
  });
  if (ok) onboardingCompleted.add(1);

  const again = onboardingRequest(user.token, validBody(i), "onboarding resubmit", 400);
  check(again, {
    "resubmit: 400 already completed": (r) => r.status === 400 && r.json().error === "Onboarding already completed",
  });
}

const INVALID_BODIES = [
  {}, // everything missing
  { ...validBody(0), phoneNumber: "12345" },
  { ...validBody(0), phoneNumber: undefined },
  { ...validBody(0), amountToBet: -1, alerts: "yes" },
  { ...validBody(0), existingAccounts: ["fakebook"] },
  { ...validBody(0), timeZone: "Mars/Olympus" },
];

export function invalidSubmissions(data) {
  const user = data.invalidUsers[Math.floor(Math.random() * data.invalidUsers.length)];
  const body = INVALID_BODIES[Math.floor(Math.random() * INVALID_BODIES.length)];
  const res = onboardingRequest(user.token, body, "onboarding invalid", 400);
  check(res, {
    "invalid: 400 Validation failed": (r) => r.status === 400 && r.json().error === "Validation failed",
  });
  sleep(0.25 + Math.random() * 0.5);
}
