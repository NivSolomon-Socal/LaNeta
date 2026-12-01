// k6 load test for the auth API (GET /api/user/me, POST /api/webhooks/clerk).
// See README.md in this folder for how to run it and read the results.
import http from "k6/http";
import encoding from "k6/encoding";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL || "http://localhost:4000";
const CLERK_API = "https://api.clerk.com/v1";
const CLERK_SECRET_KEY = __ENV.CLERK_SECRET_KEY;
const WEBHOOK_SECRET = __ENV.CLERK_WEBHOOK_SECRET;
const PROFILE = __ENV.PROFILE || "smoke";
// Dedicated Clerk test user (development instance). "+" must be %2B in the query.
const TEST_USER_QUERY = "laneta-postman%2Bclerk_test%40example.com";

// Traffic mix: signed-in /me dominates; rejected tokens and webhooks are a slice each.
const MIX = { me: 0.8, rejected: 0.1, webhooks: 0.1 };

// Virtual users over time per profile (total across scenarios).
const PROFILES = {
  smoke: [{ duration: "30s", target: 10 }],
  load: [
    { duration: "1m", target: 50 },
    { duration: "3m", target: 50 },
    { duration: "30s", target: 0 },
  ],
  spike: [
    { duration: "10s", target: 200 },
    { duration: "1m", target: 200 },
    { duration: "10s", target: 0 },
  ],
};

const stages = PROFILES[PROFILE];
if (!stages) throw new Error(`Unknown PROFILE "${PROFILE}". Use one of: ${Object.keys(PROFILES).join(", ")}`);

function scenario(fn, share) {
  return {
    executor: "ramping-vus",
    exec: fn,
    startVUs: PROFILE === "smoke" ? Math.max(1, Math.round(10 * share)) : 0,
    stages: stages.map((s) => ({ duration: s.duration, target: Math.max(1, Math.round(s.target * share)) })),
    gracefulRampDown: "10s",
  };
}

export const options = {
  scenarios: {
    me: scenario("signedInMe", MIX.me),
    rejected: scenario("rejectedTokens", MIX.rejected),
    webhooks: scenario("webhooks", MIX.webhooks),
  },
  thresholds: {
    // Latency per path (95th percentile).
    "http_req_duration{scenario:me}": ["p(95)<300"],
    "http_req_duration{scenario:rejected}": ["p(95)<100"],
    "http_req_duration{scenario:webhooks}": ["p(95)<500"],
    // Unexpected status codes (each request declares which statuses are expected).
    http_req_failed: ["rate<0.01"],
    // Every response matched what we expected.
    checks: ["rate>0.99"],
  },
  // Setup talks to Clerk's API; give it time.
  setupTimeout: "60s",
  teardownTimeout: "60s",
};

const expect = (...codes) => ({ responseCallback: http.expectedStatuses(...codes) });

// ---------- setup / teardown (run once) ----------

function clerk(method, path, body) {
  const res = http.request(method, `${CLERK_API}${path}`, body ? JSON.stringify(body) : null, {
    headers: { Authorization: `Bearer ${CLERK_SECRET_KEY}`, "Content-Type": "application/json" },
    tags: { name: "clerk-setup" },
  });
  if (res.status !== 200) throw new Error(`Clerk ${method} ${path} -> ${res.status}: ${res.body}`);
  return res.json();
}

export function setup() {
  if (!CLERK_SECRET_KEY || !WEBHOOK_SECRET) {
    throw new Error("Set CLERK_SECRET_KEY and CLERK_WEBHOOK_SECRET (see load-tests/README.md)");
  }
  const health = http.get(`${BASE_URL}/api/health`);
  if (health.status !== 200) throw new Error(`API not healthy at ${BASE_URL}: ${health.status} ${health.body}`);

  const users = clerk("GET", `/users?email_address=${TEST_USER_QUERY}`);
  if (users.length !== 1) throw new Error("Clerk test user laneta-postman+clerk_test@example.com not found");
  const clerkUserId = users[0].id;

  const session = clerk("POST", "/sessions", { user_id: clerkUserId });
  const { jwt } = clerk("POST", `/sessions/${session.id}/tokens`, { expires_in_seconds: 3600 });

  // Make sure the user exists in our DB, so the load hits the normal path, not the Clerk fallback.
  const warm = http.get(`${BASE_URL}/api/user/me`, { headers: { Authorization: `Bearer ${jwt}` } });
  if (warm.status !== 200) throw new Error(`/me warm-up failed: ${warm.status} ${warm.body}`);

  return { token: jwt, sessionId: session.id, clerkUserId, lanetaUserId: warm.json().user.id };
}

