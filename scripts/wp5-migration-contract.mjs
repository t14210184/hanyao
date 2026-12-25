import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
export const MATCH_REASON_FILE = "0018_line_match_reason_observability.sql";
export const OAI_FILE = "0019_openai_inquiry_scaffold.sql";
export const TABLES = ["oai_measurement_consent","oai_click_refs","oai_inquiry_outbox"];
export const WP5B_TABLES=["oai_neutral_bindings","oai_line_claims","oai_line_replay","oai_line_unsend","oai_qualification_receipts","oai_mock_dispatch_attempts"];
const WP5B_MIGRATIONS={
 "0020_oai_neutral_inquiry.sql":"014e27495be2d1efab1499cf1c1e5e1c2bc394b2",
 "0021_oai_mock_dispatch.sql":"3f29ded736696db843302b5b65d8c89ce86c1a9c"
};
export function assertWp5bMigrationFiles(dir) {
 for(const [name,expected] of Object.entries(WP5B_MIGRATIONS)){
   assert.equal(blobSha(readFileSync(path.join(dir,name))),expected,name+" exact reviewed draft differs");
 }
}
const fixture = name => readFileSync(path.join(import.meta.dirname,"fixtures/wp5-migration",name));
const blobSha = bytes => createHash("sha1").update("blob "+bytes.length+"\0").update(bytes).digest("hex");
export function matchReasonFixture() {
  const b=fixture(MATCH_REASON_FILE);
  assert.equal(blobSha(b),"46e52232ba8081151a7c1bcbfccd95b0e9ae2c28");
  return b.toString("utf8");
}
export function oldDraftFixture() {
  const b=fixture("0019-old-draft.sql");
  assert.equal(blobSha(b),"49f6456234ecfe86ee6845d37ecdc14db4c14d53");
  return b.toString("utf8");
}
// The production migration inventory may contain exactly the still-separate #88's
// reviewed 0018, or neither. Never silently accept arbitrary SQL or extra files.
export function withReviewedMatchReason(expected, actual, dir) {
  const files=[...expected];
  if(actual.includes(MATCH_REASON_FILE)){
    const b=readFileSync(path.join(dir,MATCH_REASON_FILE));
    assert.equal(blobSha(b),"46e52232ba8081151a7c1bcbfccd95b0e9ae2c28","0018 differs from pinned #88; independent re-review required");
    files.splice(files.indexOf(OAI_FILE),0,MATCH_REASON_FILE);
  }
  return files;
}
export function fingerprint(query,tables=TABLES) {
  const sorted = (rows, key) => [...rows].sort((a,b)=>String(a[key]).localeCompare(String(b[key])));
  return tables.map(table=>{
    const sql=query("SELECT sql FROM sqlite_master WHERE type='table' AND name='"+table+"'")[0]?.sql??null;
    const columns=query("PRAGMA table_info('"+table+"')").map(({cid,name,type,notnull,dflt_value,pk})=>({cid,name,type,notnull,dflt_value,pk}));
    const foreignKeys=query("PRAGMA foreign_key_list('"+table+"')").map(({id,seq,table,from,to,on_update,on_delete,match})=>({id,seq,table,from,to,on_update,on_delete,match}));
    const indices=sorted(query("PRAGMA index_list('"+table+"')"),"name").map(({name,unique,origin,partial})=>({name,unique,origin,partial,columns:query("PRAGMA index_info('"+name.replaceAll("'","''")+"')").map(({seqno,cid,name})=>({seqno,cid,name}))}));
    return {table,sql,columns,foreignKeys,indices};
  });
}
export function assertOaiSchema(query) {
  const actual=fingerprint(query);
  const expected=JSON.parse(fixture("0019-expected-schema.json").toString("utf8"));
  assert.deepEqual(actual,expected,"OAI_SCHEMA_MISMATCH: stop; audit migration ledger/forward-only plan, never replay or fabricate consent");
  return actual;
}

export function assertWp5bSchema(query) {
 const actual=fingerprint(query,WP5B_TABLES);
 const expected=JSON.parse(fixture("0020-0021-expected-schema.json").toString("utf8"));
 assert.deepEqual(actual,expected,"WP5B_SCHEMA_MISMATCH: stop; no replay or migration ledger fabrication");
 return actual;
}
