import { EXPECTED_LINE_DESTINATION, MAX_LINE_WEBHOOK_BODY_BYTES, parseLineWebhookPayload, verifyLineSignature } from "./line-webhook.ts";
import { extractLeadTokens } from "./lead-token.ts";
import { qualifiedConfirmationFailures, type StructuredStageEvidence } from "./business-stage-ledger.ts";
import { OPENAI_ATTRIBUTION_ENABLED } from "./openai-inquiry.ts";
import { validInquiryId, validEvidenceHash, validTime, OAI_EVENT_TTL_MS, OAI_CLICK_TTL_MS, type CaptureBindingReceipt } from "./openai-inquiry-lifecycle.ts";
import type { TrustedSource } from "./openai-inquiry-staging.ts";

export async function evidenceHash(text: string): Promise<string> {
  const b=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text));
  return [...new Uint8Array(b)].map(x=>x.toString(16).padStart(2,"0")).join("");
}
const verifiedLineProofs=new WeakSet<object>();
type VerifiedLineProof = Readonly<{inquiryId:string; lineEventSha256:string; eventTimeMs:number; bindingReceiptSha256:string; lineTokenSha256:string; grantReceiptSha256:string; capturedAt:number; expiresAt:number}>;
/** Uses existing raw-byte LINE HMAC verification, not caller-supplied verifiedLine flag.
 * This module has no live route, key retrieval or persistence; the binding must be from
 * independently authenticated server issuance (future authorized adapter), not a public body.
 */
export async function verifyOaiLineProof(
  readInternal: () => {rawBody:Uint8Array; signature:string|null; secret:string; binding:CaptureBindingReceipt; targetWebhookEventId:string} | null,
  now:number, approved=OPENAI_ATTRIBUTION_ENABLED
): Promise<VerifiedLineProof|null> {
  if (!approved || !validTime(now)) return null;
  const x=readInternal(); if (!x) return null;
  const {rawBody,signature,secret,binding,targetWebhookEventId}=x;
  if (!(rawBody instanceof Uint8Array) || rawBody.byteLength>MAX_LINE_WEBHOOK_BODY_BYTES) return null;
  const immutableBytes=rawBody.slice();
  if (!validInquiryId(binding.inquiryId) || !validEvidenceHash(binding.grantReceiptSha256) || !validEvidenceHash(binding.bindingReceiptSha256) ||
      !validEvidenceHash(binding.serverIssuedLineTokenSha256) || !validTime(binding.capturedAt) ||
      !validTime(binding.expiresAt) || binding.expiresAt!==binding.capturedAt+OAI_CLICK_TTL_MS || binding.expiresAt<=now ||
      !targetWebhookEventId || !(await verifyLineSignature(immutableBytes,signature,secret))) return null;
  const parsed=parseLineWebhookPayload(immutableBytes);
  if (!parsed.ok) return null;
  const matching=parsed.value.events.filter(e=>e.webhookEventId===targetWebhookEventId);
  if (matching.length!==1) return null;
  const event=matching[0]; const timestamp=Date.parse(event.lineEventTimestamp);
  if (event.destination!==EXPECTED_LINE_DESTINATION || event.sourceType!=="user" || !event.sourceUserId ||
      event.eventType!=="message" || event.messageType!=="text" || !event.messageId || !event.messageText ||
      !validTime(timestamp) || timestamp>now || now-timestamp>OAI_EVENT_TTL_MS ||
      timestamp<binding.capturedAt || timestamp>=binding.expiresAt) return null;
  const tokens=extractLeadTokens(event.messageText);
  if (tokens.length!==1 || await evidenceHash(tokens[0])!==binding.serverIssuedLineTokenSha256) return null;
  // Output only hashed token and opaque event id/hash; never retain raw message or user identifier.
  const proof=Object.freeze({inquiryId:binding.inquiryId,
    lineEventSha256:await evidenceHash("LINE_WEBHOOK_EVENT:"+event.webhookEventId),
    eventTimeMs:timestamp,bindingReceiptSha256:binding.bindingReceiptSha256,lineTokenSha256:binding.serverIssuedLineTokenSha256,grantReceiptSha256:binding.grantReceiptSha256,capturedAt:binding.capturedAt,expiresAt:binding.expiresAt});
  verifiedLineProofs.add(proof);
  return proof;
}
export interface AuthenticatedQualificationReceipt {
  inquiryId:string;
  lineEventSha256:string;
  receiptSha256:string;
  qualifiedAt:number;
  // Rule automation requires separate owner approval. Reuse current documented human stage predicates.
  stage:"QUALIFIED_CONFIRMED";
  authority:"HUMAN_CONFIRMED";
  evidence:StructuredStageEvidence;
}
/** Trusted adapter boundary: signed LINE alone is not a qualified inquiry; owner-approved
 * authenticated reviewer and exact event linkage are additionally required. No public endpoint.
 */
