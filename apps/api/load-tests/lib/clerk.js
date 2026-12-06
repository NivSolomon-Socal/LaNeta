// Clerk Backend API helpers for k6 setup/teardown (development instance only).
import http from "k6/http";
import { sleep } from "k6";

const CLERK_API = "https://api.clerk.com/v1";
// Clerk rate-limits development instances (~100 requests / 10 s). Stay under it.
const PACE_SECONDS = 0.125;

export function clerk(method, path, body) {
  const secret = __ENV.CLERK_SECRET_KEY;
  if (!secret) throw new Error("Set CLERK_SECRET_KEY (see load-tests/README.md)");
  for (let attempt = 1; ; attempt++) {
    const res = http.request(method, `${CLERK_API}${path}`, body ? JSON.stringify(body) : null, {
      headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json" },
      tags: { name: "clerk-setup" },
    });
    sleep(PACE_SECONDS);
    if (res.status === 200) return res.json();
    if (res.status === 429 && attempt < 5) {
      sleep(Number(res.headers["Retry-After"]) || 2);
      continue;
    }
    throw new Error(`Clerk ${method} ${path} -> ${res.status}: ${res.body}`);
  }
}

// "+" in an email must be %2B in a query string, otherwise it reads as a space.
const q = (email) => encodeURIComponent(email);

/** Returns { email: clerkUserId } for the given emails (up to 100 per call). */
export function findUsersByEmail(emails) {
  const found = {};
  for (let i = 0; i < emails.length; i += 100) {
    const batch = emails.slice(i, i + 100);
    const query = batch.map((e) => `email_address=${q(e)}`).join("&");
    for (const user of clerk("GET", `/users?${query}&limit=100`)) {
      for (const addr of user.email_addresses) found[addr.email_address] = user.id;
    }
  }
  return found;
}

/** Finds or creates a Clerk test user. Use "+clerk_test" emails: Clerk sends them no email. */
export function ensureUser(email, firstName, lastName) {
  const existing = findUsersByEmail([email])[email];
  if (existing) return existing;
  return clerk("POST", "/users", { email_address: [email], first_name: firstName, last_name: lastName, skip_password_requirement: true }).id;
}

/** Creates a session for the user and returns { sessionId, token } (token valid `seconds`). */
export function sessionToken(userId, seconds = 3600) {
  const session = clerk("POST", "/sessions", { user_id: userId });
  const { jwt } = clerk("POST", `/sessions/${session.id}/tokens`, { expires_in_seconds: seconds });
  return { sessionId: session.id, token: jwt };
}

export function revokeSession(sessionId) {
  clerk("POST", `/sessions/${sessionId}/revoke`);
}
