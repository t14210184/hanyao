import type { D1Database } from "@cloudflare/workers-types";
import { OAI_EVENT_TTL_MS, validEvidenceHash, validInquiryId, validTime } from "./openai-inquiry-lifecycle.ts";

/**
 * Deliberately separate from the production/legacy Google pipeline and 0019 HOLD.
 * There is no production caller, scheduler, fetch, credential, URL or live transport.
 * 'approved' means explicit offline synthetic execution, never operator consent.
 */
export const OAI_NEUTRAL_VALIDATE_ENABLED = false;
export const OAI_NEUTRAL_SEND_ENABLED = false;
export const OAI_MOCK_DISPATCH_ENABLED = false;
export const OAI_MOCK_CLEANUP_ENABLED = false;
const LEASE_MS = 30_000;
type Clock = () => number;
type Lease = Readonly<{ inquiryId: string; version: number; leaseToken: string }>;
type Claim = Readonly<{ inquiryId: string; expectedVersion: number; leaseToken: string; retryApproved: boolean }>;
type ClaimResult = "DISABLED" | "INELIGIBLE" | "UNAVAILABLE" | "LEASED";
type DispatchResult = "DISABLED" | "INELIGIBLE" | "UNAVAILABLE" | "LEASE_EXPIRED" |
  "CANCELLED_BEFORE_COMMIT" | "CANCELLED_BEFORE_TRANSPORT" | "MOCK_HTTP_OK_UNCONFIRMED" |
  "MOCK_RETRYABLE" | "MOCK_PROVIDER_REJECTED" | "OUTCOME_UNKNOWN" | "CANCELLED_OUTCOME_UNKNOWN";
type OfflineFixture = Readonly<{
  mode: "OFFLINE_VALIDATE_ONLY_FIXTURE";
  body: Readonly<{validate_only: true; events: ReadonlyArray<Readonly<{
    id: string; type: "lead_created"; timestamp_ms: number; action_source: "other";
    oppref: string; data: Readonly<{type: "customer_action"}>;
  }>>}>;
}>;
type MockTransport = (fixture: OfflineFixture) => Promise<Readonly<{status: number}>>;
type Eligibility = { inquiry_uuid:string; event_at_ms:number; oppref:string; expires_at_ms:number; lease_until_ms:number; qualified_at_ms:number };
const validVersion = (n:unknown):n is number => typeof n==="number" && Number.isSafeInteger(n) && n>=0 && n<1_000_000;
const validLease = (x:Lease | null):x is Lease => !!x && validInquiryId(x.inquiryId) &&
  validVersion(x.version) && x.version>0 && validEvidenceHash(x.leaseToken);
function currentTime(clock:Clock):number|null {
  try { const t=clock(); return validTime(t)?t:null; } catch { return null; }
}
const validRef = (v:unknown):v is string => typeof v==="string" && v.trim().length>0 &&
  v.length<=2048 && !/[\u0000-\u001f\u007f]/.test(v);

/**
 * One exact eligible inquiry selection shared by claim, commit, readback and completion.
 * Same grant, server-issued HY, claim event, subject HMAC & kid, independently
 * authenticated qualification; no fallback to Google or arbitrary self-reported status.
 * The first-party clock policy has NO production authorization.
 */
