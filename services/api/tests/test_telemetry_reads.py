"""Phase 6 read APIs — session telemetry, patient fault-trends, plan changes."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import FormEvent, PlanChange, Session
from tests.conftest import World, auth_headers
from tests.test_telemetry import FAULTS, REP_SCORES, _post_session


async def _make_session(db: AsyncSession, world: World) -> Session:
    """A bare session row for patient1, for db-fixture telemetry inserts."""
    session = Session(
        patient_id=world.patient1.id,
        plan_item_id=world.plan_items[0].id,
        started_at=datetime.now(UTC),
        completed=True,
    )
    db.add(session)
    await db.commit()
    return session


def _form_event(
    session_id: uuid.UUID,
    patient_id: uuid.UUID,
    *,
    created_at: datetime | None = None,
    **overrides: Any,
) -> FormEvent:
    fields: dict[str, Any] = {
        "session_id": session_id,
        "patient_id": patient_id,
        "exercise_id": "seated_knee_extension",
        "fault_key": "knee_valgus",
        "severity": "warning",
        "occurred_at_ms": 1000,
    }
    fields.update(overrides)
    if created_at is not None:
        fields["created_at"] = created_at
    return FormEvent(**fields)


# --- GET /sessions/{id}/telemetry ----------------------------------------------


async def test_session_telemetry_read_happy_path(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    status, session = await _post_session(
        client, p1, world.plan_items[0].id, faults=FAULTS, rep_scores=REP_SCORES
    )
    assert status == 201, session

    resp = await client.get(f"/api/v1/sessions/{session['id']}/telemetry", headers=p1)
    assert resp.status_code == 200, resp.text
    out = resp.json()

    assert [f["fault_key"] for f in out["faults"]] == ["knee_valgus", "tempo_too_fast"]
    fault = out["faults"][0]
    assert fault["exercise_id"] == "seated_knee_extension"
    assert fault["severity"] == "warning"
    assert fault["joint_or_landmark"] == "left_knee"
    assert fault["rep_index"] == 0
    assert fault["occurred_at_ms"] == 1234
    assert fault["id"] and fault["created_at"]

    assert [r["rep_index"] for r in out["rep_scores"]] == [0, 1]
    rep = out["rep_scores"][1]
    assert rep["counted"] is False
    assert rep["quality_score"] == 40
    assert rep["fault_codes"] == ["tempo_too_fast"]


async def test_session_telemetry_empty(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id)

    resp = await client.get(f"/api/v1/sessions/{session['id']}/telemetry", headers=p1)
    assert resp.status_code == 200
    assert resp.json() == {"faults": [], "rep_scores": []}


async def test_session_telemetry_scoped_by_care_links(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    _, session = await _post_session(
        client, p1, world.plan_items[0].id, faults=FAULTS, rep_scores=REP_SCORES
    )
    url = f"/api/v1/sessions/{session['id']}/telemetry"

    # Patient's own, linked clinician, linked caregiver (derived telemetry,
    # not raw landmarks) → 200. Other patient + unlinked clinician → 403.
    assert (await client.get(url, headers=p1)).status_code == 200
    assert (await client.get(url, headers=c1)).status_code == 200
    assert (await client.get(url, headers=cg)).status_code == 200
    assert (await client.get(url, headers=p2)).status_code == 403
    assert (await client.get(url, headers=c2)).status_code == 403

    # Unknown session → 404.
    resp = await client.get(f"/api/v1/sessions/{uuid.uuid4()}/telemetry", headers=p1)
    assert resp.status_code == 404


# --- GET /patients/{id}/fault-trends -------------------------------------------


async def test_fault_trends_aggregates_and_windows(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    s1 = await _make_session(db, world)
    s2 = await _make_session(db, world)
    # Naive UTC — SQLite's DateTime storage drops tzinfo, so the serialized
    # last_occurred_at comes back naive.
    old_created = datetime.now(UTC).replace(tzinfo=None) - timedelta(days=40)

    db.add_all(
        [
            _form_event(s1.id, world.patient1.id),
            _form_event(s1.id, world.patient1.id, occurred_at_ms=2000),
            _form_event(s2.id, world.patient1.id),
            _form_event(s2.id, world.patient1.id, fault_key="tempo_too_fast", severity="info"),
            # Outside the default 30-day window.
            _form_event(s1.id, world.patient1.id, created_at=old_created),
        ]
    )
    await db.commit()

    url = f"/api/v1/patients/{world.patient1.id}/fault-trends"
    resp = await client.get(url, headers=c1)
    assert resp.status_code == 200, resp.text
    items = resp.json()["items"]
    assert len(items) == 2
    # Ordered by count desc: knee_valgus/warning has 3 in-window rows.
    assert items[0]["fault_key"] == "knee_valgus"
    assert items[0]["severity"] == "warning"
    assert items[0]["count"] == 3
    assert items[0]["sessions_affected"] == 2
    assert datetime.fromisoformat(items[0]["last_occurred_at"]) > old_created
    assert items[1]["fault_key"] == "tempo_too_fast"
    assert items[1]["count"] == 1
    assert items[1]["sessions_affected"] == 1

    # A wider window picks up the old row.
    resp = await client.get(url, params={"days": 365}, headers=c1)
    assert resp.status_code == 200
    knee = next(i for i in resp.json()["items"] if i["fault_key"] == "knee_valgus")
    assert knee["count"] == 4


async def test_fault_trends_empty_and_scoped(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    url = f"/api/v1/patients/{world.patient1.id}/fault-trends"
    # Empty state — no form events yet.
    resp = await client.get(url, headers=p1)
    assert resp.status_code == 200
    assert resp.json() == {"items": []}

    # Self, linked caregiver OK; other patient + unlinked clinician → 403.
    assert (await client.get(url, headers=cg)).status_code == 200
    assert (await client.get(url, headers=p2)).status_code == 403
    assert (await client.get(url, headers=c2)).status_code == 403


async def test_fault_trends_days_bounds(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    url = f"/api/v1/patients/{world.patient1.id}/fault-trends"
    assert (await client.get(url, params={"days": 0}, headers=p1)).status_code == 422
    assert (await client.get(url, params={"days": 366}, headers=p1)).status_code == 422
    assert (await client.get(url, params={"days": 1}, headers=p1)).status_code == 200


# --- GET /plans/{id}/changes ----------------------------------------------------


async def test_plan_changes_read_and_ordering(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    assert world.plan is not None
    plan_id = world.plan.id
    now = datetime.now(UTC)
    db.add_all(
        [
            PlanChange(
                plan_id=plan_id,
                patient_id=world.patient1.id,
                actor_id=world.clinician.id,
                actor_role="clinician",
                change_type="create",
                payload={"start_date": "2026-09-21"},
                created_at=now - timedelta(hours=2),
            ),
            PlanChange(
                plan_id=plan_id,
                patient_id=world.patient1.id,
                actor_id=None,
                actor_role="admin",
                change_type="update",
                payload={"status": "completed"},
                created_at=now - timedelta(hours=1),
            ),
        ]
    )
    await db.commit()

    resp = await client.get(f"/api/v1/plans/{plan_id}/changes", headers=c1)
    assert resp.status_code == 200, resp.text
    out = resp.json()
    # Newest first.
    assert [c["change_type"] for c in out] == ["update", "create"]
    assert out[0]["actor_id"] is None
    assert out[0]["actor_role"] == "admin"
    assert out[0]["payload"] == {"status": "completed"}
    assert out[0]["id"] and out[0]["created_at"]
    assert out[1]["actor_id"] == str(world.clinician.id)


async def test_plan_changes_api_writes_show_up(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    body = {
        "patient_id": str(world.patient2.id),
        "start_date": "2026-09-21",
        "status": "active",
        "items": [
            {
                "exercise_template_id": str(world.templates["heel_slide"].id),
                "sets": 2,
                "reps": 10,
            }
        ],
    }
    resp = await client.post("/api/v1/plans", json=body, headers=c1)
    assert resp.status_code == 201, resp.text
    plan_id = resp.json()["id"]

    resp = await client.get(f"/api/v1/plans/{plan_id}/changes", headers=c1)
    assert resp.status_code == 200
    out = resp.json()
    assert len(out) == 1
    assert out[0]["change_type"] == "create"
    assert out[0]["actor_role"] == "clinician"


async def test_plan_changes_scoped(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    assert world.plan is not None
    url = f"/api/v1/plans/{world.plan.id}/changes"

    # Empty audit trail on the fixture plan → 200 with [].
    resp = await client.get(url, headers=p1)
    assert resp.status_code == 200
    assert resp.json() == []

    # Audit metadata — caregivers included (unlike recordings).
    assert (await client.get(url, headers=c1)).status_code == 200
    assert (await client.get(url, headers=cg)).status_code == 200
    assert (await client.get(url, headers=p2)).status_code == 403
    assert (await client.get(url, headers=c2)).status_code == 403

    # Unknown plan → 404.
    resp = await client.get(f"/api/v1/plans/{uuid.uuid4()}/changes", headers=p1)
    assert resp.status_code == 404
