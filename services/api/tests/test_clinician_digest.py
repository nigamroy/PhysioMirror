"""Phase 7 — ``GET /api/v1/clinician/digest``: per-patient batched overview
for the calling clinician, aggregated across linked patients."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Alert, AlertSeverity, AlertType, utcnow
from tests.conftest import World, auth_headers


async def _post_session(
    client: AsyncClient,
    headers: dict[str, str],
    plan_item_id: uuid.UUID,
    started_at: datetime,
    rep_scores: list[dict[str, Any]] | None = None,
) -> str:
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(plan_item_id),
            "started_at": started_at.isoformat(),
            "completed": True,
            "rep_scores": rep_scores or [],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def _seed_digest_world(client: AsyncClient, world: World, db: AsyncSession) -> None:
    """Two linked patients with sessions, rep scores, a pending dosage
    request and open/acknowledged alerts."""
    assert world.plan is not None
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    now = datetime.now(UTC)

    # patient1: one recent session (rep scores 90 + 70 → mean 80) and one
    # 10-day-old session whose rep score must NOT enter the 7-day mean.
    item1, item2 = world.plan_items[0].id, world.plan_items[1].id
    await _post_session(
        client,
        p1,
        item1,
        now,
        rep_scores=[
            {"rep_index": 0, "counted": True, "quality_score": 90},
            {"rep_index": 1, "counted": True, "quality_score": 70},
        ],
    )
    await _post_session(
        client,
        p1,
        item2,
        now - timedelta(days=10),
        rep_scores=[{"rep_index": 0, "counted": True, "quality_score": 10}],
    )

    # patient2: a plan (clinician-authored) + one recent session.
    resp = await client.post(
        "/api/v1/plans",
        json={
            "patient_id": str(world.patient2.id),
            "start_date": "2026-09-20",
            "status": "active",
            "items": [
                {
                    "exercise_template_id": str(world.templates["heel_slide"].id),
                    "sets": 2,
                    "reps": 10,
                }
            ],
        },
        headers=c1,
    )
    assert resp.status_code == 201, resp.text
    p2_item = resp.json()["items"][0]["id"]
    await _post_session(
        client,
        p2,
        uuid.UUID(p2_item),
        now - timedelta(days=2),
        rep_scores=[{"rep_index": 0, "counted": True, "quality_score": 60}],
    )

    # Pending dosage request for patient1 via the linked caregiver.
    resp = await client.post(
        f"/api/v1/patients/{world.patient1.id}/dosage-requests",
        json={
            "plan_item_id": str(item1),
            "field_changes": {"sets": 4},
            "note": "progress?",
        },
        headers=cg,
    )
    assert resp.status_code == 201, resp.text

    # Alerts: patient1 → 2 open + 1 acknowledged; patient2 → 1 open.
    db.add_all(
        [
            Alert(
                patient_id=world.patient1.id,
                type=AlertType.HIGH_PAIN,
                severity=AlertSeverity.CRITICAL,
                payload={},
            ),
            Alert(
                patient_id=world.patient1.id,
                type=AlertType.INACTIVITY,
                severity=AlertSeverity.INFO,
                payload={},
            ),
            Alert(
                patient_id=world.patient1.id,
                type=AlertType.SAFETY_VIOLATIONS,
                severity=AlertSeverity.WARNING,
                payload={},
                acknowledged_by=world.clinician.id,
                acknowledged_at=utcnow(),
            ),
            Alert(
                patient_id=world.patient2.id,
                type=AlertType.INACTIVITY,
                severity=AlertSeverity.INFO,
                payload={},
            ),
        ]
    )
    await db.commit()


async def test_digest_aggregation(client: AsyncClient, world: World, db: AsyncSession) -> None:
    await _seed_digest_world(client, world, db)
    c1 = await auth_headers(client, "clinician@test.dev")

    resp = await client.get("/api/v1/clinician/digest", headers=c1)
    assert resp.status_code == 200, resp.text
    rows = {p["patient_id"]: p for p in resp.json()["patients"]}
    assert set(rows) == {str(world.patient1.id), str(world.patient2.id)}

    p1 = rows[str(world.patient1.id)]
    assert p1["name"] == "patient1@test.dev"
    assert p1["sessions_last_7d"] == 1
    assert p1["mean_quality_last_7d"] == 80.0
    assert p1["pending_dosage_requests"] == 1
    assert p1["open_alerts"] == 2
    assert p1["last_session_at"] is not None
    # The recent session (not the 10-day-old one) is the last one. SQLite
    # returns naive datetimes, so compare against a naive cutoff.
    last = datetime.fromisoformat(p1["last_session_at"])
    assert last > datetime.now(UTC).replace(tzinfo=None) - timedelta(days=1)

    p2 = rows[str(world.patient2.id)]
    assert p2["sessions_last_7d"] == 1
    assert p2["mean_quality_last_7d"] == 60.0
    assert p2["pending_dosage_requests"] == 0
    assert p2["open_alerts"] == 1


async def test_digest_empty_and_rbac(client: AsyncClient, world: World) -> None:
    # Unlinked clinician → empty list.
    c2 = await auth_headers(client, "clinician2@test.dev")
    resp = await client.get("/api/v1/clinician/digest", headers=c2)
    assert resp.status_code == 200
    assert resp.json() == {"patients": []}

    # Non-clinicians → 403.
    for headers in (
        await auth_headers(client, "patient1@test.dev"),
        await auth_headers(client, "caregiver@test.dev"),
        await auth_headers(client, "admin@test.dev"),
    ):
        assert (await client.get("/api/v1/clinician/digest", headers=headers)).status_code == 403


async def test_digest_patient_with_no_activity(client: AsyncClient, world: World) -> None:
    """A linked patient with no sessions/requests/alerts still appears with
    zeroed counts and null aggregates."""
    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.get("/api/v1/clinician/digest", headers=c1)
    assert resp.status_code == 200
    rows = {p["patient_id"]: p for p in resp.json()["patients"]}
    p2 = rows[str(world.patient2.id)]
    assert p2["sessions_last_7d"] == 0
    assert p2["mean_quality_last_7d"] is None
    assert p2["pending_dosage_requests"] == 0
    assert p2["open_alerts"] == 0
    assert p2["last_session_at"] is None
