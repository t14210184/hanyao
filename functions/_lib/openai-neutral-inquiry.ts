import { OPENAI_ATTRIBUTION_ENABLED } from "./openai-inquiry.ts";
import { EXPECTED_LINE_DESTINATION, verifyLineSignature, MAX_LINE_WEBHOOK_BODY_BYTES } from "./line-webhook.ts";
import { extractLeadTokens } from "./lead-token.ts";
import { validInquiryId, validEvidenceHash, validTime, OAI_CLICK_TTL_MS, OAI_EVENT_TTL_MS } from "./openai-inquiry-lifecycle.ts";
import type { D1Database } from "@cloudflare/workers-types";
const enc=new TextEncoder();
const hex=(bytes:Uint8Array)=>Array.from(bytes,x=>x.toString(16).padStart(2,"0")).join("");
async function digest(s:string){return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(s))));}
async function mac(key:Uint8Array,s:string){
 if(!(key instanceof Uint8Array)||key.length!==32)throw Error("key");
 const k=await crypto.subtle.importKey("raw",key.slice(),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 return hex(new Uint8Array(await crypto.subtle.sign("HMAC",k,enc.encode(s))));
}
const bounded=(x:unknown,n:number):x is string=>typeof x==="string"&&x.length>0&&x.length<=n&&!/[\u0000-\u001f\u007f]/.test(x);
const goodHashes=(...args:unknown[])=>args.every(validEvidenceHash);
type Binding={inquiry_uuid:string;hy_token_sha256:string;grant_receipt_sha256:string;authority_receipt_sha256:string;capture_kind:"FIRST_PARTY_OBSERVED";purpose_scope:"OAI_NEUTRAL_MEASUREMENT";oppref:string;captured_at_ms:number;expires_at_ms:number};
// An authenticated server authority must resolve issued HY and observed receipt, not accept public JSON.
// The adapter is intentionally not configured or routed.
type IssuanceAuthority=()=>Promise<Binding|null>;
// Internal server-issued token condition; not a request-body field. The
// dormant public-contract adapter supplies it after existing issueLeadToken.
export type ExactIssuedLine = Readonly<{lead_token:string;request_id:string;session_id:string|null;server_created_at:string}>;
const issuedPredicate=`EXISTS(SELECT 1 FROM lead_tokens t WHERE t.lead_token=? AND t.request_id=?
 AND t.session_id IS ? AND t.channel='line' AND t.status='issued' AND t.server_created_at=?)`;
const issuedArgs=(r:ExactIssuedLine)=>[r.lead_token,r.request_id,r.session_id,r.server_created_at] as const;

const currentBinding=(b:Binding,now:number)=>validInquiryId(b.inquiry_uuid)&&goodHashes(b.hy_token_sha256,b.grant_receipt_sha256,b.authority_receipt_sha256)&&b.capture_kind==="FIRST_PARTY_OBSERVED"&&b.purpose_scope==="OAI_NEUTRAL_MEASUREMENT"&&bounded(b.oppref,2048)&&b.oppref.trim().length>0&&validTime(b.captured_at_ms)&&b.captured_at_ms<=now&&validTime(b.expires_at_ms)&&b.expires_at_ms===b.captured_at_ms+OAI_CLICK_TTL_MS&&now<b.expires_at_ms;
export async function bindNeutralInquiry(db:D1Database,authority:IssuanceAuthority,now:number,approved=OPENAI_ATTRIBUTION_ENABLED,issued:ExactIssuedLine){
 if(approved!==true||!validTime(now))return "DISABLED";
 if(!issued)return "REJECTED";
 const b=await authority();if(!b||!currentBinding(b,now))return "REJECTED";

 // If reached via actual server issuance, verify the opaque hash and the
 // authoritative row within the INSERT's atomic condition, not a prior read.
 const server=issued?{...issued}:null;
 if(!server || !validInquiryId(server.request_id) || typeof server.lead_token!=="string" ||
    extractLeadTokens(server.lead_token)[0]!==server.lead_token || await digest(server.lead_token)!==b.hy_token_sha256) return "REJECTED";
 const issuedMs=Date.parse(server.server_created_at);
 if(!validTime(issuedMs)||new Date(issuedMs).toISOString()!==server.server_created_at||issuedMs<b.captured_at_ms||issuedMs>now||now-issuedMs>=OAI_CLICK_TTL_MS)return "REJECTED";
 const args=[b.inquiry_uuid,b.hy_token_sha256,b.grant_receipt_sha256,b.authority_receipt_sha256,b.capture_kind,b.oppref,b.captured_at_ms,b.expires_at_ms,issuedMs,b.purpose_scope];
 const guard=" AND "+issuedPredicate;
 const exactArgs=issuedArgs(server);
 const result=await db.prepare(`INSERT INTO oai_neutral_bindings SELECT ?,?,?,?,?,?,?,?,?,? FROM oai_measurement_consent c
 WHERE c.inquiry_uuid=? AND c.grant_receipt_sha256=? AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL AND c.granted_at_ms<=? ${guard} ON CONFLICT DO NOTHING`)
 .bind(...args,b.inquiry_uuid,b.grant_receipt_sha256,b.captured_at_ms,...exactArgs).run();
 if(result.meta.changes===1)return "BOUND";
 const same=await db.prepare(`SELECT b.inquiry_uuid FROM oai_neutral_bindings b JOIN oai_measurement_consent c USING(inquiry_uuid)
 WHERE b.inquiry_uuid=? AND b.purpose_scope='OAI_NEUTRAL_MEASUREMENT' AND b.oppref IS NOT NULL AND b.hy_token_sha256=? AND b.grant_receipt_sha256=? AND b.authority_receipt_sha256=? AND b.capture_kind=? AND b.oppref=? AND b.captured_at_ms=? AND b.expires_at_ms=? AND b.issued_at_ms=? AND b.purpose_scope=? AND c.grant_receipt_sha256=b.grant_receipt_sha256 AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL ${guard}`).bind(...args,...exactArgs).first();
 return same?"BOUND":"CONFLICT";
}
type Claims={issuer_kid:string;kind:"message"|"unsend";webhook_event_sha256:string;message_sha256:string;event_at_ms:number;hy_token_sha256:string|null;claimant_hmac:string|null;kid:string|null};
const claimsWire=(x:Claims)=>JSON.stringify({issuer_kid:x.issuer_kid,kind:x.kind,webhook_event_sha256:x.webhook_event_sha256,message_sha256:x.message_sha256,event_at_ms:x.event_at_ms,hy_token_sha256:x.hy_token_sha256,claimant_hmac:x.claimant_hmac,kid:x.kid});
const domain="xusen:oai:neutral-line:v2:";
const issuerKidValid=(v:unknown):v is string=>typeof v==="string"&&/^[A-Za-z0-9._:-]{1,64}$/.test(v);
function attestationEcKey(key:CryptoKey,usage:"sign"|"verify"){
 const algorithm=key?.algorithm as EcKeyAlgorithm|undefined;
 return key?.type===(usage==="sign"?"private":"public")&&algorithm?.name==="ECDSA"&&algorithm.namedCurve==="P-256"&&key.usages.length===1&&key.usages[0]===usage&&(usage==="verify"||key.extractable===false);
}
// Signed raw LINE payload is processed in memory; output only digests and HMAC, no raw ids/body.
export async function produceNeutralLineAttestation(read:()=>{rawBody:Uint8Array;signature:string;lineSecret:string;targetEventId:string;claimantKey:Uint8Array;kid:string;issuerKid:string;attestationPrivateKey:CryptoKey}|null,now:number,approved=OPENAI_ATTRIBUTION_ENABLED):Promise<string|null>{
 if(approved!==true||!validTime(now))return null;
 try{
 const i=read();if(!i||!(i.rawBody instanceof Uint8Array)||i.rawBody.length>MAX_LINE_WEBHOOK_BODY_BYTES)return null;
 const raw=i.rawBody.slice();if(!(await verifyLineSignature(raw,i.signature,i.lineSecret)))return null;
 const parsed=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw));
 if(parsed.destination!==EXPECTED_LINE_DESTINATION||!Array.isArray(parsed.events))return null;
 const found=parsed.events.filter((e:any)=>e?.webhookEventId===i.targetEventId);
 if(found.length!==1)return null;const e=found[0];
 if(!bounded(e.webhookEventId,256)||!validTime(e.timestamp)||e.timestamp>now||now-e.timestamp>OAI_EVENT_TTL_MS)return null;
 if(!issuerKidValid(i.issuerKid)||!attestationEcKey(i.attestationPrivateKey,"sign"))return null;
 const base={issuer_kid:i.issuerKid,webhook_event_sha256:await digest("LINE_EVENT:"+e.webhookEventId),event_at_ms:e.timestamp};
 let c:Claims;
 if(e.type==="unsend"&&bounded(e.unsend?.messageId,256)){
 c={...base,kind:"unsend",message_sha256:await digest("LINE_MESSAGE:"+e.unsend.messageId),hy_token_sha256:null,claimant_hmac:null,kid:null};
 }else if(e.type==="message"&&e.message?.type==="text"&&bounded(e.message?.id,256)&&typeof e.message?.text==="string"&&e.message.text.length>0&&e.message.text.length<=10000&&e.source?.type==="user"&&bounded(e.source?.userId,256)&&bounded(i.kid,64)&&i.kid!==i.issuerKid){
 const ts=extractLeadTokens(e.message.text);if(ts.length!==1)return null;
 c={...base,kind:"message",message_sha256:await digest("LINE_MESSAGE:"+e.message.id),hy_token_sha256:await digest(ts[0]),claimant_hmac:await mac(i.claimantKey,"xusen:oai:line-claimant:v1:"+i.kid+":"+e.source.userId),kid:i.kid};
 }else return null;
 const payload=hex(enc.encode(claimsWire(c)));const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},i.attestationPrivateKey,enc.encode(domain+payload));return payload+"."+hex(new Uint8Array(sig));
 }catch{return null;}
}
export async function consumeNeutralLineAttestation(db:D1Database,read:()=>{wire:string;issuerKid:string;attestationPublicKey:CryptoKey}|null,now:number,approved=OPENAI_ATTRIBUTION_ENABLED){
 if(approved!==true||!validTime(now))return "DISABLED";
 let c:Claims,proof:string;
 try{
 const x=read();if(!x||typeof x.wire!=="string"||x.wire.length>4096||! /^(?:[0-9a-f]{2})+\.[0-9a-f]{128}$/.test(x.wire))return "REJECTED";
 const [payload,signature]=x.wire.split(".");
 if(!issuerKidValid(x.issuerKid)||!attestationEcKey(x.attestationPublicKey,"verify"))return "REJECTED";
 const unhex=(s:string)=>Uint8Array.from(s.match(/../g)??[],b=>parseInt(b,16));
 const sig=unhex(signature);
 if(!(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},x.attestationPublicKey,sig.slice().buffer,enc.encode(domain+payload))))return "REJECTED";
 const wire=new TextDecoder("utf-8",{fatal:true}).decode(unhex(payload));c=JSON.parse(wire);
 if(claimsWire(c)!==wire||c.issuer_kid!==x.issuerKid||!issuerKidValid(c.issuer_kid)||!goodHashes(c.webhook_event_sha256,c.message_sha256)||!validTime(c.event_at_ms)||c.event_at_ms>now||now-c.event_at_ms>OAI_EVENT_TTL_MS||
 !(c.kind==="unsend"&&c.hy_token_sha256===null&&c.claimant_hmac===null&&c.kid===null||c.kind==="message"&&goodHashes(c.hy_token_sha256,c.claimant_hmac)&&bounded(c.kid,64)&&c.kid!==c.issuer_kid))return "REJECTED";
 // ECDSA signatures vary; idempotence binds verified canonical signed content.
 proof=await digest(domain+payload);
 }catch{return "REJECTED";}
 // Both replay and all subsequent side effects are scoped to an active lawful
 // neutral binding. Unknown unsends cannot be retained or inferred absent.
 const active="b.purpose_scope='OAI_NEUTRAL_MEASUREMENT' AND b.oppref IS NOT NULL AND g.grant_receipt_sha256=b.grant_receipt_sha256 AND g.revoked_at_ms IS NULL AND g.binding_closed_at_ms IS NULL AND g.granted_at_ms<=b.captured_at_ms AND b.issued_at_ms<=? AND b.expires_at_ms>?";
 const base="FROM oai_neutral_bindings b JOIN oai_measurement_consent g USING(inquiry_uuid)";
 const scoped=c.kind==="message"?`SELECT b.inquiry_uuid ${base} WHERE b.hy_token_sha256=? AND ${active}`:
   `SELECT b.inquiry_uuid ${base} JOIN oai_line_claims l USING(inquiry_uuid) WHERE l.message_sha256=? AND l.event_at_ms<=? AND ${active}`;
 const scopeArgs=c.kind==="message"?[c.hy_token_sha256,c.event_at_ms,now]:[c.message_sha256,c.event_at_ms,c.event_at_ms,now];
 const replay=db.prepare(`INSERT INTO oai_line_replay SELECT ?,?,?,?,?,scope.inquiry_uuid,? FROM (${scoped}) scope WHERE 1 ON CONFLICT DO NOTHING`).bind(c.webhook_event_sha256,c.message_sha256,c.kind,proof,c.issuer_kid,now,...scopeArgs);
 const exact=`EXISTS(SELECT 1 FROM oai_line_replay r WHERE r.webhook_event_sha256=? AND r.attestation_sha256=? AND r.issuer_kid=? AND r.inquiry_uuid IN(${scoped}))`;
 const a=[c.webhook_event_sha256,proof,c.issuer_kid,...scopeArgs];
 const conflict=db.prepare(`UPDATE oai_line_claims SET state='CONFLICT' WHERE state='HELD' AND webhook_event_sha256=? AND attestation_sha256<>? AND inquiry_uuid IN(${scoped})`).bind(c.webhook_event_sha256,proof,...scopeArgs);
 if(c.kind==="unsend"){
 await db.batch([replay,db.prepare(`INSERT INTO oai_line_unsend SELECT ?,?,l.inquiry_uuid FROM oai_line_claims l WHERE l.message_sha256=? AND ${exact} ON CONFLICT DO NOTHING`).bind(c.message_sha256,now,c.message_sha256,...a),
 db.prepare(`UPDATE oai_line_claims SET state='UNSENT' WHERE message_sha256=? AND ${exact}`).bind(c.message_sha256,...a),conflict]);
 }else{
 await db.batch([replay,
 db.prepare(`INSERT INTO oai_line_claims SELECT b.inquiry_uuid,?,?,?,?,?,'HELD',?,? ${base}
 WHERE b.inquiry_uuid IN(${scoped}) AND ${exact} AND NOT EXISTS(SELECT 1 FROM oai_line_unsend WHERE message_sha256=?) ON CONFLICT DO NOTHING`).bind(c.claimant_hmac,c.kid,c.webhook_event_sha256,c.message_sha256,c.event_at_ms,proof,c.issuer_kid,...scopeArgs,...a,c.message_sha256),
 db.prepare(`UPDATE oai_line_claims SET state='CONFLICT' WHERE state='HELD' AND inquiry_uuid IN(${scoped}) AND (claimant_hmac<>? OR kid<>?) AND ${exact}`).bind(...scopeArgs,c.claimant_hmac,c.kid,...a),conflict]);
 }
 const seen=await db.prepare(`SELECT attestation_sha256,issuer_kid FROM oai_line_replay WHERE webhook_event_sha256=? AND inquiry_uuid IN(${scoped})`).bind(c.webhook_event_sha256,...scopeArgs).first<{attestation_sha256:string;issuer_kid:string}>();
 return !seen?"HOLD":seen.attestation_sha256===proof&&seen.issuer_kid===c.issuer_kid?"RECORDED":"CONFLICT";
}
type Qualification={role:"QUALIFIED_REVIEWER";qualification_verified:true;evidence:{realContact:boolean;serviceRelevant:boolean;commercialIntent:boolean;qualificationProof:boolean;dedupePass:boolean;sourceVerifiedContact:boolean;sourceLifecycleVerified:boolean};inquiry_uuid:string;receipt_sha256:string;principal_sha256:string;authority_receipt_sha256:string;hy_token_sha256:string;grant_receipt_sha256:string;webhook_event_sha256:string;message_sha256:string;claimant_hmac:string;kid:string;qualified_at_ms:number;issuer_kid:string;attestation_sha256:string};
// Authority must independently authenticate allowed reviewer and evidence, not a caller role field.
export async function recordNeutralQualification(db:D1Database,authority:()=>Promise<Qualification|null>,now:number,approved=OPENAI_ATTRIBUTION_ENABLED){
 if(approved!==true||!validTime(now))return "DISABLED";const q=await authority();
 if(!q||q.role!=="QUALIFIED_REVIEWER"||q.qualification_verified!==true||!q.evidence||![q.evidence.realContact,q.evidence.serviceRelevant,q.evidence.commercialIntent,q.evidence.qualificationProof,q.evidence.dedupePass,q.evidence.sourceVerifiedContact,q.evidence.sourceLifecycleVerified].every(v=>v===true)||!validInquiryId(q.inquiry_uuid)||!goodHashes(q.receipt_sha256,q.principal_sha256,q.authority_receipt_sha256,q.hy_token_sha256,q.grant_receipt_sha256,q.webhook_event_sha256,q.message_sha256,q.claimant_hmac,q.attestation_sha256)||!issuerKidValid(q.issuer_kid)||q.issuer_kid===q.kid||!bounded(q.kid,64)||!validTime(q.qualified_at_ms)||q.qualified_at_ms>now)return "REJECTED";
 const result=await db.prepare(`INSERT INTO oai_qualification_receipts SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,?
 FROM oai_neutral_bindings b JOIN oai_measurement_consent g USING(inquiry_uuid) JOIN oai_line_claims l USING(inquiry_uuid)
 WHERE b.inquiry_uuid=? AND b.purpose_scope='OAI_NEUTRAL_MEASUREMENT' AND b.oppref IS NOT NULL AND b.hy_token_sha256=? AND b.grant_receipt_sha256=? AND g.grant_receipt_sha256=b.grant_receipt_sha256 AND g.revoked_at_ms IS NULL AND g.binding_closed_at_ms IS NULL AND b.expires_at_ms>? AND l.state='HELD' AND l.webhook_event_sha256=? AND l.message_sha256=? AND l.claimant_hmac=? AND l.kid=? AND l.issuer_kid=? AND l.attestation_sha256=? AND EXISTS(SELECT 1 FROM oai_line_replay r WHERE r.inquiry_uuid=l.inquiry_uuid AND r.webhook_event_sha256=l.webhook_event_sha256 AND r.message_sha256=l.message_sha256 AND r.event_kind='message' AND r.issuer_kid=l.issuer_kid AND r.attestation_sha256=l.attestation_sha256) AND l.event_at_ms>=b.issued_at_ms AND l.event_at_ms<=? AND l.event_at_ms>=? AND NOT EXISTS(SELECT 1 FROM oai_line_unsend u WHERE u.message_sha256=l.message_sha256) ON CONFLICT DO NOTHING`).bind(q.inquiry_uuid,q.receipt_sha256,q.principal_sha256,q.authority_receipt_sha256,q.hy_token_sha256,q.grant_receipt_sha256,q.webhook_event_sha256,q.message_sha256,q.claimant_hmac,q.kid,q.qualified_at_ms,q.issuer_kid,q.attestation_sha256,1,q.inquiry_uuid,q.hy_token_sha256,q.grant_receipt_sha256,now,q.webhook_event_sha256,q.message_sha256,q.claimant_hmac,q.kid,q.issuer_kid,q.attestation_sha256,q.qualified_at_ms,now-OAI_EVENT_TTL_MS).run();
 return result.meta.changes===1?"QUALIFIED":"HOLD";
}

