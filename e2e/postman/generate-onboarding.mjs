// Generates e2e/postman/onboarding.postman_collection.json ("LaNeta – Onboarding API edge cases", Postman v2.1).
// Run: node e2e/postman/generate-onboarding.mjs
// Then: npx newman@6 run e2e/postman/onboarding.postman_collection.json \
//   -e e2e/postman/laneta.postman_environment.example.json \
//   --env-var baseUrl=... --env-var clerkSecretKey=... --env-var clerkWebhookSecret=...
// Secrets go only through --env-var, never into a file in the repo.
//
// A "fresh user" is a new Clerk user (unique laneta-postman-onboarding-…+clerk_test@example.com
// email), a session and a token; GET /me then creates its LaNeta row, not onboarded.
// A user.deleted webhook only soft-deletes the row, and a deleted user's token gets 401
// for good, so a reset can't reuse the same Clerk user. The previous user is deleted in
// Clerk and in LaNeta (signed user.deleted) before the next one is created.
import { writeFileSync } from "node:fs";

const CLERK = "https://api.clerk.com/v1";

const BRANDS = ["caliente", "winner", "bet365", "betway", "codere", "pinnacle", "strendus", "ganabet", "betcris", "playdoit", "betano", "other"];
const BRANDS_ERROR = `existingAccounts must contain valid brand names: ${BRANDS.join(", ")}`;
const DEFAULT_TIME_ZONE = "America/Mexico_City";
const DEFAULT_AMOUNT_TO_BET = 100;

// Collection-level helpers, available in every script via eval(pm.collectionVariables.get("lib")).
const lib = `
var CryptoJS = require("crypto-js");
var lib = {
  clerk: function (method, path, body, done) {
    pm.sendRequest({
      url: "${CLERK}" + path,
      method: method,
      header: { Authorization: "Bearer " + pm.environment.get("clerkSecretKey"), "Content-Type": "application/json" },
      body: body === undefined ? undefined : { mode: "raw", raw: JSON.stringify(body) },
    }, done);
  },
  svixHeaders: function (body) {
    var id = "msg_" + Date.now() + Math.floor(Math.random() * 1e6);
    var ts = String(Math.floor(Date.now() / 1000));
    var key = CryptoJS.enc.Base64.parse(pm.environment.get("clerkWebhookSecret").replace(/^whsec_/, ""));
    var sig = CryptoJS.HmacSHA256(id + "." + ts + "." + body, key).toString(CryptoJS.enc.Base64);
    return { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": ts, "svix-signature": "v1," + sig };
  },
  deletedEvent: function () {
    return JSON.stringify({ type: "user.deleted", data: { id: pm.collectionVariables.get("clerkUserId"), object: "user", deleted: true } });
  },
  // Signs the current request's body as a Clerk webhook.
  signRequest: function (body) {
    var h = lib.svixHeaders(body);
    for (var k in h) pm.request.headers.upsert({ key: k, value: h[k] });
    pm.request.body.raw = body;
  },
  // Deletes the current test user (Clerk + signed user.deleted to LaNeta), if there is one.
  removeUser: function (done) {
    var id = pm.collectionVariables.get("clerkUserId");
    if (!id) return done();
    lib.clerk("DELETE", "/users/" + id, undefined, function () {
      var body = lib.deletedEvent();
      pm.sendRequest({ url: pm.environment.get("baseUrl") + "/api/webhooks/clerk", method: "POST", header: lib.svixHeaders(body), body: { mode: "raw", raw: body } }, function () {
        pm.collectionVariables.set("clerkUserId", "");
        done();
      });
    });
  },
  // Replaces the test user with a new, not-onboarded one. Sets resetStatus to "ok" or the failing step.
  freshUser: function () {
    pm.collectionVariables.set("resetStatus", "pending");
    var fail = function (step, err, res) { pm.collectionVariables.set("resetStatus", step + " failed: " + (err || (res.code + " " + res.text()))); };
    lib.removeUser(function () {
      var email = "laneta-postman-onboarding-" + Date.now() + "+clerk_test@example.com";
      lib.clerk("POST", "/users", { email_address: [email], first_name: "Postman", last_name: "Onboarding", skip_password_requirement: true }, function (err, res) {
        if (err || res.code !== 200) return fail("create Clerk user", err, res);
        pm.collectionVariables.set("clerkUserId", res.json().id);
        lib.clerk("POST", "/sessions", { user_id: res.json().id }, function (err2, res2) {
          if (err2 || res2.code !== 200) return fail("create session", err2, res2);
          pm.collectionVariables.set("sessionId", res2.json().id);
          lib.clerk("POST", "/sessions/" + res2.json().id + "/tokens", { expires_in_seconds: 600 }, function (err3, res3) {
            if (err3 || res3.code !== 200) return fail("mint token", err3, res3);
            pm.collectionVariables.set("token", res3.json().jwt);
            pm.sendRequest({ url: pm.environment.get("baseUrl") + "/api/user/me", method: "GET", header: { Authorization: "Bearer " + res3.json().jwt } }, function (err4, res4) {
              var u = !err4 && res4.code === 200 && res4.json().user;
              var fresh = u && u.onboardingCompleted === false && u.phoneNumber === null;
              if (!fresh) return fail("GET /me (new user, not onboarded)", err4, res4);
              pm.collectionVariables.set("resetStatus", "ok");
            });
          });
        });
      });
    });
  }
};`;

