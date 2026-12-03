// Generates e2e/postman/auth.postman_collection.json ("LaNeta – Auth API edge cases", Postman v2.1).
// Run: node e2e/postman/generate-auth.mjs
// Then: npx newman@6 run e2e/postman/auth.postman_collection.json \
//   -e e2e/postman/laneta.postman_environment.example.json \
//   --env-var clerkSecretKey=... --env-var clerkWebhookSecret=... --env-var clerkJwtKey="$(cat jwt.pem)"
// Secrets go only through --env-var, never into a file in the repo.
// Run it twice when touching token verification: API started with CLERK_JWT_KEY, and without it.
// The results must be the same.
import { generateKeyPairSync, sign } from "node:crypto";
import { writeFileSync } from "node:fs";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

// Clerk's header marker for session tokens; without it the SDK rejects a token before the signature check.
const SESSION_TOKEN_CATEGORY = "cl_B7d4PD111AAA";

// A well-formed RS256 session token with valid claims, signed by a throwaway key that is
// not the Clerk instance's. Regenerated (new key) on every run of this script.
function foreignKeyToken() {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT", kid: "ins_forged", cat: SESSION_TOKEN_CATEGORY }));
  const payload = b64url(
    JSON.stringify({ sub: "user_forged", sid: "sess_forged", iss: "https://clerk.example.com", iat: now, nbf: now, exp: 4102444800 }),
  );
  const signature = b64url(sign("RSA-SHA256", Buffer.from(`${header}.${payload}`), privateKey));
  return `${header}.${payload}.${signature}`;
}

const CLERK = "https://api.clerk.com/v1";

// Collection-level helpers, available in every script via eval(pm.collectionVariables.get("lib")).
const lib = `
var CryptoJS = require("crypto-js");
var lib = {
  sign: function (body, opts) {
    opts = opts || {};
    var id = "msg_" + Date.now() + Math.floor(Math.random() * 1e6);
    var ts = String(opts.ts || Math.floor(Date.now() / 1000));
    var secret = pm.environment.get("clerkWebhookSecret").replace(/^whsec_/, "");
    var key = CryptoJS.enc.Base64.parse(secret);
    var sig = CryptoJS.HmacSHA256(id + "." + ts + "." + body, key).toString(CryptoJS.enc.Base64);
    if (opts.tamper) sig = sig.slice(0, -4) + "AAAA";
    pm.request.headers.upsert({ key: "svix-id", value: id });
    pm.request.headers.upsert({ key: "svix-timestamp", value: ts });
    pm.request.headers.upsert({ key: "svix-signature", value: "v1," + sig });
    pm.request.headers.upsert({ key: "content-type", value: "application/json" });
    pm.request.body.raw = body;
  },
  mintToken: function (varName, done) {
    pm.sendRequest({
      url: "${CLERK}/sessions/" + pm.collectionVariables.get("sessionId") + "/tokens",
      method: "POST",
      header: { Authorization: "Bearer " + pm.environment.get("clerkSecretKey"), "Content-Type": "application/json" },
      body: { mode: "raw", raw: "{}" },
    }, function (err, res) {
      if (err || res.code !== 200) throw new Error("token mint failed: " + (err || res.text()));
      pm.collectionVariables.set(varName, res.json().jwt);
      if (done) done();
    });
  },
  // The real token's header (kid, cat, typ) with only "alg" changed, base64url-encoded.
  headerWithAlg: function (token, alg) {
    var h = JSON.parse(atob(token.split(".")[0].replace(/-/g, "+").replace(/_/g, "/")));
    h.alg = alg;
    return btoa(JSON.stringify(h)).replace(/=+$/, "").replace(/\\+/g, "-").replace(/\\//g, "_");
  },
  userData: function (id, extra) {
    var d = {
      id: id, object: "user",
      first_name: "Post", last_name: "Man", image_url: "https://img.example/p.png",
      primary_email_address_id: "em_1",
      email_addresses: [{ id: "em_1", email_address: pm.collectionVariables.get("email"), verification: { status: "verified" } }],
      external_accounts: [], last_sign_in_at: Date.now(), unsafe_metadata: {}, public_metadata: {}
    };
    for (var k in (extra || {})) d[k] = extra[k];
    return d;
  }
};`;

