"""Phase 5 telemetry tables: form_event, session_rep, plan_change, session_recording

Derived-metrics telemetry (docs/SANCHALAN_PLAN.md, Phase 5):

- ``form_event``: fault/cue events emitted by the on-device constraint
  engine and uploaded with the session — keys + device-clock timestamps
  only, never landmarks. Indexed for per-patient time-ordered reads and
  per-session drill-down.
- ``session_rep``: per-rep quality score + fault codes (the engine's
  ``RepScore``).
- ``plan_change``: append-only audit log of plan mutations; ``actor_id``
  is SET NULL so deleting a clinician keeps the patient's audit history.
- ``session_recording``: the ONLY table holding raw landmark sequences —
  a consented fixture-format recording per session (unique ``session_id``)
  for clinician stick-figure replay.

Idempotent: ``IF NOT EXISTS`` guards allow re-runs.

Revision ID: feed3e68ceb1
Revises: b3c4a9f2e1d0
Create Date: 2026-09-21 14:30:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "feed3e68ceb1"
down_revision: str | Sequence[str] | None = "b3c4a9f2e1d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS form_event (
                id                UUID PRIMARY KEY,
                session_id        UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
                patient_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                exercise_id       VARCHAR(64) NOT NULL,
                fault_key         VARCHAR(128) NOT NULL,
                severity          VARCHAR(32) NOT NULL,
                joint_or_landmark VARCHAR(64),
                rep_index         INTEGER,
                occurred_at_ms    BIGINT NOT NULL,
                created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_form_event_patient_time
                ON form_event (patient_id, occurred_at_ms)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_form_event_session_id
                ON form_event (session_id)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS session_rep (
                id            UUID PRIMARY KEY,
                session_id    UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
                patient_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                rep_index     INTEGER NOT NULL,
                counted       BOOLEAN NOT NULL,
                quality_score DOUBLE PRECISION NOT NULL,
                fault_codes   JSONB NOT NULL DEFAULT '[]',
                created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_session_rep_session_id
                ON session_rep (session_id)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS plan_change (
                id          UUID PRIMARY KEY,
                plan_id     UUID NOT NULL REFERENCES plans (id) ON DELETE CASCADE,
                patient_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                actor_id    UUID REFERENCES users (id) ON DELETE SET NULL,
                actor_role  VARCHAR(32) NOT NULL,
                change_type VARCHAR(64) NOT NULL,
                payload     JSONB NOT NULL DEFAULT '{}',
                created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_plan_change_plan_id
                ON plan_change (plan_id)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS session_recording (
                id                   UUID PRIMARY KEY,
                session_id           UUID NOT NULL
                    REFERENCES sessions (id) ON DELETE CASCADE UNIQUE,
                patient_id           UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                exercise_id          VARCHAR(64) NOT NULL,
                frame_count          INTEGER NOT NULL,
                fps                  DOUBLE PRECISION NOT NULL,
                truncated            BOOLEAN NOT NULL,
                uploadable_at_submit BOOLEAN NOT NULL,
                rep_ranges           JSONB NOT NULL DEFAULT '[]',
                payload              JSONB NOT NULL,
                created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS session_recording"))
    op.execute(sa.text("DROP TABLE IF EXISTS plan_change"))
    op.execute(sa.text("DROP TABLE IF EXISTS session_rep"))
    op.execute(sa.text("DROP TABLE IF EXISTS form_event"))
