import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { captureOrRead, purgeOpenAIClick, CLICK_TTL_MS, OPENAI_CLICK_STORAGE_KEY } from "../src/lib/openai-click.ts";
import { planOpenAIInquiry, OPENAI_ATTRIBUTION_ENABLED } from "../functions/_lib/openai-inquiry.ts";
const now = 1_800_000_000_000;
// Synthetic authority only: fixed original occurrences independent of URL re-open time.
const initialOccurrences = new Map(["Case+Token","SYNTHETIC-OAI","OPENAI_FIXTURE"].map(ref=>[ref,now]));
const fixtureOccurrence = ref => initialOccurrences.has(ref) ? {oppref:ref,capturedAt:initialOccurrences.get(ref)} : null;
function access(url) {
  const m = new Map();
  let reads = 0;
  const io = {
    url: () => { reads++; return url; },
    readVerifiedOccurrence: ref => { reads++; return fixtureOccurrence(ref); },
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
  assert.ok(captureOrRead(g,a.io,now));
  assert.equal(captureOrRead(g,{...a.io,url:()=>"https://www.xusen.pro/?oppref=a&oppref=b"},now),null);
  assert.ok(captureOrRead(g,a.io,now));
  assert.equal(purgeOpenAIClick(a.io.storage),true); assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);
});
const id="d9428888-122b-4d3f-a645-8810eb809e13";
const grantHash="a".repeat(64), bindingHash="b".repeat(64), tokenHash="c".repeat(64), lineHash="d".repeat(64), reviewHash="e".repeat(64), revokeHash="f".repeat(64);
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
  db.prepare("INSERT INTO oai_measurement_consent (inquiry_uuid,granted_at_ms,grant_receipt_sha256,notice_version) VALUES (?,?,?,?)").run(id,now,grantHash,"fixture-v1");
  db.prepare("INSERT INTO oai_click_refs VALUES (?,?,?,?,?,?)").run(id,click.oppref,now,now+CLICK_TTL_MS,bindingHash,tokenHash);
  db.prepare("INSERT INTO oai_inquiry_outbox (inquiry_uuid,verified_source_receipt,line_event_sha256,event_time_ms) VALUES (?,?,?,?)").run(id,reviewHash,lineHash,now);
  assert.throws(()=>db.prepare("INSERT INTO oai_inquiry_outbox VALUES (?,?,?,?,'HOLD')").run(id,reviewHash,lineHash,now));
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
  const source=()=>({inquiry,click,receipt:reviewHash,grantReceiptSha256:grantHash,bindingReceiptSha256:bindingHash,lineTokenSha256:tokenHash,lineEventSha256:lineHash});
  assert.equal(await stageOpenAIInquiry(adapter,()=>{throw Error("unexpected access")},now),"DISABLED");
  assert.equal(access,0);
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),click:null}),now,true),"UNKNOWN");
  assert.equal(access,0);
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"PROOF_CONFLICT");
  db.prepare("INSERT INTO oai_measurement_consent (inquiry_uuid,granted_at_ms,grant_receipt_sha256,notice_version) VALUES (?,?,?,?)").run(id,now-100,grantHash,"fixture-v1");
  db.prepare("INSERT INTO oai_click_refs VALUES (?,?,?,?,?,?)").run(id,click.oppref,click.capturedAt,click.expiresAt,bindingHash,tokenHash);
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(adapter,source,now,true),"ALREADY_STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),receipt:"1".repeat(64)}),now,true),"PROOF_CONFLICT");
  assert.equal(await stageOpenAIInquiry(adapter,()=>({...source(),click:{...click,oppref:"different"}}),now,true),"PROOF_CONFLICT");
  db.prepare("UPDATE oai_measurement_consent SET revoked_at_ms=?,revoke_receipt_sha256=? WHERE inquiry_uuid=?").run(now,revokeHash,id);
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

