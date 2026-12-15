"""Phase 8 — ``clinical_only`` catalog enforcement.

``self_user`` accounts see and may prescribe only wellness-safe
(``clinical_only=false``) exercise templates; clinical templates are
clinician-prescriber content. The column defaults to true (fail closed).
"""

from typing import Any

from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import ExerciseTemplate
from tests.conftest import TEMPLATE_DEFINITION, World, auth_headers
from tests.test_self_user import _register


async def _add_clinical_template(
    db: AsyncSession, key: str = "wall_squat"
) -> ExerciseTemplate:
    """A clinical-only template (column default is true — fail closed, so
    this also covers rows that never set the flag)."""
    template = ExerciseTemplate(
        key=key, version=1, definition={**TEMPLATE_DEFINITION, "id": key}
    )
    db.add(template)
    await db.commit()
    return template


def _plan_body(patient_id: str, template_id: str) -> dict[str, Any]:
    return {
        "patient_id": patient_id,
        "start_date": "2026-10-05",
        "status": "active",
        "items": [
            {
                "exercise_template_id": template_id,
                "side": "both",
                "sets": 2,
                "reps": 8,
                "frequency_per_day": 1,
            }
        ],
    }


async def test_self_user_catalog_excludes_clinical(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    clinical = await _add_clinical_template(db)
    headers, _ = await _register(client, "self@x.dev")

    resp = await client.get("/api/v1/exercise-templates", headers=headers)
    assert resp.status_code == 200
    keys = {t["key"] for t in resp.json()}
    assert {"seated_knee_extension", "heel_slide"} <= keys
    assert clinical.key not in keys

    # Clinical template is invisible to self_user even by key/id (404).
    assert (
        await client.get(f"/api/v1/exercise-templates/{clinical.key}", headers=headers)
    ).status_code == 404
    assert (
        await client.get(f"/api/v1/exercise-templates/{clinical.id}", headers=headers)
    ).status_code == 404

    # A clinician still sees the full catalog.
    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.get("/api/v1/exercise-templates", headers=c1)
    assert clinical.key in {t["key"] for t in resp.json()}
    assert (
        await client.get(f"/api/v1/exercise-templates/{clinical.key}", headers=c1)
    ).status_code == 200


async def test_self_user_plan_rejects_clinical_template(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    clinical = await _add_clinical_template(db)
    headers, user_id = await _register(client, "self@x.dev")

    resp = await client.post(
        "/api/v1/plans",
        json=_plan_body(user_id, str(clinical.id)),
        headers=headers,
    )
    assert resp.status_code == 422, resp.text
    assert "clinician" in resp.json()["detail"].lower() or "supervision" in resp.json()[
        "detail"
    ].lower()

    # Same rejection on update — create a wellness plan, then try to swap in
    # the clinical template.
    wellness_id = str(world.templates["heel_slide"].id)
    resp = await client.post(
        "/api/v1/plans", json=_plan_body(user_id, wellness_id), headers=headers
    )
    assert resp.status_code == 201, resp.text
    plan_id = resp.json()["id"]

    resp = await client.put(
        f"/api/v1/plans/{plan_id}",
        json={
            "items": [
                {
                    "exercise_template_id": str(clinical.id),
                    "side": "both",
                    "sets": 2,
                    "reps": 8,
                }
            ]
        },
        headers=headers,
    )
    assert resp.status_code == 422, resp.text


async def test_clinician_plan_may_use_clinical_template(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    clinical = await _add_clinical_template(db)
    c1 = await auth_headers(client, "clinician@test.dev")

    resp = await client.post(
        "/api/v1/plans",
        json=_plan_body(str(world.patient1.id), str(clinical.id)),
        headers=c1,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["items"][0]["exercise_template_id"] == str(clinical.id)


async def test_self_user_wellness_plan_succeeds(
    client: AsyncClient, world: World
) -> None:
    headers, user_id = await _register(client, "self@x.dev")
    resp = await client.post(
        "/api/v1/plans",
        json=_plan_body(user_id, str(world.templates["heel_slide"].id)),
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["items"][0]["exercise_template_id"] == str(
        world.templates["heel_slide"].id
    )
