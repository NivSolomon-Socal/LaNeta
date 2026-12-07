// Sends Clerk webhooks to our API, signed like Svix:
// base64(HMAC-SHA256(base64decode(secret after "whsec_"), `${id}.${ts}.${body}`)).
// k6 2.x has no k6/crypto; WebCrypto is used instead.
import http from "k6/http";
import encoding from "k6/encoding";

let hmacKey;

async function key() {
  const secret = __ENV.CLERK_WEBHOOK_SECRET;
  if (!secret) throw new Error("Set CLERK_WEBHOOK_SECRET (see load-tests/README.md)");
  hmacKey ??= await crypto.subtle.importKey(
    "raw",
    encoding.b64decode(secret.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hmacKey;
}

export async function signedWebhook(baseUrl, payload, params = {}) {
  const body = JSON.stringify(payload);
  const id = `msg_${crypto.randomUUID()}`;
  const ts = Math.floor(Date.now() / 1000);
  const sig = await crypto.subtle.sign("HMAC", await key(), new TextEncoder().encode(`${id}.${ts}.${body}`));
  return http.post(`${baseUrl}/api/webhooks/clerk`, body, {
    headers: {
      "Content-Type": "application/json",
      "svix-id": id,
      "svix-timestamp": String(ts),
      "svix-signature": `v1,${encoding.b64encode(sig)}`,
    },
    tags: { name: `POST /api/webhooks/clerk (${payload.type})` },
    ...params,
  });
}

/**
 * user.created payload for a Clerk user (lets us create DB rows without calling Clerk).
 * The email is marked verified: the webhook only creates users with a verified primary email,
 * and otherwise answers 200 without creating anything.
 */
export function userCreatedPayload(clerkId, email, firstName = "Load", lastName = "Test") {
  return {
    type: "user.created",
    data: {
      id: clerkId,
      object: "user",
      first_name: firstName,
      last_name: lastName,
      image_url: "",
      primary_email_address_id: "em_1",
      email_addresses: [{ id: "em_1", email_address: email, verification: { status: "verified" } }],
      external_accounts: [],
      unsafe_metadata: {},
      last_sign_in_at: null,
    },
  };
}

export const userDeletedPayload = (clerkId) => ({ type: "user.deleted", data: { id: clerkId, object: "user", deleted: true } });
