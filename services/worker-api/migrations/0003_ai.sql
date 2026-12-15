-- AI feature tables — Workers AI endpoints under /api/v1/ai/*.
--
-- ai_summaries: one LLM session summary per exercise session, keyed by
--   session id so a repeat POST returns the cached row without a model call.
-- ai_cache: generic short-TTL key/value cache for insights / motivation /
--   clinician briefs (key encodes scope + locale, created_at compared
--   against the endpoint's TTL window).

CREATE TABLE ai_summaries (
    session_id TEXT PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
    summary    TEXT NOT NULL,
    model      TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE ai_cache (
    key        TEXT PRIMARY KEY,
    payload    TEXT NOT NULL,
    created_at TEXT NOT NULL
);