const eligible = `FROM oai_measurement_consent c
 JOIN oai_neutral_bindings b ON b.inquiry_uuid=c.inquiry_uuid
 JOIN oai_line_claims l ON l.inquiry_uuid=b.inquiry_uuid
 JOIN oai_qualification_receipts q ON q.inquiry_uuid=l.inquiry_uuid
 WHERE c.inquiry_uuid=? AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL
 AND b.grant_receipt_sha256=c.grant_receipt_sha256
 AND b.capture_kind='FIRST_PARTY_OBSERVED' AND b.purpose_scope='OAI_NEUTRAL_MEASUREMENT'
 AND b.oppref IS NOT NULL AND length(trim(b.oppref))>0
 AND c.granted_at_ms<=b.captured_at_ms AND b.expires_at_ms=b.captured_at_ms+2592000000
 AND b.expires_at_ms>? AND b.issued_at_ms<=l.event_at_ms
 AND l.event_at_ms<=? AND l.event_at_ms>=?
 AND l.state='HELD'
 AND NOT EXISTS (SELECT 1 FROM oai_line_unsend u WHERE u.message_sha256=l.message_sha256)
 AND q.hy_token_sha256=b.hy_token_sha256 AND q.grant_receipt_sha256=b.grant_receipt_sha256
 AND q.webhook_event_sha256=l.webhook_event_sha256 AND q.message_sha256=l.message_sha256
 AND q.claimant_hmac=l.claimant_hmac AND q.kid=l.kid
 AND q.source_lifecycle_verified=1 AND q.issuer_kid=l.issuer_kid AND q.attestation_sha256=l.attestation_sha256
 AND EXISTS(SELECT 1 FROM oai_line_replay r WHERE r.webhook_event_sha256=l.webhook_event_sha256
   AND r.message_sha256=l.message_sha256 AND r.inquiry_uuid=l.inquiry_uuid AND r.event_kind='message' AND r.issuer_kid=l.issuer_kid AND r.attestation_sha256=l.attestation_sha256)
 AND q.qualified_at_ms>=l.event_at_ms AND q.qualified_at_ms<=?`;
const args=(id:string, now:number) => [id,now,now,Math.max(0,now-OAI_EVENT_TTL_MS),now] as const;
const exactEligible=(id:string, now:number) => ["SELECT c.inquiry_uuid,l.event_at_ms,b.oppref,b.expires_at_ms,q.qualified_at_ms,(SELECT MAX(a.lease_until_ms) FROM oai_mock_dispatch_attempts a WHERE a.inquiry_uuid=c.inquiry_uuid AND a.state='MOCK_IN_FLIGHT') AS lease_until_ms "+eligible,args(id,now)] as const;

/** Atomic compare-and-insert; retries require explicit approval and exact prior version. */
export async function claimMockDispatch(
  db:D1Database, readClaim:()=>Claim|null, clock:Clock, approved=OAI_MOCK_DISPATCH_ENABLED
):Promise<ClaimResult> {
  if(!approved) return "DISABLED";
  const now=currentTime(clock); if(now===null || !validTime(now+LEASE_MS)) return "INELIGIBLE";
  const input=readClaim(); const r=input?{...input}:null;
  if(!r || !validInquiryId(r.inquiryId) || !validVersion(r.expectedVersion) ||
     !validVersion(r.expectedVersion+1) || !validEvidenceHash(r.leaseToken)) return "INELIGIBLE";
  const v=r.expectedVersion+1;
  const result=await db.prepare(`INSERT INTO oai_mock_dispatch_attempts
      (inquiry_uuid,version,event_id,lease_token,claimed_at_ms,lease_until_ms,state)
      SELECT c.inquiry_uuid,?,c.inquiry_uuid,?,?,?,'LEASED' ${eligible}
      AND COALESCE((SELECT MAX(a.version) FROM oai_mock_dispatch_attempts a
        WHERE a.inquiry_uuid=c.inquiry_uuid),0)=?
      AND (?=0 OR (?=1 AND EXISTS(SELECT 1 FROM oai_mock_dispatch_attempts a
        WHERE a.inquiry_uuid=c.inquiry_uuid AND a.version=?
        AND a.state IN ('LEASE_EXPIRED','MOCK_RETRYABLE','OUTCOME_UNKNOWN'))))
      ON CONFLICT DO NOTHING`)
    .bind(v,r.leaseToken,now,now+LEASE_MS,...args(r.inquiryId,now),r.expectedVersion,r.expectedVersion,r.retryApproved===true?1:0,r.expectedVersion).run();
  return result.meta.changes===1 ? "LEASED" : "UNAVAILABLE";
}

