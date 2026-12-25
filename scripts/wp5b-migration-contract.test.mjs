import test from "node:test";
import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {assertOaiSchema,assertWp5bMigrationFiles,assertWp5bSchema,WP5B_TABLES,matchReasonFixture,fingerprint} from "./wp5-migration-contract.mjs";
const migration=f=>readFileSync(new URL("../migrations/"+f,import.meta.url),"utf8");
const baseline=()=>{const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
 for(const f of readdirSync(new URL("../migrations",import.meta.url)).filter(f=>/^\d{4}_.*\.sql$/.test(f)&&Number(f.slice(0,4))<18).sort())db.exec(migration(f));
 db.exec(matchReasonFixture());db.exec(migration("0019_openai_inquiry_scaffold.sql"));return db};
const newNames=["0020_oai_neutral_inquiry.sql","0021_oai_mock_dispatch.sql"];
const catalog=db=>db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").all();
test("exact independent 0018 + 0019 + new neutral and attempts preserve all existing tables and constraints",()=>{
 const db=baseline();try{
  assertWp5bMigrationFiles(new URL("../migrations",import.meta.url).pathname);
  const before=catalog(db);const old=new Set(before.map(x=>x.name));
  for(const f of newNames)db.exec(migration(f));
  assert.deepEqual(catalog(db).filter(x=>old.has(x.name)),before,"additive only, identical prior schema");
  assertOaiSchema(sql=>db.prepare(sql).all());assertWp5bSchema(sql=>db.prepare(sql).all());
  for(const table of WP5B_TABLES)assert.equal(db.prepare("SELECT COUNT(*) AS n FROM "+table).get().n,0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{db.close()}
});
for(const f of newNames)test("exact failure rollback then forward "+f,()=>{
 const db=baseline();try{
  if(f===newNames[1])db.exec(migration(newNames[0]));
  const before=catalog(db);db.exec("BEGIN IMMEDIATE");
  assert.throws(()=>db.exec(migration(f)+"\nSELECT * FROM wp5b_intentional_sql_failure;"),/wp5b_intentional_sql_failure/);
  db.exec("ROLLBACK");assert.deepEqual(catalog(db),before);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  db.exec("BEGIN IMMEDIATE");db.exec(migration(f));db.exec("COMMIT");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(),[]);
  if(f===newNames[1])assertWp5bSchema(sql=>db.prepare(sql).all());
 }finally{db.close()}
});
test("identical columns cannot substitute altered attempt constraints",()=>{
 const db=baseline();try{
  db.exec(migration(newNames[0]));
  db.exec(migration(newNames[1]).replace("CHECK(event_id = inquiry_uuid)","CHECK(length(event_id)>0)"));
  assert.throws(()=>assertWp5bSchema(sql=>db.prepare(sql).all()),/WP5B_SCHEMA_MISMATCH/);
 }finally{db.close()}
});

// Actual prior reviewed 0020 (not a fabricated approximation). A filename-only
// migration ledger is not a schema fingerprint. Never replay this in a real DB.
test("same-name stale 0020 ledger cannot pass the updated schema after a draft replay",()=>{
 const fixture=f=>readFileSync(new URL("fixtures/wp5-migration/"+f,import.meta.url));
 const old=fixture("0020-old-draft.sql");
 assert.equal(createHash("sha256").update(old).digest("hex"),"6dc399c4c4cea59c1e5b6a30b52b54726e17682e85417f57d4a4074aecb46b57");
 assert.equal(createHash("sha1").update("blob "+old.length+"\0").update(old).digest("hex"),"94d877d6c05be7ed232378ad7511d65b50ab3e2c");
 const oldShape=fixture("0020-0021-old-draft-schema.json");
 assert.equal(createHash("sha256").update(oldShape).digest("hex"),"0d75f3d22f431b05d5bdc5d2dd7d49d35e7e9d7d5c9fb9655a9776eedef00a8a");
 assert.notEqual(createHash("sha256").update(migration(newNames[0])).digest("hex"),"6dc399c4c4cea59c1e5b6a30b52b54726e17682e85417f57d4a4074aecb46b57","must test a genuinely changed draft");
 const db=baseline();try{
  const query=sql=>db.prepare(sql).all();
  db.exec(old.toString("utf8"));db.exec(migration(newNames[1]));
  assert.deepEqual(fingerprint(query,WP5B_TABLES),JSON.parse(oldShape.toString("utf8")));
  // This synthetic ledger models a DB that previously recorded both names.
  // It does not assert anything about a real Cloudflare D1 ledger.
  db.exec("CREATE TABLE synthetic_migration_ledger(name TEXT PRIMARY KEY)");
  for(const f of newNames)db.prepare("INSERT INTO synthetic_migration_ledger(name) VALUES (?)").run(f);
  const ledger=()=>query("SELECT name FROM synthetic_migration_ledger ORDER BY name");
  const before=ledger();
  assert.deepEqual(before.map(x=>x.name),newNames);
  assert.throws(()=>assertWp5bSchema(query),/WP5B_SCHEMA_MISMATCH/);
  assertOaiSchema(query);assert.deepEqual(query("PRAGMA foreign_key_check"),[]);
  // In memory only: IF NOT EXISTS does not upgrade a same-name old table.
  db.exec(migration(newNames[0]));
  assert.deepEqual(ledger(),before);
  assert.deepEqual(fingerprint(query,WP5B_TABLES),JSON.parse(oldShape.toString("utf8")));
  assert.throws(()=>assertWp5bSchema(query),/WP5B_SCHEMA_MISMATCH/);
  assertOaiSchema(query);assert.deepEqual(query("PRAGMA foreign_key_check"),[]);
 }finally{db.close()}
});