import { createHmac } from "node:crypto";
import { recordOaiConsent, bindOaiCapture, withdrawOaiConsent, purgeExpiredOaiCaptures } from "../functions/_lib/openai-inquiry-lifecycle.ts";
import { evidenceHash, verifyOaiLineProof, buildQualifiedOaiSource } from "../functions/_lib/openai-line-proof.ts";
import { EXPECTED_LINE_DESTINATION } from "../functions/_lib/line-webhook.ts";
import { validateOaiHeldInquiry, OPENAI_LIVE_SEND_ENABLED } from "../functions/_lib/openai-validate-sender.ts";

function fixtureStorage(){
  const db=new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE google_fixture(id TEXT PRIMARY KEY); INSERT INTO google_fixture VALUES('unchanged')");
  db.exec(readFileSync(new URL("../migrations/0019_openai_inquiry_scaffold.sql",import.meta.url),"utf8"));
  let reads=0;
  const adapter={
    prepare(sql){reads++;return {bind(...values){return {
      async run(){return {meta:{changes:db.prepare(sql).run(...values).changes}}},
      async first(){return db.prepare(sql).get(...values)??null}
    }}}},
    async batch(statements){db.exec("BEGIN IMMEDIATE");try{const results=[];for(const s of statements)results.push(await s.run());db.exec("COMMIT");return results}catch(e){db.exec("ROLLBACK");throw e}}
  };
  return {db,adapter,reads:()=>reads,count:t=>db.prepare("SELECT count(*) AS n FROM "+t).get().n};
}
const id2="9bc7f98b-126b-4dff-b356-719108acdc02";
const syntheticToken="HY-ABCDEFG234";
async function fixtures(){
  const grant={inquiryId:id,receiptSha256:grantHash,noticeVersion:"SYNTHETIC-notice-v1",grantedAt:now-100};
  const binding={inquiryId:id,grantReceiptSha256:grantHash,bindingReceiptSha256:bindingHash,
    serverIssuedLineTokenSha256:await evidenceHash(syntheticToken),oppref:"Case+Token",capturedAt:now-10,expiresAt:now-10+CLICK_TTL_MS};
  return {grant,binding};
}
function signedFixture(overrides={},bodyOptions={}){
  const secret="fixture-only-line-HMAC";
  const event={type:"message",webhookEventId:"synthetic-event",timestamp:now,
    source:{type:"user",userId:"synthetic-never-retained"},message:{type:"text",id:"fixture-msg",text:syntheticToken},...overrides};
  const rawBody=new TextEncoder().encode(JSON.stringify({destination:EXPECTED_LINE_DESTINATION,events:[event],...bodyOptions}));
  return {rawBody,secret,signature:createHmac("sha256",secret).update(rawBody).digest("base64"),targetWebhookEventId:"synthetic-event"};
}
function qualifiedReview(binding,line,overrides={}){
  return {inquiryId:binding.inquiryId,lineEventSha256:line.lineEventSha256,receiptSha256:reviewHash,
    qualifiedAt:now,stage:"QUALIFIED_CONFIRMED",authority:"HUMAN_CONFIRMED",
    evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true,
      realBusinessEvidence:false,sourceIds:["LINE:"+line.lineEventSha256]},...overrides};
}
async function setupHeld(store){
  const {grant,binding}=await fixtures();
  assert.equal(await recordOaiConsent(store.adapter,()=>grant,now,true),"GRANTED");
  assert.equal(await bindOaiCapture(store.adapter,()=>binding,now,true),"BOUND");
  const line=await verifyOaiLineProof(()=>({...signedFixture(),binding}),now,true);
  assert.ok(line);
  const source=buildQualifiedOaiSource(line,binding,qualifiedReview(binding,line),now,true);
  assert.ok(source);
  assert.equal(await stageOpenAIInquiry(store.adapter,()=>source,now,true),"STAGED_HOLD");
  return {grant,binding,line,source};
}
test("consent and binding default OFF, exact receipts, no rebind or cross-inquiry HY duplication",async()=>{
  const s=fixtureStorage(),{grant,binding}=await fixtures(), denied=()=>{throw Error("forbidden access")};
  assert.equal(await recordOaiConsent(s.adapter,denied,now),"DISABLED");
  assert.equal(await bindOaiCapture(s.adapter,denied,now),"DISABLED");
  assert.equal(await withdrawOaiConsent(s.adapter,denied,now),"DISABLED");
  assert.equal(await purgeExpiredOaiCaptures(s.adapter,now),"DISABLED");
  assert.equal(s.reads(),0);
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"CONFLICT");
  assert.equal(await recordOaiConsent(s.adapter,()=>({...grant,noticeVersion:""}),now,true),"REJECTED");
  assert.equal(await recordOaiConsent(s.adapter,()=>grant,now,true),"GRANTED");
  assert.equal(await recordOaiConsent(s.adapter,()=>grant,now,true),"GRANTED");
  assert.equal(await recordOaiConsent(s.adapter,()=>({...grant,receiptSha256:"1".repeat(64)}),now,true),"CONFLICT");
  assert.equal(await recordOaiConsent(s.adapter,()=>({...grant,inquiryId:id2}),now,true),"CONFLICT");
  assert.equal(await bindOaiCapture(s.adapter,()=>({...binding,grantReceiptSha256:"2".repeat(64)}),now,true),"CONFLICT");
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"BOUND");
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"BOUND");
  assert.equal(await bindOaiCapture(s.adapter,()=>({...binding,oppref:"different"}),now,true),"CONFLICT");
  assert.equal(await recordOaiConsent(s.adapter,()=>({...grant,inquiryId:id2,receiptSha256:"2".repeat(64)}),now,true),"GRANTED");
  assert.equal(await bindOaiCapture(s.adapter,()=>({...binding,inquiryId:id2,grantReceiptSha256:"2".repeat(64),bindingReceiptSha256:"3".repeat(64)}),now,true),"CONFLICT");
  assert.equal(s.count("oai_click_refs"),1);
  assert.equal(s.count("oai_inquiry_outbox"),0);s.db.close();
});
test("actual raw LINE HMAC + exact token + human-qualified evidence, no unsigned/unsent/wrong-channel/ambiguous release",async()=>{
  const s=fixtureStorage(),{grant,binding}=await fixtures();
  const denied=()=>{throw Error("OFF proof read")};
  assert.equal(await verifyOaiLineProof(denied,now),null);
  const valid=signedFixture();
  for(const request of [
    {...valid,signature:null},{...valid,signature:"wrong"},
    {...valid,rawBody:new TextEncoder().encode('{"events":[]}')},
    signedFixture({}, {events:[]}),signedFixture({}, {destination:"wrong-destination"}),
    signedFixture({source:{type:"group"}}),signedFixture({type:"follow"}),
    signedFixture({message:{type:"text",id:"fixture-id",text:"not-a-sent-HY-message"}}),
    signedFixture({message:{type:"text",id:"fixture-id",text:syntheticToken+" HY-AAAAAAAAAA"}}),
    signedFixture({timestamp:now-1000}),signedFixture({timestamp:now+1})
  ]) assert.equal(await verifyOaiLineProof(()=>({...request,binding}),now,true),null);
  const line=await verifyOaiLineProof(()=>({...valid,binding}),now,true);assert.ok(line);
  assert.equal(JSON.stringify(line).includes("synthetic-never-retained"),false);
  const review=qualifiedReview(binding,line);
  assert.equal(buildQualifiedOaiSource({...line},binding,review,now,true),null,"a fabricated plain proof must fail");
  assert.equal(buildQualifiedOaiSource(line,binding,null,now,true),null);
  for(const bad of [{...review,inquiryId:id2},{...review,authority:"RULE_CONFIRMED"},
     {...review,lineEventSha256:"8".repeat(64)},{...review,qualifiedAt:now-1},
     {...review,evidence:null},{...review,evidence:{...review.evidence,qualificationProof:"true"}},
     {...review,evidence:{...review.evidence,qualificationProof:false}},
     {...review,evidence:{...review.evidence,sourceIds:["OTHER:fixture"]}}])
    assert.equal(buildQualifiedOaiSource(line,binding,bad,now,true),null);
  const src=buildQualifiedOaiSource(line,binding,review,now,true);assert.ok(src);
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,now,true),"PROOF_CONFLICT","cryptographic LINE alone no stored consent");
  assert.equal(await recordOaiConsent(s.adapter,()=>grant,now,true),"GRANTED");
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"BOUND");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,now,true),"STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,now,true),"ALREADY_STAGED_HOLD");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>({...src,lineEventSha256:"9".repeat(64)}),now,true),"PROOF_CONFLICT");
  assert.equal(s.count("oai_inquiry_outbox"),1);s.db.close();
});
test("withdrawal atomically deletes only OpenAI ref/HOLD and preserves non-resurrectable grant; fail closed on expiry",async()=>{
  const s=fixtureStorage(),{grant,binding,source}=await setupHeld(s);
  const withdrawal={inquiryId:id,grantReceiptSha256:grantHash,receiptSha256:revokeHash,revokedAt:now};
  assert.equal(await withdrawOaiConsent(s.adapter,()=>({...withdrawal,grantReceiptSha256:"1".repeat(64)}),now,true),"CONFLICT");
  assert.equal(s.count("oai_click_refs"),1);
  assert.equal(await withdrawOaiConsent(s.adapter,()=>withdrawal,now,true),"WITHDRAWN");
  assert.equal(await withdrawOaiConsent(s.adapter,()=>withdrawal,now,true),"WITHDRAWN");
  assert.equal(s.count("oai_click_refs"),0);assert.equal(s.count("oai_inquiry_outbox"),0);assert.equal(s.count("oai_measurement_consent"),1);
  assert.equal(await recordOaiConsent(s.adapter,()=>grant,now,true),"CONFLICT");
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"CONFLICT");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>source,now,true),"PROOF_CONFLICT");
  assert.equal(s.db.prepare("SELECT id FROM google_fixture").get().id,"unchanged");s.db.close();
  const expired=fixtureStorage();const expiredFixture=await setupHeld(expired);
  assert.equal(await purgeExpiredOaiCaptures(expired.adapter,now+CLICK_TTL_MS,true),"PURGED");
  assert.equal(expired.count("oai_click_refs"),0);assert.equal(expired.count("oai_inquiry_outbox"),0);
  assert.equal(expired.count("oai_measurement_consent"),1);
  assert.equal(await bindOaiCapture(expired.adapter,()=>({...expiredFixture.binding,capturedAt:now+CLICK_TTL_MS,expiresAt:now+2*CLICK_TTL_MS}),now+CLICK_TTL_MS,true),"CONFLICT","expired inquiry cannot be re-enrolled with a fresh ref");
  expired.db.close();
});
test("validate_only official request via mock, exact UUID retries, no raw LINE data or PII, withdrawal recheck",async()=>{
  const s=fixtureStorage(),{binding}=await setupHeld(s);const denied=()=>{throw Error("OFF transport/config access")};
  assert.equal(OPENAI_LIVE_SEND_ENABLED,false);
  assert.equal(await validateOaiHeldInquiry(s.adapter,denied,denied,denied,now),"DISABLED");
  const settings=()=>({pixelId:"SYNTHETIC_PIXEL",apiKey:"fixture-only-not-a-credential"});
  const history=[];
  for(const status of [429,503,400,200]){
    const result=await validateOaiHeldInquiry(s.adapter,()=>id,settings,async req=>{history.push(req);return {status}},now,true);
    assert.equal(result,status===200?"HTTP_OK_VALIDATION_UNCONFIRMED":status===400?"PROVIDER_REJECTED":"RETRYABLE");
  }
  assert.equal(history.length,4);assert.ok(history.every(r=>r.body===history[0].body));
  assert.equal(history[0].url,"https://bzr.openai.com/v1/events?pid=SYNTHETIC_PIXEL");
  assert.deepEqual(JSON.parse(history[0].body),{validate_only:true,events:[{id,type:"lead_created",timestamp_ms:now,
    action_source:"other",oppref:binding.oppref,data:{type:"customer_action"}}]});
  assert.equal(history[0].body.includes("synthetic-never-retained"),false);
  assert.equal(await validateOaiHeldInquiry(s.adapter,()=>id,denied,denied,now+8*86_400_000,true),"INELIGIBLE");
  const revokeBetweenQueries=()=>{s.db.prepare("UPDATE oai_measurement_consent SET revoked_at_ms=?,revoke_receipt_sha256=? WHERE inquiry_uuid=?").run(now,revokeHash,id);return settings()};
  assert.equal(await validateOaiHeldInquiry(s.adapter,()=>id,revokeBetweenQueries,denied,now,true),"INELIGIBLE");
  assert.equal(s.db.prepare("SELECT state FROM oai_inquiry_outbox").get().state,"HOLD");s.db.close();
});

