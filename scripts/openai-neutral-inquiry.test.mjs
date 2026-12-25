import {issueLeadToken,LEAD_TOKEN_ALPHABET} from "../functions/_lib/lead-token.ts";
import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createHmac,createHash} from "node:crypto";
import {EXPECTED_LINE_DESTINATION} from "../functions/_lib/line-webhook.ts";
import {bindNeutralInquiry,produceNeutralLineAttestation,consumeNeutralLineAttestation,recordNeutralQualification,withdrawNeutralInquiry,purgeNeutralCaptures,purgeNeutralEvidence} from "../functions/_lib/openai-neutral-inquiry.ts";
const now=1800000000000,id="d9428888-122b-4d3f-a645-8810eb809e13",token="HY-ABCDEFG234",hash=s=>createHash("sha256").update(s).digest("hex"),grant=hash("grant");
const binding={inquiry_uuid:id,hy_token_sha256:hash(token),grant_receipt_sha256:grant,authority_receipt_sha256:hash("issuer"),capture_kind:"FIRST_PARTY_OBSERVED",purpose_scope:"OAI_NEUTRAL_MEASUREMENT",oppref:"synthetic-only",captured_at_ms:now-10,expires_at_ms:now-10+2592000000};
function store(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON;CREATE TABLE google_fixture(id TEXT);INSERT INTO google_fixture VALUES('unchanged')");
 for(const m of readdirSync(new URL("../migrations",import.meta.url)).filter(x=>x.endsWith(".sql")).sort())db.exec(readFileSync(new URL("../migrations/"+m,import.meta.url),"utf8"));
 db.prepare("INSERT INTO oai_measurement_consent(inquiry_uuid,granted_at_ms,grant_receipt_sha256,notice_version) VALUES(?,?,?,?)").run(id,now-100,grant,"synthetic");
 const adapter={prepare(sql){return {bind(...args){return {async run(){return {meta:{changes:db.prepare(sql.replace(/\?(\d+)/g,"?")).run(...(sql.includes("?1")?[...sql.matchAll(/\?(\d+)/g)].map(m=>args[Number(m[1])-1]):args)).changes}}},async first(){return db.prepare(sql.replace(/\?(\d+)/g,"?")).get(...(sql.includes("?1")?[...sql.matchAll(/\?(\d+)/g)].map(m=>args[Number(m[1])-1]):args))??null}}}}},async batch(stmts){db.exec("BEGIN IMMEDIATE");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};return {db,adapter};
}
const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]),claimantKey=new Uint8Array(32).fill(16);
function msg(event="event1",message="msg1",user="user1"){return {type:"message",webhookEventId:event,timestamp:now,source:{type:"user",userId:user},message:{type:"text",id:message,text:"需求\n"+token}}}
function unsend(){return {type:"unsend",webhookEventId:"undo1",timestamp:now,unsend:{messageId:"msg1"}}}
async function issue(s){s.issued=await issueLeadToken(s.adapter,{request_id:id,session_id:null,channel:"line"},new Date(now-5),{getRandomValues(a){a.set([...token.slice(3)].map(c=>LEAD_TOKEN_ALPHABET.indexOf(c)));return a;}})}
async function wire(e,at=now){
 const lineSecret="synthetic-only-secret",rawBody=new TextEncoder().encode(JSON.stringify({destination:EXPECTED_LINE_DESTINATION,events:[e]}));
 return await produceNeutralLineAttestation(()=>({rawBody,lineSecret,signature:createHmac("sha256",lineSecret).update(rawBody).digest("base64"),targetEventId:e.webhookEventId,kid:"fixture",claimantKey,issuerKid:"issuer-fixture",attestationPrivateKey:pair.privateKey}),at,true);
}
const receive=(a,wire,at=now)=>consumeNeutralLineAttestation(a,()=>({wire,issuerKid:"issuer-fixture",attestationPublicKey:pair.publicKey}),at,true);
async function setup(){const s=store();await issue(s);assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"BOUND");return s}
test("OFF before authority and immutable first party capture",async()=>{
 const s=store();await issue(s);const deny=()=>{throw Error("OFF read")};assert.equal(await bindNeutralInquiry(s.adapter,deny,now),"DISABLED");assert.equal(await produceNeutralLineAttestation(deny,now),null);assert.equal(await consumeNeutralLineAttestation(s.adapter,deny,now),"DISABLED");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"BOUND");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"BOUND");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>({...binding,captured_at_ms:now,expires_at_ms:now+2592000000}),now,true,s.issued),"REJECTED");
 s.db.close();
});
test("signature, independent consumer, replay and qualification exact grant",async()=>{
 const s=await setup(),w=await wire(msg());assert.ok(w);
 assert.equal(await receive(s.adapter,w.slice(0,-1)+(w.endsWith("0")?"1":"0")),"REJECTED");
 assert.equal(await receive(s.adapter,w),"RECORDED");assert.equal(await receive(s.adapter,w),"RECORDED");
 const l=s.db.prepare("SELECT * FROM oai_line_claims").get();assert.equal(l.state,"HELD");
 const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true,sourceLifecycleVerified:true},inquiry_uuid:id,receipt_sha256:hash("qualification"),principal_sha256:hash("reviewer"),authority_receipt_sha256:hash("role-proof"),hy_token_sha256:binding.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,qualified_at_ms:now,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256};
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,principal_sha256:"unverified",grant_receipt_sha256:hash("wrong")}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,grant_receipt_sha256:hash("wrong")}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,role:"SELF_ASSERTED"}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,dedupePass:false}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,sourceLifecycleVerified:false}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,sourceLifecycleVerified:undefined}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>q,now,true),"QUALIFIED");
 assert.equal(await receive(s.adapter,await wire(msg("event2","msg2","other"))),"RECORDED");
 assert.equal(s.db.prepare("SELECT state FROM oai_line_claims").get().state,"CONFLICT");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,receipt_sha256:hash("different")}),now,true),"HOLD");
 assert.equal(s.db.prepare("SELECT id FROM google_fixture").get().id,"unchanged");
 s.db.close();
});
test("unsend only after lawful scoped association; unknown prior unsend not retained",async()=>{
 for(const reversed of [false,true]){
  const s=await setup(),m=await wire(msg()),u=await wire(unsend());
  if(reversed){assert.equal(await receive(s.adapter,u),"HOLD");assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_replay").get().n,0);await receive(s.adapter,m);await receive(s.adapter,u)}else{await receive(s.adapter,m);await receive(s.adapter,u)}
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_unsend").get().n,1);
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_claims WHERE state='HELD'").get().n,0);
  assert.equal(await withdrawNeutralInquiry(s.adapter,async()=>({inquiryId:id,grantReceiptSha256:grant,receiptSha256:hash("withdraw"),revokedAt:now}),now,true),"WITHDRAWN");
  assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
  assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"CONFLICT");
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_unsend").get().n,1);s.db.close();
 }
 const s=await setup();assert.equal(await purgeNeutralCaptures(s.adapter,now+2592000000,true),"PURGED");assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);s.db.close();
});

