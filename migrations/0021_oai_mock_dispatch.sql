-- OFFLINE DRAFT only. No triggers, no provider request, no Google FK, no production deployment.
-- An inquiry UUID is its immutable provider event ID across all attempts.
CREATE TABLE IF NOT EXISTS oai_mock_dispatch_attempts (
    inquiry_uuid TEXT NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
    version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version >= 1 AND version < 1000000),
    event_id TEXT NOT NULL CHECK(event_id = inquiry_uuid),
    lease_token TEXT NOT NULL UNIQUE CHECK(length(lease_token)=64 AND lease_token NOT GLOB '*[^0-9a-f]*'),
    claimed_at_ms INTEGER NOT NULL CHECK(typeof(claimed_at_ms)='integer' AND claimed_at_ms >= 0),
    lease_until_ms INTEGER NOT NULL CHECK(typeof(lease_until_ms)='integer' AND lease_until_ms = claimed_at_ms + 30000),
    committed_at_ms INTEGER CHECK(committed_at_ms IS NULL OR (typeof(committed_at_ms)='integer' AND committed_at_ms >= claimed_at_ms)),
    completed_at_ms INTEGER CHECK(completed_at_ms IS NULL OR (typeof(completed_at_ms)='integer' AND completed_at_ms >= claimed_at_ms)),
    mock_http_status INTEGER CHECK(mock_http_status IS NULL OR (typeof(mock_http_status)='integer' AND mock_http_status BETWEEN 100 AND 599)),
    state TEXT NOT NULL CHECK(state IN (
      'LEASED','MOCK_IN_FLIGHT','LEASE_EXPIRED','CANCELLED_BEFORE_COMMIT',
      'CANCELLED_BEFORE_TRANSPORT','MOCK_HTTP_OK_UNCONFIRMED','MOCK_RETRYABLE',
      'MOCK_PROVIDER_REJECTED','OUTCOME_UNKNOWN','CANCELLED_OUTCOME_UNKNOWN'
    )),
    CHECK((state IN ('LEASED','MOCK_IN_FLIGHT','LEASE_EXPIRED','CANCELLED_BEFORE_COMMIT','CANCELLED_BEFORE_TRANSPORT','OUTCOME_UNKNOWN') AND mock_http_status IS NULL)
       OR (state='MOCK_HTTP_OK_UNCONFIRMED' AND mock_http_status IS NOT NULL AND mock_http_status BETWEEN 200 AND 299)
       OR (state='MOCK_RETRYABLE' AND mock_http_status IS NOT NULL AND (mock_http_status=429 OR mock_http_status>=500))
       OR (state='MOCK_PROVIDER_REJECTED' AND mock_http_status IS NOT NULL AND mock_http_status<500 AND mock_http_status<>429 AND mock_http_status NOT BETWEEN 200 AND 299)
       OR state='CANCELLED_OUTCOME_UNKNOWN'),
    PRIMARY KEY (inquiry_uuid, version),
    CHECK(committed_at_ms IS NULL OR committed_at_ms < lease_until_ms),
    CHECK(completed_at_ms IS NULL OR committed_at_ms IS NULL OR completed_at_ms >= committed_at_ms),
    CHECK((state='LEASED' AND committed_at_ms IS NULL AND completed_at_ms IS NULL AND mock_http_status IS NULL)
       OR (state='MOCK_IN_FLIGHT' AND committed_at_ms IS NOT NULL AND completed_at_ms IS NULL AND mock_http_status IS NULL)
       OR (state IN ('LEASE_EXPIRED','CANCELLED_BEFORE_COMMIT') AND committed_at_ms IS NULL AND completed_at_ms IS NOT NULL AND mock_http_status IS NULL)
       OR (state IN ('CANCELLED_BEFORE_TRANSPORT','MOCK_HTTP_OK_UNCONFIRMED','MOCK_RETRYABLE','MOCK_PROVIDER_REJECTED','OUTCOME_UNKNOWN','CANCELLED_OUTCOME_UNKNOWN')
           AND committed_at_ms IS NOT NULL AND completed_at_ms IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS oai_mock_dispatch_state_lease ON oai_mock_dispatch_attempts(state,lease_until_ms);
