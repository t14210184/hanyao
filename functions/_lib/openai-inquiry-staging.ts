import { planOpenAIInquiry, OPENAI_ATTRIBUTION_ENABLED, type ValidatedInquiry, type VerifiedClick } from "./openai-inquiry.ts";
import { validEvidenceHash } from "./openai-inquiry-lifecycle.ts";

export interface TrustedSource {
  inquiry: ValidatedInquiry;
  click: VerifiedClick | null;
  /** From a stable independent first-party verification receipt, not a public input. */
  receipt: string;
  grantReceiptSha256: string;
  bindingReceiptSha256: string;
  lineTokenSha256: string;
  lineEventSha256: string;
}
interface StagingDatabase {
  prepare(sql: string): {
    bind(...values: (string | number)[]): {
      run(): Promise<{ meta?: { changes?: number } }>;
      first<T>(): Promise<T | null>;
    };
  };
}
type StageStatus = "DISABLED" | "UNKNOWN" | "INELIGIBLE" | "STAGED_HOLD" | "ALREADY_STAGED_HOLD" | "PROOF_CONFLICT";
/**
 * Internal hold-only staging; deliberately no HTTP handler, provider sender or user input.
 * Even when approval is passed in synthetic tests, storage mutation requires exact current
 * consent and click association. Production uses the disabled flag until a trusted source
 * and a separately authorized enrollment and release mechanism are connected.
 */
export async function stageOpenAIInquiry(
  db: StagingDatabase, readTrusted: () => TrustedSource, now: number,
  approved = OPENAI_ATTRIBUTION_ENABLED
): Promise<StageStatus> {
  if (approved !== true) return "DISABLED";
  const source = readTrusted();
  const plan = planOpenAIInquiry(approved, () => source, now);
  if (plan.status !== "READY") return plan.status;
  const click = source.click;
  if (!click || !validEvidenceHash(source.receipt) || !validEvidenceHash(source.grantReceiptSha256) ||
      !validEvidenceHash(source.bindingReceiptSha256) || !validEvidenceHash(source.lineTokenSha256) || !validEvidenceHash(source.lineEventSha256)) return "PROOF_CONFLICT";
  const event = plan.event;
  // Single statement: checks and write use the same DB snapshot. Existing HOLD row is not overwritten.
  const result = await db.prepare(`
    INSERT INTO oai_inquiry_outbox (inquiry_uuid, verified_source_receipt, line_event_sha256, event_time_ms)
    SELECT c.inquiry_uuid, ?, ?, ?
    FROM oai_measurement_consent AS c JOIN oai_click_refs AS r ON c.inquiry_uuid=r.inquiry_uuid
    WHERE c.inquiry_uuid=? AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL AND c.granted_at_ms<=?
      AND c.grant_receipt_sha256=? AND r.binding_receipt_sha256=? AND r.line_token_sha256=?
      AND r.oppref=? AND r.captured_at_ms=? AND r.expires_at_ms=? AND r.expires_at_ms>?
    ON CONFLICT DO NOTHING
  `).bind(source.receipt,source.lineEventSha256,event.timestamp_ms,event.id,click.capturedAt,source.grantReceiptSha256,source.bindingReceiptSha256,source.lineTokenSha256,click.oppref,click.capturedAt,click.expiresAt,now).run();
  if (result.meta?.changes === 1) return "STAGED_HOLD";
  // A replay must still have valid, unrevoked consent and the same exact click binding.
  const row = await db.prepare(`
    SELECT o.inquiry_uuid FROM oai_inquiry_outbox AS o
    JOIN oai_measurement_consent AS c ON o.inquiry_uuid=c.inquiry_uuid
    JOIN oai_click_refs AS r ON o.inquiry_uuid=r.inquiry_uuid
    WHERE o.inquiry_uuid=? AND o.verified_source_receipt=? AND o.line_event_sha256=? AND o.event_time_ms=?
      AND o.state='HOLD' AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL AND c.granted_at_ms<=?
      AND c.grant_receipt_sha256=? AND r.binding_receipt_sha256=? AND r.line_token_sha256=?
      AND r.oppref=? AND r.captured_at_ms=? AND r.expires_at_ms=? AND r.expires_at_ms>?
  `).bind(event.id,source.receipt,source.lineEventSha256,event.timestamp_ms,click.capturedAt,source.grantReceiptSha256,source.bindingReceiptSha256,source.lineTokenSha256,click.oppref,click.capturedAt,click.expiresAt,now).first<{ inquiry_uuid: string }>();
  return row?.inquiry_uuid === event.id ? "ALREADY_STAGED_HOLD" : "PROOF_CONFLICT";
}
