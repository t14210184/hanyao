import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync,readdirSync } from "node:fs";
import path from "node:path";
import { assertOaiSchema, fingerprint, matchReasonFixture, oldDraftFixture,OAI_FILE } from "./wp5-migration-contract.mjs";
const migrations=path.resolve(import.meta.dirname,"../migrations");
const actual=readFileSync(path.join(migrations,OAI_FILE),"utf8");
const reasons=[["MATCHED_ADS",1,"MATCHED_ADS"],["UNMATCHED",0,"NO_TOKEN"],["UNMATCHED",1,"UNKNOWN_TOKEN"],["UNMATCHED",2,"LEGACY_UNCLASSIFIED"],["AMBIGUOUS",2,"MULTIPLE_TOKENS"],["WRONG_CHANNEL",0,"WRONG_CHANNEL"],["IGNORED_NON_TEXT",0,"IGNORED_NON_TEXT"],["MATCHED_UNATTRIBUTED",1,"LEGACY_MATCHED_UNATTRIBUTED"]];
function base(){
  const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON");
  for(const f of readdirSync(migrations).filter(f=>/^00(0[1-9]|1[0-7])_.*\.sql$/.test(f)).sort())db.exec(readFileSync(path.join(migrations,f),"utf8"));
  for(const [i,[status,n]] of reasons.entries())db.prepare("INSERT INTO line_events (line_event_id,webhook_event_id,event_type,match_status,received_at,created_at,token_extraction_count) VALUES(?,?,?,?,?,?,?)").run("fixture-"+i,"webhook-"+i,"message",status,"2026-01-01","2026-01-01",n);
  return db;
}
for(const sequence of [["19"],["18","19"],["19","18"]]){
 test("anonymous migration sequence "+sequence.join("→"),()=>{
  const db=base(), q=sql=>db.prepare(sql).all();
  const before=q("SELECT line_event_id,match_status,token_extraction_count FROM line_events ORDER BY line_event_id");
  for(const id of sequence)db.exec(id==="18"?matchReasonFixture():actual);
  assertOaiSchema(q);
  assert.deepEqual(q("SELECT line_event_id,match_status,token_extraction_count FROM line_events ORDER BY line_event_id"),before);
  if(sequence.includes("18")){
    assert.deepEqual(q("SELECT match_reason FROM line_events ORDER BY line_event_id").map(x=>x.match_reason),reasons.map(r=>r[2]));
    assert.throws(()=>db.exec("UPDATE line_events SET match_reason='INVALID'"),/CHECK/);
  }
  assert.deepEqual(q("PRAGMA foreign_key_check"),[]);
  db.close();
 });
}
test("old same-name 0019 must not be accepted after IF NOT EXISTS replay",()=>{
 const db=base(), q=sql=>db.prepare(sql).all();
 db.exec(oldDraftFixture());db.exec(actual);
 const missing={oai_measurement_consent:["grant_receipt_sha256","notice_version","binding_closed_at_ms","revoke_receipt_sha256"],oai_click_refs:["binding_receipt_sha256","line_token_sha256"],oai_inquiry_outbox:["line_event_sha256"]};
 for(const item of fingerprint(q))for(const field of missing[item.table])assert.ok(!item.columns.some(c=>c.name===field));
 assert.throws(()=>assertOaiSchema(q),/OAI_SCHEMA_MISMATCH/);
 db.close();
});
test("same column names but missing constraints must fail fingerprint",()=>{
 const db=base(),q=sql=>db.prepare(sql).all();db.exec(actual.replace("state = 'HOLD'","state IN ('HOLD','SENT')"));
 assert.throws(()=>assertOaiSchema(q),/OAI_SCHEMA_MISMATCH/); db.close();
});

for(const target of ["18","19"]){
 test("transactional failure and authentic forward retry "+target,()=>{
   const db=base(),q=sql=>db.prepare(sql).all();
   if(target==="19") db.exec(matchReasonFixture());
   const schema=()=>q("SELECT type,name,sql FROM sqlite_master ORDER BY type,name");
   const line=()=>q("SELECT * FROM line_events ORDER BY line_event_id");
   const before=schema(),rows=line();
   const migration=target==="18"?matchReasonFixture():actual;
   db.exec("BEGIN IMMEDIATE");
   assert.throws(()=>db.exec(migration+"\nSELECT * FROM wp09b_intentional_sql_failure;"),/wp09b_intentional_sql_failure/);
   db.exec("ROLLBACK");
   assert.deepEqual(schema(),before);assert.deepEqual(line(),rows);
   assert.deepEqual(q("PRAGMA foreign_key_check"),[]);
   db.exec("BEGIN IMMEDIATE");db.exec(migration);db.exec("COMMIT");
   if(target==="18")assert.deepEqual(q("SELECT match_reason FROM line_events ORDER BY line_event_id").map(x=>x.match_reason),reasons.map(r=>r[2]));
   else assertOaiSchema(q);
   assert.deepEqual(q("PRAGMA foreign_key_check"),[]);
   db.close();
 });
}
