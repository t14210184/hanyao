/** Dormant server-only orchestration; not imported by either public handler.
 * Authority and approval are internal fixture/verified server dependencies,
 * never arguments assembled from an HTTP body. No real authority configured.
 */
import type { D1Database } from "@cloudflare/workers-types";
import { issueLeadToken, validateLeadTokenRequest, extractLeadTokens, type LeadTokenRow, type LeadTokenRequest } from "./lead-token.ts";
import { bindNeutralInquiry } from "./openai-neutral-inquiry.ts";
import { OPENAI_ATTRIBUTION_ENABLED } from "./openai-inquiry.ts";
import { validTime, OAI_CLICK_TTL_MS } from "./openai-inquiry-lifecycle.ts";

type IssuedIdentity = Readonly<{
  request_id: string; hy_token_sha256: string; issued_at: string; channel: "line";
}>;
type ObservationReceipt = Readonly<IssuedIdentity & {
  inquiry_uuid: string; grant_receipt_sha256: string; authority_receipt_sha256: string;
  capture_kind: "FIRST_PARTY_OBSERVED"; purpose_scope: "OAI_NEUTRAL_MEASUREMENT"; oppref: string; captured_at_ms: number;
}>;
type VerifiedObservation = (identity: IssuedIdentity) => Promise<ObservationReceipt | null>;
type MeasurementState = "DISABLED" | "REJECTED" | "CONFLICT" | "BOUND" | "HOLD";
type PreparedResult = Readonly<{
  publicBody: Readonly<{ status: "prepared"; lead_token: string }>;
  internalState: MeasurementState;
}>;
const exact = (row: LeadTokenRow | null, issued: LeadTokenRow, request: LeadTokenRequest) =>
  !!row && row.lead_token === issued.lead_token && row.request_id === issued.request_id &&
  row.request_id === request.request_id && row.session_id === issued.session_id &&
  row.session_id === request.session_id && row.channel === "line" && issued.channel === "line" &&
  row.status === "issued" && issued.status === "issued" && row.server_created_at === issued.server_created_at;
async function current(db: D1Database, issued: LeadTokenRow, request: LeadTokenRequest) {
  return exact(await db.prepare("SELECT lead_token,request_id,session_id,channel,status,server_created_at FROM lead_tokens WHERE lead_token=? AND request_id=?")
    .bind(issued.lead_token, request.request_id).first<LeadTokenRow>(), issued, request);
}

export async function issueNeutralLine(
  db: D1Database, request: LeadTokenRequest, readVerifiedObservation?: VerifiedObservation,
  approved = OPENAI_ATTRIBUTION_ENABLED,
): Promise<PreparedResult> {
  // Caller must already satisfy the original public handler's origin, payload, abuse
  // and Google integrity controls. Preserve the issueLeadToken error contract.
  const validated = validateLeadTokenRequest(request);
  if (!validated.ok || validated.value.channel !== "line") throw Error("INVALID_INTERNAL_LINE_REQUEST");
  const input = validated.value;
  const issued = await issueLeadToken(db, input);
  const publicBody = Object.freeze({status: "prepared" as const, lead_token: issued.lead_token});
  const done = (internalState: MeasurementState) => ({publicBody, internalState});
  if (approved !== true) return done("DISABLED"); // no optional authority or OAI table access
  try {
    if (!readVerifiedObservation || !await current(db, issued, input)) return done("HOLD");
    const token = extractLeadTokens(issued.lead_token);
    const issuedMs = Date.parse(issued.server_created_at);
    if (token.length !== 1 || token[0] !== issued.lead_token || !validTime(issuedMs) ||
        new Date(issuedMs).toISOString() !== issued.server_created_at || issuedMs > Date.now()) return done("REJECTED");
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(issued.lead_token));
    const identity = Object.freeze({
      request_id: input.request_id,
      hy_token_sha256: Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,"0")).join(""),
      issued_at: issued.server_created_at,
      channel: "line" as const,
    });
    const result = await readVerifiedObservation(identity);
    const obs = result ? {...result} : null;
    if (!obs || obs.request_id !== identity.request_id || obs.hy_token_sha256 !== identity.hy_token_sha256 ||
        obs.issued_at !== identity.issued_at || obs.channel !== identity.channel ||
        obs.capture_kind !== "FIRST_PARTY_OBSERVED" || obs.purpose_scope !== "OAI_NEUTRAL_MEASUREMENT" || !validTime(obs.captured_at_ms) ||
        obs.captured_at_ms > issuedMs || !await current(db, issued, input)) return done("REJECTED");
    // The verified adapter supplies the original observation timestamp, never a
    // browser-supplied clock or assumed provider timestamp; retries cannot renew TTL.
    return done(await bindNeutralInquiry(db, async () => ({
      inquiry_uuid: obs.inquiry_uuid, hy_token_sha256: identity.hy_token_sha256,
      grant_receipt_sha256: obs.grant_receipt_sha256, authority_receipt_sha256: obs.authority_receipt_sha256,
      capture_kind: obs.capture_kind, purpose_scope: obs.purpose_scope, oppref: obs.oppref, captured_at_ms: obs.captured_at_ms,
      expires_at_ms: obs.captured_at_ms + OAI_CLICK_TTL_MS,
    }), Date.now(), true,{lead_token:issued.lead_token,request_id:input.request_id,session_id:input.session_id,server_created_at:issued.server_created_at}));
  } catch {
    // Optional measurement failures must not invalidate an already-issued HY.
    return done("HOLD");
  }
}
