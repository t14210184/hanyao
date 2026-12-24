import {
  errorResponse,
  jsonResponse,
  methodNotAllowed,
  readJsonBody,
  sameOriginRequest,
} from "../../_lib/http";
import {
  ABUSE_CONTROL_RETRY_AFTER_SECONDS,
  enforceAbuseControl,
} from "../../_lib/abuse-control";
import {
  opportunisticCleanupExpiredAttribution,
  upsertAttributionSession,
} from "../../_lib/attribution";
import { enforceAttributionIntegrity, type AttributionIntegrityCode } from "../../_lib/attribution-integrity";
import {
  issueLeadToken,
  LeadTokenIdempotencyConflictError,
  SessionNotFoundError,
} from "../../_lib/lead-token";
import { validateLinePreparePayload } from "../../_lib/line-prepare";
import type { PageHandler } from "../../_lib/types";

const OPTIONAL_ATTRIBUTION_ERRORS: Readonly<Record<AttributionIntegrityCode, true>> = {
  ATTRIBUTION_CAPTURE_TIME_IN_FUTURE: true,
  ATTRIBUTION_CAPTURE_TIME_TOO_OLD: true,
  ATTRIBUTION_TOUCH_ORDER_INVALID: true,
  ATTRIBUTION_CLICK_ID_INVALID: true,
  ATTRIBUTION_CLICK_ID_ACTIVE_SESSION_CONFLICT: true,
};

export const onRequest: PageHandler = async ({ request, env }) => {
  if (request.method !== "POST") return methodNotAllowed();
  if (!sameOriginRequest(request)) {
    return errorResponse("ORIGIN_NOT_ALLOWED", 403);
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const payload = validateLinePreparePayload(body.value);
  if (!payload.ok) return errorResponse(payload.code, 400);

  const abuseDecision = await enforceAbuseControl(
    request,
    env.ATTRIBUTION_RATE_LIMITER
  );
  if (!abuseDecision.allowed) {
    return errorResponse("RATE_LIMITED", 429, {
      retry_after_seconds: ABUSE_CONTROL_RETRY_AFTER_SECONDS,
    });
  }

  try {
    let sessionId: string | null = null;
    let omittedReason: AttributionIntegrityCode | "FIELD_TOO_LONG" | null = payload.omittedReason ?? null;
    if (payload.value.attribution !== null) {
      const receivedAt = new Date();
      const integrity = await enforceAttributionIntegrity(
        env.ATTRIBUTION_DB,
        payload.value.attribution,
        receivedAt
      );
      if (!integrity.ok) {
        if (!Object.hasOwn(OPTIONAL_ATTRIBUTION_ERRORS, integrity.code)) {
          return errorResponse(integrity.code, integrity.status);
        }
        omittedReason = integrity.code;
      } else {
        await opportunisticCleanupExpiredAttribution(
          env.ATTRIBUTION_DB,
          payload.value.request_id
        );
        const session = await upsertAttributionSession(
          env.ATTRIBUTION_DB,
          integrity.value,
          receivedAt
        );
        sessionId = session.session_id;
      }
    }

    const result = await issueLeadToken(env.ATTRIBUTION_DB, {
      request_id: payload.value.request_id,
      session_id: sessionId,
      channel: "line",
    });

    return jsonResponse({
      status: "prepared",
      lead_token: result.lead_token,
    }, 200, omittedReason ? { "X-Attribution-Status": omittedReason } : {});
  } catch (error) {
    if (error instanceof LeadTokenIdempotencyConflictError) {
      return errorResponse("IDEMPOTENCY_CONFLICT", 409);
    }
    if (error instanceof SessionNotFoundError) {
      return errorResponse("SESSION_NOT_FOUND", 404);
    }
    return errorResponse("INTERNAL_ERROR", 500);
  }
};
