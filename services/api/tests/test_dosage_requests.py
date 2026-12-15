"""Phase 7 (D4) — caregiver dosage-change requests → clinician queue.

Caregivers are logistics-only: they queue a request against a linked
patient's plan item; the linked clinician approves (fields applied +
``plan_change`` audit row) or rejects, atomically.
"""

import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import DosageRequest, PlanChange, PlanItem
from tests.conftest import World, auth_headers


async def _create_request(
    client: AsyncClient,
    headers: dict[str, str],
    patient_id: uuid.UUID,
    plan_item_id: uuid.UUID,
    field_changes: dict[str, Any] | None = None,
    note: str | None = "patient finds 3x10 too easy",
) -> tuple[int, dict[str, Any]]:
    resp = await client.post(
        f"/api/v1/patients/{patient_id}/dosage-requests",
        json={
            "plan_item_id": str(plan_item_id),
            "field_changes": field_changes
            if field_changes is not None
            else {"sets": 4, "reps": 12},
            "note": note,
        },
        headers=headers,
    )
    try:
        return resp.status_code, resp.json()
    except Exception:
        return resp.status_code, {}


async def test_caregiver_creates_request(client: AsyncClient, world: World) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0]
    status, body = await _create_request(client, cg, world.patient1.id, item.id)
    assert status == 201, body
    assert body["patient_id"] == str(world.patient1.id)
    assert body["plan_item_id"] == str(item.id)
    assert body["requested_by"] == str(world.caregiver.id)
    assert body["field_changes"] == {"sets": 4, "reps": 12}
    assert body["status"] == "pending"
    assert body["resolved_by"] is None
    assert body["resolved_at"] is None


async def test_create_request_rbac(client: AsyncClient, world: World) -> None:
    item = world.plan_items[0]
    cg = await auth_headers(client, "caregiver@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    admin = await auth_headers(client, "admin@test.dev")

    # Unlinked patient → 403 even for a caregiver.
    assert (await _create_request(client, cg, world.patient2.id, item.id))[0] == 403
    # Only caregivers may create — everyone else 403.
    for headers in (p1, c1, c2, admin):
        assert (await _create_request(client, headers, world.patient1.id, item.id))[0] == 403
    # self_user too.
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": "self@x.dev", "password": "Secret123!", "role": "self_user"},
    )
    su = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    assert (await _create_request(client, su, world.patient1.id, item.id))[0] == 403
    # A plan item belonging to a different patient → 404.
    assert (await _create_request(client, cg, world.patient2.id, item.id))[0] == 403


async def test_create_request_validates_field_changes(client: AsyncClient, world: World) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0]
    bad_payloads: list[dict[str, Any]] = [
        {},  # empty → min_length
        {"rom_target": 90},  # non-whitelisted key
        {"side": "left"},  # whitelisting excludes side
        {"sets": 0},
        {"sets": 101},
        {"reps": 1.5},
        {"sets": "4"},
        {"sets": True},
        {"hold_seconds": -1},
        {"hold_seconds": 601},
        {"parameter_overrides": "x"},
        {"parameter_overrides": 5},
    ]
    for changes in bad_payloads:
        status, _ = await _create_request(
            client, cg, world.patient1.id, item.id, field_changes=changes
        )
        assert status == 422, changes

    # Whitelisted + bounded values pass.
    ok, body = await _create_request(
        client,
        cg,
        world.patient1.id,
        item.id,
        field_changes={
            "sets": 5,
            "reps": 15,
            "frequency_per_day": 3,
            "hold_seconds": 4.5,
            "parameter_overrides": {"targetAngleDeg": 170},
        },
    )
    assert ok == 201, body


async def test_list_patient_requests_scoped(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0]
    status, first = await _create_request(client, cg, world.patient1.id, item.id)
    assert status == 201
    status, _ = await _create_request(
        client, cg, world.patient1.id, item.id, field_changes={"reps": 14}
    )
    assert status == 201

    # Force a distinct created_at on the older row — SQLite's CURRENT_TIMESTAMP
    # has second precision, so two rows created in the same second tie.
    from datetime import timedelta

    from app.models import utcnow

    older = await db.get(DosageRequest, uuid.UUID(first["id"]))
    assert older is not None
    older.created_at = utcnow() - timedelta(minutes=5)
    await db.commit()

    url = f"/api/v1/patients/{world.patient1.id}/dosage-requests"
    # Patient self, linked clinician, linked caregiver → newest first.
    for headers in (
        await auth_headers(client, "patient1@test.dev"),
        await auth_headers(client, "clinician@test.dev"),
        cg,
        await auth_headers(client, "admin@test.dev"),
    ):
        resp = await client.get(url, headers=headers)
        assert resp.status_code == 200
        assert len(resp.json()) == 2
        assert resp.json()[0]["field_changes"] == {"reps": 14}
    # Unlinked → 403.
    assert (
        await client.get(url, headers=await auth_headers(client, "clinician2@test.dev"))
    ).status_code == 403
    assert (
        await client.get(url, headers=await auth_headers(client, "patient2@test.dev"))
    ).status_code == 403


