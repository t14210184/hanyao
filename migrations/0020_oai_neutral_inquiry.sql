-- Draft OAI-only lifecycle. Never changes the existing HY prepare response or Google schema.
CREATE TABLE IF NOT EXISTS oai_neutral_bindings(
 inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_measurement_consent(inquiry_uuid),
 hy_token_sha256 TEXT NOT NULL UNIQUE CHECK(length(hy_token_sha256)=64 AND hy_token_sha256 NOT GLOB '*[^0-9a-f]*'),
 grant_receipt_sha256 TEXT NOT NULL CHECK(length(grant_receipt_sha256)=64 AND grant_receipt_sha256 NOT GLOB '*[^0-9a-f]*'), authority_receipt_sha256 TEXT NOT NULL UNIQUE CHECK(length(authority_receipt_sha256)=64 AND authority_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),
 capture_kind TEXT NOT NULL CHECK(capture_kind='FIRST_PARTY_OBSERVED'),
 oppref TEXT CHECK(oppref IS NULL OR (length(oppref) BETWEEN 1 AND 2048 AND length(trim(oppref))>0 AND instr(oppref,char(0))=0)),
 captured_at_ms INTEGER NOT NULL CHECK(typeof(captured_at_ms)='integer' AND captured_at_ms>=0), expires_at_ms INTEGER NOT NULL CHECK(typeof(expires_at_ms)='integer' AND expires_at_ms=captured_at_ms+2592000000),
 issued_at_ms INTEGER NOT NULL CHECK(typeof(issued_at_ms)='integer' AND issued_at_ms>=captured_at_ms AND issued_at_ms<expires_at_ms),
 purpose_scope TEXT NOT NULL CHECK(purpose_scope='OAI_NEUTRAL_MEASUREMENT')
);
CREATE TABLE IF NOT EXISTS oai_line_claims(
 inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_neutral_bindings(inquiry_uuid),
 claimant_hmac TEXT NOT NULL CHECK(length(claimant_hmac)=64 AND claimant_hmac NOT GLOB '*[^0-9a-f]*'),kid TEXT NOT NULL CHECK(length(kid) BETWEEN 1 AND 64 AND length(trim(kid))>0 AND instr(kid,char(0))=0),
 webhook_event_sha256 TEXT NOT NULL UNIQUE CHECK(length(webhook_event_sha256)=64 AND webhook_event_sha256 NOT GLOB '*[^0-9a-f]*'),message_sha256 TEXT NOT NULL UNIQUE CHECK(length(message_sha256)=64 AND message_sha256 NOT GLOB '*[^0-9a-f]*'),
 event_at_ms INTEGER NOT NULL CHECK(typeof(event_at_ms)='integer' AND event_at_ms>=0),state TEXT NOT NULL CHECK(state IN ('HELD','CONFLICT','UNSENT')),
 attestation_sha256 TEXT NOT NULL CHECK(length(attestation_sha256)=64 AND attestation_sha256 NOT GLOB '*[^0-9a-f]*'),
 issuer_kid TEXT NOT NULL CHECK(length(issuer_kid) BETWEEN 1 AND 64 AND issuer_kid NOT GLOB '*[^A-Za-z0-9._:-]*')
);
CREATE TABLE IF NOT EXISTS oai_line_replay(
 webhook_event_sha256 TEXT PRIMARY KEY NOT NULL CHECK(length(webhook_event_sha256)=64 AND webhook_event_sha256 NOT GLOB '*[^0-9a-f]*'),message_sha256 TEXT NOT NULL CHECK(length(message_sha256)=64 AND message_sha256 NOT GLOB '*[^0-9a-f]*'),
 event_kind TEXT NOT NULL CHECK(event_kind IN ('message','unsend')),attestation_sha256 TEXT NOT NULL CHECK(length(attestation_sha256)=64 AND attestation_sha256 NOT GLOB '*[^0-9a-f]*'),
 issuer_kid TEXT NOT NULL CHECK(length(issuer_kid) BETWEEN 1 AND 64 AND issuer_kid NOT GLOB '*[^A-Za-z0-9._:-]*'),
 inquiry_uuid TEXT NOT NULL REFERENCES oai_neutral_bindings(inquiry_uuid),
 received_at_ms INTEGER NOT NULL CHECK(typeof(received_at_ms)='integer' AND received_at_ms>=0)
);
CREATE TABLE IF NOT EXISTS oai_line_unsend(
 message_sha256 TEXT PRIMARY KEY NOT NULL CHECK(length(message_sha256)=64 AND message_sha256 NOT GLOB '*[^0-9a-f]*'),received_at_ms INTEGER NOT NULL CHECK(typeof(received_at_ms)='integer' AND received_at_ms>=0),inquiry_uuid TEXT NOT NULL REFERENCES oai_neutral_bindings(inquiry_uuid)
);
CREATE TABLE IF NOT EXISTS oai_qualification_receipts(
 inquiry_uuid TEXT PRIMARY KEY NOT NULL REFERENCES oai_line_claims(inquiry_uuid),
 receipt_sha256 TEXT NOT NULL UNIQUE CHECK(length(receipt_sha256)=64 AND receipt_sha256 NOT GLOB '*[^0-9a-f]*'),principal_sha256 TEXT NOT NULL CHECK(length(principal_sha256)=64 AND principal_sha256 NOT GLOB '*[^0-9a-f]*'),
 authority_receipt_sha256 TEXT NOT NULL UNIQUE CHECK(length(authority_receipt_sha256)=64 AND authority_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),hy_token_sha256 TEXT NOT NULL CHECK(length(hy_token_sha256)=64 AND hy_token_sha256 NOT GLOB '*[^0-9a-f]*'),
 grant_receipt_sha256 TEXT NOT NULL CHECK(length(grant_receipt_sha256)=64 AND grant_receipt_sha256 NOT GLOB '*[^0-9a-f]*'),webhook_event_sha256 TEXT NOT NULL CHECK(length(webhook_event_sha256)=64 AND webhook_event_sha256 NOT GLOB '*[^0-9a-f]*'),message_sha256 TEXT NOT NULL CHECK(length(message_sha256)=64 AND message_sha256 NOT GLOB '*[^0-9a-f]*'),
 claimant_hmac TEXT NOT NULL CHECK(length(claimant_hmac)=64 AND claimant_hmac NOT GLOB '*[^0-9a-f]*'),kid TEXT NOT NULL CHECK(length(kid) BETWEEN 1 AND 64 AND length(trim(kid))>0 AND instr(kid,char(0))=0),qualified_at_ms INTEGER NOT NULL CHECK(typeof(qualified_at_ms)='integer' AND qualified_at_ms>=0),
 issuer_kid TEXT NOT NULL CHECK(length(issuer_kid) BETWEEN 1 AND 64 AND issuer_kid NOT GLOB '*[^A-Za-z0-9._:-]*'),
 attestation_sha256 TEXT NOT NULL CHECK(length(attestation_sha256)=64 AND attestation_sha256 NOT GLOB '*[^0-9a-f]*'),
 source_lifecycle_verified INTEGER NOT NULL CHECK(source_lifecycle_verified=1)
);
