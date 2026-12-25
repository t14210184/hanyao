import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import ts from "typescript";
import { runInThisContext } from "node:vm";

// Exercise the exact Pages entry point and repository SQL, without network or a remote D1.
const compile = (file, cache = new Map()) => {
  if (cache.has(file)) return cache.get(file).exports;
  const mod = { exports: {} };
  cache.set(file, mod);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  });
  const req = (path) => {
    assert.match(path, /^\.\.?\//, "only local modules are permitted");
    return compile(resolve(dirname(file), path.endsWith(".ts") ? path : path + ".ts"), cache);
  };
  runInThisContext("(function(require,module,exports){" + outputText + "\n})", { filename: file })(req, mod, mod.exports);
  return mod.exports;
};
const { onRequest } = compile(resolve("functions/api/line/prepare.ts"));
const { onRequest: ingest } = compile(resolve("functions/api/attribution/v1/session.ts"));
const domain = "https://fixture.invalid";

function dbFixture() {
  const db = new DatabaseSync(":memory:");
  for (const f of readdirSync("migrations").filter((p) => /^\d.*\.sql$/.test(p)).sort()) {
    db.exec(readFileSync(resolve("migrations", f), "utf8"));
  }
  const d1 = { prepare(sql) {
    let args = [];
    const numbered = [...new Set([...sql.matchAll(/\?(\d+)/g)].map((match) => match[1]))];
    const statement = db.prepare(sql);
    const bindArgs = () => numbered.length
      ? [Object.fromEntries(numbered.map((index) => [index, args[Number(index) - 1]]))]
      : args;
    return {
      bind(...values) { args = values; return this; },
      async first() { return statement.get(...bindArgs()) ?? null; },
      async all() { return { results: statement.all(...bindArgs()) }; },
      async run() { return { success: true, meta: { changes: Number(statement.run(...bindArgs()).changes) } }; },
    };
  }};
  const count = (table) => db.prepare("SELECT count(*) AS n FROM " + table).get().n;
  return { db, d1, count };
}
const now = Date.now();
const at = (delta) => new Date(now + delta).toISOString();
const touch = (delta, fields = {}) => ({ captured_at: at(delta), utm_source: "fixture", ...fields });
const capture = (overrides = {}) => ({
  schema_version: 1,
  session_id: "fixture-" + randomUUID(),
  first_touch: touch(-3000),
  last_touch: touch(-1000),
  ...overrides,
});
const request = (body, options = {}) => new Request(domain + (options.path ?? "/api/line/prepare"), {
  method: options.method ?? "POST",
  headers: { Origin: options.origin ?? domain, "Content-Type": options.type ?? "application/json", ...(options.headers ?? {}) },
  ...(options.method === "GET" ? {} : { body: JSON.stringify(body) }),
});
const run = (d1, attribution, options = {}) => onRequest({
  request: request({ request_id: options.id ?? randomUUID(), attribution, ...options.extra }, options),
  env: { ATTRIBUTION_DB: d1, ATTRIBUTION_RATE_LIMITER: { limit: async () => ({ success: options.allowed ?? true }) } },
});
const freshGoogle = (field, id) => capture({ first_touch: touch(-3000, { [field]: id }), last_touch: touch(-1000, { [field]: id }) });
const day = 86400_000;
const scenarios = [
  ["ATTRIBUTION_CAPTURE_TIME_TOO_OLD", () => capture({ first_touch: touch(-91 * day, { gclid: "SYNTHETIC-STALE" }) })],
  ["ATTRIBUTION_CAPTURE_TIME_IN_FUTURE", () => capture({ last_touch: touch(600_000) })],
  ["ATTRIBUTION_TOUCH_ORDER_INVALID", () => capture({ first_touch: touch(-1000), last_touch: touch(-2000) })],
  ["ATTRIBUTION_CLICK_ID_INVALID", () => capture({ first_touch: touch(-3000, { gclid: "invalid id" }) })],
  ["FIELD_TOO_LONG", () => capture({ first_touch: touch(-3000, { utm_source: "x".repeat(513) }) })],
  ["ATTRIBUTION_CLICK_ID_ACTIVE_SESSION_CONFLICT", () => freshGoogle("gclid", "fixture-owned-click")],
];
for (const [code, data] of scenarios) test("degrade: " + code, async () => {
  const f = dbFixture();
  try {
    if (code.endsWith("_CONFLICT")) assert.equal((await run(f.d1, freshGoogle("gclid", "fixture-owned-click"))).status, 200);
    const beforeSessions = f.count("attribution_sessions");
    const beforeLeads = f.count("lead_tokens");
    const initial = data();
    const id = randomUUID();
    const a = await run(f.d1, initial, { id });
    assert.equal(a.status, 200);
    assert.equal(a.headers.get("X-Attribution-Status"), code);
    const body = await a.json();
    assert.deepEqual(Object.keys(body).sort(), ["lead_token", "status"]);
    assert.equal(body.status, "prepared");
    assert.match(body.lead_token, /^HY-/);
    const b = await run(f.d1, initial, { id });
    assert.equal((await b.json()).lead_token, body.lead_token);
    assert.equal(f.count("attribution_sessions"), beforeSessions);
    assert.equal(f.count("lead_tokens"), beforeLeads + 1);
    for (const table of ["line_events", "business_conversions", "conversion_outbox"]) assert.equal(f.count(table), 0);
    const row = f.db.prepare("SELECT * FROM lead_tokens WHERE lead_token=?").get(body.lead_token);
    assert.equal(row.session_id, null);
    const snap = JSON.parse(row.attribution_snapshot_json);
    for (const k of ["session_reference", "selected_touch", "gclid", "gbraid", "wbraid"]) assert.equal(snap[k], null);
  } finally { f.db.close(); }
});
test("decay does not change the upstream attribution route's 90-day rejection", async () => {
  const f = dbFixture();
  try {
    const response = await ingest({
      request: request(capture({ first_touch: touch(-91 * day, { gclid: "SYNTHETIC-STALE" }) }), { path: "/api/attribution/v1/session" }),
      env: { ATTRIBUTION_DB: f.d1 },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "ATTRIBUTION_CAPTURE_TIME_TOO_OLD");
    assert.equal(f.count("attribution_sessions"), 0);
  } finally { f.db.close(); }
});
test("six mixed malformed cases and other guard failures remain write-free", async () => {
  const f = dbFixture();
  const huge = { utm_source: "x".repeat(513) };
  try {
    const badCases = [
      { first_touch: touch(-3000, huge), last_touch: touch(-1000, { unknown_field: "fixture" }) },
      { first_touch: touch(-3000, huge), last_touch: touch(-1000, { utm_term: 17 }) },
      { first_touch: touch(-3000, huge), last_touch: "fixture" },
      { first_touch: touch(-3000, huge), last_touch: { captured_at: "not-a-date" } },
      { first_touch: touch(-3000, huge), last_touch: { landing_url: "not-a-URL" } },
      { first_touch: touch(-3000, { utm_content: 17, ...huge }) },
    ];
    for (const input of badCases) assert.equal((await run(f.d1, capture(input))).status, 400);
    for (const [guard, status] of [
      [{ origin: "https://other.invalid" }, 403], [{ method: "GET" }, 405],
      [{ headers: { "Content-Length": "16385" } }, 413], [{ type: "text/plain" }, 415],
      [{ allowed: false }, 429], [{ extra: { unknown: true } }, 400],
    ]) assert.equal((await run(f.d1, capture(), guard)).status, status);
    assert.equal(f.count("lead_tokens"), 0);
    assert.equal(f.count("attribution_sessions"), 0);
  } finally { f.db.close(); }
});
test("valid click IDs stay valid; an idempotency conflict and a DB failure still fail", async () => {
  const f = dbFixture();
  try {
    for (const field of ["gclid", "gbraid", "wbraid"]) {
      const clickId = "fixture-" + field;
      const id = randomUUID();
      const input = freshGoogle(field, clickId);
      const a = await run(f.d1, input, { id });
      assert.equal(a.status, 200);
      assert.equal(a.headers.get("X-Attribution-Status"), null);
      const body = await a.json();
      const row = f.db.prepare("SELECT attribution_snapshot_json FROM lead_tokens WHERE lead_token=?").get(body.lead_token);
      assert.equal(JSON.parse(row.attribution_snapshot_json)[field], clickId);
      const changed = await run(f.d1, capture(), { id });
      assert.equal(changed.status, 409);
      assert.equal((await changed.json()).error, "IDEMPOTENCY_CONFLICT");
    }
    const failed = await run({ prepare() { throw new Error("fixture-only"); } }, null);
    assert.equal(failed.status, 500);
  } finally { f.db.close(); }
});

test("R-3: actual client prepares a lead with a 95-day-old persisted click without resurrecting attribution", async () => {
  const f = dbFixture();
  try {
    const seed = freshGoogle("gclid", "fixture-95-old");
    assert.equal((await run(f.d1, seed)).status, 200);
    const ninetyFiveDaysAgo = at(-95 * day);
    f.db.prepare("UPDATE attribution_sessions SET first_captured_at=?, last_captured_at=? WHERE session_id=?")
      .run(ninetyFiveDaysAgo, ninetyFiveDaysAgo, seed.session_id);
    const stored = f.db.prepare("SELECT * FROM attribution_sessions WHERE session_id=?").get(seed.session_id);
    assert.equal(stored.first_gclid, "fixture-95-old");
    assert.equal(stored.first_captured_at, ninetyFiveDaysAgo);
    const oldCapture = capture({
      session_id: seed.session_id,
      first_touch: { ...seed.first_touch, captured_at: ninetyFiveDaysAgo },
      last_touch: touch(-1000),
    });
    const { prepareLineLead } = compile(resolve("src/lib/line-contact.ts"));
    let seenReason;
    let attempts = 0;
    const exact = await prepareLineLead({
      requestId: randomUUID(),
      attribution: oldCapture,
      endpoint: domain + "/api/line/prepare",
      fetchImpl: async (url, init) => {
        attempts++;
        const headers = new Headers(init.headers);
        headers.set("Origin", domain);
        const res = await onRequest({ request: new Request(url, { ...init, headers }),
          env: { ATTRIBUTION_DB: f.d1, ATTRIBUTION_RATE_LIMITER: { limit: async () => ({ success: true }) } } });
        seenReason = res.headers.get("X-Attribution-Status");
        return res;
      },
    });
    assert.equal(attempts, 1);
    assert.equal(seenReason, "ATTRIBUTION_CAPTURE_TIME_TOO_OLD");
    assert.ok(exact && exact.status === "prepared");
    const frozen = f.db.prepare("SELECT * FROM lead_tokens WHERE lead_token=?").get(exact.lead_token);
    assert.equal(frozen.session_id, null);
    const snap = JSON.parse(frozen.attribution_snapshot_json);
    for (const key of ["session_reference", "selected_touch", "gclid", "gbraid", "wbraid"]) {
      assert.equal(snap[key], null);
    }
    assert.equal(f.db.prepare("SELECT * FROM attribution_sessions WHERE session_id=?").get(seed.session_id).first_gclid,"fixture-95-old");
    assert.equal(f.count("attribution_sessions"),1);
    for (const table of ["line_events", "business_conversions", "conversion_outbox"]) assert.equal(f.count(table),0);
  } finally { f.db.close(); }
});
