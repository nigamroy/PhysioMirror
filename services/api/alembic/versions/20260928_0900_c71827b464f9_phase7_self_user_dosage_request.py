"""Phase 7: self_user role + dosage_request table

- ``user_role`` gains ``self_user`` (decision D6 — self-serve wellness;
  the account IS the patient record, no care links). Postgres enums are
  native: ``ALTER TYPE ... ADD VALUE IF NOT EXISTS`` (idempotent; PG ≥ 12
  allows it inside a transaction — the value simply isn't usable until
  commit, and nothing here writes it).
- ``dosage_request`` (decision D4): a linked caregiver's request to change
  plan-item dosage, queued for the linked clinician. ``patient_id`` /
  ``plan_item_id`` CASCADE with their subjects; ``requested_by`` /
  ``resolved_by`` SET NULL so resolved history survives account deletion.
  Indexed for the per-patient list and the clinician queue.

Idempotent: ``IF NOT EXISTS`` guards allow re-runs.

Revision ID: c71827b464f9
Revises: feed3e68ceb1
Create Date: 2026-09-28 09:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c71827b464f9"
down_revision: str | Sequence[str] | None = "feed3e68ceb1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    if op.get_bind().dialect.name == "postgresql":
        op.execute(sa.text("ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'self_user'"))
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS dosage_request (
                id            UUID PRIMARY KEY,
                patient_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
                plan_item_id  UUID NOT NULL REFERENCES plan_items (id) ON DELETE CASCADE,
                requested_by  UUID REFERENCES users (id) ON DELETE SET NULL,
                field_changes JSONB NOT NULL,
                note          VARCHAR(500),
                status        VARCHAR(32) NOT NULL DEFAULT 'pending',
                resolved_by   UUID REFERENCES users (id) ON DELETE SET NULL,
                resolved_at   TIMESTAMPTZ,
                created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
                client_request_id VARCHAR(64)
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_dosage_request_patient_status
                ON dosage_request (patient_id, status)
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE INDEX IF NOT EXISTS ix_dosage_request_status
                ON dosage_request (status)
            """
        )
    )
    # Outbox idempotency: one pending request per client_request_id.
    op.execute(
        sa.text(
            """
            CREATE UNIQUE INDEX IF NOT EXISTS uq_dosage_request_crid
                ON dosage_request (patient_id, client_request_id)
                WHERE client_request_id IS NOT NULL
            """
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS dosage_request"))
    # Postgres cannot remove a value from an enum type; 'self_user' stays in
    # user_role (harmless — the application stops emitting/accepting it).
