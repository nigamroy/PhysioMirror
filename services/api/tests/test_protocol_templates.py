"""Phase 8 — protocol_template: prescriber catalog + apply-to-plan.

``GET /protocol-templates`` is clinician/admin only; applying a protocol
replaces a plan's items with the protocol's week-1 items and writes a
``plan_change`` audit row. ``client_request_id`` dedupes retries.
"""

import uuid
from typing import Any

from httpx import AsyncClient
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import PlanChange, ProtocolTemplate
from tests.conftest import World, auth_headers
from tests.test_self_user import _register


def _weeks(*item_sets: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [{"week": i + 1, "items": items} for i, items in enumerate(item_sets)]


def _item(key: str, **over: Any) -> dict[str, Any]:
    return {
        "exercise_template_key": key,
        "sets": 3,
        "reps": 10,
        "hold_seconds": 0,
        "frequency_per_day": 2,
        **over,
    }


async def _add_protocol(
    db: AsyncSession,
    key: str = "tka_standard",
    weeks: list[dict[str, Any]] | None = None,
) -> ProtocolTemplate:
    protocol = ProtocolTemplate(
        key=key,
        indication="Total knee arthroplasty",
        name="Standard TKA early rehab",
        weeks=weeks
        or _weeks(
            [_item("heel_slide"), _item("seated_knee_extension", sets=2)],
            [_item("heel_slide", reps=12)],
        ),
        clinician_reviewed=False,
    )
    db.add(protocol)
    await db.commit()
    return protocol


async def test_protocol_list_and_get(client: AsyncClient, world: World, db: AsyncSession) -> None:
    protocol = await _add_protocol(db)
    c1 = await auth_headers(client, "clinician@test.dev")
    admin = await auth_headers(client, "admin@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    self_h, _ = await _register(client, "self@x.dev")

    resp = await client.get("/api/v1/protocol-templates", headers=c1)
    assert resp.status_code == 200
    out = resp.json()
    assert [t["key"] for t in out] == ["tka_standard"]
    assert out[0]["clinician_reviewed"] is False
    assert out[0]["weeks"][0]["items"][0]["exercise_template_key"] == "heel_slide"

    assert (await client.get("/api/v1/protocol-templates", headers=admin)).status_code == 200
    # Patients, caregivers and self-serve users are not prescribers.
    for headers in (p1, cg, self_h):
        assert (await client.get("/api/v1/protocol-templates", headers=headers)).status_code == 403

    # Get by id and by key; unknown → 404.
    assert (
        await client.get(f"/api/v1/protocol-templates/{protocol.id}", headers=c1)
    ).status_code == 200
    by_key = await client.get("/api/v1/protocol-templates/tka_standard", headers=c1)
    assert by_key.status_code == 200
    assert by_key.json()["id"] == str(protocol.id)
    assert (
        await client.get("/api/v1/protocol-templates/nope", headers=c1)
    ).status_code == 404
    # Detail is also prescriber-only.
    assert (
        await client.get(f"/api/v1/protocol-templates/{protocol.id}", headers=p1)
    ).status_code == 403


async def test_apply_protocol_replaces_items(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    protocol = await _add_protocol(db)
    c1 = await auth_headers(client, "clinician@test.dev")
    assert world.plan is not None
    assert len(world.plan_items) == 2

    resp = await client.post(
        f"/api/v1/plans/{world.plan.id}/apply-protocol",
        json={"protocol_template_id": "tka_standard", "start_date": "2026-10-06"},
        headers=c1,
    )
    assert resp.status_code == 200, resp.text
    plan = resp.json()
    assert plan["id"] == str(world.plan.id)
    assert plan["start_date"] == "2026-10-06"
    # Week-1 items replaced the previous two items.
    items = plan["items"]
    assert len(items) == 2
    by_key = {
        i["exercise_template_id"]: i for i in items
    }
    assert str(world.templates["heel_slide"].id) in by_key
    assert str(world.templates["seated_knee_extension"].id) in by_key
    ske = by_key[str(world.templates["seated_knee_extension"].id)]
    assert ske["sets"] == 2 and ske["reps"] == 10 and ske["frequency_per_day"] == 2

    # plan_change audit row recorded the apply.
    changes = (
        (await client.get(f"/api/v1/plans/{world.plan.id}/changes", headers=c1)).json()
    )
    apply_changes = [c for c in changes if c["change_type"] == "apply_protocol"]
    assert len(apply_changes) == 1
    assert apply_changes[0]["payload"]["protocol_template_id"] == str(protocol.id)
    assert apply_changes[0]["actor_role"] == "clinician"

    # Also resolvable by UUID.
    resp = await client.post(
        f"/api/v1/plans/{world.plan.id}/apply-protocol",
        json={"protocol_template_id": str(protocol.id)},
        headers=c1,
    )
    assert resp.status_code == 200, resp.text


async def test_apply_protocol_authz(client: AsyncClient, world: World, db: AsyncSession) -> None:
    await _add_protocol(db)
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    self_h, _ = await _register(client, "self@x.dev")
    assert world.plan is not None
    url = f"/api/v1/plans/{world.plan.id}/apply-protocol"
    body = {"protocol_template_id": "tka_standard"}

    # Patient, caregiver, unlinked clinician, self_user → 403.
    for headers in (p1, cg, c2, self_h):
        assert (await client.post(url, json=body, headers=headers)).status_code == 403


async def test_apply_protocol_errors_and_dedupe(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    await _add_protocol(db)
    await _add_protocol(
        db, key="bad_protocol", weeks=_weeks([_item("no_such_exercise")])
    )
    c1 = await auth_headers(client, "clinician@test.dev")
    assert world.plan is not None
    url = f"/api/v1/plans/{world.plan.id}/apply-protocol"

    # Unknown protocol → 404; unknown exercise key → 422; unknown plan → 404.
    assert (
        await client.post(url, json={"protocol_template_id": "nope"}, headers=c1)
    ).status_code == 404
    resp = await client.post(
        url, json={"protocol_template_id": "bad_protocol"}, headers=c1
    )
    assert resp.status_code == 422
    assert "no_such_exercise" in resp.json()["detail"]
    assert (
        await client.post(
            f"/api/v1/plans/{uuid.uuid4()}/apply-protocol",
            json={"protocol_template_id": "tka_standard"},
            headers=c1,
        )
    ).status_code == 404

    # client_request_id dedupes: a retry returns the applied plan without a
    # second plan_change row.
    body = {"protocol_template_id": "tka_standard", "client_request_id": "apply-1"}
    resp = await client.post(url, json=body, headers=c1)
    assert resp.status_code == 200, resp.text
    resp = await client.post(url, json=body, headers=c1)
    assert resp.status_code == 200, resp.text

    count = (
        await db.execute(
            select(func.count())
            .select_from(PlanChange)
            .where(
                PlanChange.plan_id == world.plan.id,
                PlanChange.change_type == "apply_protocol",
            )
        )
    ).scalar_one()
    assert count == 1
