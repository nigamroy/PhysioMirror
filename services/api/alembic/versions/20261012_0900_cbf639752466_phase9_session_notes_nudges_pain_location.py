"""Phase 9: session_note + nudge tables, pain_entries.location

- ``session_note`` — clinician annotations on a session. ``session_id``
  CASCADEs with its session; ``author_id`` is SET NULL so a note survives
  the author's account deletion. ``client_request_id`` is the mobile
  outbox idempotency key (globally unique, NULLs distinct).
- ``nudge`` — clinician→patient in-app encouragement/check-in messages.
  ``patient_id`` CASCADEs with the patient; ``author_id`` SET NULL.
  ``kind`` is a plain VARCHAR validated at the schema layer
  ('encouragement' | 'check_in' | 'form_tip'). ``read_at`` is set by
  POST /nudges/{id}/read. ``client_request_id`` unique for dedupe.
- ``pain_entries.location`` — optional free-form body-location slug
  (e.g. "left_knee"), nullable VARCHAR(64).

Idempotent: ``IF NOT EXISTS`` guards allow re-runs.

Revision ID: cbf639752466
Revises: fbc77a5087b7
Create Date: 2026-10-12 09:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "cbf639752466"
down_revision: str | Sequence[str] | None = "fbc77a5087b7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # --- session_note ---
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS session_note (
                id                UUID PRIMARY KEY,
                session_id        UUID NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
                author_id         UUID REFERENCES users (id) ON DELETE SET NULL,
                body              TEXT NOT NULL,
                client_request_id VARCHAR(64),
                created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_session_note_session_id
                ON session_note (session_id)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS ix_session_note_client_request_id
                ON session_note (client_request_id)
            """
        )
    )

    # --- nudge ---
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS nudge (
                id                UUID PRIMARY KEY,
                patient_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                author_id         UUID REFERENCES users (id) ON DELETE SET NULL,
                body              TEXT NOT NULL,
                kind              VARCHAR(32) NOT NULL,
                read_at           TIMESTAMPTZ,
                created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
                client_request_id VARCHAR(64)
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_nudge_patient_created
                ON nudge (patient_id, created_at)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS ix_nudge_client_request_id
                ON nudge (client_request_id)
            """
        )
    )

    # --- pain_entries.location ---
    op.execute(sa.text("ALTER TABLE pain_entries ADD COLUMN IF NOT EXISTS location VARCHAR(64)"))


def downgrade() -> None:
    op.execute(sa.text("ALTER TABLE pain_entries DROP COLUMN IF EXISTS location"))
    op.execute(sa.text("DROP TABLE IF EXISTS nudge"))
    op.execute(sa.text("DROP TABLE IF EXISTS session_note"))
