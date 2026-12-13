// Generates e2e/postman/watchlist.postman_collection.json ("LaNeta – Watchlist API edge cases", Postman v2.1).
// Run: node e2e/postman/generate-watchlist.mjs
// Then: npx newman@6 run e2e/postman/watchlist.postman_collection.json \
//   -e e2e/postman/laneta.postman_environment.example.json \
//   --env-var clerkSecretKey=... --env-var clerkWebhookSecret=...
// Secrets go only through --env-var, never into a file in the repo.
// Creates one Clerk test user per run (+clerk_test email, so Clerk sends nothing) and deletes it at the end;
// the dev instance holds 100 users in total, so keep one slot free.
import { writeFileSync } from "node:fs";

const CLERK = "https://api.clerk.com/v1";
const SELECTION = "Más de 50% posesión";

// Collection-level helpers, available in every script via eval(pm.collectionVariables.get("lib")).
const lib = `
var CryptoJS = require("crypto-js");
var lib = {
  sign: function (body) {
    var id = "msg_" + Date.now() + Math.floor(Math.random() * 1e6);
    var ts = String(Math.floor(Date.now() / 1000));
    var secret = pm.environment.get("clerkWebhookSecret").replace(/^whsec_/, "");
    var key = CryptoJS.enc.Base64.parse(secret);
    var sig = CryptoJS.HmacSHA256(id + "." + ts + "." + body, key).toString(CryptoJS.enc.Base64);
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
  // An ISO time \`hours\` from now (negative = in the past).
  iso: function (hours) { return new Date(Date.now() + hours * 3600000).toISOString(); },
  // A valid POST body; \`over\` replaces or (undefined) removes fields.
  add: function (over) {
    var b = {
      eventId: "pm-" + pm.collectionVariables.get("runId") + "-1",
      eventName: "América vs Chivas", sportCode: "FOOT", selectionName: ${JSON.stringify(SELECTION)},
      currentOdds: 2.1, startTime: lib.iso(3)
    };
    for (var k in (over || {})) { if (over[k] === undefined) delete b[k]; else b[k] = over[k]; }
    return b;
  },
  userData: function (id) {
    return {
      id: id, object: "user", first_name: "Post", last_name: "Man", image_url: "https://img.example/p.png",
      primary_email_address_id: "em_1",
      email_addresses: [{ id: "em_1", email_address: pm.collectionVariables.get("email"), verification: { status: "verified" } }],
      external_accounts: [], last_sign_in_at: Date.now(), unsafe_metadata: {}, public_metadata: {}
    };
  }
};`;

const L = 'eval(pm.collectionVariables.get("lib"));';
const api = (p) => `{{baseUrl}}${p}`;
const LIST = api("/api/watchlist");
// Path segments of the selection, encoded once as the client does (encodeURIComponent).
const item = (eventSuffix = "1", name = "{{selEnc}}") => api(`/api/watchlist/pm-{{runId}}-${eventSuffix}/${name}`);

const err = (status, error) => `pm.test("${status} ${error}", function () {
  pm.response.to.have.status(${status});
  pm.expect(pm.response.json()).to.eql({ success: false, error: ${JSON.stringify(error)} });
});`;
const status = (code) => `pm.test("status ${code}", function () { pm.response.to.have.status(${code}); });`;
const UNAUTH = "Unauthorized - authentication required";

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

// A request made as the signed-in test user: mints a fresh Clerk token first (they live about 60 s).
// `body` is a JS expression evaluated in the pre-request script (JSON-stringified), or a raw string via `raw`.
function authed(name, { method = "GET", url, body, raw, test, pre = "" }) {
  const set = body !== undefined ? `pm.request.body.raw = JSON.stringify(${body});` : raw !== undefined ? `pm.request.body.raw = ${JSON.stringify(raw)};` : "";
  return req(name, {
    method,
    url,
    headers: body !== undefined || raw !== undefined ? { "Content-Type": "application/json" } : {},
    ...(body !== undefined || raw !== undefined ? { body: "" } : {}),
    pre: `${pre}
lib.mintToken("token", function () {
  pm.request.headers.upsert({ key: "Authorization", value: "Bearer " + pm.collectionVariables.get("token") });
  ${set}
});`,
    test,
  });
}
const noToken = (name, method, url, auth) =>
  req(name, { method, url, headers: auth ? { Authorization: auth } : {}, test: err(401, UNAUTH) });