test("withdrawal cleanup failure rolls back the consent change and both deletes atomically",async()=>{
  const s=fixtureStorage();await setupHeld(s);
  s.db.exec("CREATE TRIGGER synthetic_fail_click_delete BEFORE DELETE ON oai_click_refs BEGIN SELECT RAISE(ABORT,'fixture-rollback'); END");
  const r={inquiryId:id,grantReceiptSha256:grantHash,receiptSha256:revokeHash,revokedAt:now};
  await assert.rejects(withdrawOaiConsent(s.adapter,()=>r,now,true),/fixture-rollback/);
  assert.equal(s.db.prepare("SELECT revoked_at_ms FROM oai_measurement_consent").get().revoked_at_ms,null);
  assert.equal(s.count("oai_click_refs"),1);assert.equal(s.count("oai_inquiry_outbox"),1);
  assert.equal(s.db.prepare("SELECT id FROM google_fixture").get().id,"unchanged");s.db.close();
});

test("cross-worker signed minimal attestation, independent verification, withdrawal and unique HOLD",async()=>{
  const producer=await import("../functions/_lib/openai-line-proof.ts");
  // Unique module instance has a distinct WeakSet, equivalent to empty proof branding on Worker B.
  const reviewer=await import("../functions/_lib/openai-line-proof.ts?independentWorkerB");
  const s=fixtureStorage(),{grant,binding}=await fixtures();
  const key=()=>new Uint8Array(32).fill(27); // fixture-only dedicated HMAC key
  const denied=()=>{throw Error("OFF read")};
  const line=await producer.verifyOaiLineProof(()=>({...signedFixture(),binding}),now,true);assert.ok(line);
  assert.equal(await producer.issueOaiLineAttestation(line,denied,now),null);
  assert.equal(await reviewer.verifyOaiLineAttestation(denied,denied,now),null);
  assert.equal(await producer.issueOaiLineAttestation({...line},key,now,true),null);
  const wire=await producer.issueOaiLineAttestation(line,key,now,true);assert.ok(wire);
  const payload=JSON.parse(Buffer.from(wire.split(".")[0],"hex").toString("utf8"));
  assert.deepEqual(Object.keys(payload),["inquiryId","lineEventSha256","eventTimeMs","bindingReceiptSha256","lineTokenSha256","grantReceiptSha256","capturedAt","expiresAt"]);
  assert.equal(JSON.stringify(payload).includes(binding.oppref),false);
  assert.equal(JSON.stringify(payload).includes("synthetic-never-retained"),false);
  assert.equal(reviewer.buildQualifiedOaiSource(line,binding,qualifiedReview(binding,line),now,true),null);
  const read=()=>({attestation:wire,binding});
  const later=now+60_000;
  assert.equal(await reviewer.verifyOaiLineAttestation(read,()=>new Uint8Array(32).fill(28),later,true),null);
  assert.equal(await reviewer.verifyOaiLineAttestation(()=>({...read(),attestation:wire.slice(0,-1)+(wire.endsWith("0")?"1":"0")}),key,later,true),null);
  assert.equal(await reviewer.verifyOaiLineAttestation(()=>({...read(),binding:{...binding,inquiryId:id2}}),key,later,true),null);
  assert.equal(await reviewer.verifyOaiLineAttestation(read,key,now+8*86_400_000,true),null);
  const verified=await reviewer.verifyOaiLineAttestation(read,key,later,true);assert.ok(verified);
  const src=reviewer.buildQualifiedOaiSource(verified,binding,qualifiedReview(binding,verified),later,true);assert.ok(src);
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,later,true),"PROOF_CONFLICT");
  assert.equal(await recordOaiConsent(s.adapter,()=>grant,now,true),"GRANTED");
  assert.equal(await bindOaiCapture(s.adapter,()=>binding,now,true),"BOUND");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,later,true),"STAGED_HOLD");
  const replay=await reviewer.verifyOaiLineAttestation(read,key,later,true);assert.ok(replay);
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>reviewer.buildQualifiedOaiSource(replay,binding,qualifiedReview(binding,replay),later,true),later,true),"ALREADY_STAGED_HOLD");
  assert.equal(await withdrawOaiConsent(s.adapter,()=>({inquiryId:id,grantReceiptSha256:grantHash,receiptSha256:revokeHash,revokedAt:later}),later,true),"WITHDRAWN");
  assert.equal(await stageOpenAIInquiry(s.adapter,()=>src,later,true),"PROOF_CONFLICT");
  assert.equal(s.count("oai_inquiry_outbox"),0);s.db.close();
});

