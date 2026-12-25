import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {createHash,createHmac,randomUUID} from "node:crypto";
import {readFileSync,readdirSync} from "node:fs";
import {issueNeutralLine} from "../functions/_lib/openai-neutral-issue.ts";
import {recordOaiConsent} from "../functions/_lib/openai-inquiry-lifecycle.ts";
import {EXPECTED_LINE_DESTINATION} from "../functions/_lib/line-webhook.ts";
import {produceNeutralLineAttestation,consumeNeutralLineAttestation,recordNeutralQualification} from "../functions/_lib/openai-neutral-inquiry.ts";
import {claimMockDispatch,dispatchMockLease} from "../functions/_lib/openai-mock-dispatch.ts";
const hash=s=>createHash("sha256").update(s).digest("hex");
function fixture(){
 const db=new DatabaseSync(":memory:");
 db.exec("PRAGMA foreign_keys=ON");
 for(const file of readdirSync(new URL("../migrations/",import.meta.url)).filter(f=>/^\d{4}_.*\.sql$/.test(f)).sort())db.exec(readFileSync(new URL("../migrations/"+file,import.meta.url),"utf8"));
 const adapter={prepare(sql){return {bind(...args){
  const ordered=[]; const normalized=sql.replace(/\?(\d+)/g,(_,n)=>{ordered.push(args[Number(n)-1]);return "?"});
  const vals=ordered.length?ordered:args;
  return {async run(){return {meta:{changes:db.prepare(normalized).run(...vals).changes}}},async first(){return db.prepare(normalized).get(...vals)??null}};
 }}},async batch(stmts){db.exec("BEGIN IMMEDIATE");try{const r=[];for(const s of stmts)r.push(await s.run());db.exec("COMMIT");return r}catch(e){db.exec("ROLLBACK");throw e}}};
 return {db,adapter,count:name=>db.prepare("SELECT count(*) n FROM "+name).get().n};
}
test("real HY issuance and exact server-observation binding -> raw LINE HMAC -> independent issuer public-key validation -> authorized fixture qualification -> one MOCK lease/attempt",async()=>{
 const s=fixture();try{
  const inquiryId=randomUUID(),requestId=randomUUID(),grant=hash("SYNTHETIC_GRANT"),capturedAt=Date.now()-100;
  assert.equal(await recordOaiConsent(s.adapter,()=>({inquiryId,receiptSha256:grant,noticeVersion:"fixture-v1",grantedAt:capturedAt-1}),Date.now(),true),"GRANTED");
  const auth=async identity=>({...identity,inquiry_uuid:inquiryId,grant_receipt_sha256:grant,authority_receipt_sha256:hash("SYNTHETIC_ISSUANCE_AUTH"),capture_kind:"FIRST_PARTY_OBSERVED",purpose_scope:"OAI_NEUTRAL_MEASUREMENT",oppref:"SYNTHETIC_REF",captured_at_ms:capturedAt});
  const issued=await issueNeutralLine(s.adapter,{request_id:requestId,session_id:null,channel:"line"},auth,true);
  assert.equal(issued.internalState,"BOUND");assert.deepEqual(Object.keys(issued.publicBody).sort(),["lead_token","status"]);
  const row=s.db.prepare("SELECT * FROM lead_tokens WHERE request_id=?").get(requestId);
  assert.equal(row.lead_token,issued.publicBody.lead_token);assert.equal(row.session_id,null);
  const b=s.db.prepare("SELECT * FROM oai_neutral_bindings WHERE inquiry_uuid=?").get(inquiryId);
  assert.equal(b.hy_token_sha256,hash(row.lead_token));assert.equal(b.captured_at_ms,capturedAt);
  // Raw fixture never persisted; actual LINE verifier validates exact synthetic bytes.
  const eventAt=Date.now(),secret="SYNTHETIC_ONLY_SECRET",issuerKid="fixture-issuer-v1";
  const e={type:"message",webhookEventId:"SYNTHETIC_EVENT",timestamp:eventAt,source:{type:"user",userId:"SYNTHETIC_SUBJECT"},message:{type:"text",id:"SYNTHETIC_MSG",text:"SAMPLE\n"+row.lead_token}};
  const rawBody=new TextEncoder().encode(JSON.stringify({destination:EXPECTED_LINE_DESTINATION,events:[e]}));
  const signature=createHmac("sha256",secret).update(rawBody).digest("base64"),pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},false,["sign","verify"]);
  const wire=await produceNeutralLineAttestation(()=>({rawBody,signature,lineSecret:secret,targetEventId:e.webhookEventId,claimantKey:new Uint8Array(32).fill(11),kid:"fixture-subject-v1",issuerKid,attestationPrivateKey:pair.privateKey}),Date.now(),true);
  assert.ok(wire);
  assert.equal(await consumeNeutralLineAttestation(s.adapter,()=>({wire,issuerKid,attestationPublicKey:pair.publicKey}),Date.now(),true),"RECORDED");
  const l=s.db.prepare("SELECT * FROM oai_line_claims WHERE inquiry_uuid=?").get(inquiryId);
  assert.equal(l.state,"HELD");assert.equal(l.issuer_kid,issuerKid);
  const q={role:"QUALIFIED_REVIEWER",qualification_verified:true,evidence:{realContact:true,serviceRelevant:true,commercialIntent:true,qualificationProof:true,dedupePass:true,sourceVerifiedContact:true,sourceLifecycleVerified:true},inquiry_uuid:inquiryId,receipt_sha256:hash("SYNTHETIC_QUALIFICATION"),principal_sha256:hash("SYNTHETIC_REVIEWER"),authority_receipt_sha256:hash("SYNTHETIC_RBAC"),hy_token_sha256:b.hy_token_sha256,grant_receipt_sha256:grant,webhook_event_sha256:l.webhook_event_sha256,message_sha256:l.message_sha256,claimant_hmac:l.claimant_hmac,kid:l.kid,issuer_kid:l.issuer_kid,attestation_sha256:l.attestation_sha256,qualified_at_ms:Date.now()};
  assert.equal(await recordNeutralQualification(s.adapter,async()=>q,Date.now(),true),"QUALIFIED");
  const leaseToken=hash("SYNTHETIC_LEASE");assert.equal(await claimMockDispatch(s.adapter,()=>({inquiryId,expectedVersion:0,leaseToken,retryApproved:false}),Date.now,true),"LEASED");
  const calls=[];
  assert.equal(await dispatchMockLease(s.adapter,()=>({inquiryId,version:1,leaseToken}),Date.now,async v=>{calls.push(v);return {status:202}},true),"MOCK_HTTP_OK_UNCONFIRMED");
  assert.equal(calls.length,1);assert.equal(calls[0].body.events[0].id,inquiryId);
  assert.equal(calls[0].body.events[0].timestamp_ms,eventAt);
  assert.equal(calls[0].body.events[0].oppref,"SYNTHETIC_REF");
  assert.equal(calls[0].body.validate_only,true);
  for(const table of ["attribution_sessions","line_events","business_conversions","conversion_outbox","oai_inquiry_outbox","oai_click_refs"])assert.equal(s.count(table),0,table);
  assert.equal(s.count("lead_tokens"),1);
  const persisted=JSON.stringify([b,l,q,s.db.prepare("SELECT * FROM oai_line_replay").all(),s.db.prepare("SELECT * FROM oai_mock_dispatch_attempts").all()]);
  assert.ok(!persisted.includes("SYNTHETIC_SUBJECT")&&!persisted.includes("SYNTHETIC_ONLY_SECRET")&&!persisted.includes(row.lead_token),"never persist raw LINE identity, secret or HY in neutral evidence");
  assert.deepEqual(s.db.prepare("PRAGMA foreign_key_check").all(),[]);
 }finally{s.db.close()}
});
test("dormant module boundaries: no actual handler, attribution bootstrap, GTM, or uploader imports the new fixtures",()=>{
 const root=new URL("../",import.meta.url);
 const walk=dir=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(new URL(e.name+"/",dir)):[new URL(e.name,dir)]);
 const candidateRoots=["functions/api/","src/app/","src/components/","workers/google-ads-uploader/src/"];
 for(const name of candidateRoots)for(const f of walk(new URL(name,root)).filter(f=>/\.(?:ts|tsx|js|mjs)$/.test(f.pathname))){
   assert.doesNotMatch(readFileSync(f,"utf8"),/(?:openai-neutral-inquiry|openai-neutral-issue|openai-mock-dispatch|openai-ingress-scrub)/,f.pathname);
 }
 const mock=readFileSync(new URL("functions/_lib/openai-mock-dispatch.ts",root),"utf8");
 assert.doesNotMatch(mock,/\bfetch\s*\(/);
 assert.doesNotMatch(mock,/https?:\/\//);
});
