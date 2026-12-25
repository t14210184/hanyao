import {issueLeadToken,LEAD_TOKEN_ALPHABET} from "../functions/_lib/lead-token.ts";
import assert from "node:assert/strict";
import test from "node:test";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createHash,createHmac} from "node:crypto";
import {recordOaiConsent} from "../functions/_lib/openai-inquiry-lifecycle.ts";
import {EXPECTED_LINE_DESTINATION} from "../functions/_lib/line-webhook.ts";
import {bindNeutralInquiry,produceNeutralLineAttestation,consumeNeutralLineAttestation,recordNeutralQualification,withdrawNeutralInquiry,purgeNeutralEvidence} from "../functions/_lib/openai-neutral-inquiry.ts";
import {claimMockDispatch,dispatchMockLease,expireMockDispatchLeases,OAI_NEUTRAL_SEND_ENABLED,OAI_NEUTRAL_VALIDATE_ENABLED} from "../functions/_lib/openai-mock-dispatch.ts";
const now=1800000000000,id="d9428888-122b-4d3f-a645-8810eb809e13",token="HY-ABCDEFG234",hash=s=>createHash("sha256").update(s).digest("hex"),grant=hash("grant");
const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]),claimantKey=new Uint8Array(32).fill(16);
const binding={inquiry_uuid:id,hy_token_sha256:hash(token),grant_receipt_sha256:grant,authority_receipt_sha256:hash("issuer"),capture_kind:"FIRST_PARTY_OBSERVED",purpose_scope:"OAI_NEUTRAL_MEASUREMENT",oppref:"SYNTHETIC_CLICK_ONLY",captured_at_ms:now-10,expires_at_ms:now-10+2592000000};
const t=n=>()=>n,lease=(version=1,tag="lease1")=>({inquiryId:id,version,leaseToken:hash(tag)}),claim=(expectedVersion=0,tag="lease1",retryApproved=false)=>({inquiryId:id,expectedVersion,leaseToken:hash(tag),retryApproved});
function store(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON;CREATE TABLE google_fixture(id TEXT);INSERT INTO google_fixture VALUES('unchanged')");
 for(const m of readdirSync(new URL("../migrations",import.meta.url)).filter(x=>x.endsWith(".sql")).sort())db.exec(readFileSync(new URL("../migrations/"+m,import.meta.url),"utf8"));
 let hook=null;
 const adapter={prepare(sql){return {bind(...args){return {async run(){return {meta:{changes:db.prepare(sql.replace(/\?(\d+)/g,"?")).run(...(sql.includes("?1")?[...sql.matchAll(/\?(\d+)/g)].map(m=>args[Number(m[1])-1]):args)).changes}}},async first(){if(hook) await hook(sql);return db.prepare(sql.replace(/\?(\d+)/g,"?")).get(...(sql.includes("?1")?[...sql.matchAll(/\?(\d+)/g)].map(m=>args[Number(m[1])-1]):args))??null}}}}},async batch(stmts){db.exec("BEGIN IMMEDIATE");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};
 return {db,adapter,hook:f=>{hook=f},rows:()=>db.prepare("SELECT * FROM oai_mock_dispatch_attempts ORDER BY version").all()};
}
function msg(event="SYN_EVENT1",message="SYN_MSG1",user="SYN_USER1"){return {type:"message",webhookEventId:event,timestamp:now,source:{type:"user",userId:user},message:{type:"text",id:message,text:"SAMPLE\n"+token}}}
function unsend(){return {type:"unsend",webhookEventId:"SYN_UNDO1",timestamp:now,unsend:{messageId:"SYN_MSG1"}}}
async function issue(s){s.issued=await issueLeadToken(s.adapter,{request_id:id,session_id:null,channel:"line"},new Date(now-5),{getRandomValues(a){a.set([...token.slice(3)].map(c=>LEAD_TOKEN_ALPHABET.indexOf(c)));return a;}})}
async function wire(e){
 const lineSecret="synthetic-only-secret",rawBody=new TextEncoder().encode(JSON.stringify({destination:EXPECTED_LINE_DESTINATION,events:[e]}));
 return produceNeutralLineAttestation(()=>({rawBody,lineSecret,signature:createHmac("sha256",lineSecret).update(rawBody).digest("base64"),targetEventId:e.webhookEventId,kid:"fixture",claimantKey,issuerKid:"issuer-fixture",attestationPrivateKey:pair.privateKey}),now,true);
}
async function receive(s,e){return consumeNeutralLineAttestation(s.adapter,()=>({wire:e,issuerKid:"issuer-fixture",attestationPublicKey:pair.publicKey}),now,true)}
async function setup(qualified=true){
 const s=store();await issue(s);
 assert.equal(await recordOaiConsent(s.adapter,()=>({inquiryId:id,receiptSha256:grant,noticeVersion:"fixture-v1",grantedAt:now-100}),now,true),"GRANTED");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"BOUND");
 const w=await wire(msg());assert.ok(w);
 assert.equal(await receive(s,w),"RECORDED");
 if(qualified){
   const l=s.db.prepare("SELECT * FROM oai_line_claims").get();
   const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true,sourceLifecycleVerified:true},inquiry_uuid:id,receipt_sha256:hash("qualification"),principal_sha256:hash("reviewer"),authority_receipt_sha256:hash("role-proof"),hy_token_sha256:binding.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,qualified_at_ms:now,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256};
   assert.equal(await recordNeutralQualification(s.adapter,async()=>q,now,true),"QUALIFIED");
 }
 return s;
}
const doClaim=(s,c=claim(),time=now)=>claimMockDispatch(s.adapter,()=>c,t(time),true);
const doDispatch=(s,fn,l=lease(),clock=t(now+1))=>dispatchMockLease(s.adapter,()=>l,clock,fn,true);
const revoke=(s,time=now+1)=>withdrawNeutralInquiry(s.adapter,async()=>({inquiryId:id,grantReceiptSha256:grant,receiptSha256:hash("withdraw"),revokedAt:time}),time,true);
const never=()=>{throw Error("unexpected I/O/mock")};
test("all dispatch, collection, cleanup gates independently OFF before inputs",async()=>{
 assert.equal(OAI_NEUTRAL_SEND_ENABLED,false);assert.equal(OAI_NEUTRAL_VALIDATE_ENABLED,false);
 const denied={prepare:never};
 assert.equal(await claimMockDispatch(denied,never,never),"DISABLED");
 assert.equal(await dispatchMockLease(denied,never,never,never),"DISABLED");
 assert.equal(await expireMockDispatchLeases(denied,never),0);
});
test("actual neutral grant -> ECDSA LINE attestation -> independent qualification -> atomic mock dispatch; 2xx unconfirmed, one stable UUID",async()=>{
 const s=await setup();
 try{
  assert.equal(await doClaim(s),"LEASED");
  assert.equal(await doClaim(s),"UNAVAILABLE");
  const calls=[];
  assert.equal(await doDispatch(s,async v=>{calls.push(v);return {status:200}}),"MOCK_HTTP_OK_UNCONFIRMED");
  assert.deepEqual(calls,[{mode:"OFFLINE_VALIDATE_ONLY_FIXTURE",body:{validate_only:true,events:[{id,type:"lead_created",timestamp_ms:now,action_source:"other",oppref:"SYNTHETIC_CLICK_ONLY",data:{type:"customer_action"}}]}}]);
  assert.equal(await doDispatch(s,never),"UNAVAILABLE");
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+2),"UNAVAILABLE");
  assert.equal(s.rows()[0].event_id,id);assert.equal(s.rows()[0].state,"MOCK_HTTP_OK_UNCONFIRMED");
  assert.equal(s.db.prepare("SELECT id FROM google_fixture").get().id,"unchanged");
  assert.deepEqual(s.db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{s.db.close()}
});
test("competing leases and duplicate mock dispatch only one winner",async()=>{
 const s=await setup();try{
  const r=await Promise.all([doClaim(s),doClaim(s,claim(0,"competing"))]);
  assert.deepEqual(r.sort(),["LEASED","UNAVAILABLE"]);
  const selected=s.rows()[0].lease_token;
  const l={inquiryId:id,version:1,leaseToken:selected};let calls=0;
  const out=await Promise.all([doDispatch(s,async()=>{calls++;return {status:201}},l),doDispatch(s,async()=>{calls++;return {status:201}},l)]);
  assert.deepEqual(out.sort(),["MOCK_HTTP_OK_UNCONFIRMED","UNAVAILABLE"]);assert.equal(calls,1);
 }finally{s.db.close()}
});
test("no qualified principal no claim; claimant conflict and unsend deny before lease",async()=>{
 const s=await setup(false);try{assert.equal(await doClaim(s),"UNAVAILABLE");assert.equal(s.rows().length,0)}finally{s.db.close()}
 for(const event of [msg("SYN_EVENT2","SYN_MSG2","SYN_OTHER"),unsend()]){
  const c=await setup();try{
    await receive(c,await wire(event));assert.equal(await doClaim(c),"UNAVAILABLE");assert.equal(c.rows().length,0);
  }finally{c.db.close()}
 }
});
test("withdrawal before commit or unsend after lease prevents transport",async()=>{
 for(const kind of ["withdraw","unsend"]){
  const s=await setup();try{
   assert.equal(await doClaim(s),"LEASED");
   if(kind==="withdraw")assert.equal(await revoke(s),"WITHDRAWN");
   else await receive(s,await wire(unsend()));
   assert.equal(await doDispatch(s,never),"CANCELLED_BEFORE_COMMIT");
   assert.equal(await doClaim(s,claim(1,"lease2",true),now+2),"UNAVAILABLE");
  }finally{s.db.close()}
 }
});
test("withdraw after commit but before last eligibility read stops mock",async()=>{
 const s=await setup();try{
  await doClaim(s);
  s.hook(async sql=>{if(sql.startsWith("SELECT c.inquiry_uuid,l.event_at_ms")){s.hook(null);assert.equal(await revoke(s),"WITHDRAWN")}});
  assert.equal(await doDispatch(s,never),"CANCELLED_BEFORE_TRANSPORT");
  assert.equal(s.rows()[0].mock_http_status,null);
 }finally{s.db.close()}
});
test("withdraw while mock in flight can't be recalled; no repeated event after cancellation",async()=>{
 const s=await setup();try{
  await doClaim(s);let calls=0;
  const r=await doDispatch(s,async()=>{calls++;assert.equal(await revoke(s),"WITHDRAWN");return {status:200}});
  assert.equal(r,"CANCELLED_OUTCOME_UNKNOWN");assert.equal(calls,1);
  assert.equal(s.rows()[0].mock_http_status,200);assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+2),"UNAVAILABLE");
 }finally{s.db.close()}
});
test("timeout/429 retries are explicit and immutable UUID, no new accepted or sent label",async()=>{
 const s=await setup();try{
  await doClaim(s);const events=[];
  assert.equal(await doDispatch(s,async x=>{events.push(x.body.events[0]);throw Error("synthetic timeout")}),"OUTCOME_UNKNOWN");
  assert.equal(await doClaim(s,claim(1,"lease2"),now+2),"UNAVAILABLE");
  assert.equal(await doClaim(s,claim(0,"wrong-version",true),now+2),"UNAVAILABLE");
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+2),"LEASED");
  assert.equal(await doDispatch(s,async x=>{events.push(x.body.events[0]);return {status:429}},lease(2,"lease2"),t(now+3)),"MOCK_RETRYABLE");
  assert.equal(await doClaim(s,claim(2,"lease3",true),now+4),"LEASED");
  assert.equal(await doDispatch(s,async x=>{events.push(x.body.events[0]);return {status:400}},lease(3,"lease3"),t(now+5)),"MOCK_PROVIDER_REJECTED");
  assert.deepEqual(events,[events[0],events[0],events[0]]);assert.equal(events[0].id,id);
  assert.equal(await doClaim(s,claim(3,"lease4",true),now+6),"UNAVAILABLE");
 }finally{s.db.close()}
});
test("elapsed leases expire without external operation; after explicit fresh approval only",async()=>{
 const s=await setup();try{
  await doClaim(s);assert.equal(await expireMockDispatchLeases(s.adapter,t(now+30000)),0);
  assert.equal(await expireMockDispatchLeases(s.adapter,t(now+30000),true),1);
  assert.equal(s.rows()[0].state,"LEASE_EXPIRED");
  assert.equal(await doDispatch(s,never,lease(),t(now+30001)),"UNAVAILABLE");
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+30001),"LEASED");
  assert.equal(await doDispatch(s,async()=>({status:202}),lease(2,"lease2"),t(now+30002)),"MOCK_HTTP_OK_UNCONFIRMED");
 }finally{s.db.close()}
});
test("expired in-flight lease becomes UNKNOWN, late result cannot overwrite new version",async()=>{
 const s=await setup();try{
  await doClaim(s);let begin,resolve;const started=new Promise(r=>begin=r);
  const transportResult=new Promise(r=>resolve=r);
  const pending=doDispatch(s,async()=>{begin();return transportResult},lease(),t(now+1));
  await started;
  assert.equal(await expireMockDispatchLeases(s.adapter,t(now+30000),true),1);
  assert.equal(s.rows()[0].state,"OUTCOME_UNKNOWN");
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+30001),"LEASED");
  resolve({status:200});assert.equal(await pending,"UNAVAILABLE");
  assert.equal(s.rows()[0].state,"OUTCOME_UNKNOWN");assert.equal(s.rows()[1].state,"LEASED");
 }finally{s.db.close()}
});
test("fresh time checked after commitment and DB read; expired window never handed to mock",async()=>{
 const s=await setup();try{
  await doClaim(s);let reads=0;
  assert.equal(await doDispatch(s,never,lease(),()=>++reads===3?now+30000:now+1),"CANCELLED_BEFORE_TRANSPORT");
  assert.equal(s.rows()[0].mock_http_status,null);
  assert.equal(await doClaim(s,claim(1,"too-old",true),now+8*86400000),"UNAVAILABLE");
 }finally{s.db.close()}
});
test("malformed or wrong lease no authority; immutable UUID and HOLD-only schema never become SENT",async()=>{
 const s=await setup();try{
  await doClaim(s);assert.equal(await doDispatch(s,never,lease(1,"wrong")),"UNAVAILABLE");
  assert.throws(()=>s.db.prepare("UPDATE oai_mock_dispatch_attempts SET event_id='bad'").run());
  assert.throws(()=>s.db.prepare("UPDATE oai_mock_dispatch_attempts SET state='SENT'").run());
  assert.throws(()=>s.db.prepare("UPDATE oai_mock_dispatch_attempts SET lease_until_ms=lease_until_ms+1").run());
  assert.throws(()=>s.db.prepare("UPDATE oai_mock_dispatch_attempts SET version=1.5").run());
  assert.throws(()=>s.db.prepare("UPDATE oai_mock_dispatch_attempts SET state='MOCK_HTTP_OK_UNCONFIRMED',committed_at_ms=?,completed_at_ms=?,mock_http_status=400").run(now+1,now+2));
  assert.equal(s.rows()[0].state,"LEASED");
 }finally{s.db.close()}
});

test("bounded privacy purge during in-flight mock preserves lease/result uncertainty with no retry",async()=>{
 const s=await setup();try{
  assert.equal(await doClaim(s),"LEASED");let calls=0;
  const r=await doDispatch(s,async()=>{
   calls++;
   assert.equal(s.rows()[0].state,"MOCK_IN_FLIGHT");
   assert.equal(await purgeNeutralEvidence(s.adapter,now+1,()=>({maxAgeMs:5,terminalBindingHoldMs:2592000000,authorityReceiptSha256:hash("fixture-policy")}),true),"PURGED");
   assert.equal(s.rows()[0].state,"MOCK_IN_FLIGHT");
   assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_claims").get().n,0);
   assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
   return {status:200};
  });
  assert.equal(r,"CANCELLED_OUTCOME_UNKNOWN");assert.equal(calls,1);
  assert.equal(s.rows()[0].state,"CANCELLED_OUTCOME_UNKNOWN");assert.equal(s.rows()[0].mock_http_status,200);
  assert.equal(await doClaim(s,claim(1,"lease2",true),now+2),"UNAVAILABLE");
 }finally{s.db.close()}
});
