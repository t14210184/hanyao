import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { captureOrRead, purgeOpenAIClick, CLICK_TTL_MS, OPENAI_CLICK_STORAGE_KEY } from "../src/lib/openai-click.ts";
import { planOpenAIInquiry, OPENAI_ATTRIBUTION_ENABLED } from "../functions/_lib/openai-inquiry.ts";
const now = 1_800_000_000_000;
function access(url) {
  const m = new Map();
  let reads = 0;
  const io = {
    url: () => { reads++; return url; },
    storage: () => { reads++; return { getItem: k => m.get(k) ?? null, setItem: (k,v) => m.set(k,v), removeItem: k => m.delete(k) }; }
  };
  return { io, m, reads: () => reads };
}
test("off and no consent never read URL/storage or proofs", () => {
  const a = access("https://www.xusen.pro/?oppref=synthetic");
  for (const g of [{approved:false,consent:true},{approved:true,consent:false}]) assert.equal(captureOrRead(g,a.io,now),null);
  assert.equal(a.reads(),0); assert.equal(a.m.size,0);
  assert.equal(OPENAI_ATTRIBUTION_ENABLED,false);
  assert.deepEqual(planOpenAIInquiry(undefined,()=>{throw Error("forbidden read")},now),{status:"DISABLED"});
});
test("unique opaque click, not extended by reads, invalid and duplicate rejected, withdrawal purge", () => {
  const g = {approved:true,consent:true}, a = access("https://www.xusen.pro/?oppref=Case%2BToken");
  const first = captureOrRead(g,a.io,now);
  assert.equal(first.oppref,"Case+Token");
  const later = captureOrRead(g,{...a.io,url:()=>"https://www.xusen.pro/"},now+1000);
  assert.deepEqual(later,first);
  assert.equal(captureOrRead(g,{...a.io,url:()=>"https://www.xusen.pro/"},now+CLICK_TTL_MS),null);
  assert.equal(a.m.size,0);
  captureOrRead(g,a.io,now);
  assert.equal(captureOrRead(g,{...a.io,url:()=>"https://www.xusen.pro/?oppref=a&oppref=b"},now),null);
  captureOrRead(g,a.io,now);
  assert.equal(purgeOpenAIClick(a.io.storage),true); assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);
});
const id="d9428888-122b-4d3f-a645-8810eb809e13";
const inquiry = {inquiryId:id,verifiedLine:true,qualified:true,consentCurrent:true,timestampMs:now};
const click = {inquiryId:id,oppref:"Case+Token",capturedAt:now-10,expiresAt:now-10+CLICK_TTL_MS};
test("only independently qualified verified contact, same inquiry, original ref and stable UUID; missing ref is UNKNOWN", () => {
  for (const change of [{verifiedLine:false},{qualified:false},{consentCurrent:false},{timestampMs:now+1},{timestampMs:now-8*86400000}]) {
    assert.equal(planOpenAIInquiry(true,()=>({inquiry:{...inquiry,...change},click}),now).status,"INELIGIBLE");
  }
  for (const c of [null,{...click,inquiryId:"different"},{...click, capturedAt:now+1}]) assert.equal(planOpenAIInquiry(true,()=>({inquiry,click:c}),now).status,"UNKNOWN");
  const p=planOpenAIInquiry(true,()=>({inquiry,click}),now);
  assert.equal(p.status,"READY");
  assert.deepEqual(p.event,{id,type:"lead_created",timestamp_ms:now,action_source:"other",oppref:"Case+Token",data:{type:"customer_action"}});
  assert.deepEqual(planOpenAIInquiry(true,()=>({inquiry,click}),now),p);
});
test("0019 additive only, stable inquiry/outbox uniqueness, hold-only", () => {
  const db=new DatabaseSync(":memory:"); db.exec("PRAGMA foreign_keys=ON; CREATE TABLE google_fixture (id TEXT PRIMARY KEY); INSERT INTO google_fixture VALUES ('unchanged')");
  const sql=readFileSync(new URL("../migrations/0019_openai_inquiry_scaffold.sql",import.meta.url),"utf8");
  db.exec(sql); db.exec(sql);
  db.prepare("INSERT INTO oai_measurement_consent VALUES (?, ?, NULL)").run(id,now);
  db.prepare("INSERT INTO oai_click_refs VALUES (?, ?, ?, ?)").run(id,click.oppref,now,now+CLICK_TTL_MS);
  db.prepare("INSERT INTO oai_inquiry_outbox (inquiry_uuid,verified_source_receipt,event_time_ms) VALUES (?,?,?)").run(id,"fixture-receipt",now);
  assert.throws(()=>db.prepare("INSERT INTO oai_inquiry_outbox VALUES (?,?,?,'HOLD')").run(id,"fixture-receipt",now));
  assert.throws(()=>db.prepare("UPDATE oai_inquiry_outbox SET state='SENT'").run());
  assert.equal(db.prepare("SELECT id FROM google_fixture").get().id,"unchanged"); db.close();
});

