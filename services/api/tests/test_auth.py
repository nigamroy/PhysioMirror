"""Auth flow tests: register, login, refresh rotation, logout, /me."""

from httpx import AsyncClient

from tests.conftest import World, auth_headers


async def test_register_patient_returns_tokens(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={
            "email": "new@patient.dev",
            "password": "Secret123!",
            "role": "patient",
            "preferred_language": "hi",
        },
    )
    assert resp.status_code == 201, resp.text
    body = resp.json()
    assert body["access_token"] and body["refresh_token"]

    me = await client.get(
        "/api/v1/auth/me", headers={"Authorization": f"Bearer {body['access_token']}"}
    )
    assert me.status_code == 200
    assert me.json()["user"]["role"] == "patient"
    assert me.json()["patient_profile"] is not None


async def test_register_caregiver(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": "cg@x.dev", "password": "Secret123!", "role": "caregiver"},
    )
    assert resp.status_code == 201


async def test_register_clinician_rejected(client: AsyncClient) -> None:
    """Clinician/admin accounts cannot self-register (schema guard → 422)."""
    for role in ("clinician", "admin"):
        resp = await client.post(
            "/api/v1/auth/register",
            json={"email": f"{role}@x.dev", "password": "Secret123!", "role": role},
        )
        assert resp.status_code == 422


async def test_register_duplicate_email(client: AsyncClient, world: World) -> None:
    resp = await client.post(
        "/api/v1/auth/register",
        json={"email": "patient1@test.dev", "password": "Secret123!"},
    )
    assert resp.status_code == 409


async def test_login_and_me(client: AsyncClient, world: World) -> None:
    headers = await auth_headers(client, "patient1@test.dev")
    resp = await client.get("/api/v1/auth/me", headers=headers)
    assert resp.status_code == 200
    assert resp.json()["user"]["email"] == "patient1@test.dev"


async def test_login_wrong_password(client: AsyncClient, world: World) -> None:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": "patient1@test.dev", "password": "wrong"},
    )
    assert resp.status_code == 401


async def test_refresh_rotation_and_replay(client: AsyncClient, world: World) -> None:
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "patient1@test.dev", "password": "Password123!"},
    )
    refresh_token = login.json()["refresh_token"]

    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert resp.status_code == 200
    new_pair = resp.json()
    assert new_pair["refresh_token"] != refresh_token

    # Replaying the rotated token must fail.
    replay = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert replay.status_code == 401

    # The new pair works and its access token authenticates.
    me = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {new_pair['access_token']}"},
    )
    assert me.status_code == 200


async def test_logout_revokes_refresh(client: AsyncClient, world: World) -> None:
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "patient1@test.dev", "password": "Password123!"},
    )
    refresh_token = login.json()["refresh_token"]
    out = await client.post("/api/v1/auth/logout", json={"refresh_token": refresh_token})
    assert out.status_code == 204
    resp = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert resp.status_code == 401


async def test_unauthenticated_401(client: AsyncClient) -> None:
    for path in (
        "/api/v1/auth/me",
        "/api/v1/patients",
        "/api/v1/sessions",
        "/api/v1/alerts",
        "/api/v1/exercise-templates",
        "/api/v1/consents",
    ):
        resp = await client.get(path)
        assert resp.status_code == 401, path


async def test_access_token_cannot_refresh(client: AsyncClient, world: World) -> None:
    login = await client.post(
        "/api/v1/auth/login",
        json={"email": "patient1@test.dev", "password": "Password123!"},
    )
    resp = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": login.json()["access_token"]}
    )
    assert resp.status_code == 401
