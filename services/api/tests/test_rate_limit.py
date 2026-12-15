"""Auth rate limiting — sliding window over POST /auth/login + register.

Default: 10 attempts per client IP per 5 minutes → 429 + Retry-After.
The limiter lives on ``app.state`` so each test's fresh app starts clean;
a non-positive ``AUTH_RATE_LIMIT_ATTEMPTS`` disables the check.
"""

from httpx import AsyncClient

from tests.conftest import World

LOGIN = {"email": "nobody@test.dev", "password": "wrong-password"}


async def test_login_rate_limited_after_threshold(client: AsyncClient) -> None:
    # 10 attempts inside the window are allowed to reach the handler
    # (401 for unknown credentials — attempts count regardless of outcome).
    for _ in range(10):
        resp = await client.post("/api/v1/auth/login", json=LOGIN)
        assert resp.status_code == 401
    resp = await client.post("/api/v1/auth/login", json=LOGIN)
    assert resp.status_code == 429
    assert int(resp.headers["retry-after"]) > 0


async def test_register_shares_the_attempt_bucket(client: AsyncClient) -> None:
    """Login and register draw from the same per-IP bucket — once login is
    saturated, register answers 429 too."""
    for _ in range(10):
        await client.post("/api/v1/auth/login", json=LOGIN)
    resp = await client.post(
        "/api/v1/auth/register", json={"email": "a@b.dev", "password": "Secret123!"}
    )
    assert resp.status_code == 429
    assert "retry-after" in resp.headers


async def test_limiter_does_not_touch_other_routes(client: AsyncClient, world: World) -> None:
    # Saturate the auth bucket, then confirm a non-auth route still works
    # (the versioned healthcheck needs no auth or DB).
    for _ in range(10):
        await client.post("/api/v1/auth/login", json=LOGIN)
    assert (await client.get("/api/v1/health")).status_code == 200
