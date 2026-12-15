"""Account self-service: export, hard delete, consents."""

from datetime import UTC, datetime

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import (
    CareLink,
    FormEvent,
    PlanChange,
    Session,
    SessionRecording,
    SessionRep,
    User,
)
from tests.conftest import World, auth_headers
from tests.test_telemetry import (
    FAULTS,
    REP_SCORES,
    _post_session,
    _recording_body,
    _set_recording_consent,
)


async def test_consents_own_only(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")

    resp = await client.post(
        "/api/v1/consents",
        json={"consent_type": "data_processing", "granted": True, "version": "1.0"},
        headers=p1,
    )
    assert resp.status_code == 201
    assert resp.json()["consent_type"] == "data_processing"

    mine = await client.get("/api/v1/consents", headers=p1)
    assert len(mine.json()) == 1
    theirs = await client.get("/api/v1/consents", headers=p2)
    assert theirs.json() == []


async def test_export_contains_own_data(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
            "completed": True,
            "rep_results": [{"rep_index": 0, "peak_angle": 150.0, "valid": True}],
        },
        headers=p1,
    )
    await client.post(
        "/api/v1/pain-entries",
        json={"timing": "adhoc", "score": 4},
        headers=p1,
    )

    resp = await client.get("/api/v1/me/export", headers=p1)
    assert resp.status_code == 200
    data = resp.json()
    assert data["user"]["email"] == "patient1@test.dev"
    assert len(data["sessions"]) == 1
    assert len(data["sessions"][0]["rep_results"]) == 1
    assert len(data["pain_entries"]) == 1
    assert len(data["plans"]) == 1
    assert len(data["care_links"]["as_patient"]) == 2


async def test_export_includes_telemetry(client: AsyncClient, world: World) -> None:
    """Phase 5 tables appear in the export: form_event/session_rep rows,
    plan_change audit rows (patient as subject, clinician as actor), and
    session_recording metadata without the landmark payload."""
    assert world.plan is not None
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")

    status, session = await _post_session(
        client, p1, world.plan_items[0].id, crid="crid_rec", faults=FAULTS, rep_scores=REP_SCORES
    )
    assert status == 201, session
    await _set_recording_consent(client, p1, granted=True)
    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 201, resp.text

    # Clinician plan update → audit row with patient1 as subject.
    resp = await client.put(
        f"/api/v1/plans/{world.plan.id}", json={"status": "completed"}, headers=c1
    )
    assert resp.status_code == 200, resp.text

    resp = await client.get("/api/v1/me/export", headers=p1)
    assert resp.status_code == 200
    data = resp.json()

    assert sorted(e["fault_key"] for e in data["form_events"]) == [
        "knee_valgus",
        "tempo_too_fast",
    ]
    reps = sorted(data["session_reps"], key=lambda r: r["rep_index"])
    assert len(reps) == 2
    # _row_dump keeps floats numeric — only UUID/bytes are stringified.
    assert reps[0]["quality_score"] == 92.5
    assert isinstance(reps[0]["quality_score"], float)
    assert reps[1]["counted"] is False

    assert len(data["session_recordings"]) == 1
    rec = data["session_recordings"][0]
    assert rec["session_id"] == session["id"]
    assert rec["exercise_id"] == "seated_knee_extension"
    assert rec["frame_count"] == 3
    assert rec["fps"] == 15
    assert isinstance(rec["fps"], float)
    assert rec["truncated"] is False
    assert "created_at" in rec
    # Raw landmark payload is excluded; retrievable via the recording endpoint.
    assert rec["payload_included"] is False
    assert "payload" not in rec

    assert len(data["plan_changes"]) == 1
    change = data["plan_changes"][0]
    assert change["change_type"] == "update"
    assert change["patient_id"] == str(world.patient1.id)
    assert change["actor_id"] == str(world.clinician.id)

    # The clinician's own export lists the same audit row (as actor).
    clinician_data = (await client.get("/api/v1/me/export", headers=c1)).json()
    assert [c["id"] for c in clinician_data["plan_changes"]] == [change["id"]]


async def test_delete_patient_cascades(client: AsyncClient, world: World, db: AsyncSession) -> None:
    assert world.plan is not None
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    p1_id = world.patient1.id
    status, session = await _post_session(
        client, p1, world.plan_items[0].id, crid="crid_rec", faults=FAULTS, rep_scores=REP_SCORES
    )
    assert status == 201, session
    await _set_recording_consent(client, p1, granted=True)
    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 201, resp.text
    resp = await client.put(
        f"/api/v1/plans/{world.plan.id}", json={"status": "completed"}, headers=c1
    )
    assert resp.status_code == 200, resp.text

    resp = await client.delete("/api/v1/me", headers=p1)
    assert resp.status_code == 204

    # Account + owned data gone (FK cascades).
    users = (
        await db.execute(select(func.count()).select_from(User).where(User.id == p1_id))
    ).scalar_one()
    assert users == 0
    sessions = (
        await db.execute(
            select(func.count()).select_from(Session).where(Session.patient_id == p1_id)
        )
    ).scalar_one()
    assert sessions == 0
    links = (
        await db.execute(
            select(func.count()).select_from(CareLink).where(CareLink.patient_id == p1_id)
        )
    ).scalar_one()
    assert links == 0

    # Phase 5 telemetry rows are gone too — patient_id FK cascades cover
    # form_event, session_rep, session_recording and plan_change (subject).
    for model in (FormEvent, SessionRep, PlanChange, SessionRecording):
        count = (
            await db.execute(
                select(func.count()).select_from(model).where(model.patient_id == p1_id)
            )
        ).scalar_one()
        assert count == 0, model.__tablename__

    # Token no longer authenticates.
    assert (await client.get("/api/v1/auth/me", headers=p1)).status_code == 401


async def test_delete_caregiver_removes_links_only(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    caregiver_id = world.caregiver.id
    patient1_id = world.patient1.id
    resp = await client.delete("/api/v1/me", headers=cg)
    assert resp.status_code == 204

    # Caregiver's links removed; the patient's data untouched.
    links = (
        await db.execute(
            select(func.count())
            .select_from(CareLink)
            .where(CareLink.linked_user_id == caregiver_id)
        )
    ).scalar_one()
    assert links == 0
    assert (await db.get(User, patient1_id)) is not None


async def test_export_unauthenticated(client: AsyncClient) -> None:
    assert (await client.get("/api/v1/me/export")).status_code == 401
    assert (await client.delete("/api/v1/me")).status_code == 401


async def test_consent_requires_body_fields(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post("/api/v1/consents", json={"granted": True}, headers=p1)
    assert resp.status_code == 422
