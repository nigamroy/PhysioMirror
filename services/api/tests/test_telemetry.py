"""Phase 5 telemetry — derived fault/rep ingest on the session upload, the
consented landmark-recording endpoints, and the plan_change audit log."""

import uuid
from datetime import UTC, datetime
from typing import Any

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import FormEvent, PlanChange, SessionRecording, SessionRep
from tests.conftest import World, auth_headers

FAULTS: list[dict[str, Any]] = [
    {
        "exercise_id": "seated_knee_extension",
        "fault_key": "knee_valgus",
        "severity": "warning",
        "joint_or_landmark": "left_knee",
        "rep_index": 0,
        "occurred_at_ms": 1234,
    },
    {
        "exercise_id": "seated_knee_extension",
        "fault_key": "tempo_too_fast",
        "severity": "info",
        "rep_index": 1,
        "occurred_at_ms": 2400,
    },
]

REP_SCORES: list[dict[str, Any]] = [
    {"rep_index": 0, "counted": True, "quality_score": 92.5, "fault_codes": []},
    {
        "rep_index": 1,
        "counted": False,
        "quality_score": 40,
        "fault_codes": ["tempo_too_fast"],
    },
]


async def _post_session(
    client: AsyncClient,
    headers: dict[str, str],
    plan_item_id: uuid.UUID,
    crid: str | None = None,
    **extra: Any,
) -> tuple[int, dict[str, Any]]:
    body: dict[str, Any] = {
        "plan_item_id": str(plan_item_id),
        "started_at": datetime.now(UTC).isoformat(),
        "completed": True,
        "summary": {"completedReps": 2},
        **extra,
    }
    if crid is not None:
        body["client_request_id"] = crid
    resp = await client.post("/api/v1/sessions", json=body, headers=headers)
    return resp.status_code, resp.json()


