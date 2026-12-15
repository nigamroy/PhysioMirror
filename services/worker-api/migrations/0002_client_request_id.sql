-- Idempotent upload dedupe — mobile outbox `client_request_id`.
--
-- Nullable column + UNIQUE index on sessions and pain_entries. SQLite (like
-- Postgres) treats NULLs as distinct in unique indexes, so rows uploaded
-- without an idempotency key never conflict — no partial index needed.
-- Mirrors services/api alembic revision afdcb0cdb8a9.

ALTER TABLE sessions ADD COLUMN client_request_id TEXT;
CREATE UNIQUE INDEX idx_sessions_client_request_id ON sessions (client_request_id);

ALTER TABLE pain_entries ADD COLUMN client_request_id TEXT;
CREATE UNIQUE INDEX idx_pain_entries_client_request_id ON pain_entries (client_request_id);
