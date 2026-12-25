import type { D1Database } from "@cloudflare/workers-types";
import { OPENAI_ATTRIBUTION_ENABLED } from "./openai-inquiry.ts";

export const OPENAI_PRIVACY_CLEANUP_ENABLED = false;
export const OAI_CLICK_TTL_MS = 30 * 86_400_000;
export const OAI_EVENT_TTL_MS = 7 * 86_400_000;
export const validInquiryId = (s: unknown): s is string =>
  typeof s === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(s);
export const validEvidenceHash = (s: unknown): s is string =>
  typeof s === "string" && /^[0-9a-f]{64}$/.test(s);
export const validTime = (n: unknown): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
const validNotice = (s: unknown): s is string =>
  typeof s === "string" && /^[A-Za-z0-9._:-]{1,80}$/.test(s);
const validRef = (s: unknown): s is string =>
  typeof s === "string" && s.length <= 2048 && s.trim().length > 0 && !/[\u0000-\u001f\u007f]/.test(s);

/**
 * An internal authenticated adapter must establish these receipts. The shape alone
 * is not authorization. Never construct receipts directly from a public JSON body,
 * a checkbox alone, caller-provided principal, a guessed HY code or timestamp.
 * No live enrollment/withdrawal endpoint is registered in this work order.
 */