export function buildQualifiedOaiSource(
  line:VerifiedLineProof|null, binding:CaptureBindingReceipt, review:AuthenticatedQualificationReceipt|null,
  now:number, approved=OPENAI_ATTRIBUTION_ENABLED
): TrustedSource|null {
  if (!approved || !validTime(now) || !line || !verifiedLineProofs.has(line) || !review) return null;
  if (!validInquiryId(binding.inquiryId) || !validEvidenceHash(binding.grantReceiptSha256) ||
      !validEvidenceHash(binding.bindingReceiptSha256) || !validEvidenceHash(binding.serverIssuedLineTokenSha256) ||
      line.inquiryId!==binding.inquiryId || line.bindingReceiptSha256!==binding.bindingReceiptSha256 ||
      line.grantReceiptSha256!==binding.grantReceiptSha256 || line.capturedAt!==binding.capturedAt ||
      line.expiresAt!==binding.expiresAt || line.expiresAt<=now ||
      line.lineTokenSha256!==binding.serverIssuedLineTokenSha256 || !validEvidenceHash(line.lineEventSha256) ||
      review.inquiryId!==line.inquiryId || review.lineEventSha256!==line.lineEventSha256 ||
      !validEvidenceHash(review.receiptSha256) || review.stage!=="QUALIFIED_CONFIRMED" ||
      review.authority!=="HUMAN_CONFIRMED" || !validTime(review.qualifiedAt) ||
      review.qualifiedAt<line.eventTimeMs || review.qualifiedAt>now ||
      !validTime(line.eventTimeMs) || line.eventTimeMs>now || now-line.eventTimeMs>OAI_EVENT_TTL_MS ||
      !review.evidence || !Array.isArray(review.evidence.sourceIds) ||
      ["realContact","serviceRelevant","commercialIntent","qualificationProof","dedupePass","sourceVerifiedContact"].some(key=>
        review.evidence[key as keyof StructuredStageEvidence]!==true) ||
      qualifiedConfirmationFailures(review.evidence).length!==0 ||
      !review.evidence.sourceIds.includes("LINE:"+line.lineEventSha256) ||
      review.evidence.sourceIds.some(id=>!(/^[A-Za-z][A-Za-z0-9_-]{1,31}:[A-Za-z0-9_.:-]{1,160}$/).test(id))) return null;
  return {
    inquiry:{inquiryId:binding.inquiryId,verifiedLine:true,qualified:true,consentCurrent:true,timestampMs:line.eventTimeMs},
    click:{inquiryId:binding.inquiryId,oppref:binding.oppref,capturedAt:binding.capturedAt,expiresAt:binding.expiresAt},
    receipt:review.receiptSha256,grantReceiptSha256:binding.grantReceiptSha256,
    bindingReceiptSha256:binding.bindingReceiptSha256,lineTokenSha256:binding.serverIssuedLineTokenSha256,lineEventSha256:line.lineEventSha256
  };
}