test("draft schema rejects malformed direct SQL evidence and preserves capture window",async()=>{
 const s=await setup();
 for(const [field,val] of [["hy_token_sha256","BAD"],["authority_receipt_sha256","A".repeat(64)],["oppref","   "],["captured_at_ms",-1],["expires_at_ms",now+100]]){
  assert.throws(()=>s.db.prepare("UPDATE oai_neutral_bindings SET "+field+"=?").run(val));
 }
 assert.throws(()=>s.db.prepare("INSERT INTO oai_line_replay VALUES(?,?,?,?,?,?,?)").run("BAD",hash("message"),"message",hash("attest"),"issuer-fixture",id,now));
 s.db.close();
});

test("ECDSA private-only issuer, pinned public verifier and canonical replay independent of randomized signature",async()=>{
 const s=await setup(),w=await wire(msg());assert.ok(w);
 assert.equal(pair.privateKey.extractable,false);
 assert.equal(pair.publicKey.type,"public");
 await assert.rejects(crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},pair.publicKey,new TextEncoder().encode("cannot sign")));
 const other=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
 for(const wrong of [
  {issuerKid:"other-issuer",attestationPublicKey:pair.publicKey},
  {issuerKid:"issuer-fixture",attestationPublicKey:other.publicKey},
  {issuerKid:"issuer-fixture",attestationPublicKey:pair.privateKey},
 ]){
  assert.equal(await consumeNeutralLineAttestation(s.adapter,()=>({wire:w,...wrong}),now,true),"REJECTED");
 }
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_claims").get().n,0);
 const payload=w.split(".")[0],tampered=(payload[0]==="0"?"1":"0")+w.slice(1);
 assert.equal(await receive(s.adapter,tampered),"REJECTED");
 assert.equal(await receive(s.adapter,w),"RECORDED");
 const second=await wire(msg());
 assert.equal(second.split(".")[0],payload);
 assert.notEqual(second,w); // WebCrypto ECDSA P-256 yields independent signatures in this runtime.
 assert.equal(await receive(s.adapter,second),"RECORDED");
 const proof=s.db.prepare("SELECT attestation_sha256,issuer_kid FROM oai_line_replay").get();
 assert.equal(proof.attestation_sha256,hash("xusen:oai:neutral-line:v2:"+payload));
 assert.equal(proof.issuer_kid,"issuer-fixture");
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_claims").get().n,1);
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_replay").get().n,1);
 const l=s.db.prepare("SELECT * FROM oai_line_claims").get();
 const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true,sourceLifecycleVerified:true},inquiry_uuid:id,receipt_sha256:hash("qualification"),principal_sha256:hash("reviewer"),authority_receipt_sha256:hash("role-proof"),hy_token_sha256:binding.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,qualified_at_ms:now,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256};
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,issuer_kid:"other-issuer"}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,attestation_sha256:hash("wrong-content")}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,sourceLifecycleVerified:false}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,sourceLifecycleVerified:undefined}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>q,now,true),"QUALIFIED");
 assert.throws(()=>s.db.prepare("UPDATE oai_line_replay SET issuer_kid=?").run("invalid kid"));
 s.db.close();
});