import {captureAttribution,ATTRIBUTION_STORAGE_KEY} from "../src/lib/attribution.ts";
test("actual Google + OpenAI modules share isolated storage in all six source orders",()=>{
  const cases=[
    [["?gclid=GOOGLE_FIXTURE"],true,false],
    [["?oppref=OPENAI_FIXTURE"],false,true],
    [["?gclid=GOOGLE_FIXTURE&oppref=OPENAI_FIXTURE"],true,true],
    [["?gclid=GOOGLE_FIXTURE","?oppref=OPENAI_FIXTURE"],true,true],
    [["?oppref=OPENAI_FIXTURE","?gclid=GOOGLE_FIXTURE"],true,true],
    [[""],false,false]
  ];
  for(const [paths,g,o] of cases){
    const m=new Map();const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};
    for(const path of paths){
      const url="https://www.xusen.pro/"+path;
      captureAttribution({url,now:new Date(now),storage,crypto:globalThis.crypto});
      captureOrRead({approved:true,consent:true},{url:()=>url,storage:()=>storage,readVerifiedOccurrence:fixtureOccurrence},now);
    }
    assert.equal(m.has(ATTRIBUTION_STORAGE_KEY),true,"Google intentionally creates anonymous session even without a click");
    assert.equal(m.has(OPENAI_CLICK_STORAGE_KEY),o);
    assert.equal(JSON.parse(m.get(ATTRIBUTION_STORAGE_KEY)).last_touch.gclid,g?"GOOGLE_FIXTURE":null);
    const google=m.get(ATTRIBUTION_STORAGE_KEY);const openai=m.get(OPENAI_CLICK_STORAGE_KEY);
    assert.equal((google??"").includes("OPENAI_FIXTURE"),false);assert.equal((openai??"").includes("GOOGLE_FIXTURE"),false);
    purgeOpenAIClick(()=>storage);assert.equal(m.get(ATTRIBUTION_STORAGE_KEY),google);
  }
});
test("malformed OpenAI own key is removed only within approved consent gate",()=>{
  const a=access("https://www.xusen.pro/");
  a.m.set(ATTRIBUTION_STORAGE_KEY,"other");a.m.set(OPENAI_CLICK_STORAGE_KEY,"{invalid");
  assert.equal(captureOrRead({approved:false,consent:true},a.io,now),null);assert.equal(a.m.get(OPENAI_CLICK_STORAGE_KEY),"{invalid");
  assert.equal(captureOrRead({approved:true,consent:true},a.io,now),null);assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);
  a.m.set(OPENAI_CLICK_STORAGE_KEY,"null");assert.equal(captureOrRead({approved:true,consent:true},a.io,now),null);
  assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);assert.equal(a.m.get(ATTRIBUTION_STORAGE_KEY),"other");
});

