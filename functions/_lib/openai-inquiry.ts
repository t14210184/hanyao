/** OFF-by-default, no caller registration, no provider transport, no Google changes. */
export const OPENAI_ATTRIBUTION_ENABLED = false;
const WEEK = 7 * 86_400_000;
const CLICK_TTL = 30 * 86_400_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const safeTime = (n: number) => Number.isSafeInteger(n) && n >= 0;
export interface ValidatedInquiry {
  /** Internal, persistent UUID; do not accept from browser request. */
  inquiryId: string;
  /** Both proofs must be independently derived from authoritative records, not request flags. */
  verifiedLine: boolean;
  qualified: boolean;
  consentCurrent: boolean;
  timestampMs: number;
}
export interface VerifiedClick {
  /** Proven same inquiry + authorized browser association (not inferred from shared customer/timestamp). */
  inquiryId: string;
  oppref: string;
  capturedAt: number;
  expiresAt: number;
}
export type CandidateEvent = Readonly<{
  id: string; type: "lead_created"; timestamp_ms: number; action_source: "other";
  oppref: string; data: { type: "customer_action" };
}>;
type Result = { status: "DISABLED" | "UNKNOWN" | "INELIGIBLE" } | { status: "READY"; event: CandidateEvent };
/** Offline planner only; not a security boundary. A future trusted entry must establish the proofs. */
export function planOpenAIInquiry(
  approved = OPENAI_ATTRIBUTION_ENABLED,
  readProofs: () => { inquiry: ValidatedInquiry; click: VerifiedClick | null },
  now: number
): Result {
  if (approved !== true || !safeTime(now)) return { status: "DISABLED" };
  const { inquiry, click } = readProofs();
  if (!inquiry.verifiedLine || !inquiry.qualified || !inquiry.consentCurrent ||
      !UUID.test(inquiry.inquiryId) || !safeTime(inquiry.timestampMs) ||
      inquiry.timestampMs > now || now - inquiry.timestampMs > WEEK) return { status: "INELIGIBLE" };
  if (!click || click.inquiryId !== inquiry.inquiryId || typeof click.oppref !== "string" ||
      click.oppref.length > 2048 || !click.oppref.trim() || /[\u0000-\u001f\u007f]/.test(click.oppref) ||
      !safeTime(click.capturedAt) || !safeTime(click.expiresAt) ||
      click.expiresAt !== click.capturedAt + CLICK_TTL || click.capturedAt > inquiry.timestampMs ||
      inquiry.timestampMs >= click.expiresAt || now >= click.expiresAt) return { status: "UNKNOWN" };
  return { status: "READY", event: {
    id: inquiry.inquiryId, type: "lead_created", timestamp_ms: inquiry.timestampMs,
    action_source: "other", oppref: click.oppref, data: { type: "customer_action" }
  } };
}