test("required issued row and OAI-purpose scope; unknown, premature, expired and revoked LINE inputs are zero writes",async()=>{
 const s=store();await issue(s);
 const deny=()=>{throw Error("missing issuer must precede authority")};
 assert.equal(await bindNeutralInquiry(s.adapter,deny,now,true),"REJECTED");
 assert.notEqual(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,{...s.issued,request_id:"00000000-0000-4000-8000-000000000000"}),"BOUND");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>({...binding,purpose_scope:undefined}),now,true,s.issued),"REJECTED");
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_neutral_bindings").get().n,0);
 const count=()=>s.db.prepare("SELECT count(*) n FROM oai_line_replay").get().n;
 assert.equal(await receive(s.adapter,await wire(msg())),"HOLD");assert.equal(count(),0);
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true,s.issued),"BOUND");
 const early={...msg(),timestamp:now-5000};
 assert.equal(await receive(s.adapter,await wire(early)),"HOLD");assert.equal(count(),0);
 const unknown={...msg(),message:{id:"unknown",type:"text",text:"HY-ZZZZZZZZZZ"}};
 assert.equal(await receive(s.adapter,await wire(unknown)),"HOLD");assert.equal(count(),0);
 assert.equal(await receive(s.adapter,await wire(unsend())),"HOLD");assert.equal(count(),0);
 const w=await wire(msg());assert.equal(await receive(s.adapter,w),"RECORDED");assert.equal(count(),1);
 assert.equal(await receive(s.adapter,await wire(unknown)),"HOLD");assert.equal(count(),1);
 assert.equal(s.db.prepare("SELECT state FROM oai_line_claims").get().state,"HELD");
 assert.equal(await withdrawNeutralInquiry(s.adapter,async()=>({inquiryId:id,grantReceiptSha256:grant,receiptSha256:hash("withdraw"),revokedAt:now}),now,true),"WITHDRAWN");
 assert.equal(await receive(s.adapter,await wire(msg("new","new"))),"HOLD");assert.equal(count(),1);
 assert.equal(await receive(s.adapter,await wire(unsend())),"HOLD");assert.equal(count(),1);
 s.db.close();
});
test("explicit bounded privacy retention closes scope, removes evidence and prevents reactivation",async()=>{
 const s=await setup();await receive(s.adapter,await wire(msg()));await receive(s.adapter,await wire(unsend()));
 assert.equal(await purgeNeutralEvidence(s.adapter,now,()=>{throw Error("OFF authority")}),"DISABLED");
 assert.equal(await purgeNeutralEvidence(s.adapter,now,()=>({maxAgeMs:0,authorityReceiptSha256:hash("policy")}),true),"REJECTED");
 assert.equal(await purgeNeutralEvidence(s.adapter,now+10,()=>({maxAgeMs:10,authorityReceiptSha256:hash("policy")}),true),"REJECTED");
 assert.equal(await purgeNeutralEvidence(s.adapter,now+10,()=>({maxAgeMs:10,terminalBindingHoldMs:10,authorityReceiptSha256:hash("policy")}),true),"REJECTED");
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_replay").get().n,2);
 assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,binding.oppref);
 assert.equal(await purgeNeutralEvidence(s.adapter,now+10,()=>({maxAgeMs:10,terminalBindingHoldMs:2592000000,authorityReceiptSha256:hash("policy")}),true),"PURGED");
 for(const table of ["oai_line_replay","oai_line_claims","oai_line_unsend","oai_qualification_receipts"])assert.equal(s.db.prepare("SELECT count(*) n FROM "+table).get().n,0);
 assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
 assert.notEqual(await bindNeutralInquiry(s.adapter,async()=>binding,now+10,true,s.issued),"BOUND");
 assert.equal(await purgeNeutralEvidence(s.adapter,now+2592000000,()=>({maxAgeMs:10,terminalBindingHoldMs:2592000000,authorityReceiptSha256:hash("policy")}),true),"PURGED");
 assert.equal(s.db.prepare("SELECT count(*) n FROM oai_neutral_bindings").get().n,0);
 s.db.close();
});

