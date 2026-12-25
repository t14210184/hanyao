import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { assertOaiSchema, withReviewedMatchReason, MATCH_REASON_FILE, assertWp5bMigrationFiles, assertWp5bSchema, WP5B_TABLES } from "./wp5-migration-contract.mjs";
import { DatabaseSync } from "node:sqlite";

const root = path.resolve(import.meta.dirname, "..");
const migrationsDir = path.join(root, "migrations");
const files = fs.readdirSync(migrationsDir)
  .filter((name) => /^\d{4}_.*\.sql$/.test(name))
  .sort();

// Preserve every original migration and accept only the explicitly reviewed additive draft migrations.
assert.deepEqual(files, withReviewedMatchReason([
  "0001_attribution_v1.sql",
  "0002_attribution_retention_integrity.sql",
  "0003_line_webhook_foundation.sql",
  "0004_google_uploader_state.sql",
  "0005_business_conversion_identity_contract.sql",
  "0006_p1c2_i2_canonical_integrity.sql",
  "0007_canonical_outbox_delivery.sql",
  "0008_attribution_abuse_rate_state.sql",
  "0009_immutable_lead_attribution_snapshot.sql",
  "0010_provider_transport_recovery.sql",
  "0011_atomic_terminal_completion.sql",
  "0012_provider_quality_evidence.sql",
  "0013_high_intent_signal_shadow.sql",
  "0014_enhanced_user_data_snapshot.sql",
  "0015_v11_observability_hardening.sql",
  "0016_v11_business_stage_ledger.sql",
  "0017_v11_multi_stage_conversion_types.sql",
  "0019_openai_inquiry_scaffold.sql",
  "0020_oai_neutral_inquiry.sql",
  "0021_oai_mock_dispatch.sql",
], files, migrationsDir));
assertWp5bMigrationFiles(migrationsDir);
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys = ON;");
for (const file of files) {
  db.exec(fs.readFileSync(path.join(migrationsDir, file), "utf8"));
}

const columns = (table) => new Set(
  db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name)
);
assert.ok(columns("conversion_outbox").has("provider_warning_json"));
assert.ok(columns("provider_attempt_events").has("provider_warning_json"));
for (const table of [
  "lead_stage_events",
  "lead_signal_observations",
  "lead_user_identifiers",
  "message_asset_metrics_daily",
  "conversion_user_data_snapshots",
  "conversion_user_data_snapshot_items",
]) {
  const row = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name=?"
  ).get(table);
  assert.equal(row?.name, table);
}
for (const table of ["business_conversions", "business_conversion_dedupe_locks", "conversion_outbox"]) {
  const sql = db.prepare(
    "SELECT sql FROM sqlite_master WHERE type='table' AND name=?"
  ).get(table)?.sql ?? "";
  assert.match(sql, /qualified_line_lead/);
  assert.match(sql, /won_job/);
}
assert.ok(columns("conversion_outbox").has("stage_event_id"));
assert.ok(columns("conversion_outbox").has("conversion_value_micros"));
assert.ok(columns("conversion_outbox").has("currency_code"));

for (const table of ["oai_measurement_consent", "oai_click_refs", "oai_inquiry_outbox", ...WP5B_TABLES]) {
  assert.equal(db.prepare("SELECT count(*) AS n FROM "+table).get().n, 0, "WP5 tables must start empty");
}
assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
if (files.includes(MATCH_REASON_FILE)) assert.ok(columns("line_events").has("match_reason"));
assertOaiSchema(sql=>db.prepare(sql).all());
assertWp5bSchema(sql=>db.prepare(sql).all());

console.log(JSON.stringify({
  result: "V13_P1_M03_MIGRATION_PASS",
  replay: files.map((name) => name.slice(0, 4)).join("->"),
  lineMatchReasonObservability: files.includes(MATCH_REASON_FILE),
  outboxWarningEvidence: true,
  attemptWarningEvidence: true,
  highIntentShadowSchema: true,
  enhancedUserDataSnapshotSchema: true,
}));