// Independent cleanup gate; the authority must authenticate withdrawal receipt.
export async function withdrawNeutralInquiry(db:D1Database,authority:()=>Promise<{inquiryId:string;grantReceiptSha256:string;receiptSha256:string;revokedAt:number}|null>,now:number,cleanupApproved=false){
 if(cleanupApproved!==true||!validTime(now))return "DISABLED";const r=await authority();
 if(!r||!validInquiryId(r.inquiryId)||!goodHashes(r.grantReceiptSha256,r.receiptSha256)||!validTime(r.revokedAt)||r.revokedAt>now)return "REJECTED";
 const match="SELECT inquiry_uuid FROM oai_measurement_consent WHERE inquiry_uuid=? AND grant_receipt_sha256=? AND revoked_at_ms=? AND revoke_receipt_sha256=?";
 const args=[r.inquiryId,r.grantReceiptSha256,r.revokedAt,r.receiptSha256];
 await db.batch([db.prepare("UPDATE oai_measurement_consent SET revoked_at_ms=?,revoke_receipt_sha256=? WHERE inquiry_uuid=? AND grant_receipt_sha256=? AND revoked_at_ms IS NULL AND granted_at_ms<=? AND NOT EXISTS(SELECT 1 FROM oai_measurement_consent WHERE revoke_receipt_sha256=?)").bind(r.revokedAt,r.receiptSha256,r.inquiryId,r.grantReceiptSha256,r.revokedAt,r.receiptSha256),
 db.prepare(`UPDATE oai_neutral_bindings SET oppref=NULL WHERE inquiry_uuid IN (${match})`).bind(...args),
 db.prepare(`DELETE FROM oai_inquiry_outbox WHERE inquiry_uuid IN (${match})`).bind(...args),
 db.prepare(`DELETE FROM oai_click_refs WHERE inquiry_uuid IN (${match})`).bind(...args)]);
 return await db.prepare(match).bind(...args).first()?"WITHDRAWN":"CONFLICT";
}
export async function purgeNeutralCaptures(db:D1Database,now:number,cleanupApproved=false){
 if(cleanupApproved!==true||!validTime(now))return "DISABLED";
 const expired="SELECT b.inquiry_uuid FROM oai_neutral_bindings b JOIN oai_measurement_consent c USING(inquiry_uuid) WHERE b.expires_at_ms<=? OR c.revoked_at_ms IS NOT NULL";
 await db.batch([db.prepare(`UPDATE oai_measurement_consent SET binding_closed_at_ms=? WHERE binding_closed_at_ms IS NULL AND inquiry_uuid IN (${expired})`).bind(now,now),
 db.prepare(`UPDATE oai_neutral_bindings SET oppref=NULL WHERE inquiry_uuid IN (${expired})`).bind(now)]);
 return "PURGED";
}

