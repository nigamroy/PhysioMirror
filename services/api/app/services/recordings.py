"""Session-recording retention (DPDP): expiry checks and the purge sweep.

``session_recording.expires_at`` defaults to upload time +
``RECORDING_RETENTION_DAYS``. Expired rows read as 404 and are physically
deleted by ``POST /admin/purge-recordings`` (and could be swept by a
scheduled job calling :func:`purge_expired_recordings` directly).
"""

from datetime import UTC, datetime

from sqlalchemy import delete
from sqlalchemy.engine import CursorResult
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SessionRecording, utcnow


def _as_utc(dt: datetime) -> datetime:
    """Normalize a possibly-naive datetime to UTC (SQLite round-trips
    ``DateTime(timezone=True)`` values without tzinfo)."""
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=UTC)


def recording_expired(recording: SessionRecording, now: datetime | None = None) -> bool:
    """True when the recording is past its retention deadline."""
    return _as_utc(recording.expires_at) <= (now or utcnow())


async def purge_expired_recordings(db: AsyncSession, now: datetime | None = None) -> int:
    """Delete every expired ``session_recording`` row; returns the count."""
    result = await db.execute(
        delete(SessionRecording).where(SessionRecording.expires_at <= (now or utcnow()))
    )
    assert isinstance(result, CursorResult)
    return int(result.rowcount)
