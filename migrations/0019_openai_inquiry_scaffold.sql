-- Additive only; never applied to production under this work order. 0018 is reserved by PR #88.
-- No triggers, no backfill, no foreign keys into the Google pipeline.
CREATE TABLE IF NOT EXISTS oai_measurement_consent (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL,
    granted_at_ms INTEGER NOT NULL CHECK(granted_at_ms >= 0),
    revoked_at_ms INTEGER CHECK(revoked_at_ms IS NULL OR revoked_at_ms >= granted_at_ms)
);
CREATE TABLE IF NOT EXISTS oai_click_refs (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
    oppref TEXT NOT NULL CHECK(length(oppref) BETWEEN 1 AND 2048 AND length(trim(oppref)) > 0),
    captured_at_ms INTEGER NOT NULL CHECK(captured_at_ms >= 0),
    expires_at_ms INTEGER NOT NULL CHECK(expires_at_ms = captured_at_ms + 2592000000)
);
-- Candidate only: no live dispatch status, provider key, or payload export.
CREATE TABLE IF NOT EXISTS oai_inquiry_outbox (
    inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
    verified_source_receipt TEXT UNIQUE NOT NULL CHECK(length(verified_source_receipt) > 0),
    event_time_ms INTEGER NOT NULL CHECK(event_time_ms >= 0),
    state TEXT NOT NULL DEFAULT 'HOLD' CHECK(state = 'HOLD')
);
