import type { D1Database } from "@cloudflare/workers-types";
import { OAI_EVENT_TTL_MS, validInquiryId, validTime } from "./openai-inquiry-lifecycle.ts";
import type { CandidateEvent } from "./openai-inquiry.ts";

export const OPENAI_VALIDATE_ONLY_ENABLED = false;
export const OPENAI_LIVE_SEND_ENABLED = false;
type RequestEnvelope = Readonly<{url:string; method:"POST"; headers:Readonly<Record<string,string>>; body:string}>;
type TransportResult = Readonly<{status:number}>;
type MockableTransport = (request:RequestEnvelope)=>Promise<TransportResult>;
type Settings = Readonly<{pixelId:string; apiKey:string}>;
type Result = "DISABLED"|"INELIGIBLE"|"INVALID_SETTINGS"|"HTTP_OK_VALIDATION_UNCONFIRMED"|"RETRYABLE"|"PROVIDER_REJECTED";
/**
 * Validate-only preparation + injectable transport. No built-in fetch, credential store,
 * scheduler, live send, response-body logging or transition to SENT.
 * The released caller is absent; the default gate is hard-coded OFF. Only offline mocks
 * invoke the approved path in this work order. Human must authorize real validate-only separately.
 */
export async function validateOaiHeldInquiry(
  db:D1Database, readInquiryId:()=>string, readSettings:()=>Settings,
  transport:MockableTransport, now:number, approved=OPENAI_VALIDATE_ONLY_ENABLED
):Promise<Result>{
  if (!approved || !validTime(now)) return "DISABLED";
  const id=readInquiryId();
  if (!validInquiryId(id)) return "INELIGIBLE";
  // Check eligibility before reading settings or an opaque click. Recheck immediately
  // before transport so a withdrawal during configuration resolution cannot leak an event.
  const eligible=`FROM oai_inquiry_outbox o JOIN oai_measurement_consent c ON c.inquiry_uuid=o.inquiry_uuid
      JOIN oai_click_refs r ON r.inquiry_uuid=o.inquiry_uuid
    WHERE o.inquiry_uuid=? AND o.state='HOLD' AND c.revoked_at_ms IS NULL AND c.binding_closed_at_ms IS NULL
      AND c.granted_at_ms<=r.captured_at_ms AND r.captured_at_ms<=o.event_time_ms
      AND o.event_time_ms<=? AND o.event_time_ms>=? AND r.expires_at_ms>? AND o.event_time_ms<r.expires_at_ms`;
  const args=[id,now,Math.max(0,now-OAI_EVENT_TTL_MS),now] as const;
  const exists=await db.prepare("SELECT o.inquiry_uuid "+eligible).bind(...args).first<{inquiry_uuid:string}>();
  if (exists?.inquiry_uuid!==id) return "INELIGIBLE";
  const settings=readSettings();
  if (!settings || typeof settings.pixelId!=="string" || !/^[A-Za-z0-9_-]{1,256}$/.test(settings.pixelId) ||
      typeof settings.apiKey!=="string" || !settings.apiKey.trim() || /[\r\n]/.test(settings.apiKey)) return "INVALID_SETTINGS";
  const row=await db.prepare("SELECT o.inquiry_uuid,o.event_time_ms,r.oppref "+eligible)
    .bind(...args).first<{inquiry_uuid:string;event_time_ms:number;oppref:string}>();
  if (!row || row.inquiry_uuid!==id || !validTime(row.event_time_ms) || typeof row.oppref!=="string" ||
      !row.oppref.trim() || row.oppref.length>2048 || /[\u0000-\u001f\u007f]/.test(row.oppref)) return "INELIGIBLE";
  const event:CandidateEvent={id:row.inquiry_uuid,type:"lead_created",timestamp_ms:row.event_time_ms,
    action_source:"other",oppref:row.oppref,data:{type:"customer_action"}};
  // Current draft can emit only validate_only=true, via an injected mock. Never claim 2xx as provider acceptance.
  const request:RequestEnvelope={url:"https://bzr.openai.com/v1/events?pid="+encodeURIComponent(settings.pixelId),method:"POST",
    headers:{"Authorization":"Bearer "+settings.apiKey,"Content-Type":"application/json"},
    body:JSON.stringify({validate_only:true,events:[event]})};
  try {
    const r=await transport(request);
    if (!r || !Number.isInteger(r.status) || r.status<100 || r.status>599) return "RETRYABLE";
    if (r.status>=200 && r.status<300) return "HTTP_OK_VALIDATION_UNCONFIRMED";
    return r.status===429||r.status>=500 ? "RETRYABLE" : "PROVIDER_REJECTED";
  }catch{return "RETRYABLE"}
}