export async function teardown(data) {
  clerk("POST", `/sessions/${data.sessionId}/revoke`);
  await signedWebhook({ type: "user.deleted", data: { id: data.clerkUserId, object: "user", deleted: true } });
}

// ---------- scenarios ----------

export function signedInMe(data) {
  const res = http.get(`${BASE_URL}/api/user/me`, {
    headers: { Authorization: `Bearer ${data.token}` },
    tags: { name: "GET /api/user/me" },
    ...expect(200),
  });
  check(res, {
    "me: 200": (r) => r.status === 200,
    "me: same user": (r) => r.status === 200 && r.json().user.id === data.lanetaUserId,
  });
  sleep(0.25 + Math.random() * 0.5);
}

// Structurally valid JWT with a random signature, plus other broken inputs.
const FORGED_JWT =
  "eyJhbGciOiJSUzI1NiIsImtpZCI6Imluc18xMjMiLCJ0eXAiOiJKV1QifQ." +
  "eyJzdWIiOiJ1c2VyX2ZvcmdlZCIsImV4cCI6NDEwMjQ0NDgwMH0." +
  "c2lnbmF0dXJlLWZyb20tYS1yYW5kb20ta2V5";
const BAD_AUTH = [undefined, "Bearer not-a-jwt", `Bearer ${FORGED_JWT}`, "Basic dXNlcjpwYXNz"];

export function rejectedTokens() {
  const auth = BAD_AUTH[Math.floor(Math.random() * BAD_AUTH.length)];
  const res = http.get(`${BASE_URL}/api/user/me`, {
    headers: auth ? { Authorization: auth } : {},
    tags: { name: "GET /api/user/me (rejected)" },
    ...expect(401),
  });
  check(res, { "rejected: 401": (r) => r.status === 401 });
  sleep(0.25 + Math.random() * 0.5);
}

// Signs like Svix: base64(HMAC-SHA256(base64decode(secret after "whsec_"), `${id}.${ts}.${body}`)).
let hmacKey;
async function signedWebhook(payload) {
  hmacKey ??= await crypto.subtle.importKey(
    "raw",
    encoding.b64decode(WEBHOOK_SECRET.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const body = JSON.stringify(payload);
  const id = `msg_${crypto.randomUUID()}`;
  const ts = Math.floor(Date.now() / 1000);
  const sig = await crypto.subtle.sign("HMAC", hmacKey, new TextEncoder().encode(`${id}.${ts}.${body}`));
  return http.post(`${BASE_URL}/api/webhooks/clerk`, body, {
    headers: {
      "Content-Type": "application/json",
      "svix-id": id,
      "svix-timestamp": String(ts),
      "svix-signature": `v1,${encoding.b64encode(sig)}`,
    },
    tags: { name: `POST /api/webhooks/clerk (${payload.type})` },
    ...expect(200),
  });
}

// One fake user per iteration: created, then deleted (leaves the DB as it was).
export async function webhooks() {
  const id = `user_load_${crypto.randomUUID().slice(0, 12)}`;
  const created = await signedWebhook({
    type: "user.created",
    data: {
      id,
      object: "user",
      first_name: "Load",
      last_name: "Test",
      image_url: "",
      primary_email_address_id: "em_1",
      email_addresses: [{ id: "em_1", email_address: `${id}@example.com` }],
      external_accounts: [],
      unsafe_metadata: {},
      last_sign_in_at: null,
    },
  });
  const deleted = await signedWebhook({ type: "user.deleted", data: { id, object: "user", deleted: true } });
  check(created, { "webhook created: 200": (r) => r.status === 200 });
  check(deleted, { "webhook deleted: 200": (r) => r.status === 200 });
  sleep(0.5 + Math.random() * 0.5);
}
