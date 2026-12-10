// Generates e2e/postman/sports.postman_collection.json ("LaNeta – Sports API", Postman v2.1).
// Run: node e2e/postman/generate-sports.mjs
// Then, with the API running (pnpm --filter @laneta/api dev) and SPORTS_* set in apps/api/.env.local:
//   npx newman@6 run e2e/postman/sports.postman_collection.json \
//     -e e2e/postman/laneta.postman_environment.example.json [--env-var baseUrl=http://localhost:4001]
// The sports routes are public: no token or secret is needed.
// The "Populate" folder: its first three requests are safe and always run. The two that really run the
// accumulation on the service are opt-in, because they change its state: add
//   --env-var runPopulate=true --env-var internalApiKey=<INTERNAL_API_KEY>
// The "Cache and order" folder expects the cache on: set REDIS_URL in apps/api/.env.local and run Redis.
//
// It runs against the real sports service, so nothing here names a vendor, sport, league or event:
// - vendors come from the API's own 400 for an unknown vendor ("Allowed values: ...");
// - the default vendor is the `vendor` the API answers with when none is asked for;
// - a vendor whose raw feed answers 501 is used for the 501 checks (skipped if there is none);
// - sport, league, event and market type come from the feed itself (Discovery folder).
import { writeFileSync } from "node:fs";

// Collection-level helpers, available in every script via eval(pm.collectionVariables.get("lib")).
const lib = `
var lib = {
  // The raw feed is XML turned into JSON: a list of one comes back as an object.
  arr: function (x) { return Array.isArray(x) ? x : x == null ? [] : [x]; },
  v: function (name) { return pm.collectionVariables.get(name); },
  set: function (name, value) { pm.collectionVariables.set(name, value); },
  json: function () { return pm.response.json(); },
  needs: function () {
    for (var i = 0; i < arguments.length; i++) {
      if (!pm.collectionVariables.get(arguments[i])) {
        console.warn("skipped: " + arguments[i] + " not found earlier in the run");
        pm.execution.skipRequest();
        return;
      }
    }
  },
  ok: function () {
    pm.test("200 with success: true", function () {
      pm.response.to.have.status(200);
      pm.expect(pm.response.json().success).to.eql(true);
    });
  },
  // Our error format exactly: { success: false, error } and nothing from upstream.
  error: function (status, message) {
    pm.test(status + " " + (message instanceof RegExp ? message : JSON.stringify(message)), function () {
      pm.response.to.have.status(status);
      var body = pm.response.json();
      pm.expect(Object.keys(body).sort()).to.eql(["error", "success"]);
      pm.expect(body.success).to.eql(false);
      if (message instanceof RegExp) pm.expect(body.error).to.match(message);
      else pm.expect(body.error).to.eql(message);
    });
  },
  // Opt-in requests (they change the service's state): skipped unless asked for.
  optIn: function () {
    if (pm.variables.get("runPopulate") !== "true" || !pm.variables.get("internalApiKey")) {
      console.warn("skipped: set runPopulate=true and internalApiKey to run it");
      pm.execution.skipRequest();
    }
  },
  rawFeed: function () {
    lib.ok();
    pm.test("raw feed: data is an object", function () { pm.expect(lib.json().data).to.be.an("object"); });
  },
  neutralEvent: function (eventId) {
    lib.ok();
    var event = lib.json().data && lib.json().data.event;
    pm.test("neutral event shape", function () {
      pm.expect(event).to.be.an("object");
      pm.expect(String(event.id)).to.eql(String(eventId));
      pm.expect(event).to.include.all.keys("id", "name", "start_time", "sport", "league", "teams", "markets");
      pm.expect(event.markets).to.be.an("array");
    });
    pm.test("every market has selections with decimal odds", function () {
      event.markets.forEach(function (m) {
        pm.expect(m).to.include.all.keys("id", "type", "name", "selections");
        m.selections.forEach(function (s) {
          pm.expect(s).to.include.all.keys("id", "name", "odds");
          if (s.odds !== null) pm.expect(s.odds).to.be.a("number").and.to.be.above(1);
        });
      });
    });
    return event;
  },
  topEvents: function () {
    lib.ok();
    var body = lib.json();
    pm.test("top events shape", function () {
      pm.expect(body).to.include.all.keys("vendor", "total", "days", "events", "byLeague", "hotGames", "leaguesSearched", "leaguesFailed");
      pm.expect(body.events).to.be.an("array");
      pm.expect(body.hotGames).to.be.an("array");
      pm.expect(body.byLeague).to.be.an("object");
      pm.expect(body.total).to.eql(body.events.length);
    });
    pm.test("every event has id, name, start_time, league", function () {
      body.events.forEach(function (e) { pm.expect(e).to.include.all.keys("id", "name", "start_time", "league"); });
    });
    return body;
  }
};`;

