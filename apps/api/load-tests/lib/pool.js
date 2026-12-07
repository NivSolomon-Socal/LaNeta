// The pool of Clerk test users shared by the k6 tests: laneta-load-NNN+clerk_test@example.com
// (Clerk sends no email to +clerk_test addresses). Created in Clerk once, reused on every run.
// Their database rows are removed by reset-pool.sh before and after a run (run.sh).
import http from "k6/http";
import { findUsersByEmail, ensureUser, revokeSession, sessionToken } from "./clerk.js";
import { signedWebhook, userCreatedPayload, userDeletedPayload } from "./webhook.js";

export const poolEmail = (i) => `laneta-load-${String(i + 1).padStart(3, "0")}+clerk_test@example.com`;

/** Pool indexes 0..n-1, i.e. laneta-load-001... (the "many users" group). */
export const lowPool = (n) => [...Array(n).keys()];
/** Pool indexes 100..100+n-1, i.e. laneta-load-101... (a second group, so two scenarios never share a user). */
export const highPool = (n) => [...Array(n).keys()].map((i) => 100 + i);

/**
 * Makes each pool user ready to use: in Clerk (created only if missing, mind the 100-user cap of the
 * development instance), in our database (a signed user.created webhook, no Clerk call) and with a session
 * token. Checks the user really is new (GET /api/user/me answers 200, onboarding not completed), so a
 * leftover row fails here with a clear message and not as a puzzling failure rate later.
 * Returns [{ clerkId, email, sessionId, token }] in the order of `indexes`.
 */
export async function setUpPoolUsers(baseUrl, indexes) {
  const emails = indexes.map(poolEmail);
  const ids = findUsersByEmail(emails);
  for (const email of emails) ids[email] ??= ensureUser(email, "Load", email.slice(12, 15));

  const users = [];
  for (const email of emails) {
    const clerkId = ids[email];
    const created = await signedWebhook(baseUrl, userCreatedPayload(clerkId, email));
    if (created.status !== 200) throw new Error(`user.created failed for ${email}: ${created.status} ${created.body}`);
    const user = { clerkId, email, ...sessionToken(clerkId) };

    const me = http.get(`${baseUrl}/api/user/me`, { headers: { Authorization: `Bearer ${user.token}` }, tags: { name: "setup me" } });
    if (me.status !== 200 || me.json().user.onboardingCompleted !== false) {
      throw new Error(
        `${email} isn't a new user (GET /api/user/me: ${me.status}). A row from an earlier run is probably left: run \`pnpm load:reset\`.`,
      );
    }
    users.push(user);
  }
  return users;
}

/** Revokes the sessions and soft-deletes the users in our database. The Clerk users stay for the next run. */
export async function tearDownPoolUsers(baseUrl, users) {
  for (const u of users) {
    revokeSession(u.sessionId);
    await signedWebhook(baseUrl, userDeletedPayload(u.clerkId));
  }
}
