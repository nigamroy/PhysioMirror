"""ai_summaries + ai_cache tables

Mirrors ``services/worker-api/migrations/0003_ai.sql`` column-for-column,
adapted to Postgres types (``TEXT`` ISO timestamps → ``TIMESTAMPTZ``,
``TEXT`` session id → ``UUID`` FK). Idempotent: ``IF NOT EXISTS`` guards
allow re-runs.

- ``ai_summaries``: one LLM session summary per exercise session, keyed by
  session id so a repeat POST returns the cached row without a model call.
- ``ai_cache``: generic short-TTL key/value cache for insights / motivation /
  clinician briefs (key encodes scope + locale, ``created_at`` compared
  against the endpoint's TTL window).

Revision ID: b3c4a9f2e1d0
Revises: afdcb0cdb8a9
Create Date: 2026-09-18 01:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "b3c4a9f2e1d0"
down_revision: str | Sequence[str] | None = "afdcb0cdb8a9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS ai_summaries (
                session_id UUID PRIMARY KEY REFERENCES sessions (id) ON DELETE CASCADE,
                summary    TEXT NOT NULL,
                model      TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL
            )
            """
        )
    )
    op.execute(
        sa.text(
            """
            CREATE TABLE IF NOT EXISTS ai_cache (
                key        TEXT PRIMARY KEY,
                payload    TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL
            )
            """
        )
    )


def downgrade() -> None:
    op.execute(sa.text("DROP TABLE IF EXISTS ai_cache"))
    op.execute(sa.text("DROP TABLE IF EXISTS ai_summaries"))
