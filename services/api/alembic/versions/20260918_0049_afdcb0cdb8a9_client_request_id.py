"""client_request_id idempotency keys

Adds a nullable ``client_request_id`` column to ``sessions`` and
``pain_entries``, each with a UNIQUE index. Both Postgres and SQLite treat
NULLs as distinct in unique indexes, so rows without an idempotency key
never conflict — no partial index needed.

Revision ID: afdcb0cdb8a9
Revises: e2d959dd0203
Create Date: 2026-09-18 00:49:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "afdcb0cdb8a9"
down_revision: str | Sequence[str] | None = "e2d959dd0203"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "sessions",
        sa.Column("client_request_id", sa.String(length=64), nullable=True),
    )
    op.create_index(
        op.f("ix_sessions_client_request_id"),
        "sessions",
        ["client_request_id"],
        unique=True,
    )
    op.add_column(
        "pain_entries",
        sa.Column("client_request_id", sa.String(length=64), nullable=True),
    )
    op.create_index(
        op.f("ix_pain_entries_client_request_id"),
        "pain_entries",
        ["client_request_id"],
        unique=True,
    )


def downgrade() -> None:
    op.drop_index(op.f("ix_pain_entries_client_request_id"), table_name="pain_entries")
    op.drop_column("pain_entries", "client_request_id")
    op.drop_index(op.f("ix_sessions_client_request_id"), table_name="sessions")
    op.drop_column("sessions", "client_request_id")
