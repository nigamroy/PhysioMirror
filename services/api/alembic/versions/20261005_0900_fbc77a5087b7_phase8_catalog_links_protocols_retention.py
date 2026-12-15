"""Phase 8: clinical_only catalog, care-link lifecycle, protocol_template,
recording retention

- ``exercise_templates.clinical_only`` — NOT NULL DEFAULT true (fail
  closed); seeded from ``definition->>'clinicalOnly'`` by
  ``scripts/seed_templates.py``. ``self_user`` accounts only see and may
  only prescribe ``clinical_only=false`` templates.
- ``care_links`` gains ``permissions`` (JSONB, backfilled from ``role``:
  clinician → ["read","write"], caregiver → ["read"]), ``granted_by``
  (SET NULL so the audit trail survives grantor deletion), ``expires_at``
  and ``revoked_at``. Expired/revoked links stop granting access —
  enforced in ``deps.active_link_criteria``.
- ``protocol_template`` — multi-week exercise protocols keyed by
  indication; ``weeks`` is a JSONB list of ``{"week", "items"}`` objects;
  ``clinician_reviewed`` stays false until a clinician reviews the dosage
  values.
- ``session_recording.expires_at`` — DPDP storage limitation; defaults to
  upload time + ``RECORDING_RETENTION_DAYS`` (90). Existing rows are
  backfilled created_at + 90 days, matching the new-row default.

Idempotent: ``IF NOT EXISTS`` / guarded backfills allow re-runs.

Revision ID: fbc77a5087b7
Revises: c71827b464f9
Create Date: 2026-10-05 09:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "fbc77a5087b7"
down_revision: str | Sequence[str] | None = "c71827b464f9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # --- exercise_templates.clinical_only (fail closed) ---
    op.execute(
        sa.text(
            """
            ALTER TABLE exercise_templates
            ADD COLUMN IF NOT EXISTS clinical_only BOOLEAN NOT NULL DEFAULT true
            """
        )
    )

    # --- care_links lifecycle columns ---
    op.execute(
        sa.text(
            """
            ALTER TABLE care_links
            ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '[]'::jsonb
            """
        )
    )
    op.execute(
        sa.text(
            """
            ALTER TABLE care_links
            ADD COLUMN IF NOT EXISTS granted_by UUID REFERENCES users (id) ON DELETE SET NULL
            """
        )
    )
    op.execute(
        sa.text(
            "ALTER TABLE care_links ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ"
        )
    )
    op.execute(
        sa.text(
            "ALTER TABLE care_links ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ"
        )
    )
    # Backfill permissions from role where the default was left in place.
    op.execute(
        sa.text(
            """
            UPDATE care_links SET permissions = '["read", "write"]'::jsonb
            WHERE role = 'clinician' AND permissions = '[]'::jsonb
            """
        )
    )
    op.execute(
        sa.text(
            """
            UPDATE care_links SET permissions = '["read"]'::jsonb
            WHERE role = 'caregiver' AND permissions = '[]'::jsonb
            """
        )
    )

    # --- protocol_template ---
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS protocol_template (
                id                 UUID PRIMARY KEY,
                key                VARCHAR(64) NOT NULL,
                indication         VARCHAR(255) NOT NULL,
                name               VARCHAR(255) NOT NULL,
                weeks              JSONB NOT NULL,
                clinician_reviewed BOOLEAN NOT NULL DEFAULT false,
                created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
                updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS ix_protocol_template_key
                ON protocol_template (key)
            """
        )
    )

    # --- session_recording.expires_at (DPDP retention) ---
    op.execute(
        sa.text(
            "ALTER TABLE session_recording ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ"
        )
    )
    # Backfill existing rows with the default retention window from upload.
    op.execute(
        sa.text(
            """
            UPDATE session_recording
            SET expires_at = created_at + interval '90 days'
            WHERE expires_at IS NULL
            """
        )
    )
    op.execute(
        sa.text("ALTER TABLE session_recording ALTER COLUMN expires_at SET NOT NULL")
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_session_recording_expires_at
                ON session_recording (expires_at)
            """
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS protocol_template"))
    op.execute(sa.text("ALTER TABLE session_recording DROP COLUMN IF EXISTS expires_at"))
    op.execute(sa.text("ALTER TABLE care_links DROP COLUMN IF EXISTS revoked_at"))
    op.execute(sa.text("ALTER TABLE care_links DROP COLUMN IF EXISTS expires_at"))
    op.execute(sa.text("ALTER TABLE care_links DROP COLUMN IF EXISTS granted_by"))
    op.execute(sa.text("ALTER TABLE care_links DROP COLUMN IF EXISTS permissions"))
    op.execute(
        sa.text("ALTER TABLE exercise_templates DROP COLUMN IF EXISTS clinical_only")
    )