const L = 'eval(pm.collectionVariables.get("lib"));';
const api = (p) => `{{baseUrl}}${p}`;
const err = (status, error) => `pm.test("${status} ${error}", function () {
  pm.response.to.have.status(${status});
  pm.expect(pm.response.json()).to.eql({ success: false, error: ${JSON.stringify(error)} });
});`;
const status = (code) => `pm.test("status ${code}", function () { pm.response.to.have.status(${code}); });`;
const received = `${status(200)}
pm.test("received", function () { pm.expect(pm.response.json()).to.eql({ received: true }); });`;

function req(name, { method = "GET", url, headers = {}, body, pre = "", test = "" }) {
  return {
    name,
    event: [
      { listen: "prerequest", script: { exec: (L + "\n" + pre).split("\n") } },
      { listen: "test", script: { exec: (L + "\n" + test).split("\n") } },
    ],
    request: {
      method,
      url,
      header: Object.entries(headers).map(([key, value]) => ({ key, value })),
      ...(body !== undefined && { body: { mode: "raw", raw: body } }),
    },
  };
}
const clerkHeaders = { Authorization: "Bearer {{clerkSecretKey}}", "Content-Type": "application/json" };
const webhook = (name, pre, test) =>
  req(name, { method: "POST", url: api("/api/webhooks/clerk"), body: "", pre, test });
const signed = (payload) => `lib.sign(JSON.stringify(${payload}));`;
const me = (name, { auth = "Bearer {{token}}", mint = true, test }) =>
  req(name, {
    url: api("/api/user/me"),
    headers: auth ? { Authorization: auth } : {},
    pre: mint ? 'lib.mintToken("token");' : "",
    test,
  });