// Config must be independently approved; no real retention policy is installed.
// Close consent before purging scoped evidence; no ref or grant can reactivate.
export async function purgeNeutralEvidence(db:D1Database,now:number,readPolicy:()=>{maxAgeMs:number;terminalBindingHoldMs:number;authorityReceiptSha256:string}|null,approved=false){
 if(approved!==true||!validTime(now))return "DISABLED";
 const p=readPolicy();
 if(!p||!validTime(p.maxAgeMs)||p.maxAgeMs===0||p.maxAgeMs>OAI_CLICK_TTL_MS||p.terminalBindingHoldMs!==OAI_CLICK_TTL_MS||!validEvidenceHash(p.authorityReceiptSha256)||now<p.maxAgeMs)return "REJECTED";
 const cutoff=now-p.maxAgeMs;
 const scope=`SELECT b.inquiry_uuid FROM oai_neutral_bindings b JOIN oai_measurement_consent g USING(inquiry_uuid) WHERE b.issued_at_ms<=?`;
 // Idempotent closed consent is retained, not the underlying LINE hashes.
 // Keep dispatch attempts separately: an active mock lease must still record
 // its uncertainty/cancellation after privacy closure. Terminal ledger retention
 // requires separate policy, never inferred from LINE evidence retention.
 await db.batch([
 db.prepare(`UPDATE oai_measurement_consent SET binding_closed_at_ms=? WHERE binding_closed_at_ms IS NULL AND inquiry_uuid IN(${scope})`).bind(now,cutoff),
 db.prepare(`UPDATE oai_neutral_bindings SET oppref=NULL WHERE inquiry_uuid IN(${scope})`).bind(cutoff),
 ...["oai_qualification_receipts","oai_line_unsend","oai_line_replay","oai_line_claims"].map(table=>db.prepare(`DELETE FROM ${table} WHERE inquiry_uuid IN(${scope})`).bind(cutoff)),
 db.prepare("DELETE FROM oai_neutral_bindings WHERE issued_at_ms<=? AND oppref IS NULL").bind(now-p.terminalBindingHoldMs),
 ]);
 return "PURGED";
}
