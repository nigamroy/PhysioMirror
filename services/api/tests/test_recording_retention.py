"""Phase 8 — DPDP retention on session_recording.

Rows get ``expires_at = upload + RECORDING_RETENTION_DAYS`` (default 90).
Expired recordings read as 404 and are deleted by
``POST /admin/purge-recordings``.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import SessionRecording
from tests.conftest import World, auth_headers
from tests.test_telemetry import (
    _post_session,
    _recording_body,
    _set_recording_consent,
)


async def _upload_recording(
    client: AsyncClient, world: World, headers: dict[str, str], crid: str
) -> dict[str, Any]:
    status, session = await _post_session(
        client, headers, world.plan_items[0].id, crid=crid
    )
    assert status == 201, session
    await _set_recording_consent(client, headers, granted=True)
    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording",
        json=_recording_body(session_id=crid),
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    body: dict[str, Any] = resp.json()
    return body


async def test_recording_retention_default(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    rec = await _upload_recording(client, world, p1, "crid_ret1")
    assert rec["expires_at"] is not None
    created = datetime.fromisoformat(rec["created_at"])
    expires = datetime.fromisoformat(rec["expires_at"])
    delta = expires - created
    # Default retention: ~90 days from upload.
    assert timedelta(days=89) < delta < timedelta(days=91)


async def test_expired_recording_reads_404(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    rec = await _upload_recording(client, world, p1, "crid_ret2")
    url = f"/api/v1/sessions/{rec['session_id']}/recording"
    assert (await client.get(url, headers=c1)).status_code == 200

    recording = (
        await db.execute(
            select(SessionRecording).where(SessionRecording.id == uuid.UUID(rec["id"]))
        )
    ).scalar_one()
    recording.expires_at = datetime.now(UTC) - timedelta(days=1)
    await db.commit()

    assert (await client.get(url, headers=p1)).status_code == 404
    assert (await client.get(url, headers=c1)).status_code == 404


async def test_purge_recordings_deletes_only_expired(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    admin = await auth_headers(client, "admin@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")

    expired = await _upload_recording(client, world, p1, "crid_ret3")
    fresh = await _upload_recording(client, world, p1, "crid_ret4")

    row = (
        await db.execute(
            select(SessionRecording).where(
                SessionRecording.id == uuid.UUID(expired["id"])
            )
        )
    ).scalar_one()
    row.expires_at = datetime.now(UTC) - timedelta(days=1)
    await db.commit()

    # Admin-only.
    assert (
        await client.post("/api/v1/admin/purge-recordings", headers=c1)
    ).status_code == 403
    assert (
        await client.post("/api/v1/admin/purge-recordings", headers=p1)
    ).status_code == 403

    resp = await client.post("/api/v1/admin/purge-recordings", headers=admin)
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"recordings_purged": 1}

    remaining = (
        (await db.execute(select(SessionRecording.id))).scalars().all()
    )
    assert remaining == [uuid.UUID(fresh["id"])]

    # Idempotent — nothing left to purge.
    resp = await client.post("/api/v1/admin/purge-recordings", headers=admin)
    assert resp.json() == {"recordings_purged": 0}

    # Sanity: the fresh recording still serves.
    assert (
        await client.get(
            f"/api/v1/sessions/{fresh['session_id']}/recording", headers=c1
        )
    ).status_code == 200


async def test_export_still_includes_recording_metadata(
    client: AsyncClient, world: World
) -> None:
    """The export path keeps working — metadata only, now with expires_at."""
    p1 = await auth_headers(client, "patient1@test.dev")
    rec = await _upload_recording(client, world, p1, "crid_ret5")
    resp = await client.get("/api/v1/me/export", headers=p1)
    assert resp.status_code == 200
    recordings = resp.json()["session_recordings"]
    assert len(recordings) == 1
    assert recordings[0]["id"] == rec["id"]
    assert recordings[0]["expires_at"] is not None
    assert recordings[0]["payload_included"] is False
