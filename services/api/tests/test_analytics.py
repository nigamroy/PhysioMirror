"""Analytics endpoints — adherence, ROM trend, pain trend."""

import uuid
from datetime import date, datetime

from httpx import AsyncClient

from tests.conftest import World, auth_headers


async def _session(
    client: AsyncClient,
    headers: dict[str, str],
    item_id: uuid.UUID,
    completed: bool = True,
    peak: float = 150.0,
) -> str:
    resp = await client.post(
        "/api/v1/sessions",
        json={
            "plan_item_id": str(item_id),
            # naive local time keeps the row inside ``date.today()`` whatever
            # the host timezone (SQLite stores the naive rendering).
            "started_at": datetime.now().isoformat(),
            "completed": completed,
            "rep_results": [
                {"rep_index": 0, "peak_angle": peak, "valid": True, "violations": []},
                {"rep_index": 1, "peak_angle": peak + 5, "valid": True, "violations": []},
            ],
        },
        headers=headers,
    )
    assert resp.status_code == 201, resp.text
    return str(resp.json()["id"])


async def test_adherence(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")

    # plan: starts today, no end → overlap = 1 day; items freq 2+2 → planned 4.
    await _session(client, p1, world.plan_items[0].id)
    await _session(client, p1, world.plan_items[1].id)

    today = date.today()
    resp = await client.get(f"/api/v1/analytics/adherence?from={today}&to={today}", headers=p1)
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["planned_sessions"] == 4
    assert body["completed_sessions"] == 2
    assert body["adherence_pct"] == 50.0

    # Linked clinician can query it for the patient.
    resp = await client.get(
        f"/api/v1/analytics/adherence?patient_id={world.patient1.id}&from={today}&to={today}",
        headers=c1,
    )
    assert resp.status_code == 200


async def test_adherence_scoping(client: AsyncClient, world: World) -> None:
    cg = await auth_headers(client, "caregiver@test.dev")
    today = date.today()
    # Caregiver linked only to patient1; patient2 → 403.
    assert (
        await client.get(
            f"/api/v1/analytics/adherence?patient_id={world.patient2.id}&from={today}&to={today}",
            headers=cg,
        )
    ).status_code == 403


async def test_rom_trend(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")

    item_id = world.plan_items[0].id
    await _session(client, p1, item_id, peak=140.0)
    await _session(client, p1, item_id, peak=155.0)

    resp = await client.get(f"/api/v1/analytics/rom-trend?plan_item_id={item_id}", headers=p1)
    assert resp.status_code == 200
    points = resp.json()
    assert len(points) == 2
    assert points[0]["max_peak_angle"] == 145.0
    assert points[1]["max_peak_angle"] == 160.0

    # Linked caregiver may read; unlinked clinician may not.
    assert (
        await client.get(f"/api/v1/analytics/rom-trend?plan_item_id={item_id}", headers=cg)
    ).status_code == 200
    assert (
        await client.get(f"/api/v1/analytics/rom-trend?plan_item_id={item_id}", headers=c2)
    ).status_code == 403


async def test_pain_trend(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    for score in (3, 4, 2):
        resp = await client.post(
            "/api/v1/pain-entries",
            json={"timing": "adhoc", "score": score},
            headers=p1,
        )
        assert resp.status_code == 201

    resp = await client.get("/api/v1/analytics/pain-trend", headers=p1)
    assert resp.status_code == 200
    assert [p["score"] for p in resp.json()] == [3, 4, 2]


async def test_pain_trend_requires_patient_id_for_staff(client: AsyncClient, world: World) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    resp = await client.get("/api/v1/analytics/pain-trend", headers=c1)
    assert resp.status_code == 422
    resp = await client.get(
        f"/api/v1/analytics/pain-trend?patient_id={world.patient1.id}", headers=c1
    )
    assert resp.status_code == 200