const webhook = (name, pre, test) => req(name, { method: "POST", url: api("/api/webhooks/clerk"), body: "", pre, test });

// ---- response checks -------------------------------------------------------------------------
const listIs = (itemsExpr, finishedExpr) => `${status(200)}
var b = pm.response.json();
pm.test("success, items, finished", function () {
  pm.expect(b.success).to.eql(true);
  pm.expect(b.items.map(function (i) { return i.selectionName + "@" + i.eventId; })).to.eql(${itemsExpr});
  pm.expect(b.finished.map(function (i) { return i.selectionName + "@" + i.eventId; })).to.eql(${finishedExpr});
});`;
const key = (n) => `pm.collectionVariables.get("selection") + "@pm-" + pm.collectionVariables.get("runId") + "-${n}"`;

const folders = [
  {
    name: "Setup",
    item: [
      req("Create Clerk test user", {
        method: "POST",
        url: `${CLERK}/users`,
        headers: clerkHeaders,
        pre: `var runId = String(Date.now());
var email = "laneta-postman-wl-" + runId + "+clerk_test@example.com";
pm.collectionVariables.set("runId", runId);
pm.collectionVariables.set("email", email);
pm.collectionVariables.set("selection", ${JSON.stringify(SELECTION)});
pm.collectionVariables.set("selEnc", encodeURIComponent(${JSON.stringify(SELECTION)}));
pm.request.body.raw = JSON.stringify({ email_address: [email], first_name: "Ana", last_name: "Watch", skip_password_requirement: true });`,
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
      noToken("GET: no Authorization header → 401", "GET", LIST),
      noToken("POST: no Authorization header → 401", "POST", LIST),
      noToken("PATCH: no Authorization header → 401", "PATCH", item()),
      noToken("DELETE: no Authorization header → 401", "DELETE", item()),
      noToken("Basic scheme → 401", "GET", LIST, "Basic dXNlcjpwYXNz"),
      noToken("Garbage token → 401", "GET", LIST, "Bearer not.a.jwt"),
      authed("Signed in with Clerk but no database row yet → 404 User not found", {
        url: LIST,
        test: err(404, "User not found"),
      }),
      authed("POST: no database row → 404 User not found", { method: "POST", url: LIST, body: "lib.add()", test: err(404, "User not found") }),
      authed("PATCH: no database row → 404 User not found", { method: "PATCH", url: item(), body: "{ targetOdds: 2 }", test: err(404, "User not found") }),
      authed("DELETE: no database row → 404 User not found", { method: "DELETE", url: item(), test: err(404, "User not found") }),
      authed("GET /api/user/me creates the row from Clerk → 200", {
        url: api("/api/user/me"),
        test: `${status(200)}
pm.collectionVariables.set("userId", pm.response.json().user.id);`,
      }),
    ],
  },
  {
    name: "Happy path",
    item: [
      authed("GET: empty watchlist", { url: LIST, test: `${status(200)}
pm.test("empty", function () { pm.expect(pm.response.json()).to.eql({ success: true, items: [], finished: [] }); });` }),
      authed("POST: add a selection (numeric eventId, name with % and accents) → 201", {
        method: "POST", url: LIST,
        body: `lib.add({ eventId: Number(pm.collectionVariables.get("runId")) % 1000000 })`,
        pre: `// eventId sent as a number is stored as text; later requests use the text form.
pm.collectionVariables.set("numEvent", String(Number(pm.collectionVariables.get("runId")) % 1000000));`,
        test: `${status(201)}
var it = pm.response.json().item;
pm.test("saved as text, odds, no target", function () {
  pm.expect(pm.response.json().success).to.eql(true);
  pm.expect(it.userId).to.eql(pm.collectionVariables.get("userId"));
  pm.expect(it.eventId).to.eql(pm.collectionVariables.get("numEvent"));
  pm.expect(it.selectionName).to.eql(pm.collectionVariables.get("selection"));
  pm.expect(it.initialOdds).to.eql(2.1);
  pm.expect(it.targetOdds).to.eql(null);
});
pm.collectionVariables.set("itemId", it.id);`,
      }),
      authed("DELETE the numeric-id item (cleanup) → 200", {
        method: "DELETE", url: api(`/api/watchlist/{{numEvent}}/{{selEnc}}`),
        test: `${status(200)}
pm.test("success", function () { pm.expect(pm.response.json()).to.eql({ success: true }); });`,
      }),
      authed("POST: add the selection → 201", {
        method: "POST", url: LIST, body: "lib.add()",
        test: `${status(201)}
pm.collectionVariables.set("itemId", pm.response.json().item.id);`,
      }),
      authed("POST: same selection again updates it (odds, target, name, start time) → 201, same row", {
        method: "POST", url: LIST,
        body: `lib.add({ eventName: "América vs Chivas (moved)", currentOdds: 2.4, targetOdds: 3, startTime: lib.iso(5), sportCode: "BASK" })`,
        test: `${status(201)}
var it = pm.response.json().item;
pm.test("same row, updated", function () {
  pm.expect(it.id).to.eql(pm.collectionVariables.get("itemId"));
  pm.expect(it.eventName).to.eql("América vs Chivas (moved)");
  pm.expect(it.initialOdds).to.eql(2.4);
  pm.expect(it.targetOdds).to.eql(3);
  pm.expect(new Date(it.startTime) - Date.now()).to.be.above(4 * 3600000);
});
pm.test("sportCode keeps its first value", function () { pm.expect(it.sportCode).to.eql("FOOT"); });`,
      }),
      authed("GET: one upcoming item", { url: LIST, test: listIs(`[${key(1)}]`, "[]") }),
      authed("PATCH: set the target odds (name URL-encoded once) → updated 1", {
        method: "PATCH", url: item(), body: "{ targetOdds: 3.5 }",
        test: `${status(200)}
pm.test("updated 1", function () { pm.expect(pm.response.json()).to.eql({ success: true, updated: 1 }); });`,
      }),
      authed("PATCH: clear the target odds with null → updated 1", {
        method: "PATCH", url: item(), body: "{ targetOdds: null }",
        test: `${status(200)}
pm.test("updated 1", function () { pm.expect(pm.response.json()).to.eql({ success: true, updated: 1 }); });`,
      }),
      authed("GET: target cleared", { url: LIST, test: `${status(200)}
pm.test("targetOdds null", function () { pm.expect(pm.response.json().items[0].targetOdds).to.eql(null); });` }),
      authed("PATCH: a selection that isn't watched → 200, updated 0", {
        method: "PATCH", url: item("nope"), body: "{ targetOdds: 2 }",
        test: `${status(200)}
pm.test("updated 0", function () { pm.expect(pm.response.json()).to.eql({ success: true, updated: 0 }); });`,
      }),
      authed("POST: an event that started 2 hours ago → 400 (finished items can't be added; they only come from time passing)", {
        method: "POST", url: LIST, body: `lib.add({ eventId: "pm-" + pm.collectionVariables.get("runId") + "-2", startTime: lib.iso(-2) })`,
        test: err(400, "Event has already started"),
      }),
      authed("GET: only the upcoming item is listed, nothing finished", {
        url: LIST, test: listIs(`[${key(1)}]`, "[]"),
      }),
      authed("DELETE: upcoming item → 200", { method: "DELETE", url: item("1"), test: `${status(200)}
pm.test("success", function () { pm.expect(pm.response.json()).to.eql({ success: true }); });` }),
      authed("DELETE: again (already gone) → 200", { method: "DELETE", url: item("1"), test: `${status(200)}
pm.test("success", function () { pm.expect(pm.response.json()).to.eql({ success: true }); });` }),
      authed("GET: empty again", { url: LIST, test: listIs("[]", "[]") }),
    ],
  },
  {
    name: "Validation",
    item: [
      ...["eventId", "eventName", "sportCode", "selectionName", "currentOdds", "startTime"].map((field) =>
        authed(`POST: missing ${field} → 400 Missing required fields`, {
          method: "POST", url: LIST, body: `lib.add({ ${field}: undefined })`, test: err(400, "Missing required fields"),
        })),
      authed("POST: empty eventName → 400 Missing required fields", {
        method: "POST", url: LIST, body: 'lib.add({ eventName: "" })', test: err(400, "Missing required fields"),
      }),
      authed("POST: body is a JSON array → 400 Missing required fields", {
        method: "POST", url: LIST, body: "[lib.add()]", test: err(400, "Missing required fields"),
      }),
      authed("POST: eventName is a number → 400 Missing required fields", {
        method: "POST", url: LIST, body: "lib.add({ eventName: 42 })", test: err(400, "Missing required fields"),
      }),
      ...[1, -2, '"2.5"'].map((v) =>
        authed(`POST: currentOdds ${v} → 400`, {
          method: "POST", url: LIST, body: `lib.add({ currentOdds: ${v} })`, test: err(400, "currentOdds must be a number greater than 1"),
        })),
      ...[1, 0, '"3"'].map((v) =>
        authed(`POST: targetOdds ${v} → 400`, {
          method: "POST", url: LIST, body: `lib.add({ targetOdds: ${v} })`, test: err(400, "targetOdds must be a number greater than 1"),
        })),
      authed("POST: startTime is not a date → 400", {
        method: "POST", url: LIST, body: 'lib.add({ startTime: "soon" })', test: err(400, "startTime must be a valid date"),
      }),
      authed("POST: startTime beyond year 9999 → 400", {
        method: "POST", url: LIST, body: 'lib.add({ startTime: 8.64e15 })', test: err(400, "startTime must be a valid date"),
      }),
      authed("POST: a selectionName over 500 characters → 400", {
        method: "POST", url: LIST, body: 'lib.add({ selectionName: "x".repeat(501) })',
        test: err(400, "selectionName must be at most 500 characters"),
      }),
      authed("POST: whitespace-only eventName → 400", {
        method: "POST", url: LIST, body: 'lib.add({ eventName: "   " })', test: err(400, "Missing required fields"),
      }),
      authed("POST: a non-integer eventId → 400", {
        method: "POST", url: LIST, body: 'lib.add({ eventId: 1.5 })', test: err(400, "eventId must be a string or a whole number"),
      }),
      authed("POST: several problems → only the first, in laneta-server's order", {
        method: "POST", url: LIST, body: 'lib.add({ currentOdds: 1, targetOdds: 1, startTime: "x" })',
        test: err(400, "currentOdds must be a number greater than 1"),
      }),
      authed("POST: not JSON → 400", { method: "POST", url: LIST, raw: "{not json", test: err(400, "Request body must be JSON") }),
      ...[["{}", "missing"], ["{ targetOdds: 1 }", "1"], ['{ targetOdds: "2" }', "a string"]].map(([body, what]) =>
        authed(`PATCH: targetOdds ${what} → 400`, {
          method: "PATCH", url: item(), body,
          test: err(400, "targetOdds must be a number greater than 1 or null"),
        })),
      authed("PATCH: not JSON → 400", { method: "PATCH", url: item(), raw: "{oops", test: err(400, "Request body must be JSON") }),
      authed("Nothing was saved by the invalid requests", { url: LIST, test: listIs("[]", "[]") }),
    ],
  },
  {
    name: "Limit of 10",
    item: [
      ...Array.from({ length: 10 }, (_, i) =>
        authed(`POST: selection ${i + 1} of 10 → 201`, {
          method: "POST", url: LIST,
          body: `lib.add({ eventId: "pm-" + pm.collectionVariables.get("runId") + "-L${i}" })`,
          test: status(201),
        })),
      authed("POST: an 11th, new selection → 400 Watchlist limit reached (max 10)", {
        method: "POST", url: LIST,
        body: 'lib.add({ eventId: "pm-" + pm.collectionVariables.get("runId") + "-L10" })',
        test: err(400, "Watchlist limit reached (max 10)"),
      }),
      authed("POST: update a selection already watched, at the limit → 201", {
        method: "POST", url: LIST,
        body: 'lib.add({ eventId: "pm-" + pm.collectionVariables.get("runId") + "-L0", targetOdds: 4 })',
        test: `${status(201)}
pm.test("target updated", function () { pm.expect(pm.response.json().item.targetOdds).to.eql(4); });`,
      }),
      authed("GET: exactly 10 items", { url: LIST, test: `${status(200)}
pm.test("10 items", function () { pm.expect(pm.response.json().items.length).to.eql(10); });` }),
      authed("DELETE one → 200", { method: "DELETE", url: item("L0"), test: status(200) }),
      authed("POST: a new selection fits again → 201", {
        method: "POST", url: LIST,
        body: 'lib.add({ eventId: "pm-" + pm.collectionVariables.get("runId") + "-L10" })',
        test: status(201),
      }),
      ...Array.from({ length: 10 }, (_, i) =>
        authed(`DELETE: cleanup ${i + 1} of 10`, { method: "DELETE", url: item(i === 0 ? "L10" : `L${i}`), test: status(200) })),
      authed("GET: empty after cleanup", { url: LIST, test: listIs("[]", "[]") }),
    ],
  },
  {
    name: "Teardown and deleted user",
    item: [
      req("Mint a token before deleting", {
        method: "POST", url: `${CLERK}/sessions/{{sessionId}}/tokens`, headers: clerkHeaders, body: "{}",
        test: `${status(200)}
pm.collectionVariables.set("oldToken", pm.response.json().jwt);`,
      }),
      req("Delete the Clerk user", { method: "DELETE", url: `${CLERK}/users/{{clerkUserId}}`, headers: clerkHeaders, test: status(200) }),
      webhook("user.deleted → 200",
        `lib.sign(JSON.stringify({ type: "user.deleted", data: { id: pm.collectionVariables.get("clerkUserId"), object: "user", deleted: true } }));`,
        `${status(200)}
pm.test("received", function () { pm.expect(pm.response.json()).to.eql({ received: true }); });`),
      req("GET: still-valid token of the deleted user → 401", {
        url: LIST, headers: { Authorization: "Bearer {{oldToken}}" }, test: err(401, "Unauthorized - account deleted"),
      }),
      req("POST: still-valid token of the deleted user → 401", {
        method: "POST", url: LIST, headers: { Authorization: "Bearer {{oldToken}}", "Content-Type": "application/json" },
        body: "", pre: "pm.request.body.raw = JSON.stringify(lib.add());", test: err(401, "Unauthorized - account deleted"),
      }),
    ],
  },
];

const collection = {
  info: {
    name: "LaNeta – Watchlist API edge cases",
    description: "Generated by e2e/postman/generate-watchlist.mjs; edit the script, not this file.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [{ key: "lib", value: lib }],
  item: folders,
};
writeFileSync(new URL("./watchlist.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2));
console.log("requests:", folders.reduce((n, f) => n + f.item.length, 0));