const L = 'eval(pm.collectionVariables.get("lib"));';
const api = (p) => `{{baseUrl}}${p}`;

function req(name, path, { pre = "", test = "", method = "GET", headers = [] } = {}) {
  return {
    name,
    event: [
      { listen: "prerequest", script: { exec: (L + "\n" + pre).split("\n") } },
      { listen: "test", script: { exec: (L + "\n" + test).split("\n") } },
    ],
    request: { method, url: api(path), header: headers },
  };
}

const err = (status, message) => `lib.error(${status}, ${message instanceof RegExp ? message : JSON.stringify(message)});`;
const BAD_SPORT = "Invalid sportCode: must be letters, digits or _ (max 20)";
const BAD_LEAGUE = "Invalid leagueId: must be letters, digits, _ or - (max 40)";
const BAD_EVENT = "Invalid eventId: must be letters, digits, _ or - (max 40)";
const BAD_MARKET = "Invalid marketType: must be letters, digits or _ (max 20)";
const NO_MARKET = "marketType query parameter is required";
const BAD_TZ = "Invalid timezone: must be an IANA time zone, e.g. America/Mexico_City";
const NOT_AVAILABLE = /^This endpoint is not available for (this vendor|vendor ".+")$/;
const x = (n) => "a".repeat(n);

