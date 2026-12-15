"""Internal maintenance endpoint — secret-gated cron entrypoint."""

import pytest
from httpx import AsyncClient

from app.api.routes import internal
from app.config import Settings


@pytest.fixture
def internal_settings(monkeypatch: pytest.MonkeyPatch) -> Settings:
    settings = Settings(cf_ai_api_token="test-internal-token")
    monkeypatch.setattr(internal, "get_settings", lambda: settings)
    return settings


async def test_maintenance_rejects_missing_token(
    client: AsyncClient, internal_settings: Settings
) -> None:
    resp = await client.post("/api/v1/internal/maintenance")
    assert resp.status_code == 401


async def test_maintenance_rejects_wrong_token(
    client: AsyncClient, internal_settings: Settings
) -> None:
    resp = await client.post(
        "/api/v1/internal/maintenance",
        headers={"Authorization": "Bearer nope"},
    )
    assert resp.status_code == 401


async def test_maintenance_rejects_when_unconfigured(
    client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(internal, "get_settings", lambda: Settings(cf_ai_api_token=""))
    resp = await client.post(
        "/api/v1/internal/maintenance",
        headers={"Authorization": "Bearer anything"},
    )
    assert resp.status_code == 401


async def test_maintenance_runs_sweep(client: AsyncClient, internal_settings: Settings) -> None:
    resp = await client.post(
        "/api/v1/internal/maintenance",
        headers={"Authorization": "Bearer test-internal-token"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["patients_checked"] == 0
    assert body["inactivity_alerts_created"] == 0
    assert body["recordings_purged"] == 0
