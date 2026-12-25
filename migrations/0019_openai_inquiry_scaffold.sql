-- Additive draft only; never applied to production. 0018 reserved by PR #88.
-- No triggers, no backfill, no foreign keys into the Google pipeline.
CREATE TABLE IF NOT EXISTS oai_measurement_consent (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL,
    granted_at_ms INTEGER NOT NULL CHECK(granted_at_ms >= 0),
    grant_receipt_sha256 TEXT UNIQUE NOT NULL CHECK(length(grant_receipt_sha256)=64 AND grant_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),
    notice_version TEXT NOT NULL CHECK(length(notice_version) BETWEEN 1 AND 80),
    binding_closed_at_ms INTEGER CHECK(binding_closed_at_ms IS NULL OR binding_closed_at_ms >= granted_at_ms),
    revoked_at_ms INTEGER CHECK(revoked_at_ms IS NULL OR revoked_at_ms >= granted_at_ms),
    revoke_receipt_sha256 TEXT UNIQUE CHECK(revoke_receipt_sha256 IS NULL OR (length(revoke_receipt_sha256)=64 AND revoke_receipt_sha256 NOT GLOB '*[^0-9a-f]*')),
    CHECK((revoked_at_ms IS NULL AND revoke_receipt_sha256 IS NULL) OR (revoked_at_ms IS NOT NULL AND revoke_receipt_sha256 IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS oai_click_refs (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
    oppref TEXT NOT NULL CHECK(length(oppref) BETWEEN 1 AND 2048 AND length(trim(oppref)) > 0),
    captured_at_ms INTEGER NOT NULL CHECK(captured_at_ms >= 0),
    expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms = captured_at_ms + 2592000000),
    binding_receipt_sha256 TEXT UNIQUE NOT NULL CHECK(length(binding_receipt_sha256)=64 AND binding_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),
    line_token_sha256 TEXT UNIQUE NOT NULL CHECK(length(line_token_sha256)=64 AND line_token_sha256 NOT GLOB '*[^0-9a-f]*')
);
-- Hold-only. Never persist a provider credential, raw message, phone or customer name.
CREATE TABLE IF NOT EXISTS oai_inquiry_outbox (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
    verified_source_receipt TEXT UNIQUE NOT NULL CHECK(length(verified_source_receipt)=64 AND verified_source_receipt NOT GLOB '*[^0-9a-f]*'),
    line_event_sha256 TEXT UNIQUE NOT NULL CHECK(length(line_event_sha256)=64 AND line_event_sha256 NOT GLOB '*[^0-9a-f]*'),
    event_time_ms INTEGER NOT NULL CHECK(event_time_ms >= 0),
    state TEXT NOT NULL DEFAULT 'HOLD' CHECK(state = 'HOLD')
);