const L = 'eval(pm.collectionVariables.get("lib"));';
const api = (p) => `{{baseUrl}}${p}`;
const status = (code) => `pm.test("status ${code}", function () { pm.response.to.have.status(${code}); });`;
const errorBody = (code, error) => `${status(code)}
pm.test("error body", function () { pm.expect(pm.response.json()).to.eql({ success: false, error: ${JSON.stringify(error)} }); });`;
const invalid = (...details) => `${status(400)}
pm.test("validation details", function () { pm.expect(pm.response.json()).to.eql({ success: false, error: "Validation failed", details: ${JSON.stringify(details)} }); });`;
const wasReset = `pm.test("test user was reset first", function () { pm.expect(pm.collectionVariables.get("resetStatus")).to.eql("ok"); });`;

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

const bearer = { Authorization: "Bearer {{token}}" };
const jsonBearer = { ...bearer, "Content-Type": "application/json" };
const VALID = { phoneNumber: "+52 55 1234 5678", amountToBet: 500, timeToSpendMinutes: 120, alerts: true };
const pretty = (o) => JSON.stringify(o, null, 2);

const onboard = (name, body, test, headers = jsonBearer) =>
  req(name, { method: "POST", url: api("/api/user/onboarding"), headers, body: typeof body === "string" ? body : pretty(body), test });
const me = (name, test) => req(name, { url: api("/api/user/me"), headers: bearer, test });
const signedDeleted = (name, test) =>
  req(name, { method: "POST", url: api("/api/webhooks/clerk"), body: "", pre: "lib.signRequest(lib.deletedEvent());", test });
const resetRequest = (name) => req(name, { url: api("/api/user/me"), headers: bearer, pre: "lib.freshUser();", test: `${wasReset}\n${status(200)}` });

// Accepted input: each request runs on a fresh user (folder pre-request) and checks what was saved.
const accepted = (name, body, expected) =>
  onboard(name, body, `${wasReset}
${status(200)}
var user = pm.response.json().user;
pm.test("saved as expected", function () {
  var expected = ${JSON.stringify(expected)};
  for (var k in expected) pm.expect(user[k], k).to.eql(expected[k]);
});`);
const ignoredTimeZone = (name, timeZone) =>
  accepted(`timeZone ${name} → ignored, default kept`, { ...VALID, timeZone }, { timeZone: DEFAULT_TIME_ZONE, onboardingCompleted: true });

