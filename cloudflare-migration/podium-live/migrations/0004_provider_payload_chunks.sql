-- Preserve provider payloads that exceed D1's per-row limit without truncation.
ALTER TABLE provider_fetches ADD COLUMN raw_payload_storage TEXT NOT NULL DEFAULT 'inline'
  CHECK(raw_payload_storage IN ('inline','chunked','pending'));
ALTER TABLE provider_fetches ADD COLUMN raw_payload_sha256 TEXT;
ALTER TABLE provider_fetches ADD COLUMN raw_payload_length INTEGER;

CREATE TABLE provider_fetch_payload_chunks(
  provider_fetch_id INTEGER NOT NULL REFERENCES provider_fetches(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK(chunk_index >= 0),
  chunk_count INTEGER NOT NULL CHECK(chunk_count > 0),
  payload_chunk TEXT NOT NULL,
  PRIMARY KEY(provider_fetch_id,chunk_index),
  CHECK(chunk_index < chunk_count)
);
CREATE INDEX idx_provider_payload_chunks_fetch
  ON provider_fetch_payload_chunks(provider_fetch_id,chunk_index);

INSERT OR IGNORE INTO podium_schema_migrations(version)
VALUES ('0004_provider_payload_chunks');