test("same exact ref repeated over 30 days never extends expiry; expired/revisited links cannot resurrect",()=>{
  const g={approved:true,consent:true},a=access("https://www.xusen.pro/?oppref=Case%2BToken");
  const first=captureOrRead(g,a.io,now);assert.ok(first);
  const original=a.m.get(OPENAI_CLICK_STORAGE_KEY);
  for(const t of [now+1000,now+CLICK_TTL_MS-1]){
    assert.deepEqual(captureOrRead(g,a.io,t),first);
    assert.equal(a.m.get(OPENAI_CLICK_STORAGE_KEY),original);
  }
  assert.equal(captureOrRead(g,a.io,now+CLICK_TTL_MS),null);
  assert.equal(a.m.has(OPENAI_CLICK_STORAGE_KEY),false);
  const later=now+3*CLICK_TTL_MS;
  // Reopening with either no authority or the authoritative (expired) original must be rejected.
  const unproved={...a.io,readVerifiedOccurrence:undefined};
  assert.equal(captureOrRead(g,unproved,later),null);
  assert.equal(captureOrRead(g,a.io,later),null);
  assert.equal(a.m.size,0);
});
test("only a newer distinct ref with independently verified original occurrence may replace; unknown ref is not attributed to the old click",()=>{
  const g={approved:true,consent:true},a=access("https://www.xusen.pro/?oppref=Case%2BToken");
  assert.ok(captureOrRead(g,a.io,now));
  const next="https://www.xusen.pro/?oppref=NEW_FIXTURE";
  const newer={...a.io,url:()=>next,readVerifiedOccurrence:ref=>({oppref:ref,capturedAt:now+100})};
  assert.deepEqual(captureOrRead(g,newer,now+500),{oppref:"NEW_FIXTURE",capturedAt:now+100,expiresAt:now+100+CLICK_TTL_MS});
  const older={...a.io,url:()=> "https://www.xusen.pro/?oppref=OLDER",readVerifiedOccurrence:ref=>({oppref:ref,capturedAt:now})};
  assert.equal(captureOrRead(g,older,now+1000),null);
  assert.equal(a.m.size,0,"unproved replacement cannot retain misleading prior attribution");
  assert.ok(captureOrRead(g,newer,now+1000));
  const unknown={...a.io,url:()=> "https://www.xusen.pro/?oppref=UNKNOWN",readVerifiedOccurrence:undefined};
  assert.equal(captureOrRead(g,unknown,now+2000),null);
  assert.equal(a.m.size,0);
  for(const occurrence of [null,{oppref:"wrong",capturedAt:now},{oppref:"UNKNOWN",capturedAt:now+2001}]){
    assert.equal(captureOrRead(g,{...unknown,readVerifiedOccurrence:()=>occurrence},now+2000),null);
  }
  assert.equal(a.m.size,0);
});
