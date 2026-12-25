import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync,readdirSync} from "node:fs";
import {createHash,randomUUID} from "node:crypto";
import {issueNeutralLine} from "../functions/_lib/openai-neutral-issue.ts";
import {recordOaiConsent,OAI_CLICK_TTL_MS} from "../functions/_lib/openai-inquiry-lifecycle.ts";

const digest=s=>createHash("sha256").update(s).digest("hex");
function fixture(){
 const db=new DatabaseSync(":memory:"), queries=[];let beforeRun=null;
 for(const name of readdirSync(new URL("../migrations",import.meta.url)).filter(x=>x.endsWith(".sql")).sort()) db.exec(readFileSync(new URL("../migrations/"+name,import.meta.url),"utf8"));
 db.exec("PRAGMA foreign_keys=ON");
 const adapter={prepare(sql){
  queries.push(sql);
  return {bind(...args){
   const ordered=[]; const normalized=sql.replace(/\?(\d+)/g,(_,n)=>{ordered.push(args[Number(n)-1]);return "?"});
   const vals=ordered.length?ordered:args;
   return {async run(){if(beforeRun)beforeRun(sql);return {meta:{changes:db.prepare(normalized).run(...vals).changes}}},async first(){return db.prepare(normalized).get(...vals)??null}};
  }};
 }};
 const request={request_id:randomUUID(),session_id:null,channel:"line"};
 const inquiry_uuid=randomUUID(),grant_receipt_sha256=digest("synthetic-grant"),captured_at_ms=Date.now()-100;
 const authority_receipt_sha256=digest("synthetic-authority");
 let lastIdentity;
 const authority=async identity=>{lastIdentity=identity;return {...identity,inquiry_uuid,grant_receipt_sha256,authority_receipt_sha256,capture_kind:"FIRST_PARTY_OBSERVED",purpose_scope:"OAI_NEUTRAL_MEASUREMENT",oppref:"synthetic-oppref",captured_at_ms}};
 return {db,adapter,request,queries,hook:f=>{beforeRun=f},inquiry_uuid,grant_receipt_sha256,captured_at_ms,authority,get identity(){return lastIdentity;}};
}
const count=(s,table)=>s.db.prepare("SELECT count(*) n FROM "+table).get().n;
const strictBody=(s,result)=>{
 assert.deepEqual(Object.keys(result.publicBody).sort(),["lead_token","status"]);
 assert.equal(result.publicBody.status,"prepared");
 const row=s.db.prepare("SELECT * FROM lead_tokens WHERE request_id=?").get(s.request.request_id);
 assert.equal(result.publicBody.lead_token,row.lead_token);
 assert.equal(row.channel,"line");
 assert.equal(row.status,"issued");
 return row;
};
test("real issue, OFF performs only original issuance and no optional table/authority reads",async()=>{
 const s=fixture();
 const r=await issueNeutralLine(s.adapter,s.request,()=>{throw Error("unexpected authority")});
 strictBody(s,r);assert.equal(r.internalState,"DISABLED");
 const retry=await issueNeutralLine(s.adapter,s.request,()=>{throw Error("unexpected authority")});
 assert.deepEqual(retry,r);
 assert.equal(count(s,"lead_tokens"),1);
 assert.equal(s.queries.some(x=>/oai_/i.test(x)),false);
 assert.equal(s.queries.some(x=>/WHERE lead_token=\? AND request_id=\?/.test(x)),false);
 assert.equal(count(s,"oai_neutral_bindings"),0);
 s.db.close();
});
test("successful verified first-party authority and exact prior consent bind once, immutable TTL, no arbitrary HY",async()=>{
 const s=fixture();
 await recordOaiConsent(s.adapter,()=>({inquiryId:s.inquiry_uuid,receiptSha256:s.grant_receipt_sha256,noticeVersion:"synthetic-v1",grantedAt:s.captured_at_ms-1}),Date.now(),true);
 const r=await issueNeutralLine(s.adapter,s.request,s.authority,true);
 const row=strictBody(s,r);assert.equal(r.internalState,"BOUND");
 assert.equal(s.identity.hy_token_sha256,digest(row.lead_token));assert.equal(s.identity.issued_at,row.server_created_at);
 assert.equal(Object.hasOwn(s.identity,"lead_token"),false);
 assert.deepEqual(await issueNeutralLine(s.adapter,s.request,s.authority,true),r);
 const b=s.db.prepare("SELECT * FROM oai_neutral_bindings").get();
 assert.equal(b.hy_token_sha256,digest(row.lead_token));assert.equal(b.captured_at_ms,s.captured_at_ms);assert.equal(b.expires_at_ms,s.captured_at_ms+OAI_CLICK_TTL_MS);
 const bad=await issueNeutralLine(s.adapter,s.request,async i=>({...await s.authority(i),hy_token_sha256:digest("HY-ABCDEFG234")}),true);
 assert.equal(bad.internalState,"REJECTED");assert.deepEqual(bad.publicBody,r.publicBody);
 const renewal=await issueNeutralLine(s.adapter,s.request,async i=>({...await s.authority(i),captured_at_ms:s.captured_at_ms+1}),true);
 assert.equal(renewal.internalState,"CONFLICT");
 await assert.rejects(issueNeutralLine(s.adapter,{...s.request,lead_token:"HY-ABCDEFG234"},s.authority,true),/INVALID_INTERNAL_LINE_REQUEST/);
 assert.equal(count(s,"oai_neutral_bindings"),1);assert.equal(count(s,"lead_tokens"),1);assert.equal(count(s,"attribution_sessions"),0);
 s.db.close();
});
test("missing/throwing authority, missing grant and mutated status preserve prepared HY but never bind",async()=>{
 const s=fixture();
 const r=await issueNeutralLine(s.adapter,s.request,undefined,true);strictBody(s,r);assert.equal(r.internalState,"HOLD");
 for(const authority of [async()=>{throw Error("synthetic measurement failure")},s.authority,async i=>({...await s.authority(i),capture_kind:"PROVIDER_ASSUMED"})]){
  const q=await issueNeutralLine(s.adapter,s.request,authority,true);assert.deepEqual(q.publicBody,r.publicBody);assert.notEqual(q.internalState,"BOUND");
 }
 await recordOaiConsent(s.adapter,()=>({inquiryId:s.inquiry_uuid,receiptSha256:s.grant_receipt_sha256,noticeVersion:"synthetic-v1",grantedAt:s.captured_at_ms-1}),Date.now(),true);
 const changed=await issueNeutralLine(s.adapter,s.request,async i=>{
  s.db.prepare("UPDATE lead_tokens SET status='cancelled' WHERE request_id=?").run(s.request.request_id);
  return await s.authority(i);
 },true);
 assert.equal(changed.internalState,"REJECTED");assert.deepEqual(changed.publicBody,r.publicBody);
 assert.equal(count(s,"oai_neutral_bindings"),0);
 s.db.close();
});

test("authoritative HY changed after the last read but before actual binding INSERT is denied atomically",async()=>{
 const s=fixture();try{
  await recordOaiConsent(s.adapter,()=>({inquiryId:s.inquiry_uuid,receiptSha256:s.grant_receipt_sha256,noticeVersion:"synthetic-v1",grantedAt:s.captured_at_ms-1}),Date.now(),true);
  s.hook(sql=>{if(sql.startsWith("INSERT INTO oai_neutral_bindings")){
   s.hook(null);s.db.prepare("UPDATE lead_tokens SET status='cancelled' WHERE request_id=?").run(s.request.request_id);
  }});
  const result=await issueNeutralLine(s.adapter,s.request,s.authority,true);
  assert.equal(result.internalState,"CONFLICT");assert.deepEqual(Object.keys(result.publicBody).sort(),["lead_token","status"]);assert.equal(count(s,"oai_neutral_bindings"),0);
  assert.equal(count(s,"lead_tokens"),1);
 }finally{s.db.close()}
});