const folders = [
  {
    name: "0. Setup",
    item: [
      req("Health check (API + DB up)", {
        url: api("/api/health"),
        test: `${status(200)}
pm.test("db ok", function () { pm.expect(pm.response.json()).to.include({ status: "ok", db: "ok" }); });`,
      }),
      resetRequest("Create a fresh test user (Clerk user, session, token; /me creates the row)"),
    ],
  },
  {
    name: "1. Access",
    item: [
      onboard("401 – no token", VALID, errorBody(401, "Unauthorized - authentication required"), { "Content-Type": "application/json" }),
      onboard("401 – forged token", VALID, errorBody(401, "Unauthorized - authentication required"), {
        Authorization: "Bearer not.a.real-token",
        "Content-Type": "application/json",
      }),
      signedDeleted("Soft-delete the test user in LaNeta (signed user.deleted)", `${status(200)}
pm.test("received", function () { pm.expect(pm.response.json()).to.eql({ received: true }); });`),
      onboard("401 – deleted user can't onboard", VALID, errorBody(401, "Unauthorized - account deleted")),
      me("401 – deleted user's token can't recreate it through /me", errorBody(401, "Unauthorized - account deleted")),
      resetRequest("Create a new fresh test user"),
      me("GET /me – fresh user (not onboarded, no phone)", `${status(200)}
pm.test("fresh user", function () { pm.expect(pm.response.json().user).to.include({ onboardingCompleted: false, phoneNumber: null }); });`),
    ],
  },
  {
    name: "2. Rejected input (400, nothing saved)",
    item: [
      {
        name: "Phone number",
        item: [
          onboard("missing", { amountToBet: 500, timeToSpendMinutes: 120, alerts: true }, invalid("phoneNumber is required")),
          onboard("null", { ...VALID, phoneNumber: null }, invalid("phoneNumber is required")),
          onboard("sent as a number, not text", { ...VALID, phoneNumber: 5512345678 }, invalid("phoneNumber must be a string")),
          ...[
            ["empty string", ""],
            ["only spaces", "   "],
            ["too short (5 digits)", "12345"],
            ["one digit short (+52 55 1234 567)", "+52 55 1234 567"],
            ["too long", "55 1234 5678 9999"],
            ["letters", "call me"],
            ["unknown country code (+999)", "+999 1234 5678"],
          ].map(([name, phoneNumber]) => onboard(name, { ...VALID, phoneNumber }, invalid("phoneNumber must be a valid phone number"))),
        ],
      },
      {
        name: "Numbers",
        item: [
          onboard("amountToBet negative", { ...VALID, amountToBet: -0.01 }, invalid("amountToBet must be a non-negative number")),
          onboard('amountToBet as text "500"', { ...VALID, amountToBet: "500" }, invalid("amountToBet must be a non-negative number")),
          onboard("timeToSpendMinutes negative", { ...VALID, timeToSpendMinutes: -1 }, invalid("timeToSpendMinutes must be a non-negative number")),
          onboard("timeToSpendMinutes decimal (90.5)", { ...VALID, timeToSpendMinutes: 90.5 }, invalid("timeToSpendMinutes must be a whole number of minutes")),
          onboard("timeToSpendMinutes over a day (1441)", { ...VALID, timeToSpendMinutes: 1441 }, invalid("timeToSpendMinutes must be at most 1440 (24 hours)")),
          onboard("timeToSpendMinutes huge (3,000,000,000)", { ...VALID, timeToSpendMinutes: 3000000000 }, invalid("timeToSpendMinutes must be at most 1440 (24 hours)")),
          onboard('timeToSpendMinutes as text "60"', { ...VALID, timeToSpendMinutes: "60" }, invalid("timeToSpendMinutes must be a non-negative number")),
        ],
      },
      {
        name: "Alerts, brands, email preferences",
        item: [
          onboard("alerts missing (null)", { ...VALID, alerts: null }, invalid("alerts is required")),
          onboard('alerts as text "true"', { ...VALID, alerts: "true" }, invalid("alerts must be a boolean")),
          onboard("alerts as 1", { ...VALID, alerts: 1 }, invalid("alerts must be a boolean")),
          onboard("brand with wrong case (Caliente)", { ...VALID, existingAccounts: ["Caliente"] }, invalid(BRANDS_ERROR)),
          onboard("unknown brand", { ...VALID, existingAccounts: ["caliente", "fakebook"] }, invalid(BRANDS_ERROR)),
          onboard("brands not a list", { ...VALID, existingAccounts: "caliente" }, invalid(BRANDS_ERROR)),
          onboard("emailPreferences null", { ...VALID, emailPreferences: null }, invalid("emailPreferences must be an object")),
          onboard("emailPreferences unknown key", { ...VALID, emailPreferences: { sms: true } }, invalid("emailPreferences.sms is not a valid preference")),
          onboard("emailPreferences value not boolean", { ...VALID, emailPreferences: { promotions: "no" } }, invalid("emailPreferences.promotions must be a boolean")),
        ],
      },
      {
        name: "Request body",
        item: [
          onboard("empty object {}", {}, invalid("phoneNumber is required", "timeToSpendMinutes is required", "alerts is required")),
          onboard("JSON null", "null", invalid("Request body must be a JSON object")),
          onboard("JSON array", [VALID], invalid("Request body must be a JSON object")),
          onboard("JSON string", '"hello"', invalid("Request body must be a JSON object")),
          onboard("not JSON at all", "{not json", errorBody(400, "Request body must be JSON")),
          onboard(
            "several errors reported together",
            { phoneNumber: "x", amountToBet: -1, timeToSpendMinutes: 120, alerts: "yes", existingAccounts: ["fakebook"] },
            invalid("amountToBet must be a non-negative number", "alerts must be a boolean", BRANDS_ERROR, "phoneNumber must be a valid phone number"),
          ),
        ],
      },
      me("GET /me – still not onboarded, no phone saved", `${status(200)}
pm.test("nothing saved", function () { pm.expect(pm.response.json().user).to.include({ onboardingCompleted: false, phoneNumber: null }); });`),
    ],
  },
  {
    name: "3. Accepted input (fresh user before each request)",
    event: [{ listen: "prerequest", script: { exec: [L, "lib.freshUser();"] } }],
    item: [
      {
        name: "Phone formats",
        item: [
          ["national, spaces (55 1234 5678)", "55 1234 5678", "+525512345678"],
          ["brackets and dash ((55) 1234-5678)", "(55) 1234-5678", "+525512345678"],
          ["00 international prefix (0052 55 1234 5678)", "0052 55 1234 5678", "+525512345678"],
          ["legacy mobile +52 1 (+52 1 55 1234 5678)", "+52 1 55 1234 5678", "+525512345678"],
          ["surrounding spaces", "   +52 55 1234 5678   ", "+525512345678"],
          ["Guadalajara (33 1234 5678)", "33 1234 5678", "+523312345678"],
          ["United States (+1 (415) 555-2671)", "+1 (415) 555-2671", "+14155552671"],
          ["Spain mobile (+34 612 34 56 78)", "+34 612 34 56 78", "+34612345678"],
        ].map(([name, phoneNumber, saved]) => accepted(name, { ...VALID, phoneNumber }, { phoneNumber: saved })),
      },
      {
        name: "Boundaries and normalization",
        item: [
          accepted("amountToBet 0", { ...VALID, amountToBet: 0 }, { amountToBet: 0 }),
          accepted("amountToBet decimal 99.99", { ...VALID, amountToBet: 99.99 }, { amountToBet: 99.99 }),
          accepted(`amountToBet missing → default ${DEFAULT_AMOUNT_TO_BET}`, { phoneNumber: VALID.phoneNumber, timeToSpendMinutes: 120, alerts: true }, { amountToBet: DEFAULT_AMOUNT_TO_BET }),
          accepted(`amountToBet null → default ${DEFAULT_AMOUNT_TO_BET}`, { ...VALID, amountToBet: null }, { amountToBet: DEFAULT_AMOUNT_TO_BET }),
          accepted("timeToSpendMinutes 0", { ...VALID, timeToSpendMinutes: 0 }, { timeToSpendMinutes: 0 }),
          accepted("timeToSpendMinutes 1440 (max)", { ...VALID, timeToSpendMinutes: 1440 }, { timeToSpendMinutes: 1440 }),
          accepted("timeZone lowercase → canonical spelling", { ...VALID, timeZone: "america/mexico_city" }, { timeZone: "America/Mexico_City" }),
          accepted("timeZone UTC", { ...VALID, timeZone: "UTC" }, { timeZone: "UTC" }),
          accepted("no timeZone → default kept", VALID, { timeZone: DEFAULT_TIME_ZONE }),
          ignoredTimeZone("made up (Mars/Olympus)", "Mars/Olympus"),
          ignoredTimeZone("empty", ""),
          ignoredTimeZone("as a number (-6)", -6),
          accepted("repeated brands → stored once", { ...VALID, existingAccounts: ["caliente", "bet365", "caliente"] }, { existingAccounts: ["caliente", "bet365"] }),
          accepted("empty brand list", { ...VALID, existingAccounts: [] }, { existingAccounts: [] }),
          accepted("all 12 brands", { ...VALID, existingAccounts: BRANDS }, { existingAccounts: BRANDS }),
          accepted("emailPreferences {} → defaults kept", { ...VALID, emailPreferences: {} }, { emailPreferences: { sportsAlerts: true, weeklyDigest: false, promotions: true } }),
          accepted("unknown top-level field is ignored", { ...VALID, favouriteTeam: "Chivas" }, { onboardingCompleted: true }),
        ],
      },
    ],
  },
  {
    name: "4. Complete once, then locked",
    item: [
      resetRequest("Create a fresh test user"),
      onboard(
        "200 – full submission",
        {
          phoneNumber: "+52 1 55 9876 5432",
          amountToBet: 750.5,
          timeToSpendMinutes: 360,
          alerts: false,
          timeZone: "America/Monterrey",
          existingAccounts: ["caliente", "codere"],
          emailPreferences: { sportsAlerts: false, weeklyDigest: true },
        },
        `${status(200)}
var body = pm.response.json();
pm.test("success message", function () { pm.expect(body).to.include({ success: true, message: "Onboarding completed successfully" }); });
pm.test("everything saved", function () {
  pm.expect(body.user).to.include({ onboardingCompleted: true, phoneNumber: "+525598765432", amountToBet: 750.5, timeToSpendMinutes: 360, alerts: false, timeZone: "America/Monterrey" });
  pm.expect(body.user.existingAccounts).to.eql(["caliente", "codere"]);
  pm.expect(body.user.emailPreferences).to.eql({ sportsAlerts: false, weeklyDigest: true, promotions: true });
});`,
      ),
      me("GET /me – shows the saved answers", `${status(200)}
pm.test("persisted", function () { pm.expect(pm.response.json().user).to.include({ onboardingCompleted: true, phoneNumber: "+525598765432", timeToSpendMinutes: 360 }); });`),
      onboard("400 – second valid submission rejected", VALID, errorBody(400, "Onboarding already completed")),
      onboard("400 – invalid submission after completion also says 'already completed'", {}, errorBody(400, "Onboarding already completed")),
      me("GET /me – nothing overwritten", `${status(200)}
pm.test("unchanged", function () { pm.expect(pm.response.json().user).to.include({ phoneNumber: "+525598765432", amountToBet: 750.5 }); });`),
    ],
  },
  {
    name: "5. Wrong HTTP methods (405)",
    item: ["GET", "PUT", "PATCH", "DELETE"].map((method) =>
      req(`405 – ${method} /api/user/onboarding`, { method, url: api("/api/user/onboarding"), headers: bearer, test: status(405) }),
    ),
  },
  {
    name: "6. Teardown",
    item: [
      req("Delete the test user (Clerk + signed user.deleted)", {
        url: api("/api/health"),
        pre: `lib.removeUser(function () { pm.collectionVariables.set("teardown", "ok"); });`,
        test: `pm.test("test user removed", function () {
  pm.expect(pm.collectionVariables.get("teardown")).to.eql("ok");
  pm.expect(pm.collectionVariables.get("clerkUserId")).to.eql("");
});`,
      }),
    ],
  },
];

const collection = {
  info: {
    name: "LaNeta – Onboarding API edge cases",
    description: "Generated by e2e/postman/generate-onboarding.mjs; edit the script, not this file.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [
    { key: "lib", value: lib },
    { key: "clerkUserId", value: "" },
    { key: "sessionId", value: "" },
    { key: "token", value: "" },
    { key: "resetStatus", value: "" },
    { key: "teardown", value: "" },
  ],
  item: folders,
};
writeFileSync(new URL("./onboarding.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2));
const count = (items) => items.reduce((n, i) => n + (i.item ? count(i.item) : 1), 0);
console.log("requests:", count(folders));
