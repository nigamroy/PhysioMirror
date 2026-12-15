"""Phase 7 (D6) — ``self_user`` role: self-serve wellness accounts.

A self_user account IS the patient record (``self_user.id == patient_id``):
they may register, browse the exercise catalog, author/edit their own plan,
and record their own sessions — with no care links and no access to anyone
else's data.
"""

from datetime import UTC, datetime
from typing import Any

from httpx import AsyncClient

from tests.conftest import World, auth_headers


async def _register(
    client: AsyncClient, email: str, role: str = "self_user"
) -> tuple[dict[str, str], str]:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Secret123!", "role": role},
    )
    assert resp.status_code == 201, resp.text
    headers = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.status_code == 200, me.text
    return headers, me.json()["user"]["id"]


def _plan_body(patient_id: str, template_id: str) -> dict[str, Any]:
    return {
        "patient_id": patient_id,
        "start_date": "2026-09-28",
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


async def test_register_self_user(client: AsyncClient) -> None:
    headers, user_id = await _register(client, "self@x.dev")
    me = await client.get("/api/v1/auth/me", headers=headers)
    body = me.json()
    assert body["user"]["id"] == user_id
    assert body["user"]["role"] == "self_user"
    # Self-serve users get the patient-side profile (they ARE the patient).
    assert body["patient_profile"] is not None
    assert body["clinician_profile"] is None


async def test_self_user_plan_crud(client: AsyncClient, world: World) -> None:
    headers, user_id = await _register(client, "self@x.dev")
    template_id = str(world.templates["heel_slide"].id)

    # Create own plan — clinician_id stays null (self-authored).
    resp = await client.post(
        "/api/v1/plans", json=_plan_body(user_id, template_id), headers=headers
    )
    assert resp.status_code == 201, resp.text
    plan = resp.json()
    assert plan["patient_id"] == user_id
    assert plan["clinician_id"] is None
    assert plan["items"][0]["reps"] == 8

    # Update own plan.
    resp = await client.put(
        f"/api/v1/plans/{plan['id']}", json={"status": "completed"}, headers=headers
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "completed"

    # Audit trail records the self_user actor.
    resp = await client.get(f"/api/v1/plans/{plan['id']}/changes", headers=headers)
    assert resp.status_code == 200
    assert [c["actor_role"] for c in resp.json()] == ["self_user", "self_user"]
    assert sorted(c["change_type"] for c in resp.json()) == ["create", "update"]

    # List defaults to self; active-plan lookup resolves self too.
    resp = await client.get("/api/v1/plans", headers=headers)
    assert resp.status_code == 200
    assert [p["id"] for p in resp.json()] == [plan["id"]]


async def test_self_user_cannot_touch_others(client: AsyncClient, world: World) -> None:
    assert world.plan is not None
    headers, user_id = await _register(client, "self@x.dev")
    template_id = str(world.templates["heel_slide"].id)

    # Cannot author a plan for someone else.
    body = _plan_body(str(world.patient1.id), template_id)
    assert (await client.post("/api/v1/plans", json=body, headers=headers)).status_code == 403
    # Cannot edit another patient's plan.
    assert (
        await client.put(
            f"/api/v1/plans/{world.plan.id}", json={"status": "cancelled"}, headers=headers
        )
    ).status_code == 403
    # Cannot read another patient's plans or sessions.
    assert (
        await client.get(f"/api/v1/plans?patient_id={world.patient1.id}", headers=headers)
    ).status_code == 403
    assert (
        await client.get(f"/api/v1/sessions?patient_id={world.patient1.id}", headers=headers)
    ).status_code == 403
    assert (
        await client.get(f"/api/v1/patients/{world.patient1.id}", headers=headers)
    ).status_code == 403
    # Staff listing is not for self-serve users.
    assert (await client.get("/api/v1/patients", headers=headers)).status_code == 403
    # A self_user cannot be the subject of a care link (no clinician oversight).
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": user_id,
            "linked_user_email": "clinician@test.dev",
            "relationship": "physio",
            "role": "clinician",
        },
        headers=p1,
    )
    assert resp.status_code == 403  # patient1 is not linked to the self_user


async def test_self_user_sessions_own(client: AsyncClient, world: World) -> None:
    headers, user_id = await _register(client, "self@x.dev")
    template_id = str(world.templates["heel_slide"].id)
    resp = await client.post(
        "/api/v1/plans", json=_plan_body(user_id, template_id), headers=headers
    )
    assert resp.status_code == 201, resp.text
    item_id = resp.json()["items"][0]["id"]

    # Record a session against the own plan item.
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": item_id,
            "started_at": datetime.now(UTC).isoformat(),
            "completed": True,
            "rep_results": [{"rep_index": 0, "peak_angle": 150.0, "valid": True}],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    session_id = resp.json()["id"]

    resp = await client.get("/api/v1/sessions", headers=headers)
    assert [s["id"] for s in resp.json()] == [session_id]
    resp = await client.get(f"/api/v1/sessions/{session_id}", headers=headers)
    assert resp.status_code == 200

    # Another patient's plan item is not usable (404, like patients).
    p1 = await auth_headers(client, "patient1@test.dev")
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(world.plan_items[0].id),
            "started_at": datetime.now(UTC).isoformat(),
        },
        headers=headers,
    )
    assert resp.status_code == 404
    # And the linked clinician cannot see self_user data (no care links exist).
    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.get(f"/api/v1/sessions/{session_id}", headers=c1)
    assert resp.status_code == 403
    assert (await client.get("/api/v1/sessions", headers=p1)).json() == []


async def test_self_user_exercise_templates(client: AsyncClient, world: World) -> None:
    headers, _ = await _register(client, "self@x.dev")
    resp = await client.get("/api/v1/exercise-templates", headers=headers)
    assert resp.status_code == 200
    keys = {t["key"] for t in resp.json()}
    assert {"seated_knee_extension", "heel_slide"} <= keys


async def test_self_user_me_export(client: AsyncClient, world: World) -> None:
    """Self-serve users get the patient-shaped export (plans, sessions…)."""
    headers, user_id = await _register(client, "self@x.dev")
    template_id = str(world.templates["heel_slide"].id)
    resp = await client.post(
        "/api/v1/plans", json=_plan_body(user_id, template_id), headers=headers
    )
    assert resp.status_code == 201, resp.text

    resp = await client.get("/api/v1/me/export", headers=headers)
    assert resp.status_code == 200
    data = resp.json()
    assert data["user"]["role"] == "self_user"
    assert len(data["plans"]) == 1
    assert data["plans"][0]["patient_id"] == user_id
    # Plan-change audit rows authored by the self_user are included.
    assert len(data["plan_changes"]) == 1
    assert data["plan_changes"][0]["actor_role"] == "self_user"
