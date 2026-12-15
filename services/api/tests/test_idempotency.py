"""Idempotent upload dedupe — ``client_request_id`` on session + pain-entry
POSTs. Mirrors the mobile outbox retry contract: a replayed body must return
the originally-created row (HTTP 200) instead of duplicating it."""

import uuid
from datetime import UTC, datetime
from typing import Any

from httpx import AsyncClient

from tests.conftest import World, auth_headers


def _session_body(plan_item_id: uuid.UUID, crid: str | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {
        "plan_item_id": str(plan_item_id),
        "started_at": datetime.now(UTC).isoformat(),
        "completed": True,
        "summary": {"completedReps": 3},
        "rep_results": [{"rep_index": 0, "peak_angle": 158.2, "valid": True, "violations": []}],
    }
    if crid is not None:
        body["client_request_id"] = crid
    return body


async def _post_session(
    client: AsyncClient, headers: dict[str, str], body: dict[str, Any]
) -> tuple[int, dict[str, Any]]:
    resp = await client.post("/api/v1/sessions", json=body, headers=headers)
    return resp.status_code, resp.json()


async def _post_pain(
    client: AsyncClient, headers: dict[str, str], body: dict[str, Any]
) -> tuple[int, dict[str, Any]]:
    resp = await client.post("/api/v1/pain-entries", json=body, headers=headers)
    return resp.status_code, resp.json()


async def test_session_same_client_request_id_dedupes(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    body = _session_body(world.plan_items[0].id, crid="crid_sess_dup")

    status1, out1 = await _post_session(client, p1, body)
    assert status1 == 201, out1

    # Retry after an ambiguous timeout — same payload.
    status2, out2 = await _post_session(client, p1, body)
    assert status2 == 200, out2
    assert out2 == out1

    resp = await client.get("/api/v1/sessions", headers=p1)
    assert len(resp.json()) == 1


async def test_session_different_client_request_ids_create(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")

    status1, _ = await _post_session(client, p1, _session_body(world.plan_items[0].id, "crid_a"))
    status2, _ = await _post_session(client, p1, _session_body(world.plan_items[0].id, "crid_b"))
    assert (status1, status2) == (201, 201)

    resp = await client.get("/api/v1/sessions", headers=p1)
    assert len(resp.json()) == 2


async def test_session_null_client_request_id_always_creates(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")

    # Absent key and explicit null both behave as "no idempotency key".
    assert (await _post_session(client, p1, _session_body(world.plan_items[0].id)))[0] == 201
    assert (await _post_session(client, p1, _session_body(world.plan_items[0].id)))[0] == 201

    resp = await client.get("/api/v1/sessions", headers=p1)
    assert len(resp.json()) == 2


async def test_session_client_request_id_other_patient_conflicts(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")

    status1, _ = await _post_session(
        client, p1, _session_body(world.plan_items[0].id, "crid_owned")
    )
    assert status1 == 201

    # patient2 reusing patient1's key must not receive patient1's row.
    status2, _ = await _post_session(
        client, p2, _session_body(world.plan_items[0].id, "crid_owned")
    )
    assert status2 == 409

    resp = await client.get("/api/v1/sessions", headers=p1)
    assert len(resp.json()) == 1


async def test_pain_same_client_request_id_dedupes(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    body = {"timing": "adhoc", "score": 4, "client_request_id": "crid_pain_dup"}

    status1, out1 = await _post_pain(client, p1, body)
    assert status1 == 201, out1

    status2, out2 = await _post_pain(client, p1, body)
    assert status2 == 200, out2
    assert out2 == out1

    resp = await client.get("/api/v1/pain-entries", headers=p1)
    assert len(resp.json()) == 1


async def test_pain_different_client_request_ids_create(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")

    status1, _ = await _post_pain(
        client, p1, {"timing": "adhoc", "score": 4, "client_request_id": "crid_p1"}
    )
    status2, _ = await _post_pain(
        client, p1, {"timing": "adhoc", "score": 4, "client_request_id": "crid_p2"}
    )
    assert (status1, status2) == (201, 201)

    resp = await client.get("/api/v1/pain-entries", headers=p1)
    assert len(resp.json()) == 2


async def test_pain_null_client_request_id_always_creates(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")

    assert (await _post_pain(client, p1, {"timing": "before", "score": 3}))[0] == 201
    assert (await _post_pain(client, p1, {"timing": "after", "score": 5}))[0] == 201

    resp = await client.get("/api/v1/pain-entries", headers=p1)
    assert len(resp.json()) == 2


async def test_pain_client_request_id_other_patient_conflicts(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")

    status1, _ = await _post_pain(
        client, p1, {"timing": "adhoc", "score": 4, "client_request_id": "crid_pain_owned"}
    )
    assert status1 == 201

    status2, _ = await _post_pain(
        client, p2, {"timing": "adhoc", "score": 4, "client_request_id": "crid_pain_owned"}
    )
    assert status2 == 409

    resp = await client.get("/api/v1/pain-entries", headers=p1)
    assert len(resp.json()) == 1
