import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHmac,createHash} from "node:crypto";
import {EXPECTED_LINE_DESTINATION} from "../functions/_lib/line-webhook.ts";
import {bindNeutralInquiry,produceNeutralLineAttestation,consumeNeutralLineAttestation,recordNeutralQualification,withdrawNeutralInquiry,purgeNeutralCaptures} from "../functions/_lib/openai-neutral-inquiry.ts";
const now=1800000000000,id="d9428888-122b-4d3f-a645-8810eb809e13",token="HY-ABCDEFG234",hash=s=>createHash("sha256").update(s).digest("hex"),grant=hash("grant");
const binding={inquiry_uuid:id,hy_token_sha256:hash(token),grant_receipt_sha256:grant,authority_receipt_sha256:hash("issuer"),capture_kind:"FIRST_PARTY_OBSERVED",oppref:"synthetic-only",captured_at_ms:now-10,expires_at_ms:now-10+2592000000};
function store(){
 const db=new DatabaseSync(":memory:");db.exec("PRAGMA foreign_keys=ON;CREATE TABLE google_fixture(id TEXT);INSERT INTO google_fixture VALUES('unchanged')");
 for(const m of ["0019_openai_inquiry_scaffold","0020_oai_neutral_inquiry"])db.exec(readFileSync(new URL("../migrations/"+m+".sql",import.meta.url),"utf8"));
 db.prepare("INSERT INTO oai_measurement_consent(inquiry_uuid,granted_at_ms,grant_receipt_sha256,notice_version) VALUES(?,?,?,?)").run(id,now-100,grant,"synthetic");
 const adapter={prepare(sql){return {bind(...args){return {async run(){return {meta:{changes:db.prepare(sql).run(...args).changes}}},async first(){return db.prepare(sql).get(...args)??null}}}}},async batch(stmts){db.exec("BEGIN IMMEDIATE");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};return {db,adapter};
}
const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]),claimantKey=new Uint8Array(32).fill(16);
function msg(event="event1",message="msg1",user="user1"){return {type:"message",webhookEventId:event,timestamp:now,source:{type:"user",userId:user},message:{type:"text",id:message,text:"需求\n"+token}}}
function unsend(){return {type:"unsend",webhookEventId:"undo1",timestamp:now,unsend:{messageId:"msg1"}}}
async function wire(e){
 const lineSecret="synthetic-only-secret",rawBody=new TextEncoder().encode(JSON.stringify({destination:EXPECTED_LINE_DESTINATION,events:[e]}));
 return await produceNeutralLineAttestation(()=>({rawBody,lineSecret,signature:createHmac("sha256",lineSecret).update(rawBody).digest("base64"),targetEventId:e.webhookEventId,kid:"fixture",claimantKey,issuerKid:"issuer-fixture",attestationPrivateKey:pair.privateKey}),now,true);
}
const receive=(a,wire)=>consumeNeutralLineAttestation(a,()=>({wire,issuerKid:"issuer-fixture",attestationPublicKey:pair.publicKey}),now,true);
async function setup(){const s=store();assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true),"BOUND");return s}
test("OFF before authority and immutable first party capture",async()=>{
 const s=store(),deny=()=>{throw Error("OFF read")};assert.equal(await bindNeutralInquiry(s.adapter,deny,now),"DISABLED");assert.equal(await produceNeutralLineAttestation(deny,now),null);assert.equal(await consumeNeutralLineAttestation(s.adapter,deny,now),"DISABLED");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true),"BOUND");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true),"BOUND");
 assert.equal(await bindNeutralInquiry(s.adapter,async()=>({...binding,captured_at_ms:now,expires_at_ms:now+2592000000}),now,true),"CONFLICT");
 s.db.close();
});
test("signature, independent consumer, replay and qualification exact grant",async()=>{
 const s=await setup(),w=await wire(msg());assert.ok(w);
 assert.equal(await receive(s.adapter,w.slice(0,-1)+(w.endsWith("0")?"1":"0")),"REJECTED");
 assert.equal(await receive(s.adapter,w),"RECORDED");assert.equal(await receive(s.adapter,w),"RECORDED");
 const l=s.db.prepare("SELECT * FROM oai_line_claims").get();assert.equal(l.state,"HELD");
 const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true},inquiry_uuid:id,receipt_sha256:hash("qualification"),principal_sha256:hash("reviewer"),authority_receipt_sha256:hash("role-proof"),hy_token_sha256:binding.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,qualified_at_ms:now,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256};
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,principal_sha256:"unverified",grant_receipt_sha256:hash("wrong")}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,grant_receipt_sha256:hash("wrong")}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,role:"SELF_ASSERTED"}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,evidence:{...q.evidence,dedupePass:false}}),now,true),"REJECTED");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>q,now,true),"QUALIFIED");
 assert.equal(await receive(s.adapter,await wire(msg("event2","msg2","other"))),"RECORDED");
 assert.equal(s.db.prepare("SELECT state FROM oai_line_claims").get().state,"CONFLICT");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,receipt_sha256:hash("different")}),now,true),"HOLD");
 assert.equal(s.db.prepare("SELECT id FROM google_fixture").get().id,"unchanged");
 s.db.close();
});
test("unsend both orders, privacy cleanup retains tombstones",async()=>{
 for(const reversed of [false,true]){
  const s=await setup(),m=await wire(msg()),u=await wire(unsend());
  if(reversed){await receive(s.adapter,u);await receive(s.adapter,m)}else{await receive(s.adapter,m);await receive(s.adapter,u)}
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_unsend").get().n,1);
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_claims WHERE state='HELD'").get().n,0);
  assert.equal(await withdrawNeutralInquiry(s.adapter,async()=>({inquiryId:id,grantReceiptSha256:grant,receiptSha256:hash("withdraw"),revokedAt:now}),now,true),"WITHDRAWN");
  assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);
  assert.equal(await bindNeutralInquiry(s.adapter,async()=>binding,now,true),"CONFLICT");
  assert.equal(s.db.prepare("SELECT count(*) n FROM oai_line_unsend").get().n,1);s.db.close();
 }
 const s=await setup();assert.equal(await purgeNeutralCaptures(s.adapter,now+2592000000,true),"PURGED");assert.equal(s.db.prepare("SELECT oppref FROM oai_neutral_bindings").get().oppref,null);s.db.close();
});

test("draft schema rejects malformed direct SQL evidence and preserves capture window",async()=>{
 const s=await setup();
 for(const [field,val] of [["hy_token_sha256","BAD"],["authority_receipt_sha256","A".repeat(64)],["oppref","   "],["captured_at_ms",-1],["expires_at_ms",now+100]]){
  assert.throws(()=>s.db.prepare("UPDATE oai_neutral_bindings SET "+field+"=?").run(val));
 }
 assert.throws(()=>s.db.prepare("INSERT INTO oai_line_replay VALUES(?,?,?,?,?)").run("BAD",hash("message"),"message",hash("attest"),"issuer-fixture"));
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
 const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true},inquiry_uuid:id,receipt_sha256:hash("qualification"),principal_sha256:hash("reviewer"),authority_receipt_sha256:hash("role-proof"),hy_token_sha256:binding.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,qualified_at_ms:now,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256};
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,issuer_kid:"other-issuer"}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>({...q,attestation_sha256:hash("wrong-content")}),now,true),"HOLD");
 assert.equal(await recordNeutralQualification(s.adapter,async()=>q,now,true),"QUALIFIED");
 assert.throws(()=>s.db.prepare("UPDATE oai_line_replay SET issuer_kid=?").run("invalid kid"));
 s.db.close();
});
