import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {assertOaiSchema,assertWp5bMigrationFiles,assertWp5bSchema,WP5B_TABLES,matchReasonFixture} from "./wp5-migration-contract.mjs";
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
