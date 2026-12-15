"""RBAC matrix for /patients and /care-links."""

from httpx import AsyncClient

from tests.conftest import World, auth_headers


async def test_list_patients_clinician_sees_only_linked(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "clinician@test.dev")
    resp = await client.get("/api/v1/patients", headers=headers)
    assert resp.status_code == 200
    emails = {p["email"] for p in resp.json()}
    assert emails == {"patient1@test.dev", "patient2@test.dev"}


async def test_list_patients_caregiver_linked_only(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "caregiver@test.dev")
    resp = await client.get("/api/v1/patients", headers=headers)
    assert {p["email"] for p in resp.json()} == {"patient1@test.dev"}


async def test_list_patients_admin_sees_all(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "admin@test.dev")
    resp = await client.get("/api/v1/patients", headers=headers)
    assert len(resp.json()) == 3


async def test_list_patients_patient_forbidden(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.get("/api/v1/patients", headers=headers)
    assert resp.status_code == 403


async def test_get_patient_self_and_scoping(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    p2 = await auth_headers(client, "patient2@test.dev")

    me = await client.get("/api/v1/auth/me", headers=p1)
    p1_id = me.json()["user"]["id"]

    assert (await client.get(f"/api/v1/patients/{p1_id}", headers=p1)).status_code == 200  # self
    assert (
        await client.get(f"/api/v1/patients/{p1_id}", headers=c1)
    ).status_code == 200  # linked clinician
    assert (
        await client.get(f"/api/v1/patients/{p1_id}", headers=cg)
    ).status_code == 200  # linked caregiver (read)
    assert (
        await client.get(f"/api/v1/patients/{p1_id}", headers=c2)
    ).status_code == 403  # unlinked clinician
    assert (
        await client.get(f"/api/v1/patients/{p1_id}", headers=p2)
    ).status_code == 403  # other patient


async def test_patch_profile_patient_and_linked_clinician(
    client: AsyncClient, world: World
) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    c1 = await auth_headers(client, "clinician@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")

    me = await client.get("/api/v1/auth/me", headers=p1)
    p1_id = me.json()["user"]["id"]
    body = {"surgery_type": "TKA", "surgery_date": "2026-01-01", "notes": "n"}

    assert (
        await client.patch(f"/api/v1/patients/{p1_id}/profile", json=body, headers=p1)
    ).status_code == 200
    assert (
        await client.patch(f"/api/v1/patients/{p1_id}/profile", json=body, headers=c1)
    ).status_code == 200
    assert (
        await client.patch(f"/api/v1/patients/{p1_id}/profile", json=body, headers=cg)
    ).status_code == 403  # caregiver read-only
    assert (
        await client.patch(f"/api/v1/patients/{p1_id}/profile", json=body, headers=c2)
    ).status_code == 403  # unlinked


async def test_care_link_create_delete(client: AsyncClient, world: World) -> None:
    p2 = await auth_headers(client, "patient2@test.dev")
    cg = await auth_headers(client, "caregiver@test.dev")
    c2 = await auth_headers(client, "clinician2@test.dev")

    me = await client.get("/api/v1/auth/me", headers=p2)
    p2_id = me.json()["user"]["id"]

    # Caregiver cannot create links (read-only).
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": p2_id,
            "linked_user_email": "caregiver@test.dev",
            "relationship": "daughter",
            "role": "caregiver",
        },
        headers=cg,
    )
    assert resp.status_code == 403

    # Patient links the caregiver to themself.
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": p2_id,
            "linked_user_email": "caregiver@test.dev",
            "relationship": "daughter",
            "role": "caregiver",
        },
        headers=p2,
    )
    assert resp.status_code == 201, resp.text
    link_id = resp.json()["id"]

    # Duplicate → 409.
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": p2_id,
            "linked_user_email": "caregiver@test.dev",
            "relationship": "daughter",
            "role": "caregiver",
        },
        headers=p2,
    )
    assert resp.status_code == 409

    # Unlinked clinician can't delete someone else's link.
    resp = await client.delete(f"/api/v1/care-links/{link_id}", headers=c2)
    assert resp.status_code == 403

    # The patient can delete their own link.
    resp = await client.delete(f"/api/v1/care-links/{link_id}", headers=p2)
    assert resp.status_code == 204


async def test_care_link_wrong_role_rejected(client: AsyncClient, world: World) -> None:
    p1 = await auth_headers(client, "patient1@test.dev")
    me = await client.get("/api/v1/auth/me", headers=p1)
    p1_id = me.json()["user"]["id"]

    # Linking a caregiver account with role=clinician → 422.
    resp = await client.post(
        "/api/v1/care-links",
        json={
            "patient_id": p1_id,
            "linked_user_email": "caregiver@test.dev",
            "relationship": "x",
            "role": "clinician",
        },
        headers=p1,
    )
    assert resp.status_code == 422


async def test_care_link_unauthenticated(client: AsyncClient) -> None:
    resp = await client.get("/api/v1/care-links")
    assert resp.status_code == 401