async function finish(
  db:D1Database, lease:Lease, now:number,
  candidate:"MOCK_HTTP_OK_UNCONFIRMED"|"MOCK_RETRYABLE"|"MOCK_PROVIDER_REJECTED"|"OUTCOME_UNKNOWN",
  status:number|null,
):Promise<DispatchResult> {
  // Withdrawals after commit/while transport runs cannot be represented as "unsent".
  // No later attempt may overwrite a previous version, and no late callback may own a new lease.
  const result=await db.prepare(`UPDATE oai_mock_dispatch_attempts
    SET state=CASE WHEN EXISTS(SELECT 1 ${eligible}) THEN ? ELSE 'CANCELLED_OUTCOME_UNKNOWN' END,
        completed_at_ms=?,mock_http_status=?
    WHERE inquiry_uuid=? AND version=? AND lease_token=? AND state='MOCK_IN_FLIGHT'
      AND committed_at_ms<=? AND version=(SELECT MAX(a.version) FROM oai_mock_dispatch_attempts a WHERE a.inquiry_uuid=?)`)
   .bind(...args(lease.inquiryId,now),candidate,now,status,lease.inquiryId,lease.version,lease.leaseToken,now,lease.inquiryId).run();
  if(result.meta.changes!==1) return "UNAVAILABLE";
  const row=await db.prepare("SELECT state FROM oai_mock_dispatch_attempts WHERE inquiry_uuid=? AND version=? AND lease_token=?")
    .bind(lease.inquiryId,lease.version,lease.leaseToken).first<{state:DispatchResult}>();
  return row?.state??"UNAVAILABLE";
}

