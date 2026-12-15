"""Session notes — clinician annotations on a session (Phase 9).

Linked clinician or admin writes; linked clinician, admin, and the patient
themself read (research-prototype transparency); caregivers get 403.
"""

import uuid
from typing import Any

from httpx import AsyncClient, Response

from tests.conftest import World, auth_headers
from tests.test_telemetry import _post_session


async def _make_session(client: AsyncClient, headers: dict[str, str], world: World) -> str:
    status, body = await _post_session(client, headers, world.plan_items[0].id)
    assert status == 201, body
    return str(body["id"])


async def _post_note(
    client: AsyncClient,
    headers: dict[str, str],
    session_id: str,
    body: str = "Solid depth on reps 2-3",
    crid: str | None = None,
) -> Response:
    payload: dict[str, Any] = {"body": body}
    if crid is not None:
        payload["client_request_id"] = crid
    return await client.post(f"/api/v1/sessions/{session_id}/notes", json=payload, headers=headers)


async def test_create_and_read_note(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    sid = await _make_session(client, p1, world)

    resp = await _post_note(client, c1, sid)
    assert resp.status_code == 201, resp.text
    note = resp.json()
    assert note["session_id"] == sid
    assert note["author_id"] == str(world.clinician.id)
    # author_name carries the author's email (users has no name column).
    assert note["author_name"] == "clinician@test.dev"
    assert note["body"] == "Solid depth on reps 2-3"
    assert note["created_at"]

    # Linked clinician reads it.
    resp = await client.get(f"/api/v1/sessions/{sid}/notes", headers=c1)
    assert resp.status_code == 200
    assert [n["id"] for n in resp.json()] == [note["id"]]

    # The patient sees their own notes (transparency).
    resp = await client.get(f"/api/v1/sessions/{sid}/notes", headers=p1)
    assert resp.status_code == 200
    assert len(resp.json()) == 1


async def test_create_note_rbac(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    sid = await _make_session(client, p1, world)

    # The patient themself may not annotate.
    assert (await _post_note(client, p1, sid)).status_code == 403
    # Caregivers are excluded entirely.
    cg = await auth_headers(client, "caregiver@test.dev")
    assert (await _post_note(client, cg, sid)).status_code == 403
    # An unlinked clinician may not annotate.
    c2 = await auth_headers(client, "clinician2@test.dev")
    assert (await _post_note(client, c2, sid)).status_code == 403
    # Admin may annotate any patient's session.
    admin = await auth_headers(client, "admin@test.dev")
    assert (await _post_note(client, admin, sid)).status_code == 201


async def test_create_note_validation_and_404(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    # Unknown session → 404.
    assert (await _post_note(client, c1, str(uuid.uuid4()))).status_code == 404
    # Body bounds.
    p1 = await auth_headers(client, "patient1@test.dev")
    sid = await _make_session(client, p1, world)
    assert (await _post_note(client, c1, sid, body="")).status_code == 422
    assert (await _post_note(client, c1, sid, body="x" * 2001)).status_code == 422
    assert (await _post_note(client, c1, sid, body="x" * 2000)).status_code == 201


async def test_create_note_dedupe(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    sid = await _make_session(client, p1, world)

    first = await _post_note(client, c1, sid, crid="note-1")
    assert first.status_code == 201
    # A retry returns the original row with 200, not a duplicate.
    retry = await _post_note(client, c1, sid, body="different body", crid="note-1")
    assert retry.status_code == 200
    assert retry.json()["id"] == first.json()["id"]
    assert retry.json()["body"] == "Solid depth on reps 2-3"

    # The key is globally unique — reusing it on another session → 409.
    sid2 = await _make_session(client, p1, world)
    clash = await _post_note(client, c1, sid2, crid="note-1")
    assert clash.status_code == 409

    resp = await client.get(f"/api/v1/sessions/{sid}/notes", headers=c1)
    assert len(resp.json()) == 1


async def test_list_notes_rbac(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    sid = await _make_session(client, p1, world)
    assert (await _post_note(client, c1, sid)).status_code == 201

    cg = await auth_headers(client, "caregiver@test.dev")
    assert (await client.get(f"/api/v1/sessions/{sid}/notes", headers=cg)).status_code == 403
    c2 = await auth_headers(client, "clinician2@test.dev")
    assert (await client.get(f"/api/v1/sessions/{sid}/notes", headers=c2)).status_code == 403
    p2 = await auth_headers(client, "patient2@test.dev")
    assert (await client.get(f"/api/v1/sessions/{sid}/notes", headers=p2)).status_code == 403
    assert (
        await client.get(f"/api/v1/sessions/{uuid.uuid4()}/notes", headers=c1)
    ).status_code == 404


async def test_delete_note(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    sid = await _make_session(client, p1, world)
    note_id = (await _post_note(client, c1, sid)).json()["id"]

    # Only the author or an admin may delete.
    assert (await client.delete(f"/api/v1/notes/{note_id}", headers=p1)).status_code == 403
    c2 = await auth_headers(client, "clinician2@test.dev")
    assert (await client.delete(f"/api/v1/notes/{note_id}", headers=c2)).status_code == 403
    assert (await client.delete(f"/api/v1/notes/{uuid.uuid4()}", headers=c1)).status_code == 404

    admin = await auth_headers(client, "admin@test.dev")
    assert (await client.delete(f"/api/v1/notes/{note_id}", headers=admin)).status_code == 204
    assert (await client.get(f"/api/v1/sessions/{sid}/notes", headers=c1)).json() == []

    # The author can delete their own note too.
    note_id = (await _post_note(client, c1, sid)).json()["id"]
    assert (await client.delete(f"/api/v1/notes/{note_id}", headers=c1)).status_code == 204


async def test_export_includes_session_notes(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    sid = await _make_session(client, p1, world)
    assert (await _post_note(client, c1, sid, body="export me")).status_code == 201

    # The patient gets the notes on their sessions.
    export = (await client.get("/api/v1/me/export", headers=p1)).json()
    assert [n["body"] for n in export["session_notes"]] == ["export me"]

    # The author gets their authored notes.
    export = (await client.get("/api/v1/me/export", headers=c1)).json()
    assert [n["body"] for n in export["session_notes_authored"]] == ["export me"]


async def test_self_user_reads_own_notes(client: AsyncClient, world: World) -> None:
    # A self_user IS their own patient record — they read notes on their own
    # sessions but cannot author them.
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": "self@x.dev", "password": "Secret123!", "role": "self_user"},
    )
    su = {"Authorization": f"Bearer {resp.json()['access_token']}"}
    me = (await client.get("/api/v1/auth/me", headers=su)).json()
    template_id = str(world.templates["heel_slide"].id)
    plan = (
        await client.post(
            "/api/v1/plans",
            json={
                "patient_id": me["user"]["id"],
                "start_date": "2026-10-01",
                "status": "active",
                "items": [
                    {
                        "exercise_template_id": template_id,
                        "side": "both",
                        "sets": 2,
                        "reps": 8,
                    }
                ],
            },
            headers=su,
        )
    ).json()
    status, body = await _post_session(client, su, uuid.UUID(plan["items"][0]["id"]))
    assert status == 201, body
    sid = str(body["id"])

    admin = await auth_headers(client, "admin@test.dev")
    assert (await _post_note(client, admin, sid)).status_code == 201
    assert (await _post_note(client, su, sid)).status_code == 403
    resp = await client.get(f"/api/v1/sessions/{sid}/notes", headers=su)
    assert resp.status_code == 200
    assert len(resp.json()) == 1
