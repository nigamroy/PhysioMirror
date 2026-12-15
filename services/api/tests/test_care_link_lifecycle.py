"""Phase 8 — care-link lifecycle: expiry, revocation, permissions.

A ``care_links`` row grants access only while active (``revoked_at`` NULL
and ``expires_at`` NULL or in the future). Enforcement lives in
``deps.is_linked`` / ``deps.linked_patient_ids``, which back every
link-scoped read.
"""

import uuid
from datetime import UTC, datetime, timedelta

from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import CareLink
from tests.conftest import World, auth_headers
from tests.test_telemetry import FAULTS, REP_SCORES, _post_session


async def _get_link(
    db: AsyncSession, patient_id: uuid.UUID, linked_user_id: uuid.UUID
) -> CareLink:
    link = (
        (
            await db.execute(
                select(CareLink).where(
                    CareLink.patient_id == patient_id,
                    CareLink.linked_user_id == linked_user_id,
                )
            )
        )
        .scalars()
        .one()
    )
    return link


async def test_expired_link_denies_access(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    status, session = await _post_session(
        client, p1, world.plan_items[0].id, faults=FAULTS, rep_scores=REP_SCORES
    )
    assert status == 201, session
    url = f"/api/v1/sessions/{session['id']}/telemetry"

    # Active link → 200.
    assert (await client.get(url, headers=c1)).status_code == 200

    # Expire the clinician link → derived telemetry read denies (403), and
    # link-scoped listings drop the patient.
    link = await _get_link(db, world.patient1.id, world.clinician.id)
    link.expires_at = datetime.now(UTC) - timedelta(hours=1)
    await db.commit()

    assert (await client.get(url, headers=c1)).status_code == 403
    # Link-scoped listing drops patient1 (patient2 has no sessions → []).
    resp = await client.get("/api/v1/sessions", headers=c1)
    assert resp.json() == []
    # Patient self-access is unaffected.
    assert (await client.get(url, headers=p1)).status_code == 200


async def test_revoked_link_denies_access(
    client: AsyncClient, world: World, db: AsyncSession
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    status, session = await _post_session(client, p1, world.plan_items[0].id)
    assert status == 201, session
    url = f"/api/v1/sessions/{session['id']}/telemetry"

    assert (await client.get(url, headers=cg)).status_code == 200

    link = await _get_link(db, world.patient1.id, world.caregiver.id)
    link.revoked_at = datetime.now(UTC)
    await db.commit()

    assert (await client.get(url, headers=cg)).status_code == 403
    assert (await client.get("/api/v1/sessions", headers=cg)).json() == []


async def test_revoke_endpoint(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    links = (await client.get("/api/v1/care-links", headers=p1)).json()
    clinician_link = next(lnk for lnk in links if lnk["linked_user_id"] == str(world.clinician.id))
    caregiver_link = next(lnk for lnk in links if lnk["linked_user_id"] == str(world.caregiver.id))

    # A non-party cannot revoke.
    assert (
        await client.post(f"/api/v1/care-links/{clinician_link['id']}/revoke", headers=c2)
    ).status_code == 403
    assert (
        await client.post(f"/api/v1/care-links/{clinician_link['id']}/revoke", headers=p2)
    ).status_code == 403
    # Unknown link → 404.
    assert (
        await client.post(f"/api/v1/care-links/{uuid.uuid4()}/revoke", headers=p1)
    ).status_code == 404

    # The patient (grantor side) revokes the clinician link.
    resp = await client.post(
        f"/api/v1/care-links/{clinician_link['id']}/revoke", headers=p1
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["revoked_at"] is not None

    # The clinician immediately loses link-scoped access.
    assert (
        await client.get(f"/api/v1/patients/{world.patient1.id}", headers=c1)
    ).status_code == 403

    # The linked party can revoke their own link too.
    resp = await client.post(
        f"/api/v1/care-links/{caregiver_link['id']}/revoke", headers=cg
    )
    assert resp.status_code == 200, resp.text
    assert resp.json()["revoked_at"] is not None

    # Re-revoking is an idempotent no-op.
    resp = await client.post(
        f"/api/v1/care-links/{caregiver_link['id']}/revoke", headers=cg
    )
    assert resp.status_code == 200


async def test_link_permissions_and_grantor_round_trip(
    client: AsyncClient, world: World
) -> None:
    c1 = await auth_headers(client, "clinician@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")

    # Explicit permissions + expiry round-trip through create/list.
    expires = (datetime.now(UTC) + timedelta(days=30)).isoformat()
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": str(world.patient2.id),
            "linked_user_email": "caregiver@test.dev",
            "relationship": "sibling",
            "role": "caregiver",
            "permissions": ["read"],
            "expires_at": expires,
        },
        headers=c1,
    )
    assert resp.status_code == 201, resp.text
    link = resp.json()
    assert link["permissions"] == ["read"]
    assert link["granted_by"] == str(world.clinician.id)
    assert link["expires_at"] is not None
    assert link["revoked_at"] is None

    # The linked user sees their own link with the same fields.
    cg_links = (await client.get("/api/v1/care-links", headers=cg)).json()
    stored = next(lnk for lnk in cg_links if lnk["id"] == link["id"])
    assert stored["permissions"] == ["read"]

    # Omitted permissions derive from the link role (clinician → read+write).
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": str(world.patient2.id),
            "linked_user_email": "clinician2@test.dev",
            "relationship": "physio",
            "role": "clinician",
        },
        headers=c1,
    )
    assert resp.status_code == 201, resp.text
    assert resp.json()["permissions"] == ["read", "write"]

    # Fixture rows carry the server default [] — the API derives on create.
    c1_links = (await client.get("/api/v1/care-links", headers=c1)).json()
    fixture_link = next(
        lnk
        for lnk in c1_links
        if lnk["patient_id"] == str(world.patient1.id)
    )
    assert fixture_link["permissions"] == []