/** Local synthetic operation only. Externally visible result is never "SENT" or "ACCEPTED". */
export async function dispatchMockLease(
  db:D1Database, readLease:()=>Lease|null, clock:Clock, transport:MockTransport,
  approved=OAI_MOCK_DISPATCH_ENABLED
):Promise<DispatchResult>{
  if(!approved) return "DISABLED";
  const input=readLease(); const lease=input?{...input}:null;
  if(!validLease(lease)) return "INELIGIBLE";
  const now=currentTime(clock); if(now===null) return "INELIGIBLE";
  // This is the explicit database commitment boundary, not an atomic external HTTP operation.
  const commit=await db.prepare(`UPDATE oai_mock_dispatch_attempts
    SET state='MOCK_IN_FLIGHT',committed_at_ms=?
    WHERE inquiry_uuid=? AND version=? AND lease_token=? AND state='LEASED'
      AND claimed_at_ms<=? AND lease_until_ms>?
      AND version=(SELECT MAX(a.version) FROM oai_mock_dispatch_attempts a WHERE a.inquiry_uuid=?)
      AND EXISTS(SELECT 1 ${eligible})`)
    .bind(now,lease.inquiryId,lease.version,lease.leaseToken,now,now,lease.inquiryId,...args(lease.inquiryId,now)).run();
  if(commit.meta.changes!==1){
    const ended=await db.prepare(`UPDATE oai_mock_dispatch_attempts
      SET state=CASE WHEN lease_until_ms<=? THEN 'LEASE_EXPIRED' ELSE 'CANCELLED_BEFORE_COMMIT' END,completed_at_ms=?
      WHERE inquiry_uuid=? AND version=? AND lease_token=? AND state='LEASED' AND claimed_at_ms<=?
      AND (lease_until_ms<=? OR NOT EXISTS(SELECT 1 ${eligible}))`)
      .bind(now,now,lease.inquiryId,lease.version,lease.leaseToken,now,now,...args(lease.inquiryId,now)).run();
    if(ended.meta.changes!==1) return "UNAVAILABLE";
    const row=await db.prepare("SELECT state FROM oai_mock_dispatch_attempts WHERE inquiry_uuid=? AND version=?")
      .bind(lease.inquiryId,lease.version).first<{state:DispatchResult}>();
    return row?.state??"UNAVAILABLE";
  }

  // No user credentials or network destination. Fresh re-read immediately preceding mock call.
  const gateTime=currentTime(clock);
  const [sql,sqlArgs]=exactEligible(lease.inquiryId,gateTime??now);
  const row=gateTime===null || gateTime<now ? null :
    await db.prepare(sql+" AND EXISTS(SELECT 1 FROM oai_mock_dispatch_attempts a WHERE a.inquiry_uuid=c.inquiry_uuid AND a.version=? AND a.lease_token=? AND a.state='MOCK_IN_FLIGHT' AND a.lease_until_ms>?)")
      .bind(...sqlArgs,lease.version,lease.leaseToken,gateTime).first<Eligibility>();
  const transportTime=currentTime(clock);
  if(!row || row.inquiry_uuid!==lease.inquiryId || !validTime(row.event_at_ms) || !validRef(row.oppref) ||
     !validTime(row.expires_at_ms) || !validTime(row.lease_until_ms) || !validTime(row.qualified_at_ms) ||
     transportTime===null || gateTime===null || transportTime<gateTime ||
     transportTime>=row.expires_at_ms || transportTime>=row.lease_until_ms ||
     row.event_at_ms>transportTime || row.event_at_ms<Math.max(0,transportTime-OAI_EVENT_TTL_MS) ||
     row.qualified_at_ms>transportTime){
    const n=transportTime!==null&&transportTime>=now?transportTime:gateTime!==null&&gateTime>=now?gateTime:now;
    const result=await db.prepare(`UPDATE oai_mock_dispatch_attempts SET state='CANCELLED_BEFORE_TRANSPORT',completed_at_ms=?
      WHERE inquiry_uuid=? AND version=? AND lease_token=? AND state='MOCK_IN_FLIGHT'`)
      .bind(n,lease.inquiryId,lease.version,lease.leaseToken).run();
    return result.meta.changes===1?"CANCELLED_BEFORE_TRANSPORT":"UNAVAILABLE";
  }
  // No awaited operation between validated eligibility read and initiating the mock.
  // A simultaneous revocation after the last check may race with in-flight transport.
  let candidate:"MOCK_HTTP_OK_UNCONFIRMED"|"MOCK_RETRYABLE"|"MOCK_PROVIDER_REJECTED"|"OUTCOME_UNKNOWN"="OUTCOME_UNKNOWN";
  let status:number|null=null;
  try {
    const r=await transport({mode:"OFFLINE_VALIDATE_ONLY_FIXTURE",body:{validate_only:true,events:[{
      id:row.inquiry_uuid,type:"lead_created",timestamp_ms:row.event_at_ms,action_source:"other",oppref:row.oppref,data:{type:"customer_action"}
    }]}});
    if(r && Number.isInteger(r.status) && r.status>=100 && r.status<=599){
      status=r.status;
      candidate=status>=200&&status<300?"MOCK_HTTP_OK_UNCONFIRMED":status===429||status>=500?"MOCK_RETRYABLE":"MOCK_PROVIDER_REJECTED";
    }
  }catch{/* uncertain outcome; same immutable event UUID on separately approved retry */}
  const end=currentTime(clock);
  if(end===null || end<(transportTime??now)) return "OUTCOME_UNKNOWN"; // no invented clock; lease expiry handles recovery
  return finish(db,lease,end,candidate,status);
}

/** Independent mock cleanup, even when capture/send remain OFF. Never retries. */
export async function expireMockDispatchLeases(db:D1Database,clock:Clock,approved=OAI_MOCK_CLEANUP_ENABLED):Promise<number>{
  if(!approved) return 0;
  const now=currentTime(clock); if(now===null) return 0;
  const r=await db.prepare(`UPDATE oai_mock_dispatch_attempts
    SET state=CASE WHEN state='LEASED' THEN 'LEASE_EXPIRED' ELSE 'OUTCOME_UNKNOWN' END,completed_at_ms=?
    WHERE state IN ('LEASED','MOCK_IN_FLIGHT') AND lease_until_ms<=?`).bind(now,now).run();
  return r.meta.changes;
}
