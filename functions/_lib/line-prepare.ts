import {
  validateAttributionPayload,
  type NormalizedAttributionPayload,
  type ValidationFailure,
} from "./attribution.ts";
import { isUuidV4 } from "./lead-token.ts";

export interface LinePreparePayload {
  request_id: string;
  attribution: NormalizedAttributionPayload | null;
}

export interface LinePrepareValidationSuccess {
  ok: true;
  value: LinePreparePayload;
  omittedReason?: "FIELD_TOO_LONG";
}

export type LinePrepareValidationResult =
  | LinePrepareValidationSuccess
  | ValidationFailure;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === "object" && !Array.isArray(value);

// Treat only structurally valid, oversized source fields as optional.
const SOURCE_FIELDS = new Set(["gclid", "gbraid", "wbraid", "utm_source",
  "utm_medium", "utm_campaign", "utm_id", "utm_term", "utm_content"]);
const removeOverlongSources = (value: unknown): unknown => {
  if (!isRecord(value)) return value;
  const copy = { ...value };
  for (const key of ["first_touch", "last_touch"] as const) {
    const touch = value[key];
    if (!isRecord(touch)) continue;
    copy[key] = Object.fromEntries(Object.entries(touch).map(([name, field]) => [
      name, SOURCE_FIELDS.has(name) && typeof field === "string" && field.trim().length > 512
        ? null : field,
    ]));
  }
  return copy;
};

export const validateLinePreparePayload = (
  value: unknown
): LinePrepareValidationResult => {
  if (!isRecord(value)) return { ok: false, code: "INVALID_PAYLOAD" };

  const allowedKeys = ["request_id", "attribution"];
  if (Object.keys(value).some((key) => !allowedKeys.includes(key))) {
    return { ok: false, code: "UNSUPPORTED_FIELD" };
  }

  if (!isUuidV4(value.request_id)) {
    return { ok: false, code: "INVALID_REQUEST_ID" };
  }

  if (value.attribution === null) {
    return {
      ok: true,
      value: { request_id: value.request_id, attribution: null },
    };
  }

  const attribution = validateAttributionPayload(value.attribution);
  if (!attribution.ok) {
    if (attribution.code !== "FIELD_TOO_LONG") return attribution;
    const recheck = validateAttributionPayload(removeOverlongSources(value.attribution));
    if (!recheck.ok) return recheck;
    return {
      ok: true,
      value: { request_id: value.request_id, attribution: null },
      omittedReason: "FIELD_TOO_LONG",
    };
  }

  return {
    ok: true,
    value: { request_id: value.request_id, attribution: attribution.value },
  };
};