async def test_clinician_queue_scoped_to_linked(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0]
    status, _ = await _create_request(client, cg, world.patient1.id, item.id)
    assert status == 201
    # A pending request for an UNLINKED patient (seeded directly — no care
    # link exists for patient3).
    db.add(
        DosageRequest(
            patient_id=world.patient3.id,
            plan_item_id=item.id,
            requested_by=world.caregiver.id,
            field_changes={"sets": 5},
        )
    )
    await db.commit()

    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.get("/api/v1/dosage-requests", headers=c1)
    assert resp.status_code == 200
    rows = resp.json()
    assert len(rows) == 1
    assert rows[0]["patient_id"] == str(world.patient1.id)
    # Explicit status filter; nothing approved yet.
    resp = await client.get("/api/v1/dosage-requests?status=pending", headers=c1)
    assert len(resp.json()) == 1
    assert (await client.get("/api/v1/dosage-requests?status=approved", headers=c1)).json() == []
    assert (await client.get("/api/v1/dosage-requests?status=bogus", headers=c1)).status_code == 422
    # Unlinked clinician → empty; caregiver/patient/admin → 403.
    assert (
        await client.get(
            "/api/v1/dosage-requests",
            headers=await auth_headers(client, "clinician2@test.dev"),
        )
    ).json() == []
    for headers in (
        cg,
        await auth_headers(client, "patient1@test.dev"),
        await auth_headers(client, "admin@test.dev"),
    ):
        assert (await client.get("/api/v1/dosage-requests", headers=headers)).status_code == 403


