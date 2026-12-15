"""Nudges — clinician→patient in-app messages (Phase 9).

Linked clinician or admin sends; the patient lists and marks read.
Caregivers can do neither (403).
"""

import uuid
from typing import Any

from httpx import AsyncClient, Response

from tests.conftest import World, auth_headers


async def _send(
    client: AsyncClient,
    headers: dict[str, str],
    patient_id: uuid.UUID,
    body: str = "Great work today!",
    kind: str = "encouragement",
    crid: str | None = None,
) -> Response:
    payload: dict[str, Any] = {"body": body, "kind": kind}
    if crid is not None:
        payload["client_request_id"] = crid
    return await client.post(f"/api/v1/patients/{patient_id}/nudges", json=payload, headers=headers)


async def test_send_and_read_nudge(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")

    resp = await _send(client, c1, world.patient1.id, kind="check_in")
    assert resp.status_code == 201, resp.text
    nudge = resp.json()
    assert nudge["body"] == "Great work today!"
    assert nudge["kind"] == "check_in"
    assert nudge["author_name"] == "clinician@test.dev"
    assert nudge["read_at"] is None

    # Patient inbox, newest first.
    inbox = await client.get("/api/v1/nudges", headers=p1)
    assert inbox.status_code == 200
    assert [n["id"] for n in inbox.json()] == [nudge["id"]]
    assert (await client.get("/api/v1/nudges?unread_only=true", headers=p1)).json()

    # Mark read — sets read_at, idempotent on repeat.
    first = await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=p1)
    assert first.status_code == 200
    assert first.json()["read_at"] is not None
    again = await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=p1)
    assert again.status_code == 200
    assert again.json()["read_at"] == first.json()["read_at"]

    assert (await client.get("/api/v1/nudges?unread_only=true", headers=p1)).json() == []


async def test_send_nudge_rbac(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    admin = await auth_headers(client, "admin@test.dev")

    # Linked clinician and admin may send.
    assert (await _send(client, c1, world.patient1.id)).status_code == 201
    assert (await _send(client, admin, world.patient1.id)).status_code == 201
    # Patient, caregiver, unlinked clinician → 403.
    assert (await _send(client, p1, world.patient1.id)).status_code == 403
    assert (await _send(client, cg, world.patient1.id)).status_code == 403
    assert (await _send(client, c2, world.patient1.id)).status_code == 403
    # Admin to an unknown patient → 404.
    assert (await _send(client, admin, uuid.uuid4())).status_code == 404


async def test_send_nudge_validation_and_dedupe(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")

    assert (await _send(client, c1, world.patient1.id, kind="bogus")).status_code == 422
    assert (await _send(client, c1, world.patient1.id, body="")).status_code == 422
    assert (await _send(client, c1, world.patient1.id, body="x" * 501)).status_code == 422
    assert (await _send(client, c1, world.patient1.id, kind="form_tip")).status_code == 201

    first = await _send(client, c1, world.patient1.id, crid="nudge-1")
    assert first.status_code == 201
    retry = await _send(client, c1, world.patient1.id, body="dup", crid="nudge-1")
    assert retry.status_code == 200
    assert retry.json()["id"] == first.json()["id"]

    # Globally unique key — reusing it for another patient → 409.
    clash = await _send(client, c1, world.patient2.id, crid="nudge-1")
    assert clash.status_code == 409


async def test_list_nudges_rbac_and_pagination(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    for i in range(3):
        assert (await _send(client, c1, world.patient1.id, body=f"n{i}")).status_code == 201

    # Only patients read their inbox — clinicians/caregivers get 403.
    assert (await client.get("/api/v1/nudges", headers=c1)).status_code == 403
    assert (await client.get("/api/v1/nudges", headers=cg)).status_code == 403

    # Newest first, bounded by limit/offset.
    page = await client.get("/api/v1/nudges?limit=2", headers=p1)
    assert [n["body"] for n in page.json()] == ["n2", "n1"]
    rest = await client.get("/api/v1/nudges?limit=2&offset=2", headers=p1)
    assert [n["body"] for n in rest.json()] == ["n0"]
    assert (await client.get("/api/v1/nudges?limit=0", headers=p1)).status_code == 422

    # unread_only filters out read nudges.
    nudges = (await client.get("/api/v1/nudges", headers=p1)).json()
    await client.post(f"/api/v1/nudges/{nudges[0]['id']}/read", headers=p1)
    unread = (await client.get("/api/v1/nudges?unread_only=true", headers=p1)).json()
    assert len(unread) == 2


async def test_mark_read_rbac(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    nudge = (await _send(client, c1, world.patient1.id)).json()

    # Another patient gets 404 (no existence leak); caregiver/clinician 403.
    assert (await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=p2)).status_code == 404
    assert (await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=cg)).status_code == 403
    assert (await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=c1)).status_code == 403
    assert (await client.post(f"/api/v1/nudges/{uuid.uuid4()}/read", headers=p1)).status_code == 404
    assert (await client.post(f"/api/v1/nudges/{nudge['id']}/read", headers=p1)).status_code == 200


async def test_self_user_nudge_inbox(client: AsyncClient, world: World) -> None:
    # A self_user IS their own patient record — admin can nudge them and
    # they read their own inbox.
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": "self@x.dev", "password": "Secret123!", "role": "self_user"},
    )
    su = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    me = (await client.get("/api/v1/auth/me", headers=su)).json()
    self_id = uuid.UUID(me["user"]["id"])

    admin = await auth_headers(client, "admin@test.dev")
    assert (await _send(client, admin, self_id)).status_code == 201

    inbox = await client.get("/api/v1/nudges", headers=su)
    assert inbox.status_code == 200
    assert len(inbox.json()) == 1
