"""Pain entries and the server-side alert rules."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Alert, Session, utcnow
from tests.conftest import World, auth_headers


async def _post_session(client: AsyncClient, headers: dict[str, str], item: uuid.UUID) -> str:
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(item),
            "started_at": datetime.now(UTC).isoformat(),
            "completed": True,
            "rep_results": [],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def _post_pain(
    client: AsyncClient,
    headers: dict[str, str],
    score: int,
    timing: str = "adhoc",
    session_id: str | None = None,
) -> tuple[int, dict[str, Any]]:
    resp = await client.post(
        "/api/v1/pain-entries",
        json={"session_id": session_id, "timing": timing, "score": score},
        headers=headers,
    )
    return resp.status_code, resp.json()


async def test_pain_entry_rbac(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")

    assert (await _post_pain(client, p1, 5))[0] == 201
    assert (await _post_pain(client, cg, 5))[0] == 403  # caregiver read-only
    assert (await _post_pain(client, c1, 5))[0] == 403
    assert (await _post_pain(client, p1, 11))[0] == 422  # score range


async def test_pain_entry_location(client: AsyncClient, world: World) -> None:
    """Optional ``location`` slug (e.g. "left_knee") round-trips."""
    p1 = await auth_headers(client, "patient1@test.dev")

    resp = await client.post(
        "/api/v1/pain-entries",
        json={"timing": "adhoc", "score": 4, "location": "left_knee"},
        headers=p1,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["location"] == "left_knee"

    # Omitted → NULL; over-long → 422.
    resp = await client.post(
        "/api/v1/pain-entries", json={"timing": "adhoc", "score": 4}, headers=p1
    )
    assert resp.status_code == 201
    assert resp.json()["location"] is None
    resp = await client.post(
        "/api/v1/pain-entries",
        json={"timing": "adhoc", "score": 4, "location": "x" * 65},
        headers=p1,
    )
    assert resp.status_code == 422

    # Location is visible on read.
    entries = (await client.get("/api/v1/pain-entries", headers=p1)).json()
    assert {e["location"] for e in entries} == {"left_knee", None}


async def test_high_pain_alert(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    await _post_pain(client, p1, 8, timing="adhoc")

    resp = await client.get("/api/v1/alerts", headers=p1)
    alerts = resp.json()
    assert any(a["type"] == "high_pain" and a["severity"] == "critical" for a in alerts)


async def test_pain_increase_alert(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    sid = await _post_session(client, p1, world.plan_items[0].id)
    await _post_pain(client, p1, 2, timing="before", session_id=sid)
    await _post_pain(client, p1, 6, timing="after", session_id=sid)  # delta 4 ≥ 3

    resp = await client.get("/api/v1/alerts", headers=p1)
    types = {a["type"] for a in resp.json()}
    assert "pain_increase" in types


async def test_no_pain_increase_below_threshold(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    sid = await _post_session(client, p1, world.plan_items[0].id)
    await _post_pain(client, p1, 3, timing="before", session_id=sid)
    await _post_pain(client, p1, 5, timing="after", session_id=sid)  # delta 2 < 3

    resp = await client.get("/api/v1/alerts", headers=p1)
    assert not any(a["type"] == "pain_increase" for a in resp.json())


async def test_safety_violations_alert(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
            "completed": True,
            "rep_results": [
                {"rep_index": i, "peak_angle": 100.0, "valid": False, "violations": ["ROM_LIMIT"]}
                for i in range(3)  # threshold default = 3
            ],
        },
        headers=p1,
    )
    assert resp.status_code == 201
    resp = await client.get("/api/v1/alerts", headers=p1)
    assert any(a["type"] == "safety_violations" for a in resp.json())


async def test_below_violation_threshold_no_alert(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
            "completed": True,
            "rep_results": [
                {"rep_index": i, "valid": False, "violations": ["X"]}
                for i in range(2)  # below threshold
            ],
        },
        headers=p1,
    )
    assert resp.status_code == 201
    resp = await client.get("/api/v1/alerts", headers=p1)
    assert not any(a["type"] == "safety_violations" for a in resp.json())


async def test_alerts_scoping_and_acknowledge(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    await _post_pain(client, p1, 9)
    alerts = (await client.get("/api/v1/alerts", headers=p1)).json()
    alert_id = alerts[0]["id"]

    # Caregiver (linked) sees it and may acknowledge.
    assert len((await client.get("/api/v1/alerts", headers=cg)).json()) >= 1
    resp = await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=cg)
    assert resp.status_code == 200
    assert resp.json()["acknowledged_by"] is not None

    # Patient cannot acknowledge; unlinked clinician cannot.
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=p1)
    ).status_code == 403
    assert (
        await client.post(f"/api/v1/alerts/{alert_id}/acknowledge", headers=c2)
    ).status_code == 403

    # Clinician sees linked patients' alerts but not unlinked patients'.
    assert len((await client.get("/api/v1/alerts", headers=c1)).json()) >= 1
    assert (
        await client.get(f"/api/v1/alerts?patient_id={world.patient3.id}", headers=c1)
    ).json() == []


async def test_inactivity_check_endpoint(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    admin = await auth_headers(client, "admin@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")

    # Make patient1's only completed session 5 days old; patient2/3 have none
    # but were just created → only patient1 alerts.
    old = Session(
        patient_id=world.patient1.id,
        plan_item_id=world.plan_items[0].id,
        started_at=utcnow() - timedelta(days=5),
        completed=True,
        summary={},
    )
    db.add(old)
    await db.commit()

    # Non-admin cannot run it.
    resp = await client.post("/api/v1/admin/check-inactivity", headers=p1)
    assert resp.status_code == 403

    resp = await client.post("/api/v1/admin/check-inactivity", headers=admin)
    assert resp.status_code == 200
    assert resp.json()["alerts_created"] == 1

    # Dedup: a second run creates nothing while unacknowledged.
    resp = await client.post("/api/v1/admin/check-inactivity", headers=admin)
    assert resp.json()["alerts_created"] == 0

    alert = (
        await db.execute(select(Alert).where(Alert.patient_id == world.patient1.id))
    ).scalar_one()
    assert alert.type.value == "inactivity"