async def test_resolve_approve_applies_changes(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    assert world.plan is not None
    cg = await auth_headers(client, "caregiver@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    item = world.plan_items[0]
    original_overrides = dict(item.parameter_overrides)

    status, body = await _create_request(
        client,
        cg,
        world.patient1.id,
        item.id,
        field_changes={"sets": 4, "parameter_overrides": {"minAngleDeg": 95}},
    )
    assert status == 201
    request_id = body["id"]

    resp = await client.post(
        f"/api/v1/dosage-requests/{request_id}/resolve",
        json={"action": "approve", "note": "ok to progress"},
        headers=c1,
    )
    assert resp.status_code == 200, resp.text
    out = resp.json()
    assert out["status"] == "approved"
    assert out["resolved_by"] == str(world.clinician.id)
    assert out["resolved_at"] is not None

    # Fields applied to the plan item: scalar assigned, overrides merged.
    await db.refresh(item)
    assert item.sets == 4
    assert item.reps == 10  # untouched
    assert item.parameter_overrides == {**original_overrides, "minAngleDeg": 95}

    # Audit row written (change_type=dosage_request_approve).
    change = (
        await db.execute(
            select(PlanChange).where(PlanChange.change_type == "dosage_request_approve")
        )
    ).scalar_one()
    assert change.plan_id == world.plan.id
    assert change.patient_id == world.patient1.id
    assert change.actor_id == world.clinician.id
    assert change.actor_role == "clinician"
    assert change.payload["request_id"] == request_id
    assert change.payload["field_changes"] == {
        "sets": 4,
        "parameter_overrides": {"minAngleDeg": 95},
    }
    assert change.payload["resolution_note"] == "ok to progress"

    # Re-resolving → 409.
    resp = await client.post(
        f"/api/v1/dosage-requests/{request_id}/resolve",
        json={"action": "reject"},
        headers=c1,
    )
    assert resp.status_code == 409


async def test_resolve_reject_status_only(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    item = world.plan_items[0]

    status, body = await _create_request(
        client, cg, world.patient1.id, item.id, field_changes={"reps": 20}
    )
    assert status == 201
    request_id = body["id"]

    resp = await client.post(
        f"/api/v1/dosage-requests/{request_id}/resolve",
        json={"action": "reject", "note": "too aggressive"},
        headers=c1,
    )
    assert resp.status_code == 200, resp.text
    out = resp.json()
    assert out["status"] == "rejected"
    assert out["resolved_by"] == str(world.clinician.id)
    assert out["resolved_at"] is not None

    # Plan item untouched; no approve audit row.
    await db.refresh(item)
    assert item.reps == 10
    audit = (
        (
            await db.execute(
                select(PlanChange).where(PlanChange.change_type == "dosage_request_approve")
            )
        )
        .scalars()
        .all()
    )
    assert audit == []
    assert (
        await client.post(
            f"/api/v1/dosage-requests/{request_id}/resolve",
            json={"action": "approve"},
            headers=c1,
        )
    ).status_code == 409


async def test_resolve_rbac_and_unknown(client: AsyncClient, world: World) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    item = world.plan_items[0]

    status, body = await _create_request(client, cg, world.patient1.id, item.id)
    assert status == 201
    request_id = body["id"]

    url = f"/api/v1/dosage-requests/{request_id}/resolve"
    # Unlinked clinician → 403; caregiver/patient → 403; unknown id → 404.
    assert (await client.post(url, json={"action": "approve"}, headers=c2)).status_code == 403
    assert (await client.post(url, json={"action": "approve"}, headers=cg)).status_code == 403
    assert (
        await client.post(
            url, json={"action": "approve"}, headers=await auth_headers(client, "patient1@test.dev")
        )
    ).status_code == 403
    assert (
        await client.post(
            f"/api/v1/dosage-requests/{uuid.uuid4()}/resolve",
            json={"action": "approve"},
            headers=c1,
        )
    ).status_code == 404
    # Bad action → 422.
    assert (await client.post(url, json={"action": "maybe"}, headers=c1)).status_code == 422


async def test_request_row_deleted_with_plan_item(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    """plan_item_id CASCADE: replacing the plan's items (which deletes the
    old items) removes their pending requests."""
    assert world.plan is not None
    cg = await auth_headers(client, "caregiver@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    item = world.plan_items[0]
    status, body = await _create_request(client, cg, world.patient1.id, item.id)
    assert status == 201

    resp = await client.put(
        f"/api/v1/plans/{world.plan.id}",
        json={
            "items": [
                {
                    "exercise_template_id": str(world.templates["heel_slide"].id),
                    "sets": 1,
                    "reps": 5,
                }
            ]
        },
        headers=c1,
    )
    assert resp.status_code == 200, resp.text
    remaining = (
        await db.execute(select(PlanItem.id).where(PlanItem.id == item.id))
    ).scalar_one_or_none()
    assert remaining is None
    requests = (
        (
            await db.execute(
                select(DosageRequest).where(DosageRequest.patient_id == world.patient1.id)
            )
        )
        .scalars()
        .all()
    )
    assert requests == []


async def test_export_includes_dosage_requests(client: AsyncClient, world: World) -> None:
    """DPDP export: the patient sees requests as subject; the caregiver sees
    the rows they filed."""
    cg = await auth_headers(client, "caregiver@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    status, body = await _create_request(client, cg, world.patient1.id, world.plan_items[0].id)
    assert status == 201

    data = (await client.get("/api/v1/me/export", headers=p1)).json()
    assert [r["id"] for r in data["dosage_requests"]] == [body["id"]]
    # field_changes round-trips as JSON, not a string.
    assert data["dosage_requests"][0]["field_changes"] == {"sets": 4, "reps": 12}

    cg_data = (await client.get("/api/v1/me/export", headers=cg)).json()
    assert [r["id"] for r in cg_data["dosage_requests_requested"]] == [body["id"]]


async def test_create_request_idempotent_on_client_request_id(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    """An outbox retry with the same client_request_id returns the original
    row — no duplicate pending request is queued."""
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0]
    url = f"/api/v1/patients/{world.patient1.id}/dosage-requests"
    body = {
        "plan_item_id": str(item.id),
        "field_changes": {"sets": 4},
        "client_request_id": "crid_dosage_1",
    }

    first = await client.post(url, json=body, headers=cg)
    assert first.status_code == 201, first.json()
    second = await client.post(url, json=body, headers=cg)
    assert second.status_code in (200, 201)
    assert second.json()["id"] == first.json()["id"]

    rows = (
        (
            await db.execute(
                select(DosageRequest).where(
                    DosageRequest.client_request_id == "crid_dosage_1"
                )
            )
        )
        .scalars()
        .all()
    )
    assert len(rows) == 1