test("exact W6-6 negative controls: no issued row, valid-format forged request, absent grant and late signed events never persist or mutate LINE evidence",async()=>{
 const snapshot=s=>Object.fromEntries(["oai_line_replay","oai_line_claims","oai_line_unsend","oai_qualification_receipts"].map(table=>[table,s.db.prepare("SELECT * FROM "+table).all()]));
 const n=store();try{
  assert.equal(n.db.prepare("SELECT count(*) n FROM lead_tokens").get().n,0);
  assert.equal(await bindNeutralInquiry(n.adapter,()=>{throw Error("no authority when mandatory issuer absent")},now,true),"REJECTED");
  assert.equal(n.db.prepare("SELECT count(*) n FROM oai_neutral_bindings").get().n,0);
  await issue(n);
  assert.notEqual(await bindNeutralInquiry(n.adapter,async()=>binding,now,true,{...n.issued,request_id:"9bc7f98b-126b-4dff-b356-719108acdc02"}),"BOUND");
  assert.equal(await bindNeutralInquiry(n.adapter,async()=>({...binding,purpose_scope:"OTHER_SCOPE"}),now,true,n.issued),"REJECTED");
  n.db.prepare("DELETE FROM oai_measurement_consent WHERE inquiry_uuid=?").run(id);
  const empty=snapshot(n);
  assert.notEqual(await bindNeutralInquiry(n.adapter,async()=>binding,now,true,n.issued),"BOUND");
  assert.equal(await receive(n.adapter,await wire(msg())),"HOLD");
  assert.equal(await receive(n.adapter,await wire(unsend())),"HOLD");
  assert.deepEqual(snapshot(n),empty);
  assert.equal(n.db.prepare("SELECT count(*) n FROM oai_neutral_bindings").get().n,0);
 }finally{n.db.close()}
 const late=await setup();try{
  assert.equal(await receive(late.adapter,await wire(msg())),"RECORDED");
  const before=snapshot(late),at=binding.expires_at_ms+1;
  for(const e of [{...msg("late1","late2"),timestamp:at},{...unsend(),timestamp:at}]){
   const w=await wire(e,at);assert.ok(w); // genuinely valid fresh LINE signature; binding alone expired
   assert.equal(await receive(late.adapter,w,at),"HOLD");
  }
  assert.deepEqual(snapshot(late),before);
  assert.equal(late.db.prepare("SELECT state FROM oai_line_claims").get().state,"HELD");
 }finally{late.db.close()}
});

test("exact +8 day LINE evidence retention replay: explicitly approved seven-day fixture removes hashes, terminal anti-rebind expires",async()=>{
 const s=await setup();try{
  await receive(s.adapter,await wire(msg()));await receive(s.adapter,await wire(unsend()));
  const day=86400000, policy=()=>({maxAgeMs:7*day,terminalBindingHoldMs:30*day,authorityReceiptSha256:hash("fixture-seven-day-retention")});
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM oai_line_replay").get().n,2);
  assert.equal(await purgeNeutralEvidence(s.adapter,now+6*day,policy,true),"PURGED");
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM oai_line_replay").get().n,2);
  assert.equal(await purgeNeutralEvidence(s.adapter,now+8*day,policy,true),"PURGED");
  for(const table of ["oai_line_replay","oai_line_claims","oai_line_unsend","oai_qualification_receipts"])assert.equal(s.db.prepare("SELECT COUNT(*) n FROM "+table).get().n,0);
  assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
  assert.equal(s.db.prepare("SELECT binding_closed_at_ms FROM oai_measurement_consent").get().binding_closed_at_ms,now+8*day);
  assert.notEqual(await bindNeutralInquiry(s.adapter,async()=>binding,now+8*day,true,s.issued),"BOUND");
  assert.equal(await purgeNeutralEvidence(s.adapter,now+31*day,policy,true),"PURGED");
  assert.equal(s.db.prepare("SELECT COUNT(*) n FROM oai_neutral_bindings").get().n,0);
  assert.notEqual(await bindNeutralInquiry(s.adapter,async()=>binding,now+31*day,true,s.issued),"BOUND");
 }finally{s.db.close()}
});