def _recording_body(
    exercise_id: str = "seated_knee_extension",
    session_id: str = "crid_rec",
    pad_bytes: int = 0,
) -> dict[str, Any]:
    """A mobile ``RecordedSession`` payload (fixture format + metadata)."""
    landmark = {"x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.9}
    return {
        "exerciseId": exercise_id,
        "scenario": "recorded",
        "fps": 15,
        "expected": {"pad": "x" * pad_bytes} if pad_bytes else {},
        "sessionId": session_id,
        "recordedAtMs": 1_726_000_000_000,
        "uploadable": True,
        "truncated": False,
        "repRanges": [{"repIndex": 0, "startIndex": 0, "endIndex": 2}],
        "frames": [{"landmarks": [landmark] * 33, "timestampMs": ts} for ts in (0, 66, 133)],
    }


async def _set_recording_consent(
    client: AsyncClient, headers: dict[str, str], granted: bool
) -> None:
    resp = await client.post(
        "/api/v1/consents",
        json={"consent_type": "recording_upload", "granted": granted, "version": "1.0"},
        headers=headers,
    )
    assert resp.status_code == 201, resp.text


async def test_session_ingest_persists_telemetry(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    status, body = await _post_session(
        client, p1, world.plan_items[0].id, faults=FAULTS, rep_scores=REP_SCORES
    )
    assert status == 201, body

    session_id = uuid.UUID(body["id"])
    events = (
        (await db.execute(select(FormEvent).where(FormEvent.session_id == session_id)))
        .scalars()
        .all()
    )
    assert len(events) == 2
    assert events[0].patient_id == world.patient1.id
    assert events[0].fault_key == "knee_valgus"
    assert events[0].severity == "warning"
    assert events[0].occurred_at_ms == 1234

    reps = (
        (await db.execute(select(SessionRep).where(SessionRep.session_id == session_id)))
        .scalars()
        .all()
    )
    assert len(reps) == 2
    assert reps[1].counted is False
    assert reps[1].quality_score == 40
    assert reps[1].fault_codes == ["tempo_too_fast"]


async def test_session_telemetry_dedupes_on_retry(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    """An outbox retry (same client_request_id) must not duplicate the
    telemetry children — the dedupe hit returns before any insert."""
    p1 = await auth_headers(client, "patient1@test.dev")
    kwargs: dict[str, Any] = {"faults": FAULTS, "rep_scores": REP_SCORES}

    status1, out1 = await _post_session(
        client, p1, world.plan_items[0].id, crid="crid_telemetry", **kwargs
    )
    assert status1 == 201, out1
    status2, out2 = await _post_session(
        client, p1, world.plan_items[0].id, crid="crid_telemetry", **kwargs
    )
    assert status2 == 200
    assert out2 == out1

    session_id = uuid.UUID(out1["id"])
    assert (
        await db.scalar(
            select(func.count()).select_from(FormEvent).where(FormEvent.session_id == session_id)
        )
    ) == 2
    assert (
        await db.scalar(
            select(func.count()).select_from(SessionRep).where(SessionRep.session_id == session_id)
        )
    ) == 2


async def test_session_telemetry_bounds(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    bad_fault = {**FAULTS[0], "occurred_at_ms": -5}
    status, _ = await _post_session(client, p1, world.plan_items[0].id, faults=[bad_fault])
    assert status == 422
    bad_rep = {"rep_index": 0, "counted": True, "quality_score": 140, "fault_codes": []}
    status, _ = await _post_session(client, p1, world.plan_items[0].id, rep_scores=[bad_rep])
    assert status == 422


async def test_recording_upload_requires_consent(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")

    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 403

    # An explicit denial also blocks, and is the deciding row when later
    # grants exist is covered by the happy-path ordering (latest wins).
    await _set_recording_consent(client, p1, granted=False)
    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 403


async def test_recording_upload_and_read_happy_path(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p1, granted=True)

    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 201, resp.text
    out = resp.json()
    assert out["session_id"] == session["id"]
    assert out["exercise_id"] == "seated_knee_extension"
    assert out["frame_count"] == 3
    assert out["fps"] == 15
    assert out["truncated"] is False
    assert out["uploadable_at_submit"] is True
    assert out["rep_ranges"] == [{"repIndex": 0, "startIndex": 0, "endIndex": 2}]
    # Stored payload is the fixture-format JSON — frames round-trip.
    assert len(out["payload"]["frames"]) == 3
    assert out["payload"]["scenario"] == "recorded"

    # One row in the table, owned by the patient.
    row = (
        await db.execute(
            select(SessionRecording).where(SessionRecording.session_id == uuid.UUID(session["id"]))
        )
    ).scalar_one()
    assert row.patient_id == world.patient1.id

    # Patient can read it back.
    resp = await client.get(f"/api/v1/sessions/{session['id']}/recording", headers=p1)
    assert resp.status_code == 200
    assert resp.json()["id"] == out["id"]


async def test_recording_wrong_patient_and_missing_session(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p2, granted=True)

    # patient2 uploads against patient1's session → 403.
    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p2
    )
    assert resp.status_code == 403
    # And cannot read one either (none exists → 404; upload a real one first).
    await _set_recording_consent(client, p1, granted=True)
    await client.post(
        f"/api/v1/sessions/{session['id']}/recording", json=_recording_body(), headers=p1
    )
    resp = await client.get(f"/api/v1/sessions/{session['id']}/recording", headers=p2)
    assert resp.status_code == 403

    # Unknown session → 404.
    resp = await client.post(
        f"/api/v1/sessions/{uuid.uuid4()}/recording", json=_recording_body(), headers=p1
    )
    assert resp.status_code == 404
    resp = await client.get(f"/api/v1/sessions/{uuid.uuid4()}/recording", headers=p1)
    assert resp.status_code == 404


async def test_recording_size_cap(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p1, granted=True)

    resp = await client.post(
        f"/api/v1/sessions/{session['id']}/recording",
        json=_recording_body(pad_bytes=9 * 1024 * 1024),
        headers=p1,
    )
    assert resp.status_code == 413


async def test_recording_duplicate_conflict(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p1, granted=True)

    url = f"/api/v1/sessions/{session['id']}/recording"
    assert (await client.post(url, json=_recording_body(), headers=p1)).status_code == 201
    assert (await client.post(url, json=_recording_body(), headers=p1)).status_code == 409


async def test_recording_exercise_and_session_id_mismatch(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p1, granted=True)
    url = f"/api/v1/sessions/{session['id']}/recording"

    # exerciseId must match the session's plan-item exercise.
    resp = await client.post(url, json=_recording_body(exercise_id="heel_slide"), headers=p1)
    assert resp.status_code == 422

    # sessionId must equal the session upload's client_request_id.
    resp = await client.post(url, json=_recording_body(session_id="crid_other"), headers=p1)
    assert resp.status_code == 422


async def test_recording_read_scoped_by_care_links(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    _, session = await _post_session(client, p1, world.plan_items[0].id, crid="crid_rec")
    await _set_recording_consent(client, p1, granted=True)
    url = f"/api/v1/sessions/{session['id']}/recording"
    assert (await client.post(url, json=_recording_body(), headers=p1)).status_code == 201

    # Linked clinician may read; caregivers are logistics-only (plan D4) and
    # cannot read raw landmark recordings; unlinked clinician may not.
    # Writes stay patient-only.
    assert (await client.get(url, headers=c1)).status_code == 200
    assert (await client.get(url, headers=cg)).status_code == 403
    assert (await client.get(url, headers=c2)).status_code == 403
    assert (await client.post(url, json=_recording_body(), headers=c1)).status_code == 403


async def test_plan_change_audit_log(client: AsyncClient, world: World, db: AsyncSession) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    body = {
        "patient_id": str(world.patient2.id),
        "start_date": "2026-09-21",
        "status": "active",
        "items": [
            {
                "exercise_template_id": str(world.templates["heel_slide"].id),
                "side": "left",
                "sets": 2,
                "reps": 10,
                "frequency_per_day": 1,
                "parameter_overrides": {"minAngleDeg": 100},
            }
        ],
    }
    resp = await client.post("/api/v1/plans", json=body, headers=c1)
    assert resp.status_code == 201, resp.text
    plan_id = uuid.UUID(resp.json()["id"])

    changes = (
        (
            await db.execute(
                select(PlanChange)
                .where(PlanChange.plan_id == plan_id)
                .order_by(PlanChange.created_at)
            )
        )
        .scalars()
        .all()
    )
    assert len(changes) == 1
    assert changes[0].change_type == "create"
    assert changes[0].actor_id == world.clinician.id
    assert changes[0].actor_role == "clinician"
    assert changes[0].patient_id == world.patient2.id
    assert changes[0].payload["patient_id"] == str(world.patient2.id)

    resp = await client.put(f"/api/v1/plans/{plan_id}", json={"status": "completed"}, headers=c1)
    assert resp.status_code == 200, resp.text
    changes = (
        (
            await db.execute(
                select(PlanChange)
                .where(PlanChange.plan_id == plan_id)
                .order_by(PlanChange.created_at)
            )
        )
        .scalars()
        .all()
    )
    assert len(changes) == 2
    assert changes[1].change_type == "update"
    assert changes[1].payload == {"status": "completed"}