const folders = [
  {
    name: "Setup",
    item: [
      req("Create Clerk test user", {
        method: "POST",
        url: `${CLERK}/users`,
        headers: clerkHeaders,
        pre: `var email = "laneta-postman-" + Date.now() + "+clerk_test@example.com";
pm.collectionVariables.set("email", email);
pm.request.body.raw = JSON.stringify({ email_address: [email], first_name: "Ana", last_name: "Postman", skip_password_requirement: true });`,
        body: "",
        test: `${status(200)}
pm.collectionVariables.set("clerkUserId", pm.response.json().id);`,
      }),
      req("Create Clerk session", {
        method: "POST",
        url: `${CLERK}/sessions`,
        headers: clerkHeaders,
        body: '{"user_id":"{{clerkUserId}}"}',
        test: `${status(200)}
pm.collectionVariables.set("sessionId", pm.response.json().id);`,
      }),
    ],
  },
  {
    name: "Auth",
    item: [
      me("No Authorization header → 401", { auth: null, mint: false, test: err(401, "Unauthorized - authentication required") }),
      me("Basic scheme → 401", { auth: "Basic dXNlcjpwYXNz", mint: false, test: err(401, "Unauthorized - authentication required") }),
      me("Empty Bearer → 401", { auth: "Bearer ", mint: false, test: err(401, "Unauthorized - authentication required") }),
      me("Garbage token → 401", { auth: "Bearer not.a.jwt", mint: false, test: err(401, "Unauthorized - authentication required") }),
      req("Tampered signature → 401", {
        url: api("/api/user/me"),
        pre: `lib.mintToken("token", function () {
  var t = pm.collectionVariables.get("token").split(".");
  t[2] = t[2].slice(0, -6) + (t[2].slice(-6) === "AAAAAA" ? "BBBBBB" : "AAAAAA");
  pm.request.headers.upsert({ key: "Authorization", value: "Bearer " + t.join(".") });
});`,
        test: err(401, "Unauthorized - authentication required"),
      }),
      req("Tampered payload (other sub) → 401", {
        url: api("/api/user/me"),
        pre: `lib.mintToken("token", function () {
  var t = pm.collectionVariables.get("token").split(".");
  var p = JSON.parse(atob(t[1].replace(/-/g, "+").replace(/_/g, "/")));
  p.sub = "user_someone_else";
  t[1] = btoa(JSON.stringify(p)).replace(/=+$/, "").replace(/\\+/g, "-").replace(/\\//g, "_");
  pm.request.headers.upsert({ key: "Authorization", value: "Bearer " + t.join(".") });
});`,
        test: err(401, "Unauthorized - authentication required"),
      }),
    ],
  },
  {
    name: "/me fallback and happy path",
    item: [
      me("First /me with lowercase bearer creates the user from Clerk → 200", {
        auth: "bearer {{token}}",
        test: `${status(200)}
var u = pm.response.json().user;
pm.test("success true", function () { pm.expect(pm.response.json().success).to.eql(true); });
pm.test("user from real Clerk", function () {
  pm.expect(u.clerkId).to.eql(pm.collectionVariables.get("clerkUserId"));
  pm.expect(u.email).to.eql(pm.collectionVariables.get("email").toLowerCase());
  pm.expect(u.firstName).to.eql("Ana");
});
pm.test("laneta-server /me shape", function () {
  pm.expect(u).to.include.all.keys("id","clerkId","email","firstName","lastName","imageUrl","timeZone","language","amountToBet","timeToSpendMinutes","alerts","existingAccounts","emailPreferences","subscription","onboardingCompleted","clickId","network","createdAt","updatedAt");
  pm.expect(u.emailPreferences).to.eql({ sportsAlerts: true, weeklyDigest: false, promotions: true });
  pm.expect(u.subscription.type).to.eql("free");
});
pm.collectionVariables.set("userId", u.id);`,
      }),
      me("Second /me returns the same row → 200", {
        test: `${status(200)}
pm.test("same id", function () { pm.expect(pm.response.json().user.id).to.eql(pm.collectionVariables.get("userId")); });`,
      }),
      req("POST /me → 405", { method: "POST", url: api("/api/user/me"), test: status(405) }),
      req("DELETE /api/webhooks/clerk → 405", { method: "DELETE", url: api("/api/webhooks/clerk"), test: status(405) }),
    ],
  },
  {
    name: "JWT key (local verification)",
    item: [
      me("RS256 token with valid claims, signed by another key → 401", {
        auth: "Bearer " + foreignKeyToken(), mint: false,
        test: err(401, "Unauthorized - authentication required"),
      }),
      req("alg none (unsigned) with a real token's claims → 401", {
        url: api("/api/user/me"),
        pre: `lib.mintToken("token", function () {
  var t = pm.collectionVariables.get("token").split(".");
  var h = lib.headerWithAlg(pm.collectionVariables.get("token"), "none");
  pm.request.headers.upsert({ key: "Authorization", value: "Bearer " + h + "." + t[1] + "." });
});`,
        test: err(401, "Unauthorized - authentication required"),
      }),
      req("Key confusion: HS256 signed with the public key as secret → 401", {
        url: api("/api/user/me"),
        pre: `var pem = (pm.environment.get("clerkJwtKey") || "").replace(/\\\\n/g, "\\n");
if (!pem) { console.warn("clerkJwtKey not set; skipping"); pm.execution.skipRequest(); }
lib.mintToken("token", function () {
  var t = pm.collectionVariables.get("token").split(".");
  var enc = function (s) { return s.replace(/=+$/, "").replace(/\\+/g, "-").replace(/\\//g, "_"); };
  var h = lib.headerWithAlg(pm.collectionVariables.get("token"), "HS256");
  var sig = enc(CryptoJS.HmacSHA256(h + "." + t[1], pem).toString(CryptoJS.enc.Base64));
  pm.request.headers.upsert({ key: "Authorization", value: "Bearer " + h + "." + t[1] + "." + sig });
});`,
        test: err(401, "Unauthorized - authentication required"),
      }),
      me("A real Clerk token still verifies → 200", {
        test: `${status(200)}
pm.test("same user", function () { pm.expect(pm.response.json().user.id).to.eql(pm.collectionVariables.get("userId")); });`,
      }),
    ],
  },
  {
    name: "Webhook verification",
    item: [
      req("No svix headers → 400", {
        method: "POST", url: api("/api/webhooks/clerk"), headers: { "Content-Type": "application/json" }, body: "{}",
        test: err(400, "Webhook verification failed"),
      }),
      webhook("Wrong signature → 400",
        `lib.sign(JSON.stringify({ type: "user.updated", data: lib.userData(pm.collectionVariables.get("clerkUserId")) }), { tamper: true });`,
        err(400, "Webhook verification failed")),
      webhook("Replay: timestamp 10 minutes old → 400",
        `lib.sign(JSON.stringify({ type: "user.updated", data: lib.userData(pm.collectionVariables.get("clerkUserId")) }), { ts: Math.floor(Date.now() / 1000) - 600 });`,
        err(400, "Webhook verification failed")),
      webhook("Body changed after signing → 400",
        `lib.sign(JSON.stringify({ type: "user.updated", data: lib.userData(pm.collectionVariables.get("clerkUserId")) }));
pm.request.body.raw = pm.request.body.raw.replace("Post", "Evil");`,
        err(400, "Webhook verification failed")),
      webhook("Signed but malformed JSON → 400", `lib.sign("{not json");`, err(400, "Webhook verification failed")),
    ],
  },
  {
    name: "Webhook events",
    item: [
      webhook("user.updated syncs the profile → 200",
        signed(`{ type: "user.updated", data: lib.userData(pm.collectionVariables.get("clerkUserId"), { first_name: "Bea" }) }`),
        received),
      me("/me shows the synced name", {
        test: `${status(200)}
pm.test("firstName Bea", function () { pm.expect(pm.response.json().user.firstName).to.eql("Bea"); });`,
      }),
      webhook("user.created for an existing Clerk id → 200, unchanged",
        signed(`{ type: "user.created", data: lib.userData(pm.collectionVariables.get("clerkUserId"), { first_name: "Changed" }) }`),
        received),
      me("/me still the same row and name", {
        test: `${status(200)}
pm.test("same id, name unchanged", function () {
  var u = pm.response.json().user;
  pm.expect(u.id).to.eql(pm.collectionVariables.get("userId"));
  pm.expect(u.firstName).to.eql("Bea");
});`,
      }),
      webhook("Duplicate: user.created with the same email, live Clerk owner → 200, not linked",
        signed(`{ type: "user.created", data: lib.userData("user_postman_dup_" + Date.now()) }`),
        received),
      me("/me still belongs to the original Clerk user", {
        test: `${status(200)}
pm.test("not taken over", function () {
  var u = pm.response.json().user;
  pm.expect(u.id).to.eql(pm.collectionVariables.get("userId"));
  pm.expect(u.clerkId).to.eql(pm.collectionVariables.get("clerkUserId"));
});`,
      }),
      webhook("user.created without a verified email → 200, skipped",
        signed(`{ type: "user.created", data: lib.userData("user_postman_unverified_" + Date.now(), { email_addresses: [{ id: "em_1", email_address: "unverified+clerk_test@example.com", verification: { status: "unverified" } }] }) }`),
        received),
      webhook("user.updated for an unknown user → 200",
        signed(`{ type: "user.updated", data: lib.userData("user_postman_unknown_" + Date.now()) }`),
        received),
      webhook("Unhandled event type → 200",
        signed(`{ type: "session.created", data: { id: "sess_x", object: "session" } }`),
        received),
    ],
  },
  {
    name: "Teardown and deleted user",
    item: [
      req("Mint a token before deleting", {
        method: "POST",
        url: `${CLERK}/sessions/{{sessionId}}/tokens`,
        headers: clerkHeaders,
        body: "{}",
        test: `${status(200)}
pm.collectionVariables.set("oldToken", pm.response.json().jwt);`,
      }),
      req("Delete the Clerk user", {
        method: "DELETE", url: `${CLERK}/users/{{clerkUserId}}`, headers: clerkHeaders, test: status(200),
      }),
      webhook("user.deleted → 200",
        signed(`{ type: "user.deleted", data: { id: pm.collectionVariables.get("clerkUserId"), object: "user", deleted: true } }`),
        received),
      webhook("user.deleted again (already gone) → 200",
        signed(`{ type: "user.deleted", data: { id: pm.collectionVariables.get("clerkUserId"), object: "user", deleted: true } }`),
        received),
      me("Still-valid token of the deleted Clerk user → 401", {
        auth: "Bearer {{oldToken}}", mint: false,
        test: `pm.test("401", function () { pm.response.to.have.status(401); });
pm.test("error body", function () { pm.expect(pm.response.json().success).to.eql(false); });`,
      }),
    ],
  },
];

const collection = {
  info: {
    name: "LaNeta – Auth API edge cases",
    description: "Generated by e2e/postman/generate-auth.mjs; edit the script, not this file.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [{ key: "lib", value: lib }],
  item: folders,
};
writeFileSync(new URL("./auth.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2));
console.log("requests:", folders.reduce((n, f) => n + f.item.length, 0));