// Private server-to-server continuity only. A dedicated key (not the LINE channel or
// ads credential) must be supplied by a future authenticated authority adapter.
const DOMAIN="xusen:oai:verified-line-attestation:v1:";
const hex=(b:Uint8Array)=>Array.from(b,x=>x.toString(16).padStart(2,"0")).join("");
const unhex=(s:string)=>Uint8Array.from(s.match(/../g)??[],x=>parseInt(x,16));
async function attestationKey(readKey:()=>Uint8Array|null,usage:"sign"|"verify"){
  const key=readKey();
  if (!(key instanceof Uint8Array) || key.length!==32) return null;
  return crypto.subtle.importKey("raw",key.slice(),{name:"HMAC",hash:"SHA-256"},false,[usage]);
}
const claims=(p:VerifiedLineProof)=>({inquiryId:p.inquiryId,lineEventSha256:p.lineEventSha256,
  eventTimeMs:p.eventTimeMs,bindingReceiptSha256:p.bindingReceiptSha256,lineTokenSha256:p.lineTokenSha256,
  grantReceiptSha256:p.grantReceiptSha256,capturedAt:p.capturedAt,expiresAt:p.expiresAt});
const proofCurrent=(p:VerifiedLineProof,now:number)=>validInquiryId(p.inquiryId)&&
  [p.lineEventSha256,p.bindingReceiptSha256,p.lineTokenSha256,p.grantReceiptSha256].every(validEvidenceHash)&&
  [p.eventTimeMs,p.capturedAt,p.expiresAt].every(validTime)&&p.capturedAt<=p.eventTimeMs&&
  p.eventTimeMs<=now&&now-p.eventTimeMs<=OAI_EVENT_TTL_MS&&
  p.expiresAt===p.capturedAt+OAI_CLICK_TTL_MS&&now<p.expiresAt;

/** Mint only after existing raw LINE signature and exact token checks have succeeded.
 * Never sign arbitrary caller JSON. No public handler or persistence is registered.
 */
export async function issueOaiLineAttestation(
  proof:VerifiedLineProof|null,readKey:()=>Uint8Array|null,now:number,approved=OPENAI_ATTRIBUTION_ENABLED
):Promise<string|null>{
  if (approved!==true || !validTime(now) || !proof || !verifiedLineProofs.has(proof) || !proofCurrent(proof,now)) return null;
  try {
    const key=await attestationKey(readKey,"sign"); if(!key)return null;
    const payload=hex(new TextEncoder().encode(JSON.stringify(claims(proof))));
    const mac=await crypto.subtle.sign("HMAC",key,new TextEncoder().encode(DOMAIN+payload));
    return payload+"."+hex(new Uint8Array(mac));
  } catch {return null;}
}

/** Later worker verifies the narrow domain and exact canonical claims before branding
 * a new immutable proof. Trusted binding must be reread by the independent adapter;
 * signing does not replace the existing atomic consent/binding checks at staging.
 */
export async function verifyOaiLineAttestation(
  readInternal:()=>{attestation:string;binding:CaptureBindingReceipt}|null,
  readKey:()=>Uint8Array|null,now:number,approved=OPENAI_ATTRIBUTION_ENABLED
):Promise<VerifiedLineProof|null>{
  if(approved!==true || !validTime(now))return null;
  try {
    const input=readInternal(); if(!input)return null;
    const {attestation,binding}=input;
    if(typeof attestation!=="string"||attestation.length>4096||! /^(?:[0-9a-f]{2})+\.[0-9a-f]{64}$/.test(attestation))return null;
    const [payload,mac]=attestation.split(".");
    const key=await attestationKey(readKey,"verify"); if(!key)return null;
    if(!(await crypto.subtle.verify("HMAC",key,unhex(mac),new TextEncoder().encode(DOMAIN+payload))))return null;
    const decoded=new TextDecoder("utf-8",{fatal:true}).decode(unhex(payload));
    const p=JSON.parse(decoded) as VerifiedLineProof;
    if(!p||!proofCurrent(p,now)||JSON.stringify(claims(p))!==decoded||
      p.inquiryId!==binding.inquiryId||p.grantReceiptSha256!==binding.grantReceiptSha256||
      p.bindingReceiptSha256!==binding.bindingReceiptSha256||p.lineTokenSha256!==binding.serverIssuedLineTokenSha256||
      p.capturedAt!==binding.capturedAt||p.expiresAt!==binding.expiresAt)return null;
    const proof=Object.freeze(claims(p));verifiedLineProofs.add(proof);return proof;
  } catch {return null;}
}