import { stageOpenAIInquiry } from "../functions/_lib/openai-inquiry-staging.ts";
import { captureAuthorizedOpenAIEntry } from "../src/lib/openai-click-entry.ts";

test("release browser entry is off before consent, URL or storage access", () => {
  const denied=()=>{throw Error("unexpected access")};
  assert.equal(captureAuthorizedOpenAIEntry(denied,{url:denied,storage:denied},now),null);
});
test("actual internal staging: disabled zero reads, missing UNKNOWN, duplicate idempotent, conflicting/revoked proofs denied", async () => {
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(readFileSync(new URL("../migrations/0019_openai_inquiry_scaffold.sql",import.meta.url),"utf8"));
  let access=0;
  const adapter={prepare(sql){access++;return {bind(...values){
    return {async run(){return {meta:{changes:db.prepare(sql).run(...values).changes}}},async first(){return db.prepare(sql).get(...values)??null}};
  }}}};
  const source=()=>({inquiry,click,receipt:"SYNTHETIC-RECEIPT"});
  assert.equal(await stageOpenAIInquiry(adapter,()=>{throw Error("unexpected access")},now),"DISABLED");
  assert.equal(access,0);
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),click:null}),now,true),"UNKNOWN");
  assert.equal(access,0);
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"PROOF_CONFLICT");
  db.prepare("INSERT INTO oai_measurement_consent VALUES (?, ?, NULL)").run(id,now-100);
  db.prepare("INSERT INTO oai_click_refs VALUES (?, ?, ?, ?)").run(id,click.oppref,click.capturedAt,click.expiresAt);
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"ALREADY_STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),receipt:"different"}),now,true),"PROOF_CONFLICT");
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),click:{...click,oppref:"different"}}),now,true),"PROOF_CONFLICT");
  db.prepare("UPDATE oai_measurement_consent SET revoked_at_ms=? WHERE inquiry_uuid=?").run(now,id);
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"PROOF_CONFLICT");
  assert.equal(db.prepare("SELECT count(*) AS n FROM oai_inquiry_outbox").get().n,1);
  assert.equal(db.prepare("SELECT state FROM oai_inquiry_outbox").get().state,"HOLD"); db.close();
});

test("source ordering and rollback do not touch Google storage or add oppref to legacy prepare", () => {
  const g={approved:true,consent:true};
  for(const sequence of [
    ["?gclid=SYNTHETIC-GOOGLE"],["?oppref=SYNTHETIC-OAI"],
    ["?gclid=SYNTHETIC-GOOGLE","?oppref=SYNTHETIC-OAI"],
    ["?oppref=SYNTHETIC-OAI","?gclid=SYNTHETIC-GOOGLE"],[""]
  ]){
   const a=access("https://www.xusen.pro/");
   a.m.set("google_fixture_unchanged","FIXED-GOOGLE-STATE");
   let out=null;
   for(const suffix of sequence) out=captureOrRead(g,{...a.io,url:()=>"https://www.xusen.pro/"+suffix},now);
   assert.equal(Boolean(out),sequence.some(s=>s.includes("oppref=")));
   assert.equal(a.m.get("google_fixture_unchanged"),"FIXED-GOOGLE-STATE");
   // Rollback OFF leaves all key access at zero, then explicit confirmed cleanup may remove only OpenAI.
   const reads=a.reads();
   assert.equal(captureAuthorizedOpenAIEntry(()=>true,a.io,now),null);
   assert.equal(a.reads(),reads);
   purgeOpenAIClick(a.io.storage);
   assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);
   assert.equal(a.m.get("google_fixture_unchanged"),"FIXED-GOOGLE-STATE");
  }
  const legacy=readFileSync(new URL("../src/lib/line-contact.ts",import.meta.url),"utf8");
  const handler=readFileSync(new URL("../functions/api/line/prepare.ts",import.meta.url),"utf8");
  assert.doesNotMatch(legacy,/oppref|hy_oai_click_v1/);
  assert.doesNotMatch(handler,/oppref|oai_click_refs/);
});
