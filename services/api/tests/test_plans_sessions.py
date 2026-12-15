"""Plans, exercise templates, and sessions — RBAC + behavior."""

import uuid
from datetime import UTC, datetime
from typing import Any

from httpx import AsyncClient

from tests.conftest import World, auth_headers


async def _post_session(
    client: AsyncClient,
    headers: dict[str, str],
    plan_item_id: uuid.UUID,
    rep_results: list[dict[str, Any]] | None = None,
    completed: bool = True,
) -> tuple[int, dict[str, Any]]:
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(plan_item_id),
            "started_at": datetime.now(UTC).isoformat(),
            "completed": completed,
            "summary": {"completedReps": 3},
            "rep_results": rep_results or [],
        },
        headers=headers,
    )
    return resp.status_code, resp.json()


async def test_exercise_templates(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.get("/api/v1/exercise-templates", headers=headers)
    assert resp.status_code == 200
    keys = {t["key"] for t in resp.json()}
    assert {"seated_knee_extension", "heel_slide"} <= keys

    tid = world.templates["seated_knee_extension"].id
    by_id = await client.get(f"/api/v1/exercise-templates/{tid}", headers=headers)
    assert by_id.status_code == 200
    by_key = await client.get("/api/v1/exercise-templates/seated_knee_extension", headers=headers)
    assert by_key.status_code == 200
    assert by_id.json()["id"] == by_key.json()["id"]

    missing = await client.get("/api/v1/exercise-templates/nope", headers=headers)
    assert missing.status_code == 404


async def test_create_plan_rbac(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    tmpl_id = str(world.templates["heel_slide"].id)

    body = {
        "patient_id": str(world.patient2.id),
        "start_date": "2026-09-16",
        "status": "active",
        "items": [
            {
                "exercise_template_id": tmpl_id,
                "side": "left",
                "sets": 2,
                "reps": 10,
                "frequency_per_day": 1,
                "parameter_overrides": {"minAngleDeg": 100},
            }
        ],
    }

    assert (await client.post("/api/v1/plans", json=body, headers=c1)).status_code == 201
    # Unlinked clinician → 403; caregiver and patient → 403.
    assert (await client.post("/api/v1/plans", json=body, headers=c2)).status_code == 403
    assert (await client.post("/api/v1/plans", json=body, headers=cg)).status_code == 403
    assert (await client.post("/api/v1/plans", json=body, headers=p2)).status_code == 403


async def test_update_plan_and_active_plan(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")

    assert world.plan is not None
    plan_id = str(world.plan.id)

    # Unlinked clinician cannot update.
    resp = await client.put(f"/api/v1/plans/{plan_id}", json={"status": "completed"}, headers=c2)
    assert resp.status_code == 403

    resp = await client.put(
        f"/api/v1/plans/{plan_id}",
        json={"end_date": "2026-12-31", "status": "active"},
        headers=c1,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["end_date"] == "2026-12-31"

    # Active plan visible to patient self.
    resp = await client.get("/api/v1/plans/active", headers=p1)
    assert resp.status_code == 200
    assert resp.json()["id"] == plan_id
    assert len(resp.json()["items"]) == 2

    # Staff roles must pass patient_id explicitly.
    resp = await client.get("/api/v1/plans/active", headers=cg)
    assert resp.status_code == 422

    # Linked caregiver via explicit patient_id.
    resp = await client.get(f"/api/v1/plans/active?patient_id={world.patient1.id}", headers=cg)
    assert resp.status_code == 200
    # Caregiver for unlinked patient → 403.
    resp = await client.get(f"/api/v1/plans/active?patient_id={world.patient2.id}", headers=cg)
    assert resp.status_code == 403


async def test_post_session_only_patient(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    item = world.plan_items[0].id

    status, body = await _post_session(client, p1, item)
    assert status == 201, body
    assert len(body["rep_results"]) == 0

    assert (await _post_session(client, c1, item))[0] == 403
    assert (await _post_session(client, cg, item))[0] == 403


async def test_post_session_other_patients_plan_item(client: AsyncClient, world: World) -> None:
    p2 = await auth_headers(client, "patient2@test.dev")
    # patient2 tries to record a session against patient1's plan item → 404.
    status, _ = await _post_session(client, p2, world.plan_items[0].id)
    assert status == 404


async def test_session_with_rep_results(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    status, body = await _post_session(
        client,
        p1,
        world.plan_items[0].id,
        rep_results=[
            {"rep_index": 0, "peak_angle": 158.2, "valid": True, "violations": []},
            {
                "rep_index": 1,
                "peak_angle": 150.0,
                "valid": False,
                "violations": ["TOO_FAST"],
            },
        ],
    )
    assert status == 201
    assert len(body["rep_results"]) == 2
    assert body["rep_results"][1]["violations"] == ["TOO_FAST"]


async def test_list_sessions_scoping(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    admin = await auth_headers(client, "admin@test.dev")

    await _post_session(client, p1, world.plan_items[0].id)
    await _post_session(client, p1, world.plan_items[1].id, completed=False)

    # Patient sees own sessions only.
    resp = await client.get("/api/v1/sessions", headers=p1)
    assert len(resp.json()) == 2
    # Asking for another patient → 403.
    resp = await client.get(f"/api/v1/sessions?patient_id={world.patient2.id}", headers=p1)
    assert resp.status_code == 403

    # Clinician sees linked patients' sessions; unlinked patient filter → [].
    resp = await client.get("/api/v1/sessions", headers=c1)
    assert len(resp.json()) == 2
    resp = await client.get(f"/api/v1/sessions?patient_id={world.patient3.id}", headers=c1)
    assert resp.json() == []

    # Unlinked clinician sees nothing; caregiver sees linked patient's data.
    assert (await client.get("/api/v1/sessions", headers=c2)).json() == []
    assert len((await client.get("/api/v1/sessions", headers=cg)).json()) == 2
    assert len((await client.get("/api/v1/sessions", headers=admin)).json()) == 2

    # Filters: completed + plan_item_id.
    resp = await client.get("/api/v1/sessions?completed=false", headers=p1)
    assert len(resp.json()) == 1
    resp = await client.get(f"/api/v1/sessions?plan_item_id={world.plan_items[1].id}", headers=p1)
    assert len(resp.json()) == 1


async def test_get_session_by_id(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    _, body = await _post_session(client, p1, world.plan_items[0].id)
    sid = body["id"]

    assert (await client.get(f"/api/v1/sessions/{sid}", headers=p1)).status_code == 200
    assert (await client.get(f"/api/v1/sessions/{sid}", headers=c2)).status_code == 403
    assert (await client.get(f"/api/v1/sessions/{uuid.uuid4()}", headers=p1)).status_code == 404


# --- GET /sessions/lookup?client_request_id= (mobile recording backfill) ------


async def test_session_lookup_by_client_request_id(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
            "client_request_id": "crid_lookup_1",
        },
        headers=p1,
    )
    assert resp.status_code == 201, resp.text
    session_id = resp.json()["id"]

    resp = await client.get(
        "/api/v1/sessions/lookup",
        params={"client_request_id": "crid_lookup_1"},
        headers=p1,
    )
    assert resp.status_code == 200, resp.text
    assert resp.json() == {"id": session_id}


async def test_session_lookup_not_found_and_scoped(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
            "client_request_id": "crid_lookup_2",
        },
        headers=p1,
    )
    assert resp.status_code == 201, resp.text

    # Unknown key → 404; another patient's key → 404 (no cross-patient leak).
    assert (
        await client.get(
            "/api/v1/sessions/lookup",
            params={"client_request_id": "nope"},
            headers=p1,
        )
    ).status_code == 404
    assert (
        await client.get(
            "/api/v1/sessions/lookup",
            params={"client_request_id": "crid_lookup_2"},
            headers=p2,
        )
    ).status_code == 404
    # Staff roles have no own-session lookup (403, even when linked).
    assert (
        await client.get(
            "/api/v1/sessions/lookup",
            params={"client_request_id": "crid_lookup_2"},
            headers=c1,
        )
    ).status_code == 403