export type ConsentReceipt = Readonly<{
  inquiryId: string; receiptSha256: string; noticeVersion: string; grantedAt: number;
}>;
export type CaptureBindingReceipt = Readonly<{
  inquiryId: string; grantReceiptSha256: string; bindingReceiptSha256: string;
  serverIssuedLineTokenSha256: string; oppref: string; capturedAt: number; expiresAt: number;
}>;
export type WithdrawalReceipt = Readonly<{
  inquiryId: string; grantReceiptSha256: string; receiptSha256: string; revokedAt: number;
}>;
type Result = "DISABLED" | "REJECTED" | "CONFLICT" | "GRANTED" | "BOUND" | "WITHDRAWN" | "PURGED";
export async function recordOaiConsent(
  db: D1Database, readVerifiedGrant: () => ConsentReceipt | null, now: number,
  approved = OPENAI_ATTRIBUTION_ENABLED
): Promise<Result> {
  if (!approved || !validTime(now)) return "DISABLED";
  const input=readVerifiedGrant(); const r=input?{...input}:null;
  if (!r || !validInquiryId(r.inquiryId) || !validEvidenceHash(r.receiptSha256) ||
      !validNotice(r.noticeVersion) || !validTime(r.grantedAt) || r.grantedAt > now) return "REJECTED";
  await db.prepare(`INSERT INTO oai_measurement_consent
    (inquiry_uuid,granted_at_ms,grant_receipt_sha256,notice_version)
    VALUES(?,?,?,?) ON CONFLICT DO NOTHING`)
    .bind(r.inquiryId,r.grantedAt,r.receiptSha256,r.noticeVersion).run();
  const row=await db.prepare(`SELECT inquiry_uuid FROM oai_measurement_consent
    WHERE inquiry_uuid=? AND grant_receipt_sha256=? AND notice_version=?
      AND granted_at_ms=? AND revoked_at_ms IS NULL`)
    .bind(r.inquiryId,r.receiptSha256,r.noticeVersion,r.grantedAt).first<{inquiry_uuid:string}>();
  return row?.inquiry_uuid===r.inquiryId ? "GRANTED" : "CONFLICT";
}
export async function bindOaiCapture(
  db: D1Database, readVerifiedBinding: () => CaptureBindingReceipt | null, now: number,
  approved = OPENAI_ATTRIBUTION_ENABLED
): Promise<Result> {
  if (!approved || !validTime(now)) return "DISABLED";
  const input=readVerifiedBinding(); const r=input?{...input}:null;
  if (!r || !validInquiryId(r.inquiryId) || !validEvidenceHash(r.grantReceiptSha256) ||
      !validEvidenceHash(r.bindingReceiptSha256) || !validEvidenceHash(r.serverIssuedLineTokenSha256) ||
      !validRef(r.oppref) || !validTime(r.capturedAt) || !validTime(r.expiresAt) ||
      r.capturedAt>now || r.expiresAt!==r.capturedAt+OAI_CLICK_TTL_MS || r.expiresAt<=now) return "REJECTED";
  // Do not overwrite an existing UUID, binding, or server-issued LINE token.
  // Source consent and association are checked in the same statement as the insert.
  await db.prepare(`INSERT INTO oai_click_refs
      (inquiry_uuid,oppref,captured_at_ms,expires_at_ms,binding_receipt_sha256,line_token_sha256)
    SELECT c.inquiry_uuid,?,?,?,?,? FROM oai_measurement_consent c
    WHERE c.inquiry_uuid=? AND c.grant_receipt_sha256=? AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL
      AND c.granted_at_ms<=? ON CONFLICT DO NOTHING`)
    .bind(r.oppref,r.capturedAt,r.expiresAt,r.bindingReceiptSha256,r.serverIssuedLineTokenSha256,
      r.inquiryId,r.grantReceiptSha256,r.capturedAt).run();
  const row=await db.prepare(`SELECT c.inquiry_uuid FROM oai_measurement_consent c JOIN oai_click_refs b
    ON b.inquiry_uuid=c.inquiry_uuid WHERE c.inquiry_uuid=? AND c.grant_receipt_sha256=?
      AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL AND c.granted_at_ms<=? AND b.oppref=?
      AND b.captured_at_ms=? AND b.expires_at_ms=? AND b.binding_receipt_sha256=? AND b.line_token_sha256=?`)
    .bind(r.inquiryId,r.grantReceiptSha256,r.capturedAt,r.oppref,r.capturedAt,r.expiresAt,
      r.bindingReceiptSha256,r.serverIssuedLineTokenSha256).first<{inquiry_uuid:string}>();
  return row?.inquiry_uuid===r.inquiryId ? "BOUND" : "CONFLICT";
}
export async function withdrawOaiConsent(
  db: D1Database, readVerifiedWithdrawal: () => WithdrawalReceipt | null, now: number,
  cleanupApproved = OPENAI_PRIVACY_CLEANUP_ENABLED
): Promise<Result> {
  if (!cleanupApproved || !validTime(now)) return "DISABLED";
  const input=readVerifiedWithdrawal(); const r=input?{...input}:null;
  if (!r || !validInquiryId(r.inquiryId) || !validEvidenceHash(r.grantReceiptSha256) ||
      !validEvidenceHash(r.receiptSha256) || !validTime(r.revokedAt) || r.revokedAt>now) return "REJECTED";
  const match=`SELECT inquiry_uuid FROM oai_measurement_consent
    WHERE inquiry_uuid=? AND grant_receipt_sha256=? AND revoked_at_ms=? AND revoke_receipt_sha256=?`;
  const args=[r.inquiryId,r.grantReceiptSha256,r.revokedAt,r.receiptSha256] as const;
  // D1 batch is transactional: no gap between recording the tombstone and removing the hold/click.
  // Does not SELECT or log oppref. Retain the tombstone so an old grant cannot re-enroll the UUID.
  await db.batch([
    db.prepare(`UPDATE oai_measurement_consent SET revoked_at_ms=?,revoke_receipt_sha256=?
      WHERE inquiry_uuid=? AND grant_receipt_sha256=? AND revoked_at_ms IS NULL
        AND granted_at_ms<=? AND NOT EXISTS(SELECT 1 FROM oai_measurement_consent WHERE revoke_receipt_sha256=?)`)
      .bind(r.revokedAt,r.receiptSha256,r.inquiryId,r.grantReceiptSha256,r.revokedAt,r.receiptSha256),
    db.prepare(`DELETE FROM oai_inquiry_outbox WHERE state='HOLD' AND inquiry_uuid IN (${match})`).bind(...args),
    db.prepare(`DELETE FROM oai_click_refs WHERE inquiry_uuid IN (${match})`).bind(...args)
  ]);
  const row=await db.prepare(match).bind(...args).first<{inquiry_uuid:string}>();
  return row?.inquiry_uuid===r.inquiryId ? "WITHDRAWN" : "CONFLICT";
}
export async function purgeExpiredOaiCaptures(
  db: D1Database, now: number, cleanupApproved = OPENAI_PRIVACY_CLEANUP_ENABLED
): Promise<Result> {
  if (!cleanupApproved || !validTime(now)) return "DISABLED";
  // Only delete expired/revoked OpenAI data. Shorter outbox 7-day TTL follows CAPI event window.
  // Grant records are held separately pending owner-approved audit retention policy.
  const expired=`SELECT b.inquiry_uuid FROM oai_click_refs b JOIN oai_measurement_consent c
    ON c.inquiry_uuid=b.inquiry_uuid WHERE b.expires_at_ms<=? OR c.revoked_at_ms IS NOT NULL`;
  await db.batch([
    db.prepare(`UPDATE oai_measurement_consent SET binding_closed_at_ms=? WHERE binding_closed_at_ms IS NULL
       AND inquiry_uuid IN (${expired})`).bind(now,now),
    db.prepare(`DELETE FROM oai_inquiry_outbox WHERE state='HOLD' AND
      (event_time_ms<? OR inquiry_uuid IN (${expired}))`).bind(Math.max(0,now-OAI_EVENT_TTL_MS),now),
    db.prepare(`DELETE FROM oai_click_refs WHERE inquiry_uuid IN (${expired})`).bind(now)
  ]);
  return "PURGED";
}