const folders = [
  {
    name: "Setup: vendors",
    item: [
      req("Unknown vendor → 400 lists the configured vendors", "/api/sports/event/1/markets?vendor=postman-unknown", {
        test: `${err(400, /^Unknown vendor "postman-unknown"\. Allowed values: .+$/)}
var vendors = lib.json().error.split("Allowed values: ")[1].split(", ");
pm.test("at least one vendor", function () { pm.expect(vendors.length).to.be.above(0); });
lib.set("vendors", JSON.stringify(vendors));`,
      }),
      req("Find the default vendor and a vendor without a raw feed", "/api/sports/list", {
        test: `var vendors = JSON.parse(lib.v("vendors") || "[]");
pm.test("default vendor's raw feed works", function () {
  pm.response.to.have.status(200);
  pm.expect(lib.json().success).to.eql(true);
});
lib.set("noFeedVendor", "");
var pending = vendors.length;
vendors.forEach(function (vendor) {
  pm.sendRequest(pm.variables.replaceIn("{{baseUrl}}") + "/api/sports/list?vendor=" + vendor, function (e, res) {
    if (!e && res.code === 501 && !lib.v("noFeedVendor")) lib.set("noFeedVendor", vendor);
    if (--pending === 0) console.log("vendor without a raw feed: " + (lib.v("noFeedVendor") || "none"));
  });
});`,
      }),
      req("Top events without ?vendor= names the default vendor", "/api/top-events?days=2&timezone=America/Mexico_City", {
        test: `var body = lib.topEvents();
var vendors = JSON.parse(lib.v("vendors") || "[]");
pm.test("vendor is one of the configured ones", function () { pm.expect(vendors).to.include(body.vendor); });
lib.set("defaultVendor", body.vendor);
lib.set("topEventsTotal", body.total);
if (body.events.length) lib.set("topEventId", String(body.events[0].id));`,
      }),
    ],
  },
  {
    name: "Discovery (default vendor, raw feed)",
    item: [
      req("GET /api/sports/list → sports", "/api/sports/list", {
        test: `lib.rawFeed();
var sports = lib.arr(lib.json().data.Sport);
pm.test("sports have sport_code and name", function () {
  pm.expect(sports.length).to.be.above(0);
  sports.forEach(function (s) { pm.expect(s).to.include.all.keys("sport_code", "name"); });
});
var withEvents = sports.filter(function (s) { return s.has_events !== "N"; });
var pick = withEvents.filter(function (s) { return s.sport_code === "FOOT"; })[0] || withEvents[0];
lib.set("sportCode", pick ? pick.sport_code : "");
var empty = sports.filter(function (s) { return s.has_events === "N"; })[0];
lib.set("emptySportCode", empty ? empty.sport_code : "");
console.log("sport with no events: " + (empty ? empty.sport_code : "none"));`,
      }),
      req("GET /api/sports/:sportCode → leagues and events", "/api/sports/{{sportCode}}", {
        pre: 'lib.needs("sportCode");',
        test: `lib.rawFeed();
var sport = lib.json().data.Sport;
pm.test("the sport asked for", function () { pm.expect(sport.sport_code).to.eql(lib.v("sportCode")); });
lib.set("leagueId", ""); lib.set("eventId", "");
lib.arr(sport.SBClass).some(function (c) {
  return lib.arr(c.SBType).some(function (t) {
    var ev = lib.arr(t.Ev)[0];
    if (!ev) return false;
    lib.set("leagueId", t.sb_type_id); lib.set("eventId", ev.ev_id);
    return true;
  });
});
pm.test("found a league with an event", function () { pm.expect(lib.v("eventId")).to.be.ok; });`,
      }),
      req("GET /api/sports/:sportCode/:leagueId → that league", "/api/sports/{{sportCode}}/{{leagueId}}", {
        pre: 'lib.needs("sportCode", "leagueId");',
        test: `lib.rawFeed();
var types = [];
lib.arr(lib.json().data.Sport && lib.json().data.Sport.SBClass).forEach(function (c) { types = types.concat(lib.arr(c.SBType)); });
pm.test("only the league asked for", function () {
  pm.expect(types.length).to.be.above(0);
  types.forEach(function (t) { pm.expect(t.sb_type_id).to.eql(lib.v("leagueId")); });
});`,
      }),
      req("GET /api/sports/market-types/:sportCode → market types", "/api/sports/market-types/{{sportCode}}", {
        pre: 'lib.needs("sportCode");',
        test: `lib.rawFeed();
var sorts = lib.arr(lib.json().data.MktSort);
pm.test("market types have mkt_sort", function () {
  pm.expect(sorts.length).to.be.above(0);
  sorts.forEach(function (m) { pm.expect(m).to.have.property("mkt_sort"); });
});
var pick = sorts.filter(function (m) { return m.mkt_sort === "MRES"; })[0] || sorts[0];
lib.set("marketType", pick ? pick.mkt_sort : "");
lib.set("marketTypeCount", sorts.length);`,
      }),
    ],
  },
  {
    name: "Happy path",
    item: [
      req("GET /api/sports/event/:eventId/markets → neutral event", "/api/sports/event/{{eventId}}/markets", {
        pre: 'lib.needs("eventId");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
pm.test("answers with the default vendor", function () { pm.expect(lib.json().vendor).to.eql(lib.v("defaultVendor")); });
pm.test("has markets", function () { pm.expect(event.markets.length).to.be.above(0); });
lib.set("marketCount", event.markets.length);`,
      }),
      req("…/markets?search=total → a subset", "/api/sports/event/{{eventId}}/markets?search=total", {
        pre: 'lib.needs("eventId", "marketCount");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
pm.test("no more markets than without search", function () { pm.expect(event.markets.length).to.be.at.most(Number(lib.v("marketCount"))); });`,
      }),
      req("…/markets?search= (empty) → all markets", "/api/sports/event/{{eventId}}/markets?search=", {
        pre: 'lib.needs("eventId", "marketCount");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
pm.test("same markets as without search", function () { pm.expect(event.markets.length).to.eql(Number(lib.v("marketCount"))); });`,
      }),
      req("GET /api/sports/event/:eventId/odds?marketType= → raw markets", "/api/sports/event/{{eventId}}/odds?marketType={{marketType}}", {
        pre: 'lib.needs("eventId", "marketType");',
        test: "lib.rawFeed();",
      }),
      req("…/odds?mktSort= (old name) → 200", "/api/sports/event/{{eventId}}/odds?mktSort={{marketType}}", {
        pre: 'lib.needs("eventId", "marketType");',
        test: "lib.rawFeed();",
      }),
      req("GET /api/sports/match-markets/:sportCode?marketType= → 200", "/api/sports/match-markets/{{sportCode}}?marketType={{marketType}}", {
        pre: 'lib.needs("sportCode", "marketType");',
        test: `lib.rawFeed();
pm.test("the sport asked for", function () { pm.expect(lib.json().data.Sport.sport_code).to.eql(lib.v("sportCode")); });`,
      }),
      req("…/match-markets?mktSort= (old name) → 200", "/api/sports/match-markets/{{sportCode}}?mktSort={{marketType}}", {
        pre: 'lib.needs("sportCode", "marketType");',
        test: "lib.rawFeed();",
      }),
      req("GET /api/sports/odds-types/:sportCode (old alias) → same as market-types", "/api/sports/odds-types/{{sportCode}}", {
        pre: 'lib.needs("sportCode", "marketTypeCount");',
        test: `lib.rawFeed();
pm.test("same market types", function () { pm.expect(lib.arr(lib.json().data.MktSort).length).to.eql(Number(lib.v("marketTypeCount"))); });`,
      }),
      req("Top events: days=30 is clamped to 7", "/api/top-events?days=30&ai=false", {
        test: `lib.topEvents();
pm.test("days 7", function () { pm.expect(Number(lib.json().days)).to.eql(7); });`,
      }),
      req("Top events: days=0 is clamped to 1", "/api/top-events?days=0&ai=false", {
        test: `lib.topEvents();
pm.test("days 1", function () { pm.expect(Number(lib.json().days)).to.eql(1); });`,
      }),
      req("Top events: odds=false&ai=false&timezone=UTC → 200", "/api/top-events?days=1&odds=false&ai=false&timezone=UTC", {
        test: "lib.topEvents();",
      }),
      req("Top events: days=abc is ignored → 200", "/api/top-events?days=abc&ai=false", {
        test: "lib.topEvents();",
      }),
    ],
  },
  {
    name: "Vendors",
    item: [
      req("?vendor=<default> → same vendor", "/api/sports/event/{{eventId}}/markets?vendor={{defaultVendor}}", {
        pre: 'lib.needs("eventId", "defaultVendor");',
        test: `lib.neutralEvent(lib.v("eventId"));
pm.test("vendor", function () { pm.expect(lib.json().vendor).to.eql(lib.v("defaultVendor")); });`,
      }),
      req("?vendor=<DEFAULT in upper case> → matched", "/api/sports/event/{{eventId}}/markets", {
        pre: `lib.needs("eventId", "defaultVendor");
pm.request.url.addQueryParams([{ key: "vendor", value: lib.v("defaultVendor").toUpperCase() }]);`,
        test: `lib.neutralEvent(lib.v("eventId"));
pm.test("vendor in lower case", function () { pm.expect(lib.json().vendor).to.eql(lib.v("defaultVendor")); });`,
      }),
      req("?vendor= (blank) → default vendor", "/api/sports/event/{{eventId}}/markets?vendor=", {
        pre: 'lib.needs("eventId", "defaultVendor");',
        test: `lib.neutralEvent(lib.v("eventId"));
pm.test("default vendor", function () { pm.expect(lib.json().vendor).to.eql(lib.v("defaultVendor")); });`,
      }),
      req("Unknown vendor on a raw-feed route → 400, not 501", "/api/sports/list?vendor=postman-unknown", {
        test: err(400, /^Unknown vendor "postman-unknown"\. Allowed values: .+$/),
      }),
      req("A 50-character unknown vendor is cut to 32 in the error", `/api/sports/list?vendor=${"v".repeat(50)}`, {
        test: `${err(400, /^Unknown vendor "v{32}"\. Allowed values: .+$/)}`,
      }),
      ...[
        ["list", "/api/sports/list"],
        ["sport events", "/api/sports/{{sportCode}}"],
        ["league events", "/api/sports/{{sportCode}}/{{leagueId}}"],
        ["market types", "/api/sports/market-types/{{sportCode}}"],
        ["match markets", "/api/sports/match-markets/{{sportCode}}?marketType={{marketType}}"],
        ["event odds", "/api/sports/event/{{eventId}}/odds?marketType={{marketType}}"],
      ].map(([name, path]) =>
        req(`Vendor without a raw feed: ${name} → 501`, `${path}${path.includes("?") ? "&" : "?"}vendor={{noFeedVendor}}`, {
          pre: 'lib.needs("noFeedVendor", "sportCode", "leagueId", "eventId", "marketType");',
          test: err(501, NOT_AVAILABLE),
        }),
      ),
      req("Vendor without a raw feed: top events → 200", "/api/top-events?days=1&ai=false&vendor={{noFeedVendor}}", {
        pre: 'lib.needs("noFeedVendor");',
        test: `var body = lib.topEvents();
pm.test("that vendor", function () { pm.expect(body.vendor).to.eql(lib.v("noFeedVendor")); });
// The service caches top events for hours, so the list can still hold games that are over (404 on markets).
var upcoming = body.events.filter(function (e) { return Date.parse(e.start_time) > Date.now(); })[0];
lib.set("noFeedEventId", upcoming ? String(upcoming.id) : "");`,
      }),
      req("Vendor without a raw feed: event markets (neutral) → 200", "/api/sports/event/{{noFeedEventId}}/markets?vendor={{noFeedVendor}}", {
        pre: 'lib.needs("noFeedVendor", "noFeedEventId");',
        test: `lib.neutralEvent(lib.v("noFeedEventId"));
pm.test("that vendor", function () { pm.expect(lib.json().vendor).to.eql(lib.v("noFeedVendor")); });`,
      }),
    ],
  },
  {
    name: "Validation (400 before any upstream call)",
    item: [
      req("sportCode with a space", "/api/sports/FO%20OT", { test: err(400, BAD_SPORT) }),
      req("sportCode with -", "/api/sports/FO-OT", { test: err(400, BAD_SPORT) }),
      req("sportCode of 21 characters", `/api/sports/${x(21)}`, { test: err(400, BAD_SPORT) }),
      req("sportCode on market-types", "/api/sports/market-types/FOOT.1", { test: err(400, BAD_SPORT) }),
      req("sportCode on the odds-types alias", "/api/sports/odds-types/FOOT;", { test: err(400, BAD_SPORT) }),
      req("sportCode on match-markets", "/api/sports/match-markets/FO%20OT?marketType=MRES", { test: err(400, BAD_SPORT) }),
      req("leagueId with a dot", "/api/sports/FOOT/a.b", { test: err(400, BAD_LEAGUE) }),
      req("leagueId of 41 characters", `/api/sports/FOOT/${x(41)}`, { test: err(400, BAD_LEAGUE) }),
      req("eventId with a dot (markets)", "/api/sports/event/1.2/markets", { test: err(400, BAD_EVENT) }),
      req("eventId of 41 characters (odds)", `/api/sports/event/${x(41)}/odds?marketType=MRES`, { test: err(400, BAD_EVENT) }),
      req("odds without marketType", "/api/sports/event/1/odds", { test: err(400, NO_MARKET) }),
      req("odds with an empty marketType", "/api/sports/event/1/odds?marketType=", { test: err(400, NO_MARKET) }),
      req("match-markets without marketType", "/api/sports/match-markets/FOOT", { test: err(400, NO_MARKET) }),
      req("marketType smuggling another query value", "/api/sports/event/1/odds?marketType=MRES%26vendor%3Dx", { test: err(400, BAD_MARKET) }),
      req("old mktSort with a symbol", "/api/sports/match-markets/FOOT?mktSort=MRES!", { test: err(400, BAD_MARKET) }),
      req("marketType of 21 characters", `/api/sports/event/1/odds?marketType=${x(21)}`, { test: err(400, BAD_MARKET) }),
      req("A bad id is reported before an unknown vendor", "/api/sports/FO%20OT?vendor=postman-unknown", { test: err(400, BAD_SPORT) }),
      req("Top events: unknown timezone", "/api/top-events?timezone=Mars/Olympus", { test: err(400, BAD_TZ) }),
      req("Top events: path as timezone", "/api/top-events?timezone=..%2F..%2Fetc", { test: err(400, BAD_TZ) }),
      req("Top events: timezone over 64 characters", `/api/top-events?timezone=America/${x(70)}`, { test: err(400, BAD_TZ) }),
      req("Top events: bad timezone is checked before the vendor", "/api/top-events?timezone=Nowhere/City&vendor=postman-unknown", { test: err(400, BAD_TZ) }),
      req("Limits: sportCode of 20 and leagueId of 40 pass validation", `/api/sports/${x(20)}/${x(40)}`, {
        test: `pm.test("not a 400", function () { pm.expect(pm.response.code).to.not.eql(400); });
pm.test("our error format if it fails upstream", function () {
  var body = pm.response.json();
  if (body.success === false) pm.expect(Object.keys(body).sort()).to.eql(["error", "success"]);
});`,
      }),
    ],
  },
  {
    name: "Not found and empty",
    item: [
      req("Unknown sport → 404 Sport not found", "/api/sports/ZZZZ", { test: err(404, "Sport not found") }),
      req("Sport code in the wrong case → 404 Sport not found", "/api/sports/{{sportCode}}", {
        pre: `lib.needs("sportCode");
pm.request.url.path[pm.request.url.path.length - 1] = lib.v("sportCode").toLowerCase();`,
        test: err(404, "Sport not found"),
      }),
      req("Sport with no events → 200, the sport with no events", "/api/sports/{{emptySportCode}}", {
        pre: 'lib.needs("emptySportCode");',
        test: `lib.rawFeed();
var sport = lib.json().data.Sport;
pm.test("the sport asked for", function () { pm.expect(sport.sport_code).to.eql(lib.v("emptySportCode")); });
pm.test("no events", function () { pm.expect(lib.arr(sport.SBClass)).to.have.length(0); });`,
      }),
      req("Unknown league in a real sport → 404 League not found", "/api/sports/{{sportCode}}/999999999", {
        pre: 'lib.needs("sportCode");',
        test: err(404, "League not found"),
      }),
      req("League in an unknown sport → 404 Sport not found", "/api/sports/ZZZZ/1", { test: err(404, "Sport not found") }),
      req("Market types of an unknown sport → 404 Sport not found", "/api/sports/market-types/ZZZZ", { test: err(404, "Sport not found") }),
      req("Old odds-types alias, unknown sport → 404 Sport not found", "/api/sports/odds-types/ZZZZ", { test: err(404, "Sport not found") }),
      req("Market types of a sport with no events → 200", "/api/sports/market-types/{{emptySportCode}}", {
        pre: 'lib.needs("emptySportCode");',
        test: "lib.rawFeed();",
      }),
      req("Match markets of an unknown sport → 404 Sport not found", "/api/sports/match-markets/ZZZZ?marketType=MRES", { test: err(404, "Sport not found") }),
      req("Match markets, a market type the sport doesn't have → 404 Market type not found", "/api/sports/match-markets/{{sportCode}}?marketType=ZZZZ", {
        pre: 'lib.needs("sportCode");',
        test: err(404, "Market type not found"),
      }),
      req("Unknown event (markets) → 404 Event not found", "/api/sports/event/999999999/markets", { test: err(404, "Event not found") }),
      req("Unknown event (odds) → 404 Event not found", "/api/sports/event/999999999/odds?marketType=MRES", { test: err(404, "Event not found") }),
      req("Real event, a market type it doesn't have (odds) → 200 with the event", "/api/sports/event/{{eventId}}/odds?marketType=ZZZZ", {
        pre: 'lib.needs("eventId");',
        test: `lib.rawFeed();
pm.test("the event's sport is there", function () { pm.expect(lib.json().data.Sport).to.be.an("object"); });`,
      }),
    ],
  },
  {
    name: "Cache and order (needs REDIS_URL)",
    item: [
      req("GET /api/sports/:sportCode → events soonest first", "/api/sports/{{sportCode}}", {
        pre: 'lib.needs("sportCode");',
        test: `lib.rawFeed();
var sport = lib.json().data.Sport;
var lists = [lib.arr(sport.Event)];
lib.arr(sport.SBClass).forEach(function (c) { lib.arr(c.SBType).forEach(function (t) { lists.push(lib.arr(t.Ev)); }); });
pm.test("every event list is sorted by start_time", function () {
  lists.forEach(function (evs) {
    for (var i = 1; i < evs.length; i++) {
      pm.expect(new Date(evs[i - 1].start_time || 0).getTime()).to.be.at.most(new Date(evs[i].start_time || 0).getTime());
    }
  });
});`,
      }),
      req("…same request again → cache hit (180 s)", "/api/sports/{{sportCode}}", {
        pre: 'lib.needs("sportCode");',
        test: `lib.rawFeed();
var cache = lib.json().cache;
pm.test("cache: { cached: true, ttl, ttlMinutes, ttlSeconds } as in laneta-server", function () {
  pm.expect(cache).to.be.an("object");
  pm.expect(Object.keys(cache).sort()).to.eql(["cached", "ttl", "ttlMinutes", "ttlSeconds"]);
  pm.expect(cache.cached).to.eql(true);
  pm.expect(cache.ttl).to.be.within(1, 180);
  pm.expect(cache.ttlMinutes).to.eql(Math.floor(cache.ttl / 60));
  pm.expect(cache.ttlSeconds).to.eql(cache.ttl % 60);
});`,
      }),
      req("GET /api/sports/event/:eventId/markets → cached (180 s)", "/api/sports/event/{{eventId}}/markets", {
        pre: 'lib.needs("eventId");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
lib.set("cachedMarketCount", event.markets.length);
pm.test("cache field in laneta-server's shape", function () {
  pm.expect(Object.keys(lib.json().cache).sort()).to.eql(["cached", "ttl", "ttlMinutes", "ttlSeconds"]);
});`,
      }),
      req("…?search=to → filtered from the cached answer", "/api/sports/event/{{eventId}}/markets?search=to", {
        pre: 'lib.needs("eventId");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
pm.test("a cache hit", function () { pm.expect(lib.json().cache.cached).to.eql(true); });
pm.test("every market name contains the search (case-insensitive)", function () {
  event.markets.forEach(function (m) { pm.expect(String(m.name).toLowerCase()).to.include("to"); });
  pm.expect(event.markets.length).to.be.at.most(Number(lib.v("cachedMarketCount")));
});`,
      }),
      req("…?search=t (1 character) → not filtered", "/api/sports/event/{{eventId}}/markets?search=t", {
        pre: 'lib.needs("eventId");',
        test: `var event = lib.neutralEvent(lib.v("eventId"));
pm.test("all markets, as without search", function () { pm.expect(event.markets.length).to.eql(Number(lib.v("cachedMarketCount"))); });`,
      }),
      req("GET /api/top-events?days=3 → stored", "/api/top-events?days=3", {
        test: `var body = lib.topEvents();
lib.set("topEventsBody", JSON.stringify(body));`,
      }),
      req("…same request again → the same answer (900 s cache)", "/api/top-events?days=3", {
        pre: 'lib.needs("topEventsBody");',
        test: `lib.topEvents();
pm.test("identical to the first answer", function () { pm.expect(lib.json()).to.eql(JSON.parse(lib.v("topEventsBody"))); });`,
      }),
    ],
  },
  {
    name: "Populate (POST /api/top-events/populate)",
    item: [
      req("Without a key or token → 401", "/api/top-events/populate", {
        method: "POST",
        test: `pm.test("401 with our error format", function () {
  pm.response.to.have.status(401);
  pm.expect(pm.response.json().success).to.eql(false);
});
pm.test("nothing ran: no accumulation result in the body", function () { pm.expect(pm.response.json()).to.not.have.property("hotGamesCount"); });`,
      }),
      req("With a wrong X-API-Key → 401", "/api/top-events/populate", {
        method: "POST",
        headers: [{ key: "X-API-Key", value: "not-the-key" }],
        test: `pm.test("401 with our error format", function () {
  pm.response.to.have.status(401);
  pm.expect(pm.response.json().success).to.eql(false);
});`,
      }),
      req("GET /api/top-events/populate → 405", "/api/top-events/populate", {
        test: 'pm.test("405", function () { pm.response.to.have.status(405); });',
      }),
      req("POST with the internal key → runs the accumulation (opt-in, changes state)", "/api/top-events/populate", {
        method: "POST",
        headers: [{ key: "X-API-Key", value: "{{internalApiKey}}" }],
        pre: "lib.optIn();",
        test: `lib.ok();
var body = lib.json();
pm.test("answers with the run's result", function () {
  if ("hotGamesCount" in body) pm.expect(body.hotGamesCount).to.be.a("number");
  pm.expect(body).to.satisfy(function (b) { return "message" in b || "scheduler" in b || "_accumulation" in b; });
});
pm.test("no vendor or upstream message leaks", function () { pm.expect(JSON.stringify(body)).to.not.match(/upstreamMessage|stack/i); });`,
      }),
      req("…then top events still has unique hot games (opt-in)", "/api/top-events?days=7", {
        pre: "lib.optIn();",
        test: `var body = lib.topEvents();
pm.test("no hot game twice", function () {
  var ids = body.hotGames.map(function (g) { return String(g.id); });
  pm.expect(new Set(ids).size).to.eql(ids.length);
});`,
      }),
    ],
  },
  {
    name: "Methods",
    item: [
      req("POST /api/sports/list → 405", "/api/sports/list", {
        method: "POST",
        test: 'pm.test("405", function () { pm.response.to.have.status(405); });',
      }),
      req("POST /api/top-events → 405 (only /populate takes a POST)", "/api/top-events", {
        method: "POST",
        test: 'pm.test("405", function () { pm.response.to.have.status(405); });',
      }),
    ],
  },
];

const collection = {
  info: {
    name: "LaNeta – Sports API",
    description:
      "Generated by e2e/postman/generate-sports.mjs; edit the script, not this file. Runs against the real sports service through the local API; vendors, sports and events are discovered at run time.",
    schema: "https://schema.getpostman.com/json/collection/v2.1.0/collection.json",
  },
  variable: [{ key: "lib", value: lib }],
  item: folders,
};
writeFileSync(new URL("./sports.postman_collection.json", import.meta.url), JSON.stringify(collection, null, 2));
console.log("requests:", folders.reduce((n, f) => n + f.item.length, 0));
