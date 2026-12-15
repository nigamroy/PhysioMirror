-- RehabCoach D1 schema — port of services/api/app/models.py (PostgreSQL → SQLite).
--
-- Conventions:
--   * UUIDs          → TEXT primary keys (generated with crypto.randomUUID())
--   * datetimes      → TEXT ISO-8601 (UTC, e.g. 2025-01-01T12:00:00.000Z)
--   * dates          → TEXT 'YYYY-MM-DD'
--   * JSONB columns  → TEXT (JSON-serialized)
--   * enums          → TEXT + CHECK constraint on the same values
--   * booleans       → INTEGER 0/1
--
-- Deletion rules mirror the SQLAlchemy FKs: owned data CASCADEs off users.id;
-- plans.clinician_id / sessions.plan_item_id / pain_entries.session_id /
-- alerts.acknowledged_by use SET NULL so patient history survives. D1 enforces
-- foreign keys by default.

CREATE TABLE users (
    id                 TEXT PRIMARY KEY,
    email              TEXT NOT NULL UNIQUE,
    phone              TEXT,
    password_hash      TEXT NOT NULL,
    role               TEXT NOT NULL CHECK (role IN ('patient', 'clinician', 'caregiver', 'admin')),
    preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'mr')),
    created_at         TEXT NOT NULL,
    updated_at         TEXT NOT NULL
);
CREATE INDEX idx_users_email ON users (email);

CREATE TABLE patient_profiles (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    surgery_type TEXT,
    surgery_date TEXT,
    notes        TEXT,
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE TABLE clinician_profiles (
    id                  TEXT PRIMARY KEY,
    user_id             TEXT NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    registration_number TEXT,
    specialty           TEXT,
    organization        TEXT,
    created_at          TEXT NOT NULL,
    updated_at          TEXT NOT NULL
);

-- Patient ↔ clinician/caregiver link — THE authorization basis.
CREATE TABLE care_links (
    id             TEXT PRIMARY KEY,
    patient_id     TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    linked_user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    relationship   TEXT NOT NULL,
    role           TEXT NOT NULL CHECK (role IN ('clinician', 'caregiver')),
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL,
    UNIQUE (patient_id, linked_user_id)
);

CREATE TABLE exercise_templates (
    id         TEXT PRIMARY KEY,
    key        TEXT NOT NULL UNIQUE,
    version    INTEGER NOT NULL DEFAULT 1,
    definition TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_exercise_templates_key ON exercise_templates (key);

CREATE TABLE plans (
    id           TEXT PRIMARY KEY,
    patient_id   TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    clinician_id TEXT REFERENCES users (id) ON DELETE SET NULL,
    start_date   TEXT NOT NULL,
    end_date     TEXT,
    status       TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'completed', 'cancelled')),
    created_at   TEXT NOT NULL,
    updated_at   TEXT NOT NULL
);

CREATE TABLE plan_items (
    id                   TEXT PRIMARY KEY,
    plan_id              TEXT NOT NULL REFERENCES plans (id) ON DELETE CASCADE,
    exercise_template_id TEXT NOT NULL REFERENCES exercise_templates (id) ON DELETE RESTRICT,
    side                 TEXT NOT NULL DEFAULT 'both' CHECK (side IN ('left', 'right', 'both')),
    sets                 INTEGER NOT NULL,
    reps                 INTEGER NOT NULL,
    hold_seconds         REAL NOT NULL DEFAULT 0,
    frequency_per_day    INTEGER NOT NULL DEFAULT 1,
    parameter_overrides  TEXT NOT NULL DEFAULT '{}',
    created_at           TEXT NOT NULL,
    updated_at           TEXT NOT NULL
);
CREATE INDEX idx_plan_items_plan ON plan_items (plan_id);

CREATE TABLE sessions (
    id            TEXT PRIMARY KEY,
    patient_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    plan_item_id  TEXT REFERENCES plan_items (id) ON DELETE SET NULL,
    started_at    TEXT NOT NULL,
    ended_at      TEXT,
    completed     INTEGER NOT NULL DEFAULT 0,
    summary       TEXT NOT NULL DEFAULT '{}',
    app_version   TEXT,
    model_variant TEXT,
    created_at    TEXT NOT NULL,
    updated_at    TEXT NOT NULL
);
CREATE INDEX idx_sessions_patient ON sessions (patient_id);
CREATE INDEX idx_sessions_plan_item ON sessions (plan_item_id);

CREATE TABLE rep_results (
    id         TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
    rep_index  INTEGER NOT NULL,
    peak_angle REAL,
    valid      INTEGER NOT NULL DEFAULT 1,
    violations TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_rep_results_session ON rep_results (session_id);

CREATE TABLE pain_entries (
    id         TEXT PRIMARY KEY,
    patient_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions (id) ON DELETE SET NULL,
    timing     TEXT NOT NULL CHECK (timing IN ('before', 'after', 'adhoc')),
    score      INTEGER NOT NULL CHECK (score >= 0 AND score <= 10),
    note       TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX idx_pain_entries_patient ON pain_entries (patient_id);
CREATE INDEX idx_pain_entries_session ON pain_entries (session_id);

CREATE TABLE alerts (
    id              TEXT PRIMARY KEY,
    patient_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    type            TEXT NOT NULL CHECK (type IN ('pain_increase', 'high_pain', 'safety_violations', 'inactivity')),
    severity        TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical')),
    payload         TEXT NOT NULL DEFAULT '{}',
    acknowledged_by TEXT REFERENCES users (id) ON DELETE SET NULL,
    acknowledged_at TEXT,
    created_at      TEXT NOT NULL,
    updated_at      TEXT NOT NULL
);
CREATE INDEX idx_alerts_patient ON alerts (patient_id);

-- Consent rows are immutable — single `timestamp` column per spec (no
-- created/updated pair).
CREATE TABLE consents (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    consent_type TEXT NOT NULL,
    granted      INTEGER NOT NULL,
    version      TEXT NOT NULL,
    timestamp    TEXT NOT NULL
);
CREATE INDEX idx_consents_user ON consents (user_id);

-- Persisted refresh-token records: the row id doubles as the JWT `jti`.
-- Rotation + revocation happen by stamping `revoked_at`.
CREATE TABLE refresh_tokens (
    id         TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    expires_at TEXT NOT NULL,
    revoked_at TEXT,
    created_at TEXT NOT NULL
);
CREATE INDEX idx_refresh_tokens_user ON refresh_tokens (user_id);
